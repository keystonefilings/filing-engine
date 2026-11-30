"use server";

import { engine } from "./engine";
import { intakeKey, readClientIntake, readSession } from "./session";
import type { NameCheckResult } from "./name-check-view";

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
