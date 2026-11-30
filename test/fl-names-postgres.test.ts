import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { PostgresStore } from "../src/store/postgres.js";
import { PostgresFlNameIndex } from "../src/fl-names/index.js";
import { checkFlName } from "../src/fl-names/check.js";
import { flNameKey, type FlEntity } from "../src/fl-names/records.js";

/** Florida's name index in the engine's own Postgres (db/schema.sql), as production keeps it. */
const PORT = 55000 + Math.floor(Math.random() * 1000);
const dir = mkdtempSync(path.join(tmpdir(), "ke-flnames-"));
chmodSync(dir, 0o777);
const pgServer = new EmbeddedPostgres({
  databaseDir: path.join(dir, "data"), port: PORT, user: "filing", password: "filing",
  persistent: false, createPostgresUser: process.getuid?.() === 0, onLog: () => {}, onError: () => {},
});
let store: PostgresStore;
let index: PostgresFlNameIndex;

beforeAll(async () => {
  await pgServer.initialise();
  await pgServer.start();
  await pgServer.createDatabase("filing");
  store = await PostgresStore.connect(`postgres://filing:filing@127.0.0.1:${PORT}/filing`);
  index = new PostgresFlNameIndex(store.connectionPool);
}, 120_000);
afterAll(async () => { await store?.close(); await pgServer.stop(); });

const row = (docNumber: string, name: string, status: "A" | "I" = "A", fileDate?: string): FlEntity =>
  ({ docNumber, name, key: flNameKey(name), status, filingType: "FLAL", ...(fileDate ? { fileDate } : {}) });

describe("Florida's name index in Postgres", () => {
  it("upserts by document number (the last row of a batch wins), finds by key, counts and removes", async () => {
    await index.upsert([row("L26000000001", "ALPHA LLC", "A", "2026-11-24"), row("L26000000002", "BETA LLC", "I"), row("L26000000001", "ALPHA, L.L.C.", "A", "2026-11-24")]);
    expect(await index.count()).toBe(2);
    expect(await index.byKey(flNameKey("Alpha Limited Liability Company"))).toEqual([{ docNumber: "L26000000001", name: "ALPHA, L.L.C.", key: "ALPHA", status: "A", filingType: "FLAL", fileDate: "2026-11-24" }]);
    await index.upsert([row("L26000000002", "BETA RENAMED LLC")]);
    expect(await index.byKey(flNameKey("Beta LLC"))).toEqual([]);
    await index.remove(["L26000000002"]);
    expect(await index.count()).toBe(1);
  });
  it("merges its notes, and a name check reads them", async () => {
    await index.setMeta({ baselineFile: "cordata.zip", baselineAt: "2026-10-05T06:00:00Z" });
    await index.setMeta({ dailyThrough: "20261124" });
    expect(await index.meta()).toEqual({ baselineFile: "cordata.zip", baselineAt: "2026-10-05T06:00:00Z", dailyThrough: "20261124" });
    expect(await checkFlName(index, "The Alpha LLC", new Date("2026-11-25T00:00:00Z"))).toMatchObject({ checked: true, available: false });
  });
  it("lets one process sync at a time", async () => {
    let release!: () => void;
    const holding = index.exclusive(() => new Promise<void>((r) => { release = r; }));
    await new Promise((r) => setTimeout(r, 100));
    expect(await index.exclusive(async () => {})).toBe(false);
    release();
    expect(await holding).toBe(true);
    expect(await index.exclusive(async () => {})).toBe(true);
  });
});
