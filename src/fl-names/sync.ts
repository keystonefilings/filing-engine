import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import unzipper from "unzipper";
import type { FlNameIndex } from "./index.js";
import { parseCorRecord, type FlEntity } from "./records.js";
import { stagedSftpSource, type DownloadOptions } from "./download.js";
import { flSftpConnector, type FlSftpConnect } from "./sftp.js";

/**
 * Keeps the Florida name index (index.ts) current from the state's bulk data. Florida publishes it for public
 * use on sftp.floridados.gov (credentials on dos.fl.gov's Daily Data page): after sign-in, the quarterly full
 * file is doc/quarterly/cor/cordata.zip (January, April, July and October; ten text files, one per last digit
 * of the document number) and each work day's new filings are doc/cor/yyyymmddc.txt. A sync loads the
 * quarterly file when there's a newer one, then every daily file after the last one applied. Applying a file
 * twice is harmless: rows are keyed by document number.
 */
export interface FlDataFile { name: string; size: number; modifiedAt: string }
export interface FlDataSource {
  list(dir: string): Promise<FlDataFile[]>;
  open(file: string): Promise<Readable>;
  close(): Promise<void>;
}

export const FL_QUARTERLY = { dir: "doc/quarterly/cor", file: "cordata.zip" } as const;
export const FL_DAILY_DIR = "doc/cor";
const DAILY = /^(\d{8})c\.txt$/;

export interface ImportCounts { lines: number; imported: number; skipped: number; removed: number }
export interface ImportOptions {
  /** Keep only active entities (FL_NAMES_ACTIVE_ONLY): a smaller table, no warnings about inactive names. */
  activeOnly?: boolean;
  batchSize?: number;
  log?: (msg: string) => void;
}

/** Reads one corporate data file (daily, or one part of the quarterly file) into the index. */
export async function importCorFile(index: FlNameIndex, input: Readable, opts: ImportOptions = {}): Promise<ImportCounts> {
  const size = opts.batchSize ?? 2000;
  const counts: ImportCounts = { lines: 0, imported: 0, skipped: 0, removed: 0 };
  let batch: FlEntity[] = [];
  let drop: string[] = [];
  const flush = async () => {
    if (batch.length) { await index.upsert(batch); counts.imported += batch.length; batch = []; }
    if (drop.length) { await index.remove(drop); counts.removed += drop.length; drop = []; }
  };
  input.setEncoding("latin1"); // ASCII, with the odd stray byte
  // readline doesn't listen for the input's errors; unhandled, one would end the whole process (the worker).
  let failed: Error | null = null;
  const lines = createInterface({ input, crlfDelay: Infinity });
  input.on("error", (e) => { failed ??= e; lines.close(); });
  for await (const line of lines) {
    if (!line.trim()) continue;
    counts.lines++;
    const r = parseCorRecord(line);
    if (!r) { counts.skipped++; continue; }
    if (opts.activeOnly && r.status !== "A") drop.push(r.docNumber);
    else batch.push(r);
    if (batch.length >= size || drop.length >= size) await flush();
  }
  if (failed) throw failed;
  await flush();
  return counts;
}

/** The quarterly cordata.zip, read as it streams: each cordataN.txt inside goes into the index. */
export async function importQuarterlyZip(index: FlNameIndex, zip: Readable, opts: ImportOptions = {}): Promise<ImportCounts & { parts: string[] }> {
  const total = { lines: 0, imported: 0, skipped: 0, removed: 0, parts: [] as string[] };
  const parser = unzipper.Parse({ forceStream: true });
  // pipe() doesn't pass the source's errors on; unhandled, a read error would end the whole process (the worker).
  zip.on("error", (e) => parser.destroy(e));
  const entries = zip.pipe(parser);
  for await (const e of entries as AsyncIterable<unzipper.Entry>) {
    const name = path.basename(e.path);
    if (e.type !== "File" || !/\.txt$/i.test(name)) { e.autodrain(); continue; }
    const c = await importCorFile(index, e as unknown as Readable, opts);
    total.lines += c.lines; total.imported += c.imported; total.skipped += c.skipped; total.removed += c.removed;
    total.parts.push(name);
    opts.log?.(`${name}: ${c.imported} rows${c.skipped ? `, ${c.skipped} rows that didn't line up skipped` : ""}`);
  }
  return total;
}

export interface SyncReport {
  ran: boolean;
  quarterly?: { file: string; generatedAt: string; rows: number; skipped: number };
  daily: { file: string; rows: number; skipped: number }[];
  rows?: number;
  note?: string;
}

const yyyymmdd = (iso: string) => iso.slice(0, 10).replace(/-/g, "");
const dayBefore = (iso: string) => yyyymmdd(new Date(new Date(iso).getTime() - 86_400_000).toISOString());

/**
 * One sync: the quarterly file if the state has a newer one than the index was built from, then the daily
 * files since. Only one process syncs at a time (the index's lock); a second one returns ran: false.
 */
export async function syncFlNames(index: FlNameIndex, source: FlDataSource, opts: ImportOptions & { maxDailyFiles?: number } = {}): Promise<SyncReport> {
  const report: SyncReport = { ran: false, daily: [] };
  const ran = await index.exclusive(async () => {
    report.ran = true;
    let meta = await index.meta();
    const quarterly = (await source.list(FL_QUARTERLY.dir)).find((f) => f.name.toLowerCase() === FL_QUARTERLY.file);
    if (quarterly && (!meta.baselineAt || new Date(quarterly.modifiedAt) > new Date(meta.baselineAt))) {
      opts.log?.(`loading ${FL_QUARTERLY.dir}/${quarterly.name} (${Math.round(quarterly.size / 1e6)} MB, generated ${quarterly.modifiedAt})`);
      const c = await importQuarterlyZip(index, await source.open(`${FL_QUARTERLY.dir}/${quarterly.name}`), opts);
      // The quarterly file holds everything on record when it was generated; daily files from that day on apply after it.
      await index.setMeta({ baselineFile: quarterly.name, baselineAt: quarterly.modifiedAt, dailyThrough: dayBefore(quarterly.modifiedAt) });
      report.quarterly = { file: quarterly.name, generatedAt: quarterly.modifiedAt, rows: c.imported, skipped: c.skipped };
      meta = await index.meta();
    }
    if (!meta.baselineAt) { report.note = `no ${FL_QUARTERLY.file} found in ${FL_QUARTERLY.dir}: the index needs the quarterly file first`; return; }
    const after = meta.dailyThrough ?? dayBefore(meta.baselineAt);
    const daily = (await source.list(FL_DAILY_DIR))
      .map((f) => ({ f, day: DAILY.exec(f.name)?.[1] }))
      .filter((x): x is { f: FlDataFile; day: string } => !!x.day && x.day > after)
      .sort((a, b) => a.day.localeCompare(b.day))
      .slice(0, opts.maxDailyFiles ?? 400);
    for (const { f, day } of daily) {
      const c = await importCorFile(index, await source.open(`${FL_DAILY_DIR}/${f.name}`), opts);
      await index.setMeta({ dailyThrough: day });
      report.daily.push({ file: f.name, rows: c.imported, skipped: c.skipped });
      opts.log?.(`${f.name}: ${c.imported} rows`);
    }
    report.rows = await index.count();
    await index.setMeta({ rows: report.rows, syncedAt: new Date().toISOString() });
  });
  if (!ran) report.note = "another process is syncing Florida's names";
  return report;
}

/**
 * One sync from the state's SFTP server with the deployment's settings (config.flNames). Files are copied to
 * `downloadDir` first, in chunks that survive the server dropping the connection (download.ts), then imported
 * from the copy; the copies are removed after a sync that went through, and kept (to resume) after one that didn't.
 */
export async function syncFromState(
  index: FlNameIndex,
  cfg: { host: string; username: string; password: string | null; activeOnly: boolean; downloadDir: string },
  log?: (msg: string) => void,
  download: DownloadOptions & { connect?: FlSftpConnect; port?: number } = {},
): Promise<SyncReport> {
  if (!cfg.password) throw new Error("FL_DATA_SFTP_PASSWORD is not set (the public password on dos.fl.gov's Daily Data page)");
  const connect = download.connect ?? flSftpConnector({ host: cfg.host, port: download.port, username: cfg.username, password: cfg.password });
  const source = stagedSftpSource(connect, cfg.downloadDir, { log, ...download });
  const report = await syncFlNames(index, source, { activeOnly: cfg.activeOnly, log });
  if (report.ran) await source.clear();
  return report;
}

/** A local copy of the state's folders (doc/quarterly/cor, doc/cor), e.g. files downloaded by hand. */
export function localSource(root: string): FlDataSource {
  return {
    async list(dir) {
      const names = await readdir(path.join(root, dir)).catch(() => [] as string[]);
      const out: FlDataFile[] = [];
      for (const name of names) {
        const s = await stat(path.join(root, dir, name));
        if (s.isFile()) out.push({ name, size: s.size, modifiedAt: s.mtime.toISOString() });
      }
      return out;
    },
    async open(file) { return createReadStream(path.join(root, file)); },
    async close() {},
  };
}
