import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { crc32, deflateRawSync } from "node:zlib";
import { FL_RECORD_LENGTH, flNameKey, parseCorRecord } from "../src/fl-names/records.js";
import { MemoryFlNameIndex } from "../src/fl-names/index.js";
import { checkFlName, flNameChecker } from "../src/fl-names/check.js";
import { importCorFile, importQuarterlyZip, localSource, syncFlNames } from "../src/fl-names/sync.js";
import { buildServer } from "../src/api/server.js";
import { FsArtifactStore } from "../src/artifacts/store.js";
import { seededStore, wire } from "./helpers.js";
import { StaticNameGenerator } from "../src/name-resolution/generator.js";
import { suggestAvailableNames } from "../src/name-resolution/suggest.js";

/**
 * Florida's name check from the state's bulk data (dos.sunbiz.org/data-definitions/cor.html): 1440-character
 * records, number at 1, name at 13, status at 205, filing type at 206, file date (MMDDYYYY) at 473. Test data only.
 */
function cor(doc: string, name: string, status = "A", type = "FLAL", fileDate = "11242026"): string {
  const line = doc.padEnd(12) + name.padEnd(192) + status + type.padEnd(15) + "".padEnd(252) + fileDate;
  return line.padEnd(FL_RECORD_LENGTH);
}
const file = (...lines: string[]) => Readable.from([lines.join("\n") + "\n"]);

/** A zip the way the state ships cordata.zip: one text file per part; stored and deflated entries. */
function zip(files: { name: string; data: string; deflate?: boolean }[]): Buffer {
  const parts: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const f of files) {
    const raw = Buffer.from(f.data, "latin1"); const body = f.deflate ? deflateRawSync(raw) : raw;
    const name = Buffer.from(f.name); const crc = crc32(raw) >>> 0; const method = f.deflate ? 8 : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

describe("the state's corporate data records", () => {
  it("reads the number, name, status, type and file date; refuses rows that don't line up", () => {
    expect(parseCorRecord(cor("L26000585740", "CREEK 404 LLC"))).toEqual({ docNumber: "L26000585740", name: "CREEK 404 LLC", key: "CREEK404", status: "A", filingType: "FLAL", fileDate: "2026-11-24" });
    expect(parseCorRecord(cor("P26000054850", "ANDREWS PLAZA II, INC", "I", "DOMP", "01012027"))).toMatchObject({ status: "I", filingType: "DOMP", fileDate: "2027-01-01" });
    expect(parseCorRecord(cor("L1", "SHORT NUMBER LLC"))).toBeNull(); // a document number is 6 or 12 characters
    expect(parseCorRecord(`X${cor("L26000585740", "SHIFTED BY ONE LLC")}`.slice(0, FL_RECORD_LENGTH + 1))).toBeNull();
    expect(parseCorRecord(cor("L26000585740", "SHORT ROW LLC").slice(0, 900))).toBeNull();
    expect(parseCorRecord(cor("L26000585740", "BAD STATUS LLC", "X"))).toBeNull();
    expect(parseCorRecord(cor("L26000585740", "NO DATE LLC", "A", "FLAL", "        "))?.fileDate).toBeUndefined();
  });
});

describe("names as Florida compares them (s.605.0112(1)(b))", () => {
  const same = (a: string, b: string) => expect(flNameKey(a)).toBe(flNameKey(b));
  const differ = (a: string, b: string) => expect(flNameKey(a)).not.toBe(flNameKey(b));
  it("a suffix, an article, and/&, singular/plural/possessive and punctuation don't distinguish", () => {
    same("Tallahassee Sport, Inc.", "Tallahassee Sports, LLC"); // the Division's own FAQ example
    same("Tallahassee Sport, Inc.", "Tallahassee's Sports, LP");
    same("Creek 404 LLC", "CREEK 404, L.L.C.");
    same("Creek 404 LLC", "The Creek 404 Limited Liability Company");
    same("Smith and Jones Consulting P.A.", "Smith & Jones Consulting, Inc.");
    same("Houses of Miami LLC", "House of Miami Corp");
    same("Boxes & More LLC", "Box and More Co.");
    same("Sun Shine LLC", "SUNSHINE INC");
  });
  it("other differences do", () => {
    differ("Creek 404 LLC", "Creek 405 LLC");
    differ("Blue Harbor Ventures LLC", "Blue Harbour Ventures LLC");
    differ("A & B Group LLC", "B Group LLC"); // the "A" here is an initial, not an article
    expect(flNameKey("Company LLC")).toBe("COMPANY"); // a name that is all suffix keeps its last word
  });
});

describe("loading the index", () => {
  it("imports a daily file; keeps the last row per number; skips rows that don't line up", async () => {
    const index = new MemoryFlNameIndex();
    const c = await importCorFile(index, file(cor("L26000000001", "ALPHA LLC"), "garbage", cor("L26000000002", "BETA LLC", "I"), cor("L26000000001", "ALPHA RENAMED LLC")), { batchSize: 2 });
    expect(c).toEqual({ lines: 4, imported: 3, skipped: 1, removed: 0 });
    expect(await index.count()).toBe(2);
    expect(await index.byKey(flNameKey("Alpha LLC"))).toEqual([]);
    expect((await index.byKey(flNameKey("Alpha Renamed LLC")))[0]!.docNumber).toBe("L26000000001");
  });
  it("activeOnly keeps active entities and drops ones that went inactive", async () => {
    const index = new MemoryFlNameIndex();
    await importCorFile(index, file(cor("L26000000001", "ALPHA LLC")));
    await importCorFile(index, file(cor("L26000000001", "ALPHA LLC", "I"), cor("L26000000003", "GAMMA LLC", "I")), { activeOnly: true });
    expect(await index.count()).toBe(0);
  });
  it("reads the quarterly zip's parts as it streams (stored and deflated)", async () => {
    const index = new MemoryFlNameIndex();
    const z = zip([
      { name: "cordata0.txt", data: [cor("L00000000010", "ZERO LLC"), cor("P00000000020", "ZERO TWO INC", "I", "DOMP")].join("\n") + "\n" },
      { name: "cordata1.txt", data: cor("L00000000011", "ONE LLC") + "\n", deflate: true },
      { name: "README.pdf", data: "not data" },
    ]);
    const c = await importQuarterlyZip(index, Readable.from([z]));
    expect(c.parts).toEqual(["cordata0.txt", "cordata1.txt"]);
    expect(c.imported).toBe(3);
    expect(await index.count()).toBe(3);
  });
});

describe("keeping it current (a local copy of the state's folders)", () => {
  function stateFolders() {
    const root = mkdtempSync(path.join(tmpdir(), "fl-data-"));
    mkdirSync(path.join(root, "doc/quarterly/cor"), { recursive: true });
    mkdirSync(path.join(root, "doc/cor"), { recursive: true });
    const put = (rel: string, body: Buffer | string, when: string) => { writeFileSync(path.join(root, rel), body); const t = new Date(when); utimesSync(path.join(root, rel), t, t); };
    return { root, put };
  }
  it("loads the quarterly file, then the daily files from its day on, once each", async () => {
    const { root, put } = stateFolders();
    put("doc/quarterly/cor/cordata.zip", zip([{ name: "cordata0.txt", data: cor("L26000000100", "OLD HARBOR LLC") + "\n" }]), "2026-10-05T06:00:00Z");
    put("doc/cor/20261003c.txt", cor("L26000000099", "BEFORE THE BASELINE LLC") + "\n", "2026-10-03T06:00:00Z");
    put("doc/cor/20261005c.txt", cor("L26000000101", "SAME DAY LLC") + "\n", "2026-10-05T07:00:00Z");
    put("doc/cor/20261124c.txt", cor("L26000585740", "CREEK 404 LLC") + "\n", "2026-11-24T06:00:00Z");
    put("doc/cor/20261124ce.txt", "events are another layout", "2026-11-24T06:00:00Z");
    const index = new MemoryFlNameIndex();
    const first = await syncFlNames(index, localSource(root));
    expect(first.quarterly).toMatchObject({ file: "cordata.zip", rows: 1 });
    expect(first.daily.map((d) => d.file)).toEqual(["20261005c.txt", "20261124c.txt"]);
    expect(await index.meta()).toMatchObject({ baselineFile: "cordata.zip", dailyThrough: "20261124", rows: 3 });
    expect(await index.byKey(flNameKey("Before the Baseline LLC"))).toEqual([]);
    const again = await syncFlNames(index, localSource(root));
    expect(again.quarterly).toBeUndefined();
    expect(again.daily).toEqual([]);
    // January's quarterly file replaces the baseline; only daily files after it apply.
    put("doc/quarterly/cor/cordata.zip", zip([{ name: "cordata0.txt", data: cor("L26000000100", "OLD HARBOR LLC", "I") + "\n" }]), "2027-01-04T06:00:00Z");
    const jan = await syncFlNames(index, localSource(root));
    expect(jan.quarterly?.generatedAt).toBe("2027-01-04T06:00:00.000Z");
    expect((await index.byKey(flNameKey("Old Harbor LLC")))[0]!.status).toBe("I");
  });
  it("without a quarterly file there is no index, and one sync runs at a time", async () => {
    const { root } = stateFolders();
    const index = new MemoryFlNameIndex();
    expect((await syncFlNames(index, localSource(root))).note).toContain("needs the quarterly file first");
    const [a, b] = await Promise.all([syncFlNames(index, localSource(root)), syncFlNames(index, localSource(root))]);
    expect([a.ran, b.ran].sort()).toEqual([false, true]);
  });
});

describe("checking a name", () => {
  async function loaded() {
    const index = new MemoryFlNameIndex();
    await importCorFile(index, file(cor("L26000585740", "CREEK 404 LLC"), cor("L19000000001", "OLD MILL GROUP, LLC", "I")));
    await index.setMeta({ baselineAt: "2026-10-05T06:00:00Z", dailyThrough: "20261124" });
    return index;
  }
  const now = new Date("2026-11-30T12:00:00Z");
  it("taken, free, or free of active entities with an inactive one noted", async () => {
    const index = await loaded();
    expect(await checkFlName(index, "Creek 404, L.L.C.", now)).toMatchObject({ checked: true, available: false, detail: "taken on Florida's records: CREEK 404 LLC (L26000585740), as of 2026-11-24" });
    expect(await checkFlName(index, "Creek 405 LLC", now)).toMatchObject({ checked: true, available: true, detail: "no entity on Florida's records with a name Florida treats as the same, as of 2026-11-24" });
    const mill = await checkFlName(index, "The Old Mill Groups LLC", now);
    expect(mill).toMatchObject({ checked: true, available: true });
    if (mill.checked) expect(mill.detail).toContain("an inactive one had a name Florida treats as the same: OLD MILL GROUP, LLC (L19000000001)");
  });
  it("says when the index is old or not loaded", async () => {
    const index = await loaded();
    const late = await checkFlName(index, "Creek 405 LLC", new Date("2027-01-15T00:00:00Z"));
    if (late.checked) expect(late.detail).toContain("it should be refreshed");
    expect(await checkFlName(new MemoryFlNameIndex(), "Creek 405 LLC")).toMatchObject({ checked: false });
    await expect(flNameChecker(new MemoryFlNameIndex()).check("Creek 405 LLC")).rejects.toThrow(/hasn't been loaded/);
  });
  it("GET /v1/name-availability answers from the checker", async () => {
    const store = await seededStore();
    const w = wire(store);
    const app = buildServer({ service: w.service, approvals: w.approvals, store, artifacts: new FsArtifactStore("var/test-artifacts"), publicBaseUrl: "http://api.test", apiKeys: { k1: "keystone" }, nameCheckers: { FL: flNameChecker(await loaded()) } });
    await app.ready();
    const get = (q: string, key = "k1") => app.inject({ method: "GET", url: `/v1/name-availability?${q}`, headers: { "x-api-key": key } });
    expect((await get("state=FL&name=Creek%20404%20LLC")).json()).toMatchObject({ checked: true, available: false });
    expect((await get("state=fl&name=Creek%20405%20LLC")).json()).toMatchObject({ state: "FL", checked: true, available: true });
    expect((await get("state=FL&name=Old%20Mill%20Groups%20LLC")).json()).toMatchObject({ checked: true, available: true, caution: true });
    expect((await get("state=FL&name=Creek%20405%20LLC")).json().caution).toBeUndefined();
    expect((await get("state=NJ&name=Creek%20404%20LLC")).json()).toMatchObject({ checked: false, reason: "no name check for NJ yet" });
    expect((await get("state=FL")).statusCode).toBe(422);
    expect((await get("state=FL&name=x", "nope")).statusCode).toBe(401);
    await app.close();
  });
});

describe("suggesting free alternatives", () => {
  async function index() {
    const i = new MemoryFlNameIndex();
    // The static generator's first ideas for "Creek 404" with a bakery purpose: some are taken.
    await importCorFile(i, file(cor("L26000585740", "CREEK 404 LLC"), cor("L26000585741", "CREEK 404 BAKERY, LLC"), cor("L18000000009", "CREEK 404 GROUP LLC", "I")));
    await i.setMeta({ baselineAt: "2026-10-05T06:00:00Z", dailyThrough: "20261124" });
    return i;
  }
  it("returns a few names Florida's records show free, skipping taken ones and ones an inactive entity had", async () => {
    const r = await suggestAvailableNames({ generator: new StaticNameGenerator(), checker: flNameChecker(await index()), state: "FL", baseName: "Creek 404", designator: "LLC", purpose: "a bakery and catering" });
    expect(r.checked).toBe(true);
    if (!r.checked) return;
    expect(r.suggestions).toHaveLength(3);
    const names = r.suggestions.map((s) => s.name);
    expect(names).not.toContain("Creek 404 Bakery LLC");
    expect(names).not.toContain("Creek 404 Group LLC");
    expect(names[0]).toBe("Creek 404 Catering LLC"); // a purpose word first
    expect(r.suggestions[0]).toMatchObject({ baseName: "Creek 404 Catering", detail: expect.stringContaining("no entity on Florida's records") });
  });
  it("says so when there's no check for the state, or the index isn't loaded", async () => {
    expect(await suggestAvailableNames({ generator: new StaticNameGenerator(), state: "NJ", baseName: "Creek 404", designator: "LLC" })).toEqual({ checked: false, reason: "no name check for NJ yet" });
    const r = await suggestAvailableNames({ generator: new StaticNameGenerator(), checker: flNameChecker(new MemoryFlNameIndex()), state: "FL", baseName: "Creek 404", designator: "LLC" });
    expect(r).toMatchObject({ checked: false, reason: expect.stringContaining("hasn't been loaded") });
  });
  it("POST /v1/name-suggestions answers, keeps answers, and limits callers", async () => {
    const store = await seededStore();
    const w = wire(store);
    const app = buildServer({ service: w.service, approvals: w.approvals, store, artifacts: new FsArtifactStore("var/test-artifacts"), publicBaseUrl: "http://api.test", apiKeys: { k1: "keystone" }, nameCheckers: { FL: flNameChecker(await index()) }, nameGenerator: new StaticNameGenerator() });
    await app.ready();
    const post = (body: object) => app.inject({ method: "POST", url: "/v1/name-suggestions", headers: { "x-api-key": "k1" }, payload: body });
    const r = await post({ state: "fl", baseName: "Creek 404", designator: "LLC", purpose: "a bakery and catering" });
    expect(r.json()).toMatchObject({ state: "FL", checked: true, suggestions: [{ name: "Creek 404 Catering LLC" }, {}, {}] });
    expect((await post({ state: "NJ", baseName: "Creek 404" })).json()).toMatchObject({ checked: false });
    expect((await post({ state: "FL" })).statusCode).toBe(422);
    // 20 a minute per account; a kept answer doesn't count.
    for (let n = 0; n < 19; n++) await post({ state: "FL", baseName: `Creek ${500 + n}`, designator: "LLC" });
    expect((await post({ state: "FL", baseName: "Creek 999", designator: "LLC" })).statusCode).toBe(429);
    expect((await post({ state: "fl", baseName: "Creek 404", designator: "LLC", purpose: "a bakery and catering" })).statusCode).toBe(200);
    await app.close();
  });
});
