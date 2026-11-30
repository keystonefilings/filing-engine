"use client";

import { useEffect, useState } from "react";
import { NAME_PATHS, type NameCheckResult, type NameSuggestion, type NameSuggestionsResult, type SuggestInput } from "@/lib/name-check-view";
import { pickedCheck, suggestionsView } from "@/lib/name-suggest-view";

/** Answers kept for the page's life, by state, name and business purpose. */
const kept = new Map<string, NameSuggestionsResult>();

/**
 * Free alternatives under a taken name (lib/name-check.ts, engine POST /v1/name-suggestions). The intake form loads
 * this only once a name is found taken, so its code isn't part of the page's first load. One request per name and
 * purpose; the purpose is further down the form, so the list is asked again once it's filled in (after a pause),
 * and the last list stays on screen meanwhile.
 */
export default function NameSuggestions({ state, name, values, suggest, onPick }: {
  state: string;
  /** The full name found taken; `values` are the form's answers (the name's parts and the business purpose). */
  name: string;
  values: Record<string, string | undefined>;
  suggest: (state: string, input: SuggestInput) => Promise<NameSuggestionsResult>;
  /** The name picked, and the check to show for it at once. */
  onPick: (s: NameSuggestion, check: NameCheckResult) => void;
}) {
  const purpose = (values["formation.purpose"] ?? "").trim().replace(/\s+/g, " ");
  const [shown, setShown] = useState<{ name: string; result: NameSuggestionsResult | "pending" } | null>(null);
  useEffect(() => {
    const key = `${state}\n${name}\n${purpose.toLowerCase()}`;
    const known = kept.get(key);
    if (known) { setShown({ name, result: known }); return; }
    let live = true;
    const timer = setTimeout(() => {
      setShown((p) => (p && p.name === name && p.result !== "pending" && p.result.checked && p.result.suggestions.length ? p : { name, result: "pending" }));
      const input: SuggestInput = { baseName: values[NAME_PATHS.base] ?? "", designator: values[NAME_PATHS.designator] ?? "", ...(purpose ? { purpose } : {}) };
      suggest(state, input)
        .catch((): NameSuggestionsResult => ({ checked: false }))
        .then((r) => {
          kept.set(key, r);
          if (live) setShown((p) => (r.checked || !p || p.result === "pending" ? { name, result: r } : p));
        });
    }, shown?.name === name ? 900 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [state, name, purpose, suggest]);

  const view = shown && shown.name === name ? suggestionsView(shown.result) : null;
  if (!view) return null;
  return (
    <>
      <span className="small muted">{view.text}</span>
      {view.pending ? null : view.items.map((x) => <button key={x.name} type="button" className="btn small" onClick={() => onPick(x, pickedCheck(x))}>{x.name}</button>)}
    </>
  );
}
