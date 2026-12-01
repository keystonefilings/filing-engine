import type { Frame, Page } from "playwright";
import { hasCorpIndicator, hasLlcIndicator, renderName } from "../../domain/name.js";
import type { Address } from "../../domain/filing.js";
import type { ScreenStep, SiteAdapter, StepContext, SubmissionEvidence } from "../types.js";
import { TEXT_LIKE, type FieldDescriptor, type ScreenIntents } from "../../resolver/types.js";
import { tenantVaultKey } from "../../settings/accounts.js";
import { NY_BCL_PAYMENT, NY_SCREENS } from "./intents.js";
import { portalFlag, portalText, wantsPlainCopy } from "../../domain/portal-intake.js";
import { copyCc } from "../copies.js";
import {
  balanceAfterPick, checkDrawdownCovers, clickLink, money, NY_DOS_HOME_URL, openReplenish, pageErrors, pickDrawdown, replenish,
  whenDrawdownShown, whenShown,
} from "../ny-dos/common.js";
import { nyTaxOnShares } from "../../fees/table.js";

/**
 * NY DOS formation, signed in as the service company: a domestic LLC's Articles of Organization
 * or a domestic business corporation's Certificate of Incorporation. Built to the portal map of
 * 2026-11-24 (docs/portal-maps/ny-dos-corporations.md), screens A to F and M, and to the recording
 * of a real LLC filed on 2026-12-01 (docs/walks/ny-dos-2026-12-01.md), which showed the live labels
 * of the long form and Payment Information and mapped what follows "File Document".
 *
 * Every NY DOS filing starts by funding the service company's draw-down account with exactly
 * the filing's approved total (the prepay step, Screen M), then files and pays from that
 * account (Screen F). Two irreversible actions, in order: the deposit (Converge "Submit Payment")
 * and the filing ("File Document"). A run starts on the service company's home page (the ecorp
 * application), whose menu has "Replenish DD Account"; the formation pages (efiling) have only "Home".
 *
 * After "File Document" DOS greys the page for about 14 s, then shows "... - Confirmation" (efiling
 * page 22, its address carrying ssl_result_message=APPROVAL): "Your document has been submitted for
 * filing.", DOS ID, Entity Name, File Number. The run waits for it (bounded, never clicking again)
 * and counts the filing as submitted only on that page, with the DOS ID as its reference. The filing
 * receipt and the plain copy come only by e-mail, to the service company's distribution address.
 *
 * complete:false — dry runs only. A dry run fills the deposit (account and amount) without
 * authorizing it or touching a card, then files up to Payment Information and stops before
 * "File Document"; neither Payment Authorization box is ever ticked. Not built yet: the live
 * deposit (the card vault for the account's NY state fees is an open decision, entering a card
 * brings the engine into card-data scope, and the run executor confirms one irreversible click per
 * run, at its end). The prepay steps and the draw-down checks are shared with the other NY DOS
 * flows (adapters/ny-dos/common.ts).
 *
 * Par-value shares (Screen D1 "Share Value", walk 2026-11-18): Par Value is picked and the par
 * amount typed into the field that appears. DOS computes the Tax On Shares itself; the approval
 * quotes it from the share answers (fees/table.ts nyTaxOnShares) and the payment page's fee check
 * stops the run before File Document when the page shows a different amount.
 */

function formation(ctx: StepContext) {
  const f = ctx.filing.request.formation;
  if (!f) throw new Error("formation details missing");
  return f;
}
const isCorp = (ctx: StepContext) => formation(ctx).nyEntityType === "business_corporation";
/** The name as the client approved it, with its type indicator. */
const approvedName = (ctx: StepContext) => renderName(formation(ctx).name, "NY").nameField;
/** DOS shows a name as typed in one place and upper-cased in another: compare without case or spacing. */
const sameName = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toUpperCase() === b.replace(/\s+/g, " ").trim().toUpperCase();

// ---- Filing: Screens A to F (after the prepay deposit, Screen M) ----

const home: ScreenStep = {
  screen: NY_SCREENS.home,
  async fill() { /* service-company home */ },
  async advance(ctx) {
    await clickLink(ctx, /domestic business corporation \(for profit\) and domestic limited liability company/i, "Domestic Business Corporation (For Profit) and Domestic Limited Liability Company");
  },
};

const selection: ScreenStep = {
  screen: NY_SCREENS.selection,
  async fill() { /* two links */ },
  async advance(ctx) {
    if (isCorp(ctx)) await clickLink(ctx, /certificate of incorporation for a domestic business corporation/i, "Certificate of Incorporation for a Domestic Business Corporation");
    else await clickLink(ctx, /articles of organization for a domestic limited liability company/i, "Articles of Organization for a Domestic Limited Liability Company");
  },
};

const entityName: ScreenStep = {
  screen: NY_SCREENS.entityName,
  nameCheckGate: true, // NY only validates the type indicator here; the pre-run DOS database search is the real gate (decision 1).
  async fill(ctx) {
    const name = approvedName(ctx);
    if (isCorp(ctx) ? !hasCorpIndicator(name) : !hasLlcIndicator(name)) {
      throw new Error(`NY name lacks ${isCorp(ctx) ? "a corporation" : "an LLC"} type indicator`);
    }
    await ctx.set("entityName", name);
  },
  async advance(ctx) { await ctx.clickButton(/^continue/i); },
  async verify(ctx) {
    const text = await ctx.page.locator("body").innerText();
    if (/proposed entity name is unacceptable/i.test(text)) {
      const reason = /entity indicator evaluation:[^\n]*/i.exec(text)?.[0] ?? "see the page";
      throw new Error(`NY DOS rejected the proposed name (${reason.trim().slice(0, 160)})`);
    }
  },
};

/**
 * Ticks an optional clause's box ("Include following statement (not required by statute)") and
 * checks it stayed ticked. A clause the filing asks for is never skipped: a box that can't be found
 * stops the run (an unmatched optional field would otherwise be left alone without a word).
 */
async function tickClause(ctx: StepContext, screen: ScreenIntents, key: string, what: string) {
  const r = await ctx.resolve(screen);
  const box = r.field(key);
  if (!box?.visible) throw new Error(`NY DOS ${screen.title}: the box for ${what} is not on the page, so that statement can't be included`);
  await r.set(key, true);
  if (!(await ctx.resolve(screen)).field(key)?.checked) throw new Error(`NY DOS ${screen.title}: the box for ${what} did not stay ticked`);
}

/**
 * An address's second line (suite, floor, unit). The live form gives it no label of its own (the
 * Filer's shows a lone "*"): it is the box right under "Address", in the same section. When neither
 * a label nor that box is found, the run stops rather than drop the line.
 */
async function fillSecondLine(ctx: StepContext, screen: ScreenIntents, firstKey: string, secondKey: string, value: string, what: string) {
  const r = await ctx.resolve(screen);
  const labelled = r.field(secondKey);
  if (labelled?.visible && !labelled.disabled) { await r.set(secondKey, value); return; }
  const first = r.field(firstKey);
  if (!first) throw new Error(`NY DOS ${screen.title}: the ${what} address is not on the page`);
  const claimed = new Set(screen.intents.map((i) => r.field(i.key)?.ref).filter(Boolean));
  const at = r.fields.findIndex((f) => f.ref === first.ref);
  const next = r.fields.slice(at + 1).find((f) => f.visible && f.kind !== "button");
  if (!next || !TEXT_LIKE.has(next.kind) || next.disabled || claimed.has(next.ref) || (next.section ?? "") !== (first.section ?? "")) {
    throw new Error(`NY DOS ${screen.title}: no second line under the ${what} address, so its second line would be lost`);
  }
  await ctx.page.locator(`[data-ke-ref="${next.ref}"]`).fill(value);
}

/** One of the form's address blocks: `${prefix}Address1`, the second line, City, State, Postal Code. */
async function fillAddress(ctx: StepContext, screen: ScreenIntents, prefix: string, a: Address, what: string) {
  await (await ctx.resolve(screen)).set(`${prefix}Address1`, a.street1);
  if (a.street2) await fillSecondLine(ctx, screen, `${prefix}Address1`, `${prefix}Address2`, a.street2, what);
  const r = await ctx.resolve(screen);
  await r.set(`${prefix}City`, a.city);
  await r.set(`${prefix}State`, a.state);
  await r.set(`${prefix}Zip`, a.zip);
}

/** Service of process, the same block on both forms. */
async function fillServiceOfProcess(ctx: StepContext, screen: ScreenIntents) {
  const sop = formation(ctx).serviceOfProcess;
  if (!sop) throw new Error("NY requires service of process details");
  if (sop.mode === "manual" || sop.mode === "entity") {
    await ctx.set("sopMode", "Enter"); // preselected on the live page
    const s = await whenShown(ctx, screen, ["sopName", "sopAddress1", "sopCity", "sopZip"], "choosing to enter the service of process");
    if (sop.mode === "entity") {
      const address = sop.person?.address ?? formation(ctx).mainBusinessAddress;
      if (!address) throw new Error("NY service of process to the LLC itself needs its address (formation.mainBusinessAddress)");
      await nameTheEntity(ctx, screen);
      await fillAddress(ctx, screen, "sop", address, "service of process");
    } else {
      const p = sop.person!;
      await s.set("sopName", p.name);
      await fillAddress(ctx, screen, "sop", p.address!, "service of process");
    }
    if (sop.noticeEmail) {
      await tickClause(ctx, screen, "sopEmailClause", "the service of process e-mail statement");
      const e = await whenShown(ctx, screen, ["sopEmail", "sopEmailConfirm"], "ticking the service of process e-mail statement");
      await e.set("sopEmail", sop.noticeEmail);
      await e.set("sopEmailConfirm", sop.noticeEmail);
    }
  } else {
    if (!sop.serviceCompany) throw new Error("NY service of process: the service company is required");
    await ctx.set("sopMode", "Select");
    const s = await whenShown(ctx, screen, ["sopServiceCompany"], "choosing a service company");
    await s.set("sopServiceCompany", sop.serviceCompany);
  }
}

/**
 * Service of process to the entity itself: "THE LLC" (or "THE CORPORATION"), as the form's own button
 * fills it (Dec 1 recording). The button is pressed when it is there, the name typed when it is not,
 * and either way read back before the run goes on.
 */
async function nameTheEntity(ctx: StepContext, screen: ScreenIntents) {
  const name = isCorp(ctx) ? "THE CORPORATION" : "THE LLC";
  const button = ctx.page.getByRole("button", { name: isCorp(ctx) ? /^the corporation$/i : /^the llc$/i });
  if (await button.count()) await button.first().click();
  const shown = async () => ((await ctx.resolve(screen)).field("sopName")?.value ?? "").trim().toUpperCase();
  if ((await shown()) !== name) await (await ctx.resolve(screen)).set("sopName", name);
  const after = await shown();
  if (after !== name) throw new Error(`NY DOS ${screen.title}: the Service of Process Name reads "${after}", not "${name}"`);
  await ctx.note(`service of process: ${name}, at its own address`);
}

/** Filer block, the same on both forms. */
async function fillFiler(ctx: StepContext, screen: ScreenIntents) {
  const filer = formation(ctx).filer ?? ctx.tenant.filer;
  if (!filer?.address) throw new Error("NY filer name and address missing");
  await (await ctx.resolve(screen)).set("filerName", filer.name);
  await fillAddress(ctx, screen, "filer", filer.address, "filer");
}

/**
 * The entity's name on the long form. On the live LLC form (Dec 1) the box under "Limited Liability
 * Company Name" is empty and editable, though the heading above shows the name from Screen C: the
 * approved name is typed and read back. A name DOS carries over must be the approved one.
 */
async function fillFormName(ctx: StepContext, screen: ScreenIntents, key: "llcName" | "corpName") {
  const want = approvedName(ctx);
  const r = await ctx.resolve(screen);
  const box = r.field(key);
  if (!box) throw new Error(`NY DOS ${screen.title}: the name box is not on the page`);
  const carried = (box.value ?? "").trim();
  if (carried) {
    if (!sameName(carried, want)) throw new Error(`NY DOS form carries the name "${carried}", not the approved "${want}"`);
    return;
  }
  if (box.disabled) throw new Error(`NY DOS ${screen.title}: the name box is empty and can't be typed into`);
  await r.set(key, want);
  const typed = ((await ctx.resolve(screen)).field(key)?.value ?? "").trim();
  if (!sameName(typed, want)) throw new Error(`NY DOS ${screen.title}: the name box reads "${typed}" after typing the approved "${want}"`);
}

/** The effective-date box: by its label, else (live: no label) the one text box in the Effective Date section. */
async function whenDateBox(ctx: StepContext, screen: ScreenIntents, timeoutMs = 15_000): Promise<FieldDescriptor> {
  for (let waited = 0; ; waited += 500) {
    const r = await ctx.resolve(screen);
    const byLabel = r.field("effectiveDate");
    if (byLabel?.visible && !byLabel.disabled) return byLabel;
    const boxes = r.fields.filter((f) => TEXT_LIKE.has(f.kind) && f.visible && !f.disabled && /effective date/i.test(f.section ?? ""));
    if (boxes.length === 1) return boxes[0]!;
    if (waited >= timeoutMs) throw new Error(`NY DOS ${screen.title}: no date box after choosing "on" a date`);
    await ctx.page.waitForTimeout(500);
  }
}

async function fillEffectiveDate(ctx: StepContext, screen: ScreenIntents) {
  const f = formation(ctx);
  if (f.effectiveDate !== "specific") return; // upon filing: the clause stays off
  if (!f.effectiveDateValue) throw new Error("NY effective date: the date is missing");
  await tickClause(ctx, screen, "effectiveDateClause", "the effective date");
  const s = await whenShown(ctx, screen, ["effectiveDateMode"], "ticking the effective date clause");
  await s.set("effectiveDateMode", "On a date"); // the live option reads "on"
  const box = await whenDateBox(ctx, screen);
  await ctx.page.locator(`[data-ke-ref="${box.ref}"]`).fill(f.effectiveDateValue);
}

/** After Continue on a long form: APEX answers a refused form with "1 error has occurred" on the same page. */
async function verifyFormAccepted(ctx: StepContext, what: string) {
  const text = await ctx.page.locator("body").innerText().catch(() => "");
  if (!/\b\d+ errors? ha(?:s|ve) occurred\b/i.test(text)) return;
  throw new Error(`NY DOS did not accept the ${what}: ${(await pageErrors(ctx)) || "see the page"}`);
}

const llcForm: ScreenStep = {
  screen: NY_SCREENS.filing,
  async present(ctx) { return !isCorp(ctx); },
  async fill(ctx) {
    const f = formation(ctx);
    const screen = NY_SCREENS.filing;
    const organizer = f.organizer ?? ctx.tenant.organizer;
    if (!organizer?.address) throw new Error("NY organizer name and address missing");
    // The firm's default, or the client's own answer on the intake form (it was asked but not used before).
    if (ctx.client.checkboxDefaults.nyOpeningStatement || portalFlag(ctx.filing.request, "nyOpeningStatement")) await tickClause(ctx, screen, "openingStatement", "the opening statement");
    await fillFormName(ctx, screen, "llcName");
    if (f.name.englishTranslation) await ctx.set("englishTranslation", f.name.englishTranslation);
    const county = f.county ?? ctx.client.countyDefault;
    if (!county) throw new Error("NY requires the county");
    await ctx.set("county", county);
    await fillServiceOfProcess(ctx, screen);
    if (f.managementStructure) {
      await tickClause(ctx, screen, "managementClause", "the management structure");
      const m = await whenShown(ctx, screen, ["managementStructure"], "ticking the management structure clause");
      await m.set("managementStructure", f.managementStructure === "manager_managed" ? "One or more managers" : "One or more members");
    }
    await fillEffectiveDate(ctx, screen);
    // The Liability Statement (the LLC defends and indemnifies its members and managers): the filing's
    // own answer, else the intake form's box (asked but not used before), else the client company's default.
    if (f.nyLiabilityStatement ?? (portalFlag(ctx.filing.request, "nyLiabilityStatement") || ctx.client.checkboxDefaults.nyLiabilityStatement)) {
      await tickClause(ctx, screen, "liabilityStatement", "the liability statement");
    }
    await (await ctx.resolve(screen)).set("organizerName", organizer.name); // after the clauses above changed the page
    await fillAddress(ctx, screen, "organizer", organizer.address, "organizer");
    // STOP field: the typed signature is the organizer's name, under the client's approval of this filing.
    await (await ctx.resolve(screen)).set("signature", organizer.name);
    await fillFiler(ctx, screen);
  },
  async advance(ctx) { await ctx.clickButton(/^continue/i); },
  async verify(ctx) { await verifyFormAccepted(ctx, "Articles of Organization"); },
};

/**
 * The form shows "Tax On Shares $..." under Shares. It is recorded beside the approval's quote, as
 * evidence for the walk; the payment page's fee check is what stops a run on a different amount.
 */
async function noteTaxOnShares(ctx: StepContext, shares: number, parUsd: number | undefined) {
  const text = (await ctx.page.locator("body").innerText()).replace(/\s+/g, " ");
  const shown = /tax on shares\s*\$?\s*([\d,]+\.\d{2})/i.exec(text)?.[1];
  let quoted: string;
  try { quoted = `$${money(nyTaxOnShares(shares, parUsd))}`; } catch { quoted = "none in the fee table"; }
  await ctx.note(`shares: ${shares} ${parUsd ? `at $${parUsd} par` : "without par value"}; the form shows Tax On Shares ${shown ? `$${shown}` : "(not shown)"}; quoted ${quoted}`);
}

/** "Mary A Smith" -> first Mary, middle A, last Smith. */
function splitName(full: string) {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) throw new Error("the incorporator needs a first and last name");
  return { first: parts[0]!, middle: parts.length > 2 ? parts.slice(1, -1).join(" ") : undefined, last: parts[parts.length - 1]! };
}

const bclForm: ScreenStep = {
  screen: NY_SCREENS.bclFiling,
  async present(ctx) { return isCorp(ctx); },
  async fill(ctx) {
    const f = formation(ctx);
    const screen = NY_SCREENS.bclFiling;
    const inc = f.incorporator;
    if (!inc?.address) throw new Error("NY business corporation: incorporator name and address missing");
    if (!f.stockShares) throw new Error("NY business corporation: the number of shares is missing");
    if (ctx.client.checkboxDefaults.nyOpeningStatement) await tickClause(ctx, screen, "openingStatement", "the opening statement");
    await fillFormName(ctx, screen, "corpName");
    if (f.name.englishTranslation) await ctx.set("englishTranslation", f.name.englishTranslation);
    const county = f.county ?? ctx.client.countyDefault;
    if (!county) throw new Error("NY requires the county");
    await ctx.set("county", county);
    await ctx.set("shareCount", String(f.stockShares));
    if (f.stockParValueUsd) {
      await ctx.set("shareValue", "Par Value");
      const p = await whenShown(ctx, screen, ["parValue"], "choosing Par Value");
      await p.set("parValue", String(f.stockParValueUsd));
    } else {
      await ctx.set("shareValue", "No Par Value");
    }
    await noteTaxOnShares(ctx, f.stockShares, f.stockParValueUsd);
    await fillServiceOfProcess(ctx, screen);
    await fillEffectiveDate(ctx, screen);
    const s = await ctx.resolve(screen);
    const n = splitName(inc.name);
    await s.set("incFirstName", n.first);
    if (n.middle) await s.set("incMiddle", n.middle);
    await s.set("incLastName", n.last);
    await fillAddress(ctx, screen, "inc", inc.address, "incorporator");
    // STOP field. DOS: "The Name of the Incorporator and the Signature of the Incorporator must be the same."
    await (await ctx.resolve(screen)).set("signature", [n.first, n.middle, n.last].filter(Boolean).join(" "));
    await fillFiler(ctx, screen);
  },
  async advance(ctx) { await ctx.clickButton(/^continue/i); },
  async verify(ctx) { await verifyFormAccepted(ctx, "Certificate of Incorporation"); },
};

/** DOS's number for this transaction, carried in the wizard's addresses (p6_, p9_, p22_tra_record_id). */
export function traRecordId(url: string): string | undefined {
  try {
    for (const [k, v] of new URL(url).searchParams) if (/^p\d+_tra_record_id$/i.test(k) && /^\d+$/.test(v)) return v;
  } catch { /* not a URL */ }
  return undefined;
}

const review: ScreenStep = {
  screen: NY_SCREENS.review,
  async fill(ctx) {
    // The Preview's address names DOS's record of this transaction; Payment Information and the
    // Confirmation page carry the same number, which ties the confirmation to this filing.
    const id = traRecordId(ctx.page.url());
    if (!id) return;
    ctx.values.trackingNumber = id;
    await ctx.note(`DOS transaction record ${id} (Retrieve a Saved Transaction finds it if the run is cut off)`);
  },
  async advance(ctx) { await ctx.clickButton(/^continue/i); },
};

/** How long the run waits for the Confirmation page after File Document (about 14 s on Dec 1). */
export const FILE_DOCUMENT_WAIT_MS = 180_000;

/** The Confirmation page that follows File Document (Dec 1): its heading or address, and its first line. */
export function isNyConfirmation(text: string, url: string): boolean {
  if (!/your document has been submitted for filing/i.test(text)) return false;
  let path = "";
  try { path = new URL(url).pathname; } catch { /* not a URL */ }
  return /-\s*confirmation\b/i.test(text) || (/\/efiling\/22\/?$/.test(path) && /ssl_result_message=APPROVAL\b/i.test(url));
}

/**
 * Evidence from the Confirmation page: "DOS ID : <7 digits>", "Entity Name : <name as typed>",
 * "File Number : <12 digits>". Null when the page is not the confirmation. The DOS ID is the
 * reference. An entity name other than the approved one is said in the detail, not thrown away: the
 * filing happened. A page for another transaction record, or one with neither number, throws, so
 * the filing goes to reconciliation.
 */
export function readNyConfirmation(text: string, url: string, expected: { name: string; recordId?: string }): SubmissionEvidence | null {
  if (!isNyConfirmation(text, url)) return null;
  const dosId = /\bDOS ID\s*:?\s*(\d{4,10})\b/i.exec(text)?.[1];
  const fileNumber = /\bFile Number\s*:?\s*(\d{6,20})\b/i.exec(text)?.[1];
  let entity = /\bEntity Name\s*:[ \t]*([^\n]*)/i.exec(text)?.[1]?.trim() || /\bEntity Name\s*:\s*\n\s*([^\n]+)/i.exec(text)?.[1]?.trim();
  entity = entity?.replace(/\s+(?:File Number|DOS ID)\s*:.*$/i, "").trim();
  if (entity && /^(?:DOS ID|File Number)\b/i.test(entity)) entity = undefined;
  if (!dosId && !fileNumber) {
    throw new Error('NY DOS shows its Confirmation page ("Your document has been submitted for filing.") but no DOS ID or File Number could be read from it');
  }
  const record = traRecordId(url);
  if (expected.recordId && record && record !== expected.recordId) {
    throw new Error(`NY DOS's Confirmation page is for transaction record ${record}, not this filing's ${expected.recordId}`);
  }
  const parts = [`DOS ID ${dosId ?? "(not shown)"}`, `file number ${fileNumber ?? "(not shown)"}`, `entity name "${entity ?? "(not shown)"}"`];
  if (record) parts.push(`transaction record ${record}`);
  let detail = `NY DOS confirmation: ${parts.join(", ")}`;
  if (!entity) detail += `; no entity name shown to compare with the approved "${expected.name}"`;
  else if (!sameName(entity, expected.name)) detail += `; the entity name shown differs from the approved "${expected.name}"`;
  let ssl: string | null = null;
  try { for (const [k, v] of new URL(url).searchParams) if (/ssl_result_message$/i.test(k)) ssl = v; } catch { /* not a URL */ }
  if (ssl && ssl.toUpperCase() !== "APPROVAL") detail += `; the page's address reports ${ssl}`;
  return { reference: dosId ?? fileNumber, detail };
}

/** Whether the main frame has navigated since this was called. */
function watchNavigation(page: Page) {
  let navigated = false;
  const onNav = (f: Frame) => { if (f === page.mainFrame()) navigated = true; };
  page.on("framenavigated", onNav);
  return { navigated: () => navigated, stop: () => { page.off("framenavigated", onNav); } };
}

/**
 * Waits (bounded) for the Confirmation page, reading the page and never touching it. A new page
 * that shows APEX's "error has occurred" ends the wait early with DOS's message.
 */
async function waitForConfirmation(ctx: StepContext, nav: { navigated(): boolean } | null, timeoutMs: number): Promise<{ confirmed: boolean; shown?: string }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const text = await ctx.page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
    if (isNyConfirmation(text, ctx.page.url())) return { confirmed: true };
    if (nav?.navigated() && /\b\d+ errors? ha(?:s|ve) occurred\b/i.test(text)) return { confirmed: false, shown: (await pageErrors(ctx)) || "an error" };
    if (Date.now() >= deadline) return { confirmed: false, shown: (await pageErrors(ctx).catch(() => "")) || undefined };
    await ctx.page.waitForTimeout(1_000).catch(() => undefined);
  }
}

const payment: ScreenStep = {
  screen: NY_SCREENS.payment,
  async present(ctx) { return !isCorp(ctx); },
  paymentScreen: true, // the live fee check runs here before anything is submitted
  reviewScreen: true,  // the beta review gate stops here
  submitScreen: true,
  async fill(ctx) {
    const f = formation(ctx);
    const extras = f.additionalCertificates;
    const req = ctx.filing.request;
    // The firm's own reference and Cc address when its intake form gave them (intake.portal).
    await ctx.set("customerReference", (portalText(req, "customerReference") ?? ctx.filing.id).slice(0, 40));
    // V28: the firm (not the end client) gets the state's copy; see adapters/copies.ts.
    const cc = copyCc(ctx);
    if (cc) await ctx.set("ccEmail", cc);
    const ein = ctx.values.ein ?? ctx.filing.ein;
    if (ein && !/^00-0000000$/.test(ein)) await ctx.set("fein", ein);
    if (wantsPlainCopy(req)) await ctx.set("plainCopy", true);
    if (extras.certifiedCopy) await ctx.set("certifiedCopy", true);
    if (extras.certificateOfStanding) await ctx.set("certificateOfExistence", true);
    await ctx.set("paymentMethod", "Drawdown Account"); // preselected on the live page
  },
  async advance(ctx) {
    // The account is picked here, after the page was filled, captured for the client's approval
    // (decision 7) and fee-checked: picking it shows the service company's balance, which is not the
    // client's to see and differs between the dry run that captured the page (before the deposit) and
    // the live run (after it). The list has no label of its own (ny-dos/common.ts findDrawdownSelect);
    // the balance shows only after the pick, and must cover the approved total before File Document.
    await pickDrawdown(ctx, await whenDrawdownShown(ctx, NY_SCREENS.payment));
    await checkDrawdownCovers(ctx, await balanceAfterPick(ctx));
    const nav = watchNavigation(ctx.page);
    try {
      // Payment Authorization is ticked inside the guard, so a dry run never ticks it.
      await ctx.submit("File Document", async () => {
        await ctx.set("paymentAuthorization", true);
        await ctx.clickButton(/^file document$/i);
      });
      // Past the click. DOS greys the page (about 14 s on Dec 1), then shows the Confirmation page.
      // Wait for it, bounded, and never press File Document again.
      const outcome = await waitForConfirmation(ctx, nav, FILE_DOCUMENT_WAIT_MS);
      if (!outcome.confirmed) {
        throw new Error(nav.navigated() && outcome.shown
          ? `NY DOS answered File Document with: ${outcome.shown}. File Document was not pressed again; check the filing before anything else`
          : `NY DOS showed no Confirmation page ${FILE_DOCUMENT_WAIT_MS / 1000} s after File Document${outcome.shown ? ` (the page shows: ${outcome.shown})` : ""}. File Document was not pressed again; check the filing (Retrieve a Saved Transaction, the filing receipt e-mail) before anything else`);
      }
    } finally {
      nav.stop();
    }
  },
};

/** The same page for a business corporation, under its own screen (its fee lines differ). */
const bclPayment: ScreenStep = { ...payment, screen: NY_BCL_PAYMENT, async present(ctx) { return isCorp(ctx); } };

/** Counts the filing as submitted only on the Confirmation page, with the DOS ID as its reference. */
async function confirmNySubmission(ctx: StepContext): Promise<SubmissionEvidence | null> {
  // File Document's own step already waited for the page; a short wait more covers one still drawing.
  await waitForConfirmation(ctx, null, 30_000);
  const text = await ctx.page.locator("body").innerText().catch(() => "");
  return readNyConfirmation(text, ctx.page.url(), { name: approvedName(ctx), recordId: ctx.values.trackingNumber });
}

/**
 * The Confirmation page, printed: it offers no download, and the filing receipt and plain copy come
 * only by e-mail. Nothing is saved from any other page (a salvage after an error must not be labelled
 * as a confirmation).
 */
async function collectNyConfirmation(ctx: StepContext) {
  const text = await ctx.page.locator("body").innerText().catch(() => "");
  if (!isNyConfirmation(text, ctx.page.url())) return [];
  return [{ kind: "screenshot", label: "NY DOS confirmation page", contentType: "image/png", body: await ctx.page.screenshot({ fullPage: true }) }];
}

export const nyFormationAdapter: SiteAdapter = {
  site: "NY",
  key: "ny-formation",
  complete: false,
  // The service company's home page (ecorp), whose menu has "Replenish DD Account".
  entryUrl: () => process.env.NY_FORMATION_URL ?? NY_DOS_HOME_URL,
  profileKey: (ctx) => `ny:${ctx.tenant.tenantId}`,
  credentialKey: (ctx) => tenantVaultKey(ctx.tenant, ctx.tenant.nyGovCredentialKey),
  steps: [openReplenish, replenish, home, selection, entityName, llcForm, bclForm, review, payment, bclPayment],
  confirmSubmission: confirmNySubmission,
  collectArtifacts: collectNyConfirmation,
};
