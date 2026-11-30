import type { NameAvailabilityChecker } from "../name-resolution/checker.js";
import type { FlNameIndex } from "./index.js";
import { flNameKey, type FlEntity } from "./records.js";

export type FlNameCheck =
  | { checked: false; reason: string }
  | {
    checked: true;
    available: boolean;
    key: string;
    /** Active entities whose names Florida treats as the same: the name is taken. */
    conflicts: FlEntity[];
    /** Inactive ones: the examiner may still treat the name as taken. */
    inactive: FlEntity[];
    /** The newest data the index holds (yyyy-mm-dd). */
    asOf?: string;
    detail: string;
  };

const STALE_DAYS = 7;
const ymd = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

/**
 * Whether a name is free on Florida's records, from the index of the state's bulk data. A name is taken when an
 * active entity has a name that differs only in the ways the statute disregards (records.ts flNameKey). The
 * index runs a day or so behind the state; the examiner still has the last word.
 */
export async function checkFlName(index: FlNameIndex, name: string, now = new Date()): Promise<FlNameCheck> {
  const meta = await index.meta();
  if (!meta.baselineAt) return { checked: false, reason: "Florida's name index hasn't been loaded (npm run fl-names -- sync)" };
  const key = flNameKey(name);
  if (!key) return { checked: false, reason: `"${name}" has nothing left to compare once its ending and punctuation are set aside` };
  const rows = await index.byKey(key);
  const conflicts = rows.filter((r) => r.status === "A");
  const inactive = rows.filter((r) => r.status === "I");
  const asOf = meta.dailyThrough ? ymd(meta.dailyThrough) : meta.baselineAt.slice(0, 10);
  const stale = (now.getTime() - new Date(`${asOf}T00:00:00Z`).getTime()) / 86_400_000 > STALE_DAYS ? ` (the index is from ${asOf}; it should be refreshed)` : "";
  const one = (r: FlEntity) => `${r.name} (${r.docNumber})`;
  const detail = conflicts.length
    ? `taken on Florida's records: ${conflicts.slice(0, 3).map(one).join("; ")}${conflicts.length > 3 ? ` and ${conflicts.length - 3} more` : ""}, as of ${asOf}${stale}`
    : inactive.length
      ? `free of active entities as of ${asOf}, but an inactive one had a name Florida treats as the same: ${inactive.slice(0, 2).map(one).join("; ")}; the examiner may still refuse it${stale}`
      : `no entity on Florida's records with a name Florida treats as the same, as of ${asOf}${stale}`;
  return { checked: true, available: conflicts.length === 0, key, conflicts, inactive, asOf, detail };
}

/** The name-resolution registry's view (name-resolution/checker.ts). Throws when the index isn't loaded. */
export function flNameChecker(index: FlNameIndex): NameAvailabilityChecker {
  return {
    async check(name) {
      const r = await checkFlName(index, name);
      if (!r.checked) throw new Error(r.reason);
      return { available: r.available, detail: r.detail, ...(r.available && r.inactive.length ? { caution: true } : {}) };
    },
  };
}
