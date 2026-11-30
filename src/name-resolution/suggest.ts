import type { FilingState } from "../domain/filing.js";
import type { NameAvailabilityChecker } from "./checker.js";
import type { NameCandidateGenerator } from "./generator.js";

export interface NameSuggestion {
  /** The distinctive part, as the intake form's name box takes it. */
  baseName: string;
  /** With the ending, as it would be filed. */
  name: string;
  detail?: string;
}
export type NameSuggestions = { checked: true; suggestions: NameSuggestion[] } | { checked: false; reason: string };

/** A base name fit to offer: letters, digits, spaces and the usual punctuation of a business name. */
const PLAIN = /^[A-Za-z0-9][A-Za-z0-9 &'.,-]{1,79}$/;

/**
 * A few alternatives to a name that are free in the state: the same generator as the name-resolution flow
 * (generator.ts: Claude when an API key is set, else word combinations from the name and the business purpose),
 * each candidate checked with the state's checker (Florida: the index of the state's bulk data). Only names the
 * check finds clear are kept; one that is free only of active entities (an inactive one had it) is left out.
 * Bounded: at most two batches from the generator and `maxChecks` checks.
 */
export async function suggestAvailableNames(opts: {
  generator: NameCandidateGenerator;
  checker?: NameAvailabilityChecker;
  state: FilingState;
  baseName: string;
  designator: string;
  purpose?: string;
  count?: number;
  maxChecks?: number;
}): Promise<NameSuggestions> {
  const { generator, checker, state } = opts;
  if (!checker) return { checked: false, reason: `no name check for ${state} yet` };
  const base = opts.baseName.trim().replace(/\s+/g, " ");
  const designator = opts.designator.trim();
  const full = (b: string) => (designator ? `${b} ${designator}` : b);
  const count = Math.min(Math.max(opts.count ?? 3, 1), 5);
  const maxChecks = opts.maxChecks ?? 15;
  const avoid = [full(base)];
  const out: NameSuggestion[] = [];
  let checks = 0;
  for (let batch = 0; batch < 2 && out.length < count && checks < maxChecks; batch++) {
    const candidates = await generator.generate({ baseName: base, designator, purpose: opts.purpose?.trim() || undefined, state, count: count * 2, avoid: [...avoid] });
    if (!candidates.length) break;
    for (const raw of candidates) {
      if (out.length >= count || checks >= maxChecks) break;
      const b = raw.trim().replace(/\s+/g, " ");
      const name = full(b);
      if (!PLAIN.test(b) || avoid.some((a) => a.toLowerCase() === name.toLowerCase())) continue;
      avoid.push(name);
      checks++;
      const r = await checker.check(name).then((x) => x, (e: Error) => e);
      if (r instanceof Error) {
        if (!out.length) return { checked: false, reason: r.message };
        return { checked: true, suggestions: out };
      }
      if (r.available && !r.caution) out.push({ baseName: b, name, ...(r.detail ? { detail: r.detail } : {}) });
    }
  }
  return { checked: true, suggestions: out };
}
