import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, statfs, writeFile, type FileHandle } from "node:fs/promises";
import path from "node:path";
import type { FlSftpConnect, FlSftpSession } from "./sftp.js";
import type { FlDataFile, FlDataSource } from "./sync.js";

/**
 * Florida's SFTP server drops the connection partway through a large file (the quarterly cordata.zip is about
 * 1.8 GB; both first production syncs lost the connection half a second into it). So files are copied to disk
 * first, a chunk at a time, each over whatever connection is up: when one drops, the bytes already received are
 * kept, a new connection is made and the copy goes on from there. A copy that stopped (the process ended, or the
 * server kept refusing) resumes from its .part file on the next run, as long as the state's file hasn't changed.
 * The import then reads the local copy (stagedSftpSource).
 */
export interface DownloadOptions {
  /** Bytes per chunk: one read range, over one connection while it lasts. */
  chunkSize?: number;
  /** Tries in a row that bring no new bytes before giving up. */
  attempts?: number;
  /** Wait before a try, after `failures` tries in a row without new bytes (0 after a try that made progress). */
  backoffMs?: (failures: number) => number;
  /** A read that receives nothing for this long is abandoned and retried. */
  stallMs?: number;
  /** Free space to keep on the disk on top of the file. */
  reserveBytes?: number;
  log?: (msg: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface DownloadReport { bytes: number; resumedFrom: number; connections: number; drops: number; reused: boolean }

interface Marker { remote: string; size: number; modifiedAt: string }

const MB = 1024 * 1024;
const defaultBackoff = (failures: number) => (failures === 0 ? 250 : Math.min(1000 * 2 ** (failures - 1), 30_000));
const mb = (n: number) => `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB`;

/** Copies one file from the server to `localPath`, resuming a copy left by an earlier run. */
export async function downloadFile(connect: FlSftpConnect, remote: string, file: FlDataFile, localPath: string, opts: DownloadOptions = {}): Promise<DownloadReport> {
  const chunk = opts.chunkSize ?? 8 * MB;
  const attempts = opts.attempts ?? 8;
  const backoff = opts.backoffMs ?? defaultBackoff;
  const stallMs = opts.stallMs ?? 60_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = opts.log ?? (() => undefined);
  const want: Marker = { remote, size: file.size, modifiedAt: file.modifiedAt };
  const markerPath = `${localPath}.json`;
  const partPath = `${localPath}.part`;
  await mkdir(path.dirname(localPath), { recursive: true });

  // The marker names the state's file a local copy (whole or partial) belongs to; anything else is started over.
  const marker = await readFile(markerPath, "utf8").then((t) => JSON.parse(t) as Marker & { complete?: boolean }, () => null);
  const same = !!marker && marker.remote === want.remote && marker.size === want.size && marker.modifiedAt === want.modifiedAt;
  if (same && marker.complete && (await stat(localPath).then((s) => s.size, () => -1)) === file.size) {
    log(`${remote}: using the copy already on disk (${mb(file.size)})`);
    return { bytes: file.size, resumedFrom: file.size, connections: 0, drops: 0, reused: true };
  }
  if (!same) {
    await rm(partPath, { force: true });
    await rm(localPath, { force: true });
    await writeFile(markerPath, JSON.stringify(want));
  }

  let offset = await stat(partPath).then((s) => Math.min(s.size, file.size), () => 0);
  const resumedFrom = offset;
  const fs = await statfs(path.dirname(localPath));
  const free = fs.bavail * fs.bsize;
  const needed = file.size - offset + (opts.reserveBytes ?? 256 * MB);
  if (free < needed) throw new Error(`not enough disk for ${remote}: ${mb(needed)} needed (with room to spare) in ${path.dirname(localPath)}, ${mb(free)} free; set FL_NAMES_DOWNLOAD_DIR to a bigger disk`);
  if (offset) log(`${remote}: resuming at ${mb(offset)} of ${mb(file.size)}`);

  const fd: FileHandle = await open(partPath, offset ? "r+" : "w+");
  let session: FlSftpSession | null = null;
  let connections = 0;
  let drops = 0;
  let failures = 0;
  let lastLogged = offset;
  try {
    await fd.truncate(offset);
    while (offset < file.size) {
      const end = Math.min(offset + chunk, file.size);
      // Blocks can arrive out of order: `done` maps a received run's start to its end, and `upTo` is how far the
      // copy is whole. On a failure the file is cut back to `upTo`, so it never holds a gap.
      const done = new Map<number, number>();
      let upTo = offset;
      let lastBlockAt = Date.now();
      let stalled: ReturnType<typeof setInterval> | undefined;
      let reading: Promise<void> | null = null;
      try {
        if (!session) { session = await connect(); connections++; }
        const s = session;
        const watchdog = new Promise<never>((_, reject) => {
          stalled = setInterval(() => {
            if (Date.now() - lastBlockAt < stallMs) return;
            reject(new Error(`no data for ${Math.round(stallMs / 1000)} s`));
            void s.close();
          }, Math.min(stallMs, 5_000));
        });
        reading = s.read(remote, offset, end, async (pos, data) => {
          lastBlockAt = Date.now();
          await fd.write(data, 0, data.length, pos);
          done.set(pos, pos + data.length);
          while (done.has(upTo)) { const next = done.get(upTo)!; done.delete(upTo); upTo = next; }
        });
        await Promise.race([watchdog, reading]);
        if (upTo !== end) throw new Error(`the read ended at byte ${upTo}, not ${end}`);
        offset = end;
        failures = 0;
      } catch (e) {
        drops++;
        // Close first, so requests still out fail at once; then wait for them, so nothing is written after the cut.
        await session?.close().catch(() => undefined);
        session = null;
        await reading?.catch(() => undefined);
        const progressed = upTo > offset;
        offset = upTo;
        await fd.truncate(offset);
        failures = progressed ? 0 : failures + 1;
        if (failures >= attempts) {
          throw new Error(`gave up copying ${remote} at ${mb(offset)} of ${mb(file.size)} after ${attempts} tries in a row without new data (the copy so far is kept and the next run resumes it): ${(e as Error).message}`);
        }
        log(`${remote}: connection lost at ${mb(offset)} of ${mb(file.size)} (${(e as Error).message}); reconnecting${failures ? ` (try ${failures + 1} of ${attempts})` : ""}`);
        await sleep(backoff(failures));
      } finally {
        clearInterval(stalled);
      }
      if (offset - lastLogged >= 100 * MB || (offset === file.size && offset > lastLogged)) {
        log(`${remote}: ${mb(offset)} of ${mb(file.size)} copied`);
        lastLogged = offset;
      }
    }
    await fd.sync();
  } finally {
    await fd.close();
    await session?.close().catch(() => undefined);
  }
  await rename(partPath, localPath);
  await writeFile(markerPath, JSON.stringify({ ...want, complete: true }));
  return { bytes: file.size, resumedFrom, connections, drops, reused: false };
}

/**
 * The state's files, copied to `dir` before they're read: list() asks the server over a new connection each time
 * (with retries, so a dropped connection isn't mistaken for an empty folder), and open() copies the file to disk
 * with downloadFile, then reads the copy. clear() removes the copies once the sync has used them.
 */
export function stagedSftpSource(connect: FlSftpConnect, dir: string, opts: DownloadOptions = {}): FlDataSource & { clear(): Promise<void> } {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const listed = new Map<string, FlDataFile>();
  const local = (file: string) => path.join(dir, ...file.split("/"));
  return {
    async list(folder) {
      const tries = opts.attempts ?? 8;
      for (let i = 1; ; i++) {
        let s: FlSftpSession | null = null;
        try {
          s = await connect();
          const files = await s.list(folder);
          for (const f of files) listed.set(path.posix.join(folder, f.name), f);
          return files;
        } catch (e) {
          if (i >= tries) throw new Error(`couldn't list ${folder} on the state's server after ${tries} tries: ${(e as Error).message}`);
          opts.log?.(`listing ${folder}: ${(e as Error).message}; trying again`);
          await sleep((opts.backoffMs ?? defaultBackoff)(i));
        } finally {
          await s?.close().catch(() => undefined);
        }
      }
    },
    async open(file) {
      const meta = listed.get(file);
      if (!meta) throw new Error(`${file} wasn't listed first`);
      await downloadFile(connect, file, meta, local(file), opts);
      return createReadStream(local(file));
    },
    // The copy's path, for a reader that needs a file on disk (the quarterly zip is unpacked with 7z).
    async zipPath(file) {
      const meta = listed.get(file);
      if (!meta) throw new Error(`${file} wasn't listed first`);
      await downloadFile(connect, file, meta, local(file), opts);
      return local(file);
    },
    async close() {},
    async clear() {
      for (const file of listed.keys()) {
        await rm(local(file), { force: true });
        await rm(`${local(file)}.json`, { force: true });
      }
    },
  };
}
