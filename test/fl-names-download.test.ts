import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { downloadFile } from "../src/fl-names/download.js";
import { flSftpConnector, type FlSftpConnect } from "../src/fl-names/sftp.js";
import { MemoryFlNameIndex } from "../src/fl-names/index.js";
import { checkFlName } from "../src/fl-names/check.js";
import { syncFromState } from "../src/fl-names/sync.js";
import { cor, zip } from "./fl-data.js";
import { startSftpServer, type Behaviour, type TestSftpServer } from "./sftp-server.js";

/**
 * Copying the state's files when its SFTP server drops the connection partway (both first production syncs lost
 * it half a second into the 1.8 GB cordata.zip). A real SFTP server on 127.0.0.1 misbehaves on purpose.
 */
const servers: TestSftpServer[] = [];
afterEach(async () => { while (servers.length) await servers.pop()!.close(); });

const ZIP = "doc/quarterly/cor/cordata.zip";
const MODIFIED = "2026-10-07T15:45:22.000Z";
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const noWait = { sleep: async () => undefined };

async function serve(data: Buffer, behaviour?: (n: number) => Behaviour) {
  const s = await startSftpServer({ [ZIP]: { data, mtime: new Date(MODIFIED) } }, behaviour);
  servers.push(s);
  return s;
}
const connector = (s: TestSftpServer, extra: { blockSize?: number; inFlight?: number } = {}) =>
  flSftpConnector({ host: "127.0.0.1", port: s.port, username: s.username, password: s.password, ...extra });
const listed = (data: Buffer) => ({ name: "cordata.zip", size: data.length, modifiedAt: MODIFIED });
const workDir = () => mkdtempSync(path.join(tmpdir(), "fl-download-"));

describe("copying a file from the state's server", () => {
  it("copies it whole although the server drops the connection every 200 KB", async () => {
    const data = randomBytes(3_000_000);
    const s = await serve(data, () => ({ dropAfterBytes: 200_000 }));
    const dest = path.join(workDir(), "cordata.zip");
    const logs: string[] = [];
    const r = await downloadFile(connector(s), ZIP, listed(data), dest, { chunkSize: 1_000_000, ...noWait, log: (m) => logs.push(m) });
    expect(sha(readFileSync(dest))).toBe(sha(data));
    expect(r.drops).toBeGreaterThanOrEqual(10);
    expect(r.connections).toBe(r.drops + 1);
    expect(logs.some((l) => /connection lost at/.test(l))).toBe(true);
    expect(existsSync(`${dest}.part`)).toBe(false);
  });

  it("asks again for the rest when the server answers a read short", async () => {
    const data = randomBytes(700_000);
    const s = await serve(data, () => ({ maxRead: 10_000 }));
    const dest = path.join(workDir(), "cordata.zip");
    const r = await downloadFile(connector(s), ZIP, listed(data), dest, { chunkSize: 256 * 1024, ...noWait });
    expect(sha(readFileSync(dest))).toBe(sha(data));
    expect(r.drops).toBe(0);
  });

  it("gives up after tries that bring nothing, keeps what it has, and the next run resumes from there", async () => {
    const data = randomBytes(2_000_000);
    // The first connection brings 600 KB, then every open is dropped.
    const s = await serve(data, (n) => (n === 1 ? { dropAfterBytes: 600_000 } : { dropOnOpen: true }));
    const dir = workDir();
    const dest = path.join(dir, "cordata.zip");
    await expect(downloadFile(connector(s), ZIP, listed(data), dest, { chunkSize: 1_000_000, attempts: 3, ...noWait }))
      .rejects.toThrow(/gave up copying doc\/quarterly\/cor\/cordata\.zip at 0\.\d MB of 2\.0 MB after 3 tries .*next run resumes it/);
    const kept = statSync(`${dest}.part`).size;
    expect(kept).toBeGreaterThan(400_000);
    expect(kept).toBeLessThanOrEqual(600_000);
    expect(readFileSync(`${dest}.part`).equals(data.subarray(0, kept))).toBe(true);

    const good = await serve(data);
    const r = await downloadFile(connector(good), ZIP, listed(data), dest, { chunkSize: 1_000_000, ...noWait });
    expect(r.resumedFrom).toBe(kept);
    expect(sha(readFileSync(dest))).toBe(sha(data));
  });

  it("starts over when the state's file changed since the copy began, and reuses a finished copy", async () => {
    const data = randomBytes(500_000);
    const s = await serve(data);
    const dest = path.join(workDir(), "cordata.zip");
    const first = await downloadFile(connector(s), ZIP, listed(data), dest, noWait);
    expect(first.reused).toBe(false);
    const again = await downloadFile(connector(s), ZIP, listed(data), dest, noWait);
    expect(again).toMatchObject({ reused: true, connections: 0 });

    const newer = randomBytes(400_000);
    const s2 = await serve(newer);
    const r = await downloadFile(connector(s2), ZIP, { name: "cordata.zip", size: newer.length, modifiedAt: "2027-01-07T15:00:00.000Z" }, dest, noWait);
    expect(r).toMatchObject({ reused: false, resumedFrom: 0 });
    expect(sha(readFileSync(dest))).toBe(sha(newer));
  });

  it("abandons a read that goes quiet and carries on over a new connection", async () => {
    const data = randomBytes(800_000);
    const s = await serve(data, (n) => (n === 1 ? { stallAfterBytes: 300_000 } : {}));
    const dest = path.join(workDir(), "cordata.zip");
    const r = await downloadFile(connector(s), ZIP, listed(data), dest, { stallMs: 300, ...noWait });
    expect(sha(readFileSync(dest))).toBe(sha(data));
    expect(r.drops).toBe(1);
  });

  it("refuses to start when the disk can't hold the file", async () => {
    const data = randomBytes(10_000);
    const s = await serve(data);
    await expect(downloadFile(connector(s), ZIP, listed(data), path.join(workDir(), "cordata.zip"), { reserveBytes: 1e18, ...noWait }))
      .rejects.toThrow(/not enough disk .* set FL_NAMES_DOWNLOAD_DIR/);
  });
});

describe("a sync from the state's server", () => {
  const quarterly = zip([
    { name: "cordata0.txt", data: [cor("L26000585740", "CREEK 404 LLC"), cor("L19000000001", "OLD MILL GROUP, LLC", "I")].join("\n") + "\n", deflate: true },
    { name: "cordata1.txt", data: cor("P12000000001", "HARBOR LIGHT VENTURES, INC.") + "\n" },
  ]);
  const daily = cor("L26000600001", "BLUE HARBOR CONSULTING LLC", "A", "FLAL", "11252026") + "\n";
  const tree = {
    [ZIP]: { data: quarterly, mtime: new Date(MODIFIED) },
    "doc/cor/20261125c.txt": { data: Buffer.from(daily, "latin1"), mtime: new Date("2026-11-25T23:00:00Z") },
  };
  const cfg = (dir: string, s: TestSftpServer) => ({ host: "127.0.0.1", username: s.username, password: s.password, activeOnly: false, downloadDir: dir });

  it("loads the index from copies made over a connection that keeps dropping, then removes the copies", async () => {
    const s = await startSftpServer(tree, () => ({ dropAfterBytes: 700 }));
    servers.push(s);
    const index = new MemoryFlNameIndex();
    const dir = workDir();
    const logs: string[] = [];
    const r = await syncFromState(index, cfg(dir, s), (m) => logs.push(m), { connect: connector(s, { blockSize: 256, inFlight: 2 }), chunkSize: 1024, ...noWait });
    expect(r).toMatchObject({ ran: true, quarterly: { file: "cordata.zip", rows: 3 }, daily: [{ file: "20261125c.txt", rows: 1 }], rows: 4 });
    expect(await checkFlName(index, "Creek 404, L.L.C.")).toMatchObject({ checked: true, available: false });
    expect(await checkFlName(index, "Blue Harbor Consulting LLC")).toMatchObject({ checked: true, available: false });
    expect(logs.filter((l) => /connection lost/.test(l)).length).toBeGreaterThan(2);
    expect(readdirSync(dir, { recursive: true }).filter((f) => statSync(path.join(dir, String(f))).isFile())).toEqual([]);
  });

  it("retries a listing whose connection drops instead of taking it for an empty folder", async () => {
    const s = await startSftpServer(tree, (n) => (n <= 2 ? { dropOnList: true } : {}));
    servers.push(s);
    const index = new MemoryFlNameIndex();
    const r = await syncFromState(index, cfg(workDir(), s), undefined, { connect: connector(s), ...noWait });
    expect(r.rows).toBe(4);
  });

  it("fails with the reason, without taking the process down, when the server never lets a copy through", async () => {
    const s = await startSftpServer(tree, (n) => (n === 1 ? {} : { dropOnOpen: true }));
    servers.push(s);
    const index = new MemoryFlNameIndex();
    await expect(syncFromState(index, cfg(workDir(), s), undefined, { connect: connector(s), attempts: 2, ...noWait }))
      .rejects.toThrow(/gave up copying doc\/quarterly\/cor\/cordata\.zip/);
    expect(await index.count()).toBe(0);
  });

  it("names the missing password", async () => {
    await expect(syncFromState(new MemoryFlNameIndex(), { host: "x", username: "Public", password: null, activeOnly: false, downloadDir: workDir() }))
      .rejects.toThrow(/FL_DATA_SFTP_PASSWORD is not set/);
  });
});

// The connector type is what the worker uses; a stub shows a connection error counts as a try.
it("counts a failed connection as a try", async () => {
  let calls = 0;
  const connect: FlSftpConnect = async () => { calls++; throw new Error("connect ECONNREFUSED"); };
  await expect(downloadFile(connect, ZIP, { name: "cordata.zip", size: 10, modifiedAt: MODIFIED }, path.join(workDir(), "c.zip"), { attempts: 4, ...noWait }))
    .rejects.toThrow(/after 4 tries .*ECONNREFUSED/);
  expect(calls).toBe(4);
});

it("a read error on a file being imported is an ordinary failure, not an unhandled one", async () => {
  const { importCorFile, importQuarterlyZip } = await import("../src/fl-names/sync.js");
  const { Readable } = await import("node:stream");
  const broken = () => new Readable({ read() { this.destroy(new Error("EIO: i/o error, read")); } });
  await expect(importCorFile(new MemoryFlNameIndex(), broken())).rejects.toThrow(/EIO/);
  await expect(importQuarterlyZip(new MemoryFlNameIndex(), broken())).rejects.toThrow(/EIO/);
});
