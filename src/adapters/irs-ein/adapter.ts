import type { Page } from "playwright";
import { readDownload } from "../../browser/harness.js";
import type { ScreenStep, SiteAdapter, StepContext, SubmissionEvidence } from "../types.js";
import { normalizeLabel, type FieldDescriptor, type ScreenIntents } from "../../resolver/types.js";
import { IRS_ACTIVITY_CATEGORIES, IRS_SCREENS, IRS_START, IRS_SUMMARY_LABELS } from "./intents.js";
import { stateName } from "../../domain/usStates.js";

/**
 * IRS EIN Assistant (sa.www4.irs.gov/applyein), domestic LLC route, built to the recorded
 * multi-member application of 2026-12-01 (docs/walks/irs-ein-2026-12-01.md: a real EIN issued and
 * its CP 575 B downloaded), the portal map of 2026-11-24 (docs/portal-maps/irs-ein-online.md) and
 * the owner-route walk of 2026-11-18 (docs/walks/ny-irs-2026-11-18.md).
 *
 * Pages: (Before You Begin) -> Legal Structure -> Identity -> (designee) -> Addresses ->
 * Additional Details -> business activity -> Review & Submit -> EIN Assignment. The assistant is
 * one web app: after Continue the address bar changes first and a full-page "Loading..." shows
 * until the next page is drawn, so every Continue waits for that (moveOn). Two pages build
 * themselves as they are answered: Legal Structure reveals the member count and physical state
 * after "LLC", then (after the multi-member note, when there are two or more) the reason;
 * Additional Details reveals the employee questions after Yes to W-2 employees. The business
 * activity page reveals follow-up questions one by one after the category; they are answered in
 * page order from ein.businessActivity.answers.
 *
 * "Submit EIN Request" is the irreversible click: a dry run stops there, a real run records a
 * submit intent first and needs an approval. Before it, the review summary is read back against
 * what was entered (the IRS corrects nothing after the click: a wrong answer means a new
 * application). After it the page says "Your application is being processed ... up to two
 * minutes"; the run waits that out, then reads the EIN, legal name and name control, and saves
 * the confirmation letter (CP 575 B for the multi-member LLC recorded).
 *
 * The SSN/ITIN goes only into the Identity field. Identity and Review are sensitive screens:
 * screenshots are masked and DOM snapshots stripped (browser/recorder.ts), and nothing here
 * notes or logs the number; the summary's responsible-party block is never read.
 *
 * complete:false — dry runs only, until a supervised dry run of this adapter on the live site
 * (through Steel, whose network the IRS serves) confirms the page loading, the labels and the
 * follow-ups as the engine sees them. Not mapped yet: the third-party designee branch, the
 * separate mailing block, the address-suggestion dialog, the spouses / community-property
 * question for two-member LLCs, and what the IRS shows when it refuses an application.
 */

const CONTINUE = /^(continue|next)\b/i;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const REASON_LABEL = {
  new_business: "Started a new business",
  hired_employees: "Hired employee(s)", // live wording (Dec 1); "Hired employees" scores under the option threshold
  banking: "Banking purposes",
  changed_organization: "Changed type of organization",
  purchased_business: "Purchased active business",
} as const;
const ROLE_LABEL = {
  owner: "I am one of the owners, members, or the managing member of this LLC.",
  third_party_designee: "I am a third party applying for an EIN on behalf of this LLC",
} as const;
const NAME_SUFFIXES = new Set(["DDS", "MD", "PHD", "JR", "SR", "I", "II", "III", "IV", "V", "VI"]);

/** How long a page may show "Loading..." after Continue before the run stops (nothing sent yet). */
const PAGE_WAIT_MS = 60_000;
/** After "Submit EIN Request": "It can take up to two minutes for your application to be processed." */
export const SUBMIT_WAIT_MS = 180_000;
const LOADING = /^\s*Loading\s*(\.{3}|…)?\s*$/i;
// The heading alone: Review & Submit itself says "...please wait while your application is being processed."
const PROCESSING = /^\s*your application is being processed\s*$/i;
/** "Apply for an Employer Identification Number (EIN) online is currently unavailable" at /applyein/serviceUnavailable (Dec 1, twice after Submit). */
const UNAVAILABLE_URL = /\/applyein\/serviceunavailable\b/i;
const UNAVAILABLE_TEXT = /online is currently unavailable/i;
const ERRORISH = /errors? (has|have) occurred|is required\b|invalid|must be|please (select|enter|correct)/i;

const digits = (s: string) => s.replace(/\D/g, "");
const yesNo = (b: boolean) => (b ? "Yes" : "No");

function einReq(ctx: StepContext) {
  const e = ctx.filing.request.ein;
  if (!e) throw new Error("EIN request details missing");
  return e;
}
function entity(ctx: StepContext) {
  const f = ctx.filing.request.formation;
  if (!f) throw new Error("the LLC's details (formation) are missing");
  return f;
}
function responsibleParty(ctx: StepContext) {
  const r = einReq(ctx).responsibleParty;
  if (!r) throw new Error("the EIN responsible party is missing");
  return r;
}
function memberCount(ctx: StepContext): number {
  return einReq(ctx).memberCount ?? Math.max(1, entity(ctx).members.length);
}
function legalName(ctx: StepContext): string {
  const f = entity(ctx);
  return irsName(`${f.name.baseName} ${f.name.designator}`);
}
function phoneDigits(ctx: StepContext): string {
  return digits(einReq(ctx).responsibleParty?.phone ?? ctx.filing.request.contact.phone).slice(-10);
}

/** "Mary Ann Smith Jr" -> first Mary, middle Ann, last Smith, suffix Jr. */
export function splitPersonName(full: string): { first: string; middle?: string; last: string; suffix?: string } {
  const parts = full.trim().split(/\s+/);
  let suffix: string | undefined;
  if (parts.length > 2 && NAME_SUFFIXES.has(parts[parts.length - 1]!.replace(/\./g, "").toUpperCase())) suffix = parts.pop();
  if (parts.length < 2) throw new Error("the responsible party needs a first and last name");
  return { first: parts[0]!, middle: parts.length > 2 ? parts.slice(1, -1).join(" ") : undefined, last: parts[parts.length - 1]!, suffix };
}

/** IRS-permitted rendering of a name: letters, digits, spaces, hyphen and ampersand only. */
export function irsName(name: string): string {
  return name.replace(/[^A-Za-z0-9&\- ]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * The option that is this state: its value is the code, or its text is the name, the code, or
 * "Name (CODE)" as the assistant lists them ("New York (NY)", Dec 1). Never a near miss: a code
 * matched loosely against "Name (CODE)" picks Maine for MA, Alaska for AL, Nevada for VA.
 */
export function stateOption(options: { value: string; label: string }[], code: string): string | undefined {
  const name = normalizeLabel(stateName(code));
  const c = code.toUpperCase();
  const hit = options.find((o) => o.value.toUpperCase() === c)
    ?? options.find((o) => { const l = normalizeLabel(o.label); return l === name || l === c.toLowerCase() || l === `${name} ${c.toLowerCase()}`; })
    ?? options.find((o) => new RegExp(`\\(${c}\\)\\s*$`).test(o.label.trim()));
  return hit?.label;
}
/** Picks a state by its exact option, then falls back to the "Name (CODE)" wording and the name. */
async function setState(r: Pick<StepContext, "set" | "field">, key: string, code: string) {
  const exact = stateOption(r.field(key)?.options ?? [], code);
  if (exact) { await r.set(key, exact); return; }
  try { await r.set(key, `${stateName(code)} (${code})`); } catch { await r.set(key, stateName(code)); }
}

/** Street and city as the page allows them: "The only special characters allowed are '-' and '/'". */
export function irsAddressText(s: string): string {
  return s.replace(/[^A-Za-z0-9\-/ ]/g, " ").replace(/\s+/g, " ").trim();
}
/** Month selectors: try the month name, then the two-digit number. */
async function setMonth(set: StepContext["set"], key: string, month: number) {
  try { await set(key, MONTHS[month - 1]!); } catch { await set(key, String(month).padStart(2, "0")); }
}

/** One page's questions, matched together so a revealed question never takes another's field. */
const onePage = (base: ScreenIntents, ...parts: ScreenIntents[]): ScreenIntents => ({ ...base, intents: [base, ...parts].flatMap((p) => p.intents) });
const LEGAL_STRUCTURE_PAGE = onePage(IRS_SCREENS.legalStructure, IRS_SCREENS.llcMembers, IRS_SCREENS.reason);
/** Everything on Additional Details at load: the LLC and the five Yes/No questions. */
const DETAILS_PAGE = onePage(IRS_SCREENS.details, IRS_SCREENS.regulatory);

/**
 * Waits (bounded) for questions the page reveals after an answer, then returns the page
 * resolved fresh. A question that never appears stops the run here, before anything is sent.
 */
async function whenShown(ctx: StepContext, screen: ScreenIntents, keys: string[], after: string, timeoutMs = 15_000) {
  for (let waited = 0; ; waited += 500) {
    const r = await ctx.resolve(screen);
    if (keys.every((k) => r.field(k)?.visible)) return r;
    if (waited >= timeoutMs) throw new Error(`${screen.title}: ${keys.join(", ")} did not appear after ${after}`);
    await ctx.page.waitForTimeout(500);
  }
}

/** The page may raise an information box after an answer (what an LLC is; single-member LLC). */
async function acknowledgeInfo(ctx: StepContext) {
  const box = ctx.page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible').first();
  if (!(await box.count())) return; // shown inline: nothing to press
  const ok = box.getByRole("button", { name: /^(continue|ok|close|got it|i understand)$/i }).first();
  if (await ok.count()) { await ok.click(); await ctx.note("acknowledged an information box"); }
}

// ---------------------------------------------------------------- page loading

/** The assistant's full-page "Loading..." between pages, or "Your application is being processed" after Submit. */
export async function irsBusy(page: Page): Promise<boolean> {
  if (await page.getByText(LOADING).filter({ visible: true }).count()) return true;
  return (await page.getByText(PROCESSING).filter({ visible: true }).count()) > 0;
}

/** What the page says is wrong, when it refuses a Continue ("The following 3 errors have occurred: ..."). */
async function shownErrors(page: Page): Promise<string | null> {
  // Information boxes may carry role="alert" too: only words that read as an error count.
  const alerts = (await page.locator('[role="alert"]').filter({ visible: true }).allInnerTexts().catch(() => []))
    .map((t) => t.replace(/\s+/g, " ").trim()).filter((t) => ERRORISH.test(t));
  if (alerts.length) return redact(alerts.join(" | ")).slice(0, 300);
  const body = await page.locator("body").innerText().catch(() => "");
  const line = body.split("\n").map((l) => l.trim()).find((l) => /errors? (has|have) occurred|is required\b/i.test(l));
  if (line) return redact(line).slice(0, 300);
  // The browser's own bubble ("Please fill out this field.", Dec 1 on Phone number) is not page text.
  const invalid = await (page.evaluate(`Array.from(document.querySelectorAll("input:invalid, select:invalid, textarea:invalid"))
    .filter((e) => e.getClientRects().length > 0)
    .map((e) => ((e.labels && e.labels[0] ? e.labels[0].textContent : e.name) || "a field").replace(/\\s+/g, " ").trim() + ": " + e.validationMessage)
    .slice(0, 3)`) as Promise<string[]>).catch(() => [] as string[]);
  return invalid.length ? redact(invalid.join(" | ")).slice(0, 300) : null;
}

/** The assistant's outage page, which it may show for any page, the first one included. */
async function irsUnavailable(page: Page): Promise<boolean> {
  if (UNAVAILABLE_URL.test(page.url())) return true;
  return (await page.getByText(UNAVAILABLE_TEXT).filter({ visible: true }).count()) > 0;
}

/** Never let something shaped like an SSN/ITIN reach a note or an error. */
function redact(s: string): string {
  return s.replace(/\b\d{3}-?\d{2}-?\d{4}\b/g, "***-**-****");
}

/**
 * Waits until the assistant has moved on from `from`: the address bar shows another page and
 * neither "Loading..." nor "Being processed" has shown for a moment. Stays put with an error
 * shown: throws with the page's words. `dialogOk`: a box raised in place counts as settled.
 */
export async function untilMovedOn(ctx: StepContext, from: string, what: string, opts: { timeoutMs?: number; dialogOk?: boolean; afterSubmit?: boolean } = {}): Promise<"moved" | "dialog"> {
  const page = ctx.page;
  const timeoutMs = opts.timeoutMs ?? PAGE_WAIT_MS;
  const t0 = Date.now();
  let quietSince = 0;
  let stuckSince = 0;
  for (;;) {
    await page.waitForTimeout(200);
    const now = Date.now();
    if (await irsBusy(page)) { quietSince = 0; stuckSince = 0; }
    else if (page.url() !== from) {
      quietSince ||= now;
      if (now - quietSince >= 600) {
        // Drawn: wait for its first control so the next screen is read whole.
        await page.locator("input:visible, select:visible, button:visible").first().waitFor({ timeout: 10_000 }).catch(() => {});
        if (await irsUnavailable(page)) throw unavailable(what, !!opts.afterSubmit);
        return "moved";
      }
    } else {
      if (opts.dialogOk && (await page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible').count())) return "dialog";
      stuckSince ||= now;
      if (now - stuckSince >= 5_000) {
        const errors = await shownErrors(page);
        if (errors) throw new Error(`the IRS assistant did not accept ${what}: ${errors}`);
      }
    }
    if (now - t0 > timeoutMs) {
      const errors = await shownErrors(page);
      throw new Error(`the IRS assistant had not moved on ${Math.round(timeoutMs / 1000)}s after ${what}${errors ? `: ${errors}` : ""}`);
    }
  }
}

/**
 * The outage page. Before Submit nothing was sent: try again later. After Submit no EIN was shown
 * and the IRS doesn't say whether it took the application (on Dec 1 it showed this page after
 * Submit twice; the same LLC got its EIN from another application that day), so the click stays
 * open for reconciliation: check before applying again, since one responsible party gets one EIN a day.
 */
function unavailable(what: string, afterSubmit: boolean): Error {
  const said = '"Apply for an Employer Identification Number (EIN) online is currently unavailable" (serviceUnavailable)';
  return new Error(afterSubmit
    ? `the IRS showed ${said} after ${what} and no EIN; whether it took the application is unknown: check before applying again`
    : `the IRS EIN assistant is unavailable: it showed ${said} after ${what}; nothing was sent, try again later`);
}

/** Clicks Continue (or `button`) and waits for the next page to be drawn. */
async function moveOn(ctx: StepContext, what: string, button: RegExp = CONTINUE, opts: { dialogOk?: boolean } = {}) {
  const from = ctx.page.url();
  await ctx.clickButton(button);
  return untilMovedOn(ctx, from, what, opts);
}

/** The first page, opened by the engine: wait out its "Loading..." before it is read. */
async function untilLoaded(ctx: StepContext) {
  for (const t0 = Date.now(); await irsBusy(ctx.page);) {
    if (Date.now() - t0 > PAGE_WAIT_MS) throw new Error("the IRS assistant was still loading after a minute");
    await ctx.page.waitForTimeout(250);
  }
  if (await irsUnavailable(ctx.page)) throw unavailable("opening it", false);
}

// ---------------------------------------------------------------- business activity follow-ups

const CHOICE_KINDS = new Set(["radio", "select"]);
const TYPED_KINDS = new Set(["text", "textarea", "number"]);
const unanswered = (f: FieldDescriptor) => !(f.value ?? "").trim();
/** A question as the page words it, without its required-field asterisk. */
const asked = (label: string) => label.replace(/\s*\*\s*$/, "").trim();
const choicesOf = (f: FieldDescriptor) => (f.options ?? []).map((o) => o.label).filter((l) => l && !/^select\b/i.test(l));

/** The first question below the category that is showing and not answered yet. */
async function nextActivityQuestion(ctx: StepContext, waitMs: number): Promise<FieldDescriptor | undefined> {
  for (let waited = 0; ; waited += 250) {
    const r = await ctx.resolve(IRS_SCREENS.activity);
    const cat = r.field("activityCategory");
    const from = cat ? r.fields.findIndex((f) => f.ref === cat.ref) + 1 : 0;
    const q = r.fields.slice(from).find((f) => f.visible && !f.disabled && (CHOICE_KINDS.has(f.kind) || TYPED_KINDS.has(f.kind)) && unanswered(f));
    if (q) return q;
    if (waited >= waitMs) return undefined;
    await ctx.page.waitForTimeout(250);
  }
}

/**
 * The one choice an answer names: the choice itself, or words only one choice contains. Two or none
 * stop the run, since a near miss on an irreversible application is worse than asking.
 */
export function pickChoice(question: string, choices: string[], answer: string): string {
  const want = normalizeLabel(answer);
  const exact = choices.filter((c) => normalizeLabel(c) === want);
  if (exact.length === 1) return exact[0]!;
  const part = choices.filter((c) => normalizeLabel(c).includes(want));
  if (want && part.length === 1) return part[0]!;
  throw new Error(`"${answer}" ${part.length > 1 ? "fits more than one" : "fits none"} of the choices for "${question}": ${choices.join(" / ")}`);
}

async function answerQuestion(ctx: StepContext, q: FieldDescriptor, answer: string) {
  const value = CHOICE_KINDS.has(q.kind) ? pickChoice(asked(q.label), choicesOf(q), answer) : answer;
  if (q.name) { await ctx.setByName(q.name, value); return; }
  const r = await ctx.resolve({ ...IRS_SCREENS.activity, intents: [{ key: "followUp", labels: [q.label], kinds: [q.kind], required: true }] });
  await r.set("followUp", value);
}

/**
 * Answers the questions the page reveals after the category, in the order they appear: choices
 * from `answers`, a typed question with `detail`. A request from before `answers` existed gave one
 * follow-up in `detail`, which still answers a first choice. A question with no answer left, or an
 * answer the page never asked for, stops the run here, before anything is sent.
 */
async function answerActivityFollowUps(ctx: StepContext, category: string, a: { answers?: string[]; detail?: string }) {
  const choices = [...(a.answers ?? [])];
  let detail = a.detail;
  for (let n = 1; n <= 8; n++) {
    const q = await nextActivityQuestion(ctx, choices.length ? 10_000 : 2_000);
    if (!q) break;
    let answer: string | undefined;
    if (TYPED_KINDS.has(q.kind) && detail) { answer = detail; detail = undefined; }
    else if (choices.length) answer = choices.shift();
    else if (detail && !a.answers?.length) { answer = detail; detail = undefined; }
    if (answer === undefined) {
      const opts = choicesOf(q);
      throw new Error(`the IRS asks "${asked(q.label)}"${opts.length ? ` (${opts.join(" / ")})` : ""} after ${category}; add the answer to ein.businessActivity.answers`);
    }
    await answerQuestion(ctx, q, answer);
    await ctx.note(`business activity follow-up ${n} answered ("${asked(q.label).slice(0, 90)}")`);
  }
  if (choices.length) throw new Error(`the IRS asked nothing more after ${category}, but answers were left over: ${choices.join("; ")}`);
}

// ---------------------------------------------------------------- reading the IRS's own pages

/**
 * The value beside each label in the assistant's label/value rows (Review & Submit's summary, EIN
 * Assignment's details), read from the page itself: the element after the label's own cell, whatever
 * the layout (table, list or grid). "" for a row shown empty ("Mail directed To" with no mailing
 * address, Dec 1); absent when the label is not on the page. A two-line value ("Physical Location":
 * street, then city, state and ZIP) keeps its line break. Sent as a string, like the inventory script,
 * so no compile step can add helpers to it.
 */
export async function pageRows(page: Page, labels: readonly string[]): Promise<Record<string, string | undefined>> {
  return page.evaluate(`(() => {
    const labels = ${JSON.stringify(labels)};
    const norm = (s) => String(s || "").toLowerCase().replace(/\\*/g, " ").replace(/[^a-z0-9$.% ]+/g, " ").replace(/\\s+/g, " ").trim();
    const shown = Array.from(document.body.querySelectorAll("th, td, dt, dd, div, span, p, strong, b, label, li"))
      .filter((el) => el.getClientRects().length > 0);
    const out = {};
    for (const label of labels) {
      const want = norm(label);
      const cell = shown.find((el) => norm(el.textContent) === want && !Array.from(el.children).some((c) => norm(c.textContent) === want));
      if (!cell) continue;
      let at = cell, value = null;
      while (at && at !== document.body && !(value = at.nextElementSibling)) at = at.parentElement;
      out[label] = value ? value.innerText.split("\\n").map((l) => l.replace(/\\s+/g, " ").trim()).filter(Boolean).join("\\n") : "";
    }
    return out;
  })()`) as Promise<Record<string, string | undefined>>;
}

export interface EinAssignment { assigned: boolean; ein?: string; legalName?: string; nameControl?: string }
export const ASSIGNMENT_LABELS = ["EIN assigned", "Legal name", "Name control"] as const;

/** EIN Assignment, as recorded: "Congratulations! Your EIN has been successfully assigned." and "Your EIN Details". */
export function readEinAssignment(rows: Record<string, string | undefined>, text: string): EinAssignment {
  const assigned = /ein has been successfully assigned/i.test(text);
  const row = rows["EIN assigned"];
  const ein = (row ? /\b\d{2}-\d{7}\b/.exec(row)?.[0] : undefined) ?? /\b\d{2}-\d{7}\b/.exec(text)?.[0];
  const nc = rows["Name control"]?.trim().toUpperCase();
  return { assigned, ein, legalName: rows["Legal name"]?.trim() || undefined, nameControl: nc && /^[A-Z0-9&-]{1,4}$/.test(nc) ? nc : undefined };
}
async function assignmentOn(page: Page): Promise<EinAssignment> {
  return readEinAssignment(await pageRows(page, ASSIGNMENT_LABELS), await page.locator("body").innerText());
}

/** What the IRS says on a page with no EIN (a refusal, a reference number, the outage page), without SSN-shaped text. */
function irsMessage(text: string): string {
  const lines = text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const said = lines.filter((l) => /unable|cannot|can't|unavailable|technical difficulties|try (again|back)|reference number|error|sorry|not able/i.test(l)).slice(0, 3);
  return said.length ? redact(said.join(" ")).slice(0, 400) : "no message found on the page";
}

/** "CP_575_B (6).pdf" -> "CP 575 B": the notice the IRS chose (B for a partnership). */
export function noticeName(filename: string): string {
  const m = /cp[\s_-]*575[\s_-]*([a-z])?(?![a-z])/i.exec(filename);
  return m ? `CP 575${m[1] ? ` ${m[1].toUpperCase()}` : ""}` : "CP 575";
}

export interface SummaryCheck { label: string; want: string; same: (shown: string) => boolean }
const sameText = (want: string) => (shown: string) => normalizeLabel(shown) === normalizeLabel(want);
const sameState = (code: string) => (shown: string) => [code, stateName(code)].some((v) => normalizeLabel(shown) === normalizeLabel(v));
type Place = { street1: string; street2?: string; city: string; state: string; zip: string };
/** An address as the summary shows it: "STREET" then "CITY ST ZIP" (Dec 1). */
const placeLine = (a: Place) => `${irsAddressText([a.street1, a.street2].filter(Boolean).join(" "))} ${irsAddressText(a.city)} ${a.state} ${a.zip.slice(0, 5)}`.toUpperCase();

/** The summary rows this filing can be checked against, with what it entered. The SSN row is never among them. */
function summaryChecks(ctx: StepContext): SummaryCheck[] {
  const e = einReq(ctx);
  const f = entity(ctx);
  const multi = memberCount(ctx) > 1;
  const L = IRS_SUMMARY_LABELS;
  const out: SummaryCheck[] = [
    { label: L.organizationType, want: `${multi ? "MULTI" : "SINGLE"} MEMBER LIMITED LIABILITY COMPANY (LLC)`,
      same: (s) => /limited liability company/i.test(s) && /multi[\s-]*member/i.test(s) === multi },
    { label: L.legalName, want: legalName(ctx).toUpperCase(), same: sameText(legalName(ctx)) },
    { label: L.reason, want: REASON_LABEL[e.reason].toUpperCase(), same: sameText(REASON_LABEL[e.reason]) },
  ];
  const county = e.county ?? f.county;
  if (county) out.push({ label: L.county, want: county.toUpperCase(), same: sameText(county) });
  const physical = e.physicalState ?? f.mainBusinessAddress?.state;
  if (physical) out.push({ label: L.physicalState, want: physical, same: sameState(physical) });
  if (e.formationState) out.push({ label: L.formationState, want: e.formationState, same: sameState(e.formationState) });
  const sd = startDate(ctx);
  const when = `${MONTHS[sd.month - 1]} ${sd.year}`;
  out.push({ label: L.startDate, want: when, same: sameText(when) });
  const phone = phoneDigits(ctx);
  out.push({ label: L.phone, want: phone, same: (s) => digits(s) === phone });
  if (f.mainBusinessAddress) { const want = placeLine(f.mainBusinessAddress); out.push({ label: L.physicalLocation, want, same: sameText(want) }); }
  const mail = e.mailingAddress ? placeLine(e.mailingAddress) : "";
  out.push({ label: L.mailTo, want: mail || "(empty)", same: mail ? sameText(mail) : (s) => !s.trim() });
  const rp = e.responsibleParty;
  if (rp) {
    // "<FIRST> <LAST> MBR" (" SOLE MBR" with one member); middle names and suffixes not seen yet, so first and last only.
    const n = splitPersonName(rp.name);
    const words = [n.first, n.last].map((w) => normalizeLabel(irsName(w)));
    out.push({ label: L.responsibleName, want: `${n.first} ${n.last}`.toUpperCase(), same: (s) => { const t = ` ${normalizeLabel(s)} `; return words.every((w) => t.includes(` ${w} `)); } });
  }
  const act = e.businessActivity?.category;
  if (act) out.push({ label: L.activity, want: act.toUpperCase(), same: sameText(act) });
  const r = e.regulated;
  if (r) {
    out.push({ label: L.highwayVehicle, want: yesNo(r.highwayVehicle).toUpperCase(), same: sameText(yesNo(r.highwayVehicle)) });
    out.push({ label: L.wagering, want: yesNo(r.wagering).toUpperCase(), same: sameText(yesNo(r.wagering)) });
    out.push({ label: L.atf, want: yesNo(r.alcoholTobaccoFirearms).toUpperCase(), same: sameText(yesNo(r.alcoholTobaccoFirearms)) });
    out.push({ label: L.form720, want: yesNo(r.form720).toUpperCase(), same: sameText(yesNo(r.form720)) });
  }
  if (e.employees) out.push({ label: L.employees, want: yesNo(e.employees.expected).toUpperCase(), same: sameText(yesNo(e.employees.expected)) });
  return out;
}

/**
 * Reads the review summary back against what was entered. A row showing something else stops the
 * run before the click; a row not found is only noted (the summary's layout may vary).
 */
export function checkSummary(rows: Record<string, string | undefined>, checks: SummaryCheck[]): { mismatches: string[]; matched: string[]; missing: string[] } {
  const mismatches: string[] = [], matched: string[] = [], missing: string[] = [];
  for (const c of checks) {
    const shown = rows[c.label];
    if (shown === undefined) missing.push(c.label);
    else if (c.same(shown)) matched.push(c.label);
    else mismatches.push(`${c.label}: the page shows "${redact(shown.replace(/\n/g, " / ")) || "(empty)"}", this filing entered "${c.want}"`);
  }
  return { mismatches, matched, missing };
}

/** The LLC's start date: the stated one; for an in-run EIN on a new filing, the effective date or the run date. */
function startDate(ctx: StepContext): { month: number; year: number } {
  const e = einReq(ctx);
  const f = entity(ctx);
  const iso = e.startDate ?? (f.effectiveDate === "specific" ? f.effectiveDateValue : undefined);
  if (iso) { const [y, m] = iso.split("-"); return { year: Number(y), month: Number(m) }; }
  if (ctx.filing.request.type === "ein_only") throw new Error("an EIN-only filing needs the LLC start date (ein.startDate)");
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

// ---------------------------------------------------------------- screens

const start: ScreenStep = {
  screen: IRS_START,
  async present(ctx) {
    await untilLoaded(ctx);
    const begin = ctx.page.getByRole("button", { name: /begin application|apply online now/i })
      .or(ctx.page.getByRole("link", { name: /begin application|apply online now/i }));
    return (await begin.count()) > 0;
  },
  async fill() { /* landing page */ },
  async advance(ctx) { await moveOn(ctx, "Begin Application", /begin application|apply online now/i); },
};

const legalStructure: ScreenStep = {
  screen: IRS_SCREENS.legalStructure, // at load only the structure question shows
  async fill(ctx) {
    const f = entity(ctx);
    if (f.floridaEntityType && f.floridaEntityType !== "llc") {
      throw new Error("the IRS adapter maps the LLC route only; corporation and partnership branches are not walked yet");
    }
    await ctx.set("legalStructure", "Limited Liability Company (LLC)");
    await acknowledgeInfo(ctx);
    const members = await whenShown(ctx, LEGAL_STRUCTURE_PAGE, ["memberCount", "physicalState"], "choosing LLC");
    const count = memberCount(ctx);
    await members.set("memberCount", String(count));
    const physical = einReq(ctx).physicalState ?? f.mainBusinessAddress?.state;
    if (!physical) throw new Error("the EIN interview needs the LLC's physical state");
    await setState(members, "physicalState", physical);
    // Spousal / community-property question (two-member LLCs in some states): not mapped yet.
    await acknowledgeInfo(ctx);
    const why = await whenShown(ctx, LEGAL_STRUCTURE_PAGE, ["reason"], "the member count and state");
    // Two or more members: the page confirms "Multi Member Limited Liability Company (LLC)" in place (Dec 1).
    if (count > 1) await ctx.note(`${count} members: a multi-member LLC, a partnership for the IRS unless it elects otherwise (Form 8832 or 2553)`);
    await why.set("reason", REASON_LABEL[einReq(ctx).reason]);
  },
  async advance(ctx) { await moveOn(ctx, "Continue on Legal Structure"); },
};

const identity: ScreenStep = {
  screen: IRS_SCREENS.identity,
  sensitive: true,
  async fill(ctx) {
    const r = responsibleParty(ctx);
    const n = splitPersonName(r.name);
    await ctx.set("rpFirstName", n.first);
    if (n.middle) await ctx.set("rpMiddle", n.middle);
    await ctx.set("rpLastName", n.last);
    if (n.suffix) await ctx.set("rpSuffix", n.suffix);
    await ctx.set("rpSsn", digits(r.ssn));
    await ctx.set("applicantRole", ROLE_LABEL[einReq(ctx).applicantRole]);
    await ctx.note("responsible party entered (SSN/ITIN masked)");
  },
  async advance(ctx) { await moveOn(ctx, "Continue on Identity"); },
};

const designee: ScreenStep = {
  screen: IRS_SCREENS.designee,
  async present(ctx) {
    if (einReq(ctx).applicantRole !== "third_party_designee") return false;
    const text = await ctx.page.locator("body").innerText().catch(() => "");
    return /designee|third[- ]party/i.test(text);
  },
  async fill(ctx) {
    // Only when a request asks for the designee route: the service company is the designee, with its own contact and address.
    const contact = ctx.tenant.contact;
    const who = ctx.tenant.filer ?? ctx.tenant.organizer;
    if (!contact || !who?.address) throw new Error("the third-party designee needs the service company's contact (tenant.contact) and address (tenant.filer or tenant.organizer)");
    const r = responsibleParty(ctx);
    if (digits(contact.phone) === digits(r.phone)) {
      throw new Error("the designee's phone matches the taxpayer's; the IRS requires a fax or mail application in that case");
    }
    await ctx.set("designeeFirstName", contact.firstName);
    await ctx.set("designeeLastName", contact.lastName);
    await ctx.set("designeeStreet", who.address.street1);
    await ctx.set("designeeCity", who.address.city);
    await setState(ctx, "designeeState", who.address.state);
    await ctx.set("designeeZip", who.address.zip.slice(0, 5));
    await ctx.set("designeePhone", digits(contact.phone).slice(-10));
  },
  async advance(ctx) { await moveOn(ctx, "Continue on the designee page"); },
};

const address: ScreenStep = {
  screen: IRS_SCREENS.address,
  async fill(ctx) {
    const f = entity(ctx);
    const e = einReq(ctx);
    const a = f.mainBusinessAddress;
    if (!a) throw new Error("the EIN interview needs the LLC's physical address (formation.mainBusinessAddress)");
    // "The only special characters allowed are '-' and '/'" (street and city).
    await ctx.set("street", irsAddressText([a.street1, a.street2].filter(Boolean).join(" ")));
    await ctx.set("city", irsAddressText(a.city));
    await setState(ctx, "state", a.state);
    await ctx.set("zip", a.zip.slice(0, 5));
    await ctx.set("phone", phoneDigits(ctx));
    const mail = e.mailingAddress;
    await ctx.set("hasMailing", yesNo(!!mail));
    if (mail) {
      // The mailing fields appear on the same screen after "Yes". Match both sets together so
      // identical labels ("City", "State") resolve physical-first, mailing-second.
      const both = await ctx.resolve({ ...IRS_SCREENS.address, intents: [...IRS_SCREENS.address.intents, ...IRS_SCREENS.mailing.intents] });
      await both.set("mailStreet", irsAddressText([mail.street1, mail.street2].filter(Boolean).join(" ")));
      await both.set("mailCity", irsAddressText(mail.city));
      await setState(both, "mailState", mail.state);
      await both.set("mailZip", mail.zip.slice(0, 5));
      await both.set("mailCountry", "United States");
    }
  },
  async advance(ctx) {
    if ((await moveOn(ctx, "Continue on Addresses", CONTINUE, { dialogOk: true })) === "moved") return;
    // The IRS may offer a corrected address in a box (not seen yet). Keep the entered one and note it.
    const keep = ctx.page.getByRole("button", { name: /use (the )?address (i|you) entered|keep (my|the) address/i });
    if (!(await keep.count())) throw new Error("the IRS raised a box on Addresses that the adapter does not know; nothing was sent");
    await ctx.note("IRS suggested an address correction; kept the entered address");
    const from = ctx.page.url();
    await keep.first().click();
    await untilMovedOn(ctx, from, "keeping the entered address");
  },
};

const details: ScreenStep = {
  screen: DETAILS_PAGE,
  async fill(ctx) {
    const f = entity(ctx);
    const e = einReq(ctx);
    await ctx.set("legalName", legalName(ctx));
    if (e.tradeName) await ctx.set("tradeName", irsName(e.tradeName));
    const county = e.county ?? f.county;
    if (!county) throw new Error("the EIN interview needs the LLC's physical county (ein.county)");
    await ctx.set("county", county);
    const physical = e.physicalState ?? f.mainBusinessAddress?.state;
    if (physical) await setState(ctx, "physicalStateDetail", physical);
    if (!e.formationState) throw new Error("the EIN interview needs the formation state (ein.formationState)");
    await setState(ctx, "formationState", e.formationState);
    const sd = startDate(ctx);
    await setMonth(ctx.set, "startMonth", sd.month);
    await ctx.set("startYear", String(sd.year));

    // "Tell us more about the LLC": five Yes/No questions on the same page.
    const r = e.regulated;
    if (!r) throw new Error("the four regulated-activity answers are required (ein.regulated)");
    const emp = e.employees;
    if (!emp) throw new Error("the W-2 employees answer is required (ein.employees)");
    await ctx.set("highwayVehicle", yesNo(r.highwayVehicle));
    await ctx.set("wagering", yesNo(r.wagering));
    await ctx.set("form720", yesNo(r.form720));
    await ctx.set("atf", yesNo(r.alcoholTobaccoFirearms));
    await ctx.set("expectsEmployees", yesNo(emp.expected));
    if (!emp.expected) return;

    // Yes opens "Describe your employees" on the same page.
    if (!emp.firstWages) throw new Error("employees expected: the first wages month is required (ein.employees.firstWages)");
    if (emp.lowAnnualLiability === undefined) throw new Error("employees expected: the $1,000-or-less liability answer is required (ein.employees.lowAnnualLiability)");
    const s2 = await whenShown(ctx, onePage(DETAILS_PAGE, IRS_SCREENS.employees), ["firstWagesMonth", "firstWagesYear", "lowLiability"], "Yes to W-2 employees");
    const [y, m] = emp.firstWages.split("-");
    await setMonth(s2.set, "firstWagesMonth", Number(m));
    await s2.set("firstWagesYear", y!);
    if (emp.agriculturalCount !== undefined) await s2.set("agriculturalCount", String(emp.agriculturalCount));
    if (emp.otherCount !== undefined) await s2.set("otherCount", String(emp.otherCount));
    await s2.set("lowLiability", yesNo(emp.lowAnnualLiability));
  },
  async advance(ctx) { await moveOn(ctx, "Continue on Additional Details"); },
};

const activity: ScreenStep = {
  screen: IRS_SCREENS.activity,
  async fill(ctx) {
    const a = einReq(ctx).businessActivity;
    if (!a?.category) throw new Error("the principal business activity is required (ein.businessActivity)");
    const category = IRS_ACTIVITY_CATEGORIES.find((c) => c.toLowerCase() === a.category.toLowerCase());
    if (!category) throw new Error(`"${a.category}" is not one of the IRS activity categories (${IRS_ACTIVITY_CATEGORIES.join(", ")})`);
    await ctx.set("activityCategory", category);
    await answerActivityFollowUps(ctx, category, a);
  },
  async advance(ctx) { await moveOn(ctx, "Continue on the business activity page"); },
};

const review: ScreenStep = {
  screen: IRS_SCREENS.review,
  sensitive: true,      // the summary shows the (masked) identity; recorded masked regardless
  reviewScreen: true,   // the beta review-gate stops here
  submitScreen: true,
  async fill(ctx) {
    await ctx.set("noticeDelivery", einReq(ctx).noticeDelivery === "mail"
      ? "Receive letter by mail (allow up to 4 weeks for delivery)"
      : "Receive letter digitally in the next step");
    // "If any of the information below is incorrect, you will need to start a new application."
    const checks = summaryChecks(ctx);
    const c = checkSummary(await pageRows(ctx.page, checks.map((x) => x.label)), checks);
    if (c.mismatches.length) throw new Error(`Review & Submit differs from this filing, so it was not submitted: ${c.mismatches.join("; ")}`);
    await ctx.note(`review summary matches this filing (${c.matched.length} rows)${c.missing.length ? `; not shown: ${c.missing.join(", ")}` : ""}`);
  },
  async advance(ctx) {
    const from = ctx.page.url();
    await ctx.submit("Submit EIN Request", () => ctx.clickButton(/submit ein request/i));
    // "Your application is being processed. It can take up to two minutes." Waited out after the
    // click is recorded, so a timeout here still leaves the intent open for reconciliation.
    await untilMovedOn(ctx, from, "Submit EIN Request", { timeoutMs: SUBMIT_WAIT_MS, afterSubmit: true });
  },
};

const assignment: ScreenStep = {
  screen: IRS_SCREENS.assignment,
  async fill(ctx) {
    const a = await assignmentOn(ctx.page);
    if (!a.ein) throw new Error(`no EIN on the page after Submit EIN Request; the IRS says: ${irsMessage(await ctx.page.locator("body").innerText())}`);
    ctx.values.ein = a.ein;
    await ctx.note(`EIN assigned${a.nameControl ? `; name control ${a.nameControl}` : ""}`);
  },
  async advance() { /* last screen */ },
};

export const irsEinAdapter: SiteAdapter = {
  site: "IRS",
  key: "irs-ein",
  complete: false,
  entryUrl: () => process.env.IRS_EIN_URL ?? "https://sa.www4.irs.gov/applyein/",
  profileKey: () => null, // always a fresh context
  credentialKey: () => null,
  steps: [start, legalStructure, identity, designee, address, details, activity, review, assignment],
  async confirmSubmission(ctx): Promise<SubmissionEvidence | null> {
    // Evidence is the EIN printed on the assignment page itself, not a value carried in memory.
    const a = await assignmentOn(ctx.page);
    if (!a.ein) return null;
    const detail = ["EIN shown on the IRS assignment page"];
    if (a.legalName) {
      const entered = ctx.filing.request.formation ? legalName(ctx) : undefined;
      const differs = entered && normalizeLabel(entered) !== normalizeLabel(a.legalName);
      detail.push(`legal name ${a.legalName}${differs ? ` (entered as ${entered.toUpperCase()})` : ""}`);
    }
    if (a.nameControl) detail.push(`name control ${a.nameControl}`);
    return { reference: a.ein, detail: detail.join("; ") };
  },
  async collectArtifacts(ctx) {
    const out: { kind: string; label: string; contentType: string; body: Buffer }[] = [];
    // The official notice, when digital delivery offers it this session: "Download EIN confirmation Letter [PDF]" (Dec 1).
    const named = /download ein confirmation letter/i;
    const loose = /download|confirmation letter|cp ?575/i;
    const exact = ctx.page.getByRole("button", { name: named }).or(ctx.page.getByRole("link", { name: named })).first();
    const dl = (await exact.count()) ? exact : ctx.page.getByRole("link", { name: loose }).or(ctx.page.getByRole("button", { name: loose })).first();
    if (await dl.count()) {
      try {
        const [download] = await Promise.all([ctx.page.waitForEvent("download", { timeout: 20_000 }), dl.click()]);
        // Local or Steel-hosted browser alike (a remote browser's file is not on this machine).
        const body = await readDownload(download);
        const notice = noticeName(download.suggestedFilename());
        const pdf = body.subarray(0, 5).toString("latin1") === "%PDF-";
        if (!pdf) await ctx.note(`the confirmation letter download is not a PDF (${download.suggestedFilename()}); saved as it came`);
        out.push({ kind: "cp575", label: `${notice} EIN confirmation letter`, contentType: pdf ? "application/pdf" : "application/octet-stream", body });
      } catch (e) {
        await ctx.note(`CP 575 download did not complete: ${(e as Error).message.split("\n")[0]}`);
      }
    } else if (ctx.filing.request.ein?.noticeDelivery !== "mail") {
      await ctx.note("no confirmation letter download was offered on the assignment page");
    }
    // The page itself, as evidence (distinct from the official notice). Named for what it is: after an
    // error past the click it may be the outage page, not EIN Assignment.
    const label = (await assignmentOn(ctx.page)).ein ? "EIN assignment page (printed)" : "IRS page after Submit EIN Request, no EIN shown (printed)";
    try {
      out.push({ kind: "other", label, contentType: "application/pdf", body: await ctx.page.pdf({ printBackground: true }) });
    } catch { /* page.pdf needs headless Chromium */ }
    return out;
  },
};
