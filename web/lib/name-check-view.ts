/**
 * The name check on the intake form (engine GET /v1/name-availability). Florida only for now: the engine keeps an
 * index of Florida's records from the state's bulk data and compares names the way the statute does (a different
 * ending, "a"/"an"/"the", "and" for "&", plural or possessive forms and punctuation don't make a name different).
 */
export type NameCheckResult =
  | { checked: false }
  | { checked: true; available: boolean; caution?: boolean; detail?: string };

export const NAME_PATHS = { base: "formation.name.baseName", designator: "formation.name.designator" } as const;

/** The state whose records a form's name is checked against, or null when there is no check for it. */
export function nameCheckState(kind: { state: string; type: string }): string | null {
  return kind.type === "formation" && kind.state === "FL" ? "FL" : null;
}

/** The full name the form would file ("Blue Harbor Consulting LLC"), or null until there's a name to check. */
export function proposedName(values: Record<string, string | undefined>): string | null {
  const base = (values[NAME_PATHS.base] ?? "").trim().replace(/\s+/g, " ");
  if (base.length < 2) return null;
  const ending = (values[NAME_PATHS.designator] ?? "").trim();
  return ending ? `${base} ${ending}` : base;
}

const sentence = (s: string) => {
  const t = s.trim().replace(/\.$/, "");
  return t ? `${t[0]!.toUpperCase()}${t.slice(1)}.` : "";
};

/** What the form says under the name, or null to say nothing (no answer: the examiner checks it, as before). */
export function nameCheckView(r: NameCheckResult | null): { tone: "ok" | "warn" | "bad"; text: string } | null {
  if (!r || !r.checked) return null;
  if (!r.available) {
    return { tone: "bad", text: `${sentence(r.detail ?? "taken on the state's records")} Choose another name, or the filing will stop before it reaches the state.` };
  }
  if (r.caution) return { tone: "warn", text: sentence(r.detail ?? "free of active entities, but close to an inactive one; the examiner may still refuse it") };
  return { tone: "ok", text: `${sentence(r.detail ?? "free on the state's records")} The state's examiner has the last word.` };
}

/** The message the form shows when a taken name is sent: sending again files it as it is. */
export function takenNameIssue(name: string): string {
  return `${name} is taken on Florida's records. Change it, or send the form again to keep it: the filing will then stop before it reaches the state, and other names will be suggested`;
}

/** Free alternatives to a name (engine POST /v1/name-suggestions), each checked against the state's records. */
export type NameSuggestion = { baseName: string; name: string; detail?: string };
export type NameSuggestionsResult = { checked: false } | { checked: true; suggestions: NameSuggestion[] };
export type SuggestInput = { baseName: string; designator: string; purpose?: string };

/** Alternatives are looked for when the name is taken, or free only because the entity that had it is inactive. */
export function wantsSuggestions(r: NameCheckResult | null): boolean {
  return !!r && r.checked && (!r.available || !!r.caution);
}

/** What the form shows under a taken name: a line while it looks, then the free names as buttons; null for nothing. */
export function suggestionsView(r: NameSuggestionsResult | "pending" | null): { pending: true; text: string } | { pending: false; text: string; items: NameSuggestion[] } | null {
  if (!r) return null;
  if (r === "pending") return { pending: true, text: "Looking for similar names that are free…" };
  if (!r.checked || !r.suggestions.length) return null;
  return { pending: false, text: r.suggestions.length === 1 ? "Free on Florida's records:" : "These are free on Florida's records:", items: r.suggestions };
}

/** The check a suggestion carries once it is picked: the engine found it clear moments ago. */
export function pickedCheck(s: NameSuggestion): NameCheckResult {
  return { checked: true, available: true, ...(s.detail ? { detail: s.detail } : {}) };
}
