import path from "node:path";
import { Client, type SFTPWrapper } from "ssh2";
import type { FlDataFile } from "./sync.js";

/**
 * One connection to Florida's SFTP server (ssh2), as the download needs it: list a folder, read part of a file.
 * Every operation fails cleanly when the server drops the connection, which it does (see download.ts): nothing
 * here is left as an unhandled 'error' event.
 */
export interface FlSftpSession {
  list(dir: string): Promise<FlDataFile[]>;
  /**
   * Reads bytes [start, end) of a file, a few requests at a time; each block goes to `onBlock` as it arrives, in
   * any order. Rejects as soon as the connection fails, a request fails, or the file ends early.
   */
  read(file: string, start: number, end: number, onBlock: (position: number, data: Buffer) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}
export type FlSftpConnect = () => Promise<FlSftpSession>;

export interface FlSftpOptions {
  host: string;
  port?: number;
  username: string;
  password: string;
  /** Folder the paths are relative to; by default the one the account signs in to. */
  root?: string;
  /**
   * Bytes per read request. 30 KiB: under what ssh2 sends in one request to a server that isn't OpenSSH (31,952
   * bytes; it splits a bigger read into pieces sent one after another, so a connection that drops partway would
   * leave every block half done), and under the 32 KiB every SFTP server must accept.
   */
  blockSize?: number;
  /** Read requests in flight at once. */
  inFlight?: number;
  readyTimeoutMs?: number;
}

const ENOENT = 2; // SFTP status "no such file"

export function flSftpConnector(opts: FlSftpOptions): FlSftpConnect {
  return () => connectFlSftp(opts);
}

export async function connectFlSftp(opts: FlSftpOptions): Promise<FlSftpSession> {
  const block = opts.blockSize ?? 30 * 1024;
  const inFlight = Math.max(1, opts.inFlight ?? 8);
  const conn = new Client();
  // Once a connection fails, every operation on it fails with this error instead of hanging.
  let broken: Error | null = null;
  const failures = new Set<(e: Error) => void>();
  const fail = (e: Error) => {
    broken ??= e;
    for (const f of [...failures]) f(broken);
  };
  conn.on("error", (e: Error) => fail(e));
  conn.on("close", () => fail(new Error("the server closed the connection")));
  conn.on("end", () => fail(new Error("the server ended the connection")));

  /** Runs one ssh2 call; rejects if the connection fails first. */
  const op = <T>(start: (done: (err: Error | null | undefined, v?: T) => void) => void): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (broken) { reject(broken); return; }
      const onFail = (e: Error) => { failures.delete(onFail); reject(e); };
      failures.add(onFail);
      start((err, v) => {
        failures.delete(onFail);
        if (err) reject(err); else resolve(v as T);
      });
    });

  const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
    const onFail = (e: Error) => { failures.delete(onFail); reject(e); };
    failures.add(onFail);
    conn.on("ready", () => {
      conn.sftp((err, s) => {
        failures.delete(onFail);
        if (err) { reject(err); return; }
        s.on("error", (e: Error) => fail(e));
        s.on("close", () => fail(new Error("the server closed the SFTP channel")));
        resolve(s);
      });
    });
    conn.connect({
      host: opts.host,
      port: opts.port ?? 22,
      username: opts.username,
      password: opts.password,
      readyTimeout: opts.readyTimeoutMs ?? 30_000,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 4,
    });
  }).catch((e: Error) => { conn.end(); throw e; });

  const root = opts.root ?? (await op<string>((done) => sftp.realpath(".", done)));
  const at = (p: string) => path.posix.join(root, p);

  return {
    async list(dir) {
      const items = await op<{ filename: string; attrs: { size?: number; mtime?: number; mode?: number } }[]>((done) => sftp.readdir(at(dir), done)).catch((e: Error & { code?: number }) => {
        if (e.code === ENOENT) return [];
        throw e;
      });
      return items
        .filter((i) => i.attrs.mode === undefined || (i.attrs.mode & 0o170000) === 0o100000)
        .map((i) => ({ name: i.filename, size: i.attrs.size ?? 0, modifiedAt: new Date((i.attrs.mtime ?? 0) * 1000).toISOString() }));
    },

    async read(file, start, end, onBlock) {
      if (end <= start) return;
      const handle = await op<Buffer>((done) => sftp.open(at(file), "r", done));
      try {
        // Blocks still to ask for, as [from, to); a short answer puts the rest back at the front.
        const todo: [number, number][] = [];
        for (let p = start; p < end; p += block) todo.push([p, Math.min(p + block, end)]);
        let failed: Error | null = null;
        const worker = async () => {
          while (!failed && todo.length) {
            const [from, to] = todo.shift()!;
            const buf = Buffer.allocUnsafe(to - from);
            const got = await op<number>((done) => sftp.read(handle, buf, 0, to - from, from, (err, n) => done(err, n))).catch((e: Error) => {
              failed ??= e;
              return -1;
            });
            if (got < 0) return;
            if (got === 0) { failed ??= new Error(`${file} ended at byte ${from}, before byte ${end}`); return; }
            if (got < to - from) todo.unshift([from + got, to]);
            await onBlock(from, buf.subarray(0, got)).catch((e: Error) => { failed ??= e; });
          }
        };
        await Promise.all(Array.from({ length: inFlight }, worker));
        if (failed) throw failed;
      } finally {
        if (!broken) await op<void>((done) => sftp.close(handle, done)).catch(() => undefined);
      }
    },

    async close() {
      // Pending requests fail at once, even on a connection that went quiet without closing.
      fail(new Error("the connection was closed here"));
      conn.destroy();
    },
  };
}
