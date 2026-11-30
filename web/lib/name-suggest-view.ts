import type { NameCheckResult, NameSuggestion, NameSuggestionsResult } from "./name-check-view";

/**
 * The free alternatives under a taken name (components/NameSuggestions.tsx). Kept apart from name-check-view.ts so
 * that only the suggestions' own chunk, loaded once a name is found taken, carries it.
 */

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
