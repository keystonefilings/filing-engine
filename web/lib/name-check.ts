"use server";

import { engine } from "./engine";
import { intakeKey, readClientIntake, readSession } from "./session";
import type { NameCheckResult, NameSuggestionsResult, SuggestInput } from "./name-check-view";

/**
 * The intake form's name check, one server action per kind of page: the firm's portal (its session), a client
 * link (the link's key) and a firm's public page (the platform's key, when the deployment has one). Each asks the
 * engine's GET /v1/name-availability; anything but a clear answer is "not checked", and the form says nothing.
 */
async function ask(apiKey: string | null, state: string, name: string): Promise<NameCheckResult> {
  const st = state.toUpperCase();
  const n = name.trim().replace(/\s+/g, " ").slice(0, 200);
  if (!apiKey || !/^[A-Z]{2}$/.test(st) || n.length < 2) return { checked: false };
  try {
    const r = await engine<{ checked: boolean; available?: boolean; caution?: boolean; detail?: string }>(apiKey, `/v1/name-availability?state=${st}&name=${encodeURIComponent(n)}`);
    if (!r.checked || typeof r.available !== "boolean") return { checked: false };
    return { checked: true, available: r.available, ...(r.caution ? { caution: true } : {}), ...(r.detail ? { detail: r.detail.slice(0, 400) } : {}) };
  } catch {
    return { checked: false };
  }
}

/** On the firm's portal: the signed-in firm's session. */
export async function checkNameForFirm(slug: string, state: string, name: string): Promise<NameCheckResult> {
  const s = await readSession();
  return ask(s && s.kind === "firm" && s.slug === slug ? s.apiKey : null, state, name);
}

/** On a client link: the link's own key, while the link is valid. */
export async function checkNameForLink(token: string, state: string, name: string): Promise<NameCheckResult> {
  const link = readClientIntake(token);
  if (!link) return { checked: false };
  try { return await ask(intakeKey(link), state, name); } catch { return { checked: false }; }
}

/** On a firm's public page: the platform's key (PLATFORM_API_KEY); without one, no check. */
export async function checkNameForPublic(state: string, name: string): Promise<NameCheckResult> {
  return ask(process.env.PLATFORM_API_KEY?.trim() || null, state, name);
}

/** A few free alternatives (engine POST /v1/name-suggestions), from the name and the business purpose. */
async function suggest(apiKey: string | null, state: string, input: SuggestInput): Promise<NameSuggestionsResult> {
  const st = state.toUpperCase();
  const baseName = String(input.baseName ?? "").trim().replace(/\s+/g, " ").slice(0, 150);
  if (!apiKey || !/^[A-Z]{2}$/.test(st) || baseName.length < 2) return { checked: false };
  const body = { state: st, baseName, designator: String(input.designator ?? "").trim().slice(0, 40), ...(input.purpose?.trim() ? { purpose: input.purpose.trim().slice(0, 300) } : {}) };
  try {
    const r = await engine<{ checked: boolean; suggestions?: { baseName: string; name: string; detail?: string }[] }>(apiKey, "/v1/name-suggestions", { method: "POST", body });
    if (!r.checked || !Array.isArray(r.suggestions)) return { checked: false };
    return { checked: true, suggestions: r.suggestions.slice(0, 5).map((x) => ({ baseName: String(x.baseName).slice(0, 150), name: String(x.name).slice(0, 200), ...(x.detail ? { detail: String(x.detail).slice(0, 400) } : {}) })) };
  } catch {
    return { checked: false };
  }
}

export async function suggestNamesForFirm(slug: string, state: string, input: SuggestInput): Promise<NameSuggestionsResult> {
  const s = await readSession();
  return suggest(s && s.kind === "firm" && s.slug === slug ? s.apiKey : null, state, input);
}

export async function suggestNamesForLink(token: string, state: string, input: SuggestInput): Promise<NameSuggestionsResult> {
  const link = readClientIntake(token);
  if (!link) return { checked: false };
  try { return await suggest(intakeKey(link), state, input); } catch { return { checked: false }; }
}

export async function suggestNamesForPublic(state: string, input: SuggestInput): Promise<NameSuggestionsResult> {
  return suggest(process.env.PLATFORM_API_KEY?.trim() || null, state, input);
}
