import type pg from "pg";
import type { FlEntity } from "./records.js";

/**
 * Florida's entity names, loaded from the state's bulk data (records.ts, sync.ts), looked up by name key.
 * One row per document number: a later file replaces an earlier one's row.
 */
export interface FlIndexMeta {
  /** The quarterly file the index was built from, and when the state generated it (ISO). */
  baselineFile?: string;
  baselineAt?: string;
  /** The last daily file applied (yyyymmdd). */
  dailyThrough?: string;
  /** Rows after the last sync, and when it ended. */
  rows?: number;
  syncedAt?: string;
}

export interface FlNameIndex {
  upsert(rows: FlEntity[]): Promise<void>;
  /** Drops rows (an entity no longer kept, with FL_NAMES_ACTIVE_ONLY). */
  remove(docNumbers: string[]): Promise<void>;
  byKey(key: string): Promise<FlEntity[]>;
  count(): Promise<number>;
  meta(): Promise<FlIndexMeta>;
  setMeta(patch: Partial<FlIndexMeta>): Promise<void>;
  /** Runs `fn` unless another process is syncing; false when it was busy. */
  exclusive(fn: () => Promise<void>): Promise<boolean>;
}

/** For tests and a database-less development engine. */
export class MemoryFlNameIndex implements FlNameIndex {
  private rows = new Map<string, FlEntity>();
  private keys = new Map<string, Set<string>>();
  private m: FlIndexMeta = {};
  private busy = false;
  async upsert(rows: FlEntity[]) {
    for (const r of rows) {
      const old = this.rows.get(r.docNumber);
      if (old) this.keys.get(old.key)?.delete(r.docNumber);
      this.rows.set(r.docNumber, r);
      if (!this.keys.has(r.key)) this.keys.set(r.key, new Set());
      this.keys.get(r.key)!.add(r.docNumber);
    }
  }
  async remove(docNumbers: string[]) {
    for (const d of docNumbers) {
      const old = this.rows.get(d);
      if (old) { this.keys.get(old.key)?.delete(d); this.rows.delete(d); }
    }
  }
  async byKey(key: string) { return [...(this.keys.get(key) ?? [])].map((d) => this.rows.get(d)!); }
  async count() { return this.rows.size; }
  async meta() { return { ...this.m }; }
  async setMeta(patch: Partial<FlIndexMeta>) { this.m = { ...this.m, ...patch }; }
  async exclusive(fn: () => Promise<void>) {
    if (this.busy) return false;
    this.busy = true;
    try { await fn(); return true; } finally { this.busy = false; }
  }
}

/** Tables fl_entity_names and fl_name_index_meta (db/schema.sql). */
export class PostgresFlNameIndex implements FlNameIndex {
  /** pg_try_advisory_lock key for a sync: any constant the rest of the schema doesn't use. */
  private static readonly LOCK = 7_301_2026;
  constructor(private readonly pool: pg.Pool) {}

  async upsert(rows: FlEntity[]) {
    if (!rows.length) return;
    // A file can repeat a document number; one statement may not update the same row twice.
    const last = new Map(rows.map((r) => [r.docNumber, r]));
    const u = [...last.values()];
    await this.pool.query(
      `insert into fl_entity_names (doc_number, name, name_key, status, filing_type, file_date, updated_at)
       select d, n, k, s, t, f, now() from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::date[]) as u(d, n, k, s, t, f)
       on conflict (doc_number) do update set name = excluded.name, name_key = excluded.name_key, status = excluded.status,
         filing_type = excluded.filing_type, file_date = excluded.file_date, updated_at = now()`,
      [u.map((r) => r.docNumber), u.map((r) => r.name), u.map((r) => r.key), u.map((r) => r.status), u.map((r) => r.filingType), u.map((r) => r.fileDate ?? null)],
    );
  }
  async remove(docNumbers: string[]) {
    if (docNumbers.length) await this.pool.query("delete from fl_entity_names where doc_number = any($1::text[])", [docNumbers]);
  }
  async byKey(key: string): Promise<FlEntity[]> {
    const r = await this.pool.query("select doc_number, name, name_key, status, filing_type, to_char(file_date, 'YYYY-MM-DD') as file_date from fl_entity_names where name_key = $1 order by status, doc_number limit 50", [key]);
    return r.rows.map((x) => ({ docNumber: x.doc_number, name: x.name, key: x.name_key, status: x.status, filingType: x.filing_type, ...(x.file_date ? { fileDate: x.file_date } : {}) }));
  }
  async count() { return Number((await this.pool.query("select count(*)::bigint as n from fl_entity_names")).rows[0].n); }
  async meta(): Promise<FlIndexMeta> {
    const r = await this.pool.query("select doc from fl_name_index_meta where id = 'fl'");
    return (r.rows[0]?.doc as FlIndexMeta | undefined) ?? {};
  }
  async setMeta(patch: Partial<FlIndexMeta>) {
    await this.pool.query(
      `insert into fl_name_index_meta (id, doc) values ('fl', $1::jsonb)
       on conflict (id) do update set doc = fl_name_index_meta.doc || excluded.doc`,
      [JSON.stringify(patch)],
    );
  }
  async exclusive(fn: () => Promise<void>) {
    const client = await this.pool.connect();
    try {
      const got = (await client.query("select pg_try_advisory_lock($1) as ok", [PostgresFlNameIndex.LOCK])).rows[0].ok as boolean;
      if (!got) return false;
      try { await fn(); return true; } finally { await client.query("select pg_advisory_unlock($1)", [PostgresFlNameIndex.LOCK]); }
    } finally {
      client.release();
    }
  }
}
