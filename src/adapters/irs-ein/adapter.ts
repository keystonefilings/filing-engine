import { readDownload } from "../../browser/harness.js";
import type { ScreenStep, SiteAdapter, StepContext } from "../types.js";
import type { ScreenIntents } from "../../resolver/types.js";
import { IRS_ACTIVITY_CATEGORIES, IRS_OTHER_ACTIVITIES, IRS_SCREENS, IRS_START, IRS_UNAVAILABLE } from "./intents.js";
import { stateName } from "../../domain/usStates.js";
import { portalText } from "../../domain/portal-intake.js";

/**
 * IRS EIN Assistant (sa.www4.irs.gov/applyein), domestic LLC route, built to the portal map
 * of 2026-11-24 (docs/portal-maps/irs-ein-online.md, walked to "Submit EIN Request") and the
 * owner-route walk of 2026-11-18 (docs/walks/ny-irs-2026-11-18.md); domestic corporation route
 * from the live walk of 2026-12-03 (docs/walks/ny-bcl-irs-corp-2026-12-03.md, also walked to
 * "Submit EIN Request").
 *
 * Pages: (Before You Begin) -> Legal Structure -> Identity -> (designee) -> Addresses ->
 * Additional Details -> business activity -> Review & Submit -> EIN Assignment. Two pages build
 * themselves as they are answered: Legal Structure reveals the member count and physical state
 * after "LLC", then the reason; Additional Details reveals the employee questions after Yes to
 * W-2 employees. Those parts are filled after they appear, with no Continue between them (a
 * Continue with a part unanswered gets "Selection is required"). "Submit EIN Request" is the
 * irreversible click: a dry run stops there, a real run records a submit intent first and needs
 * an approval.
 *
 * A corporation (a NY business corporation, an NJ for-profit or a Florida profit corporation)
 * takes "Corporations" then "Corporation" on Legal Structure, with no member count; its Identity,
 * Addresses and Additional Details pages word their questions for the corporation, add a
 * "Care of" name and a closing month, and so have screens of their own.
 *
 * When the assistant is down it shows /applyein/serviceUnavailable ("... online is currently
 * unavailable"), even inside its published hours (seen 2026-12-03 right after Submit EIN Request).
 * Before the submit click that stops the run with nothing sent; after it, the open submit intent
 * sends the filing to reconciliation, because the IRS may or may not have taken the application.
 *
 * The SSN/ITIN goes only into the Identity field. Identity and Review are sensitive screens:
 * screenshots are masked and DOM snapshots stripped (browser/recorder.ts), and nothing here
 * notes or logs the number.
 *
 * complete:false — dry runs only, until a supervised dry run on the live site (through Steel,
 * whose network the IRS serves) confirms the labels and how the pages reveal their questions.
 * Not mapped yet: the third-party designee branch, the separate mailing block, the address-
 * suggestion dialog, the other corporation types (S corporation, personal service corporation,
 * REIT, RIC, settlement fund), the follow-ups after Other > anything but Service, and the EIN
 * Assignment / CP 575 screen.
 */

const CONTINUE = /^(continue|next)\b/i;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const REASON_LABEL = {
  new_business: "Started a new business",
  hired_employees: "Hired employees",
  banking: "Banking purposes",
  changed_organization: "Changed type of organization",
  purchased_business: "Purchased active business",
} as const;
const ROLE_LABEL = {
  llc: {
    owner: "I am one of the owners, members, or the managing member of this LLC.",
    third_party_designee: "I am a third party applying for an EIN on behalf of this LLC",
  },
  corporation: {
    owner: "I am the president, CEO, or other corporate officer who can legally bind the corporation.",
    third_party_designee: "I am a third party applying for an EIN on behalf of this corporation",
  },
} as const;
const NAME_SUFFIXES = new Set(["DDS", "MD", "PHD", "JR", "SR", "I", "II", "III", "IV", "V", "VI"]);

const digits = (s: string) => s.replace(/\D/g, "");
const yesNo = (b: boolean) => (b ? "Yes" : "No");

function einReq(ctx: StepContext) {
  const e = ctx.filing.request.ein;
  if (!e) throw new Error("EIN request details missing");
  return e;
}
function entity(ctx: StepContext) {
  const f = ctx.filing.request.formation;
  if (!f) throw new Error("the entity's details (formation) are missing");
  return f;
}

export type EinEntityKind = "llc" | "corporation";

/** Which branch of the interview the entity takes: the IRS asks an LLC and a corporation different questions. */
export function einEntityKind(f: { nyEntityType?: string; njEntityType?: string; floridaEntityType?: string }): EinEntityKind {
  if (f.nyEntityType === "business_corporation" || f.njEntityType === "for_profit_corporation" || f.floridaEntityType === "profit_corporation") return "corporation";
  if (f.floridaEntityType && f.floridaEntityType !== "llc") {
    throw new Error("the IRS adapter maps the LLC and corporation routes only; the partnership branch is not walked yet");
  }
  return "llc";
}
const kindOf = (ctx: StepContext) => einEntityKind(entity(ctx));
function responsibleParty(ctx: StepContext) {
  const r = einReq(ctx).responsibleParty;
  if (!r) throw new Error("the EIN responsible party is missing");
  return r;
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

/** State selectors list codes on some screens and names on others: try the code, then the name. */
async function setState(set: StepContext["set"], key: string, code: string) {
  try { await set(key, code); } catch { await set(key, stateName(code)); }
}
/** Month selectors: try the month name, then the two-digit number. */
async function setMonth(set: StepContext["set"], key: string, month: number) {
  try { await set(key, MONTHS[month - 1]!); } catch { await set(key, String(month).padStart(2, "0")); }
}

/** One page's questions, matched together so a revealed question never takes another's field. */
const onePage = (base: ScreenIntents, ...parts: ScreenIntents[]): ScreenIntents => ({ ...base, intents: [base, ...parts].flatMap((p) => p.intents) });
const LEGAL_STRUCTURE_PAGE = onePage(IRS_SCREENS.legalStructure, IRS_SCREENS.llcMembers, IRS_SCREENS.reason);
const CORP_STRUCTURE_PAGE = onePage(IRS_SCREENS.legalStructure, IRS_SCREENS.corpType, IRS_SCREENS.reason);
/** Everything on Additional Details at load: the entity and the five Yes/No questions. */
const DETAILS_PAGE = onePage(IRS_SCREENS.details, IRS_SCREENS.regulatory);
const CORP_DETAILS_PAGE = onePage(IRS_SCREENS.corpDetails, IRS_SCREENS.regulatory);
const ACTIVITY_PAGE = onePage(IRS_SCREENS.activity, IRS_SCREENS.otherActivity);

/** The assistant's "currently unavailable" page (IRS_UNAVAILABLE), by its address or its words. */
export async function irsUnavailable(ctx: Pick<StepContext, "page">): Promise<boolean> {
  if (/\/applyein\/serviceunavailable/i.test(ctx.page.url())) return true;
  return IRS_UNAVAILABLE.test(await ctx.page.locator("body").innerText().catch(() => ""));
}
/** Before "Submit EIN Request": nothing was sent, so the filing can simply be run again later. */
async function stopIfUnavailable(ctx: StepContext, where: string) {
  if (await irsUnavailable(ctx)) {
    throw new Error(`IRS EIN assistant is currently unavailable ("the system is experiencing technical difficulties", at ${where}); nothing was submitted, try again later`);
  }
}
/** After "Submit EIN Request": the IRS may have taken the application without showing the EIN. */
export const IRS_UNAVAILABLE_AFTER_SUBMIT =
  "the IRS answered Submit EIN Request with its \"currently unavailable\" page and showed no EIN; it may or may not have taken the application, so check with the IRS before applying again (one EIN per responsible party per day)";
/** Every page before the submit click checks, after its Continue, that the assistant did not go down. */
const guarded = (s: ScreenStep): ScreenStep => ({
  ...s,
  async verify(ctx) {
    await stopIfUnavailable(ctx, `after ${s.screen.title}`);
    if (s.verify) await s.verify(ctx);
  },
});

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

/** The LLC's start date: the stated one; for an in-run EIN on a new filing, the effective date or the run date. */
function startDate(ctx: StepContext): { month: number; year: number } {
  const e = einReq(ctx);
  const f = entity(ctx);
  const iso = e.startDate ?? (f.effectiveDate === "specific" ? f.effectiveDateValue : undefined);
  if (iso) { const [y, m] = iso.split("-"); return { year: Number(y), month: Number(m) }; }
  if (ctx.filing.request.type === "ein_only") throw new Error("an EIN-only filing needs the entity's start date (ein.startDate)");
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

const start: ScreenStep = {
  screen: IRS_START,
  async present(ctx) {
    await stopIfUnavailable(ctx, "the start page");
    const begin = ctx.page.getByRole("button", { name: /begin application|apply online now/i })
      .or(ctx.page.getByRole("link", { name: /begin application|apply online now/i }));
    return (await begin.count()) > 0;
  },
  async fill() { /* landing page */ },
  async advance(ctx) { await ctx.clickButton(/begin application|apply online now/i); },
};

const legalStructure: ScreenStep = {
  screen: IRS_SCREENS.legalStructure, // at load only the structure question shows
  async fill(ctx) {
    const f = entity(ctx);
    const e = einReq(ctx);
    if (kindOf(ctx) === "corporation") {
      // Live 2026-12-03: "You have chosen Corporations", the type of corporation, an inline box
      // confirming it, then the reason; no member count or state.
      await ctx.set("legalStructure", "Corporations");
      await acknowledgeInfo(ctx);
      const type = await whenShown(ctx, CORP_STRUCTURE_PAGE, ["corpType"], "choosing Corporations");
      await type.set("corpType", "Corporation");
      await acknowledgeInfo(ctx);
      const why = await whenShown(ctx, CORP_STRUCTURE_PAGE, ["reason"], "choosing Corporation");
      await why.set("reason", REASON_LABEL[e.reason]);
      return;
    }
    await ctx.set("legalStructure", "Limited Liability Company (LLC)");
    await acknowledgeInfo(ctx);
    const members = await whenShown(ctx, LEGAL_STRUCTURE_PAGE, ["memberCount", "physicalState"], "choosing LLC");
    await members.set("memberCount", String(e.memberCount ?? Math.max(1, f.members.length)));
    const physical = e.physicalState ?? f.mainBusinessAddress?.state;
    if (!physical) throw new Error("the EIN interview needs the LLC's physical state");
    await setState(members.set, "physicalState", physical);
    // Spousal / community-property question (two-member LLCs in some states): not mapped yet.
    await acknowledgeInfo(ctx);
    const why = await whenShown(ctx, LEGAL_STRUCTURE_PAGE, ["reason"], "the member count and state");
    await why.set("reason", REASON_LABEL[e.reason]);
  },
  async advance(ctx) { await ctx.clickButton(CONTINUE); },
};

/** Identity: the same person fields for both; the role answers name the LLC or the corporation. */
function identityStep(kind: EinEntityKind): ScreenStep {
  return {
    screen: kind === "corporation" ? IRS_SCREENS.corpIdentity : IRS_SCREENS.identity,
    sensitive: true,
    async present(ctx) { return kindOf(ctx) === kind; },
    async fill(ctx) {
      const r = responsibleParty(ctx);
      const n = splitPersonName(r.name);
      await ctx.set("rpFirstName", n.first);
      if (n.middle) await ctx.set("rpMiddle", n.middle);
      await ctx.set("rpLastName", n.last);
      if (n.suffix) await ctx.set("rpSuffix", n.suffix);
      await ctx.set("rpSsn", digits(r.ssn));
      await ctx.set("applicantRole", ROLE_LABEL[kind][einReq(ctx).applicantRole]);
      await ctx.note("responsible party entered (SSN/ITIN masked)");
    },
    async advance(ctx) { await ctx.clickButton(CONTINUE); },
  };
}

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
    await setState(ctx.set, "designeeState", who.address.state);
    await ctx.set("designeeZip", who.address.zip.slice(0, 5));
    await ctx.set("designeePhone", digits(contact.phone).slice(-10));
  },
  async advance(ctx) { await ctx.clickButton(CONTINUE); },
};

function addressStep(kind: EinEntityKind): ScreenStep {
  const screen = kind === "corporation" ? IRS_SCREENS.corpAddress : IRS_SCREENS.address;
  return {
    screen,
    async present(ctx) { return kindOf(ctx) === kind; },
    async fill(ctx) {
      const f = entity(ctx);
      const e = einReq(ctx);
      const a = f.mainBusinessAddress;
      if (!a) throw new Error("the EIN interview needs the entity's physical address (formation.mainBusinessAddress)");
      await ctx.set("street", [a.street1, a.street2].filter(Boolean).join(" "));
      await ctx.set("city", a.city);
      await setState(ctx.set, "state", a.state);
      await ctx.set("zip", a.zip.slice(0, 5));
      await ctx.set("phone", digits(e.responsibleParty?.phone ?? ctx.filing.request.contact.phone).slice(-10));
      if (e.careOfName) {
        // The corporation's page asks for a "Care of" name (left empty on the live walk).
        if (ctx.field("careOf")) await ctx.set("careOf", irsName(e.careOfName));
        else await ctx.note("the Addresses page has no \"Care of\" box; the care-of name was not entered");
      }
      const mail = e.mailingAddress;
      await ctx.set("hasMailing", yesNo(!!mail));
      if (mail) {
        // The mailing fields appear on the same screen after "Yes". Match both sets together so
        // identical labels ("City", "State") resolve physical-first, mailing-second.
        const both = await ctx.resolve({ ...screen, intents: [...screen.intents, ...IRS_SCREENS.mailing.intents] });
        await both.set("mailStreet", [mail.street1, mail.street2].filter(Boolean).join(" "));
        await both.set("mailCity", mail.city);
        await setState(both.set, "mailState", mail.state);
        await both.set("mailZip", mail.zip.slice(0, 5));
        await both.set("mailCountry", "United States");
      }
    },
    async advance(ctx) { await ctx.clickButton(CONTINUE); },
    async verify(ctx) {
      // The IRS may offer a corrected address. Keep the entered one and note it for the approval record.
      const keep = ctx.page.getByRole("button", { name: /use (the )?address (i|you) entered|keep (my|the) address/i });
      if (await keep.count()) {
        await ctx.note("IRS suggested an address correction; kept the entered address");
        await ctx.actAndSettle(() => keep.first().click());
      }
    },
  };
}

function detailsStep(kind: EinEntityKind): ScreenStep {
  const page = kind === "corporation" ? CORP_DETAILS_PAGE : DETAILS_PAGE;
  return {
    screen: page,
    async present(ctx) { return kindOf(ctx) === kind; },
    async fill(ctx) {
      const f = entity(ctx);
      const e = einReq(ctx);
      // "." is not allowed: "Hudson Ledger Inc." goes in as "Hudson Ledger Inc".
      const legalName = irsName(`${f.name.baseName} ${f.name.designator}`);
      if (kind === "corporation" && /\b(P?LLC|LC)$/i.test(legalName)) {
        throw new Error(`the IRS does not take a corporation's legal name ending in LLC, PLLC or LC ("${legalName}")`);
      }
      await ctx.set("legalName", legalName);
      if (e.tradeName) await ctx.set("tradeName", irsName(e.tradeName));
      const county = e.county ?? f.county;
      if (!county) throw new Error("the EIN interview needs the entity's physical county (ein.county)");
      await ctx.set("county", county);
      const physical = e.physicalState ?? f.mainBusinessAddress?.state;
      if (physical) await setState(ctx.set, "physicalStateDetail", physical);
      if (!e.formationState) throw new Error("the EIN interview needs the formation state (ein.formationState)");
      await setState(ctx.set, "formationState", e.formationState);
      const sd = startDate(ctx);
      await setMonth(ctx.set, "startMonth", sd.month);
      await ctx.set("startYear", String(sd.year));
      if (kind === "corporation") await setMonth(ctx.set, "closingMonth", e.closingMonth);

      // "Tell us more about the LLC" (or the Corporation): five Yes/No questions on the same page.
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
      const s2 = await whenShown(ctx, onePage(page, IRS_SCREENS.employees), ["firstWagesMonth", "firstWagesYear", "lowLiability"], "Yes to W-2 employees");
      const [y, m] = emp.firstWages.split("-");
      await setMonth(s2.set, "firstWagesMonth", Number(m));
      await s2.set("firstWagesYear", y!);
      if (emp.agriculturalCount !== undefined) await s2.set("agriculturalCount", String(emp.agriculturalCount));
      if (emp.otherCount !== undefined) await s2.set("otherCount", String(emp.otherCount));
      await s2.set("lowLiability", yesNo(emp.lowAnnualLiability));
    },
    async advance(ctx) { await ctx.clickButton(CONTINUE); },
  };
}

const activity: ScreenStep = {
  screen: IRS_SCREENS.activity,
  async fill(ctx) {
    const a = einReq(ctx).businessActivity;
    if (!a?.category) throw new Error("the principal business activity is required (ein.businessActivity)");
    const category = IRS_ACTIVITY_CATEGORIES.find((c) => c.toLowerCase() === a.category.toLowerCase());
    if (!category) throw new Error(`"${a.category}" is not one of the IRS activity categories (${IRS_ACTIVITY_CATEGORIES.join(", ")})`);
    await ctx.set("activityCategory", category);
    if (category === "Other") {
      // Live 2026-12-03: "Tell us more about your Other activities", then a question per answer.
      const other = a.otherActivity ?? portalText(ctx.filing.request, "irsOtherActivity");
      const pick = IRS_OTHER_ACTIVITIES.find((o) => o.toLowerCase() === other?.toLowerCase());
      if (!pick) throw new Error(`"Other" asks for the primary activity next (ein.businessActivity.otherActivity: ${IRS_OTHER_ACTIVITIES.join(", ")})`);
      const s = await whenShown(ctx, ACTIVITY_PAGE, ["otherActivity"], "choosing Other");
      await s.set("otherActivity", pick);
      if (pick !== "Service") throw new Error(`the questions after Other > ${pick} are not walked yet; only Other > Service is mapped`);
      if (!a.detail) throw new Error("Other > Service asks for the primary service provided (ein.businessActivity.detail)");
      const s2 = await whenShown(ctx, ACTIVITY_PAGE, ["primaryService"], "choosing Service");
      await s2.set("primaryService", a.detail);
      return;
    }
    if (a.detail) {
      // The follow-up appears a moment after the category (when the category has one).
      let s = await ctx.resolve(IRS_SCREENS.activity);
      for (let waited = 0; !s.field("activityDetail")?.visible && waited < 5_000; waited += 500) {
        await ctx.page.waitForTimeout(500);
        s = await ctx.resolve(IRS_SCREENS.activity);
      }
      if (s.field("activityDetail")?.visible) await s.set("activityDetail", a.detail);
      else await ctx.note(`no follow-up question appeared after ${category}; the activity detail was not entered`);
    }
  },
  async advance(ctx) { await ctx.clickButton(CONTINUE); },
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
  },
  async advance(ctx) {
    await ctx.submit("Submit EIN Request", () => ctx.clickButton(/submit ein request/i));
  },
  async verify(ctx) {
    // Past the click: the submit intent is open, so this sends the filing to reconciliation.
    if (await irsUnavailable(ctx)) throw new Error(IRS_UNAVAILABLE_AFTER_SUBMIT);
  },
};

const assignment: ScreenStep = {
  screen: IRS_SCREENS.assignment,
  async fill(ctx) {
    const text = await ctx.page.locator("body").innerText();
    const m = /\b(\d{2}-\d{7})\b/.exec(text);
    if (!m) throw new Error(IRS_UNAVAILABLE.test(text) ? IRS_UNAVAILABLE_AFTER_SUBMIT : "EIN not found on the IRS assignment page");
    ctx.values.ein = m[1]!;
    await ctx.note("EIN assigned");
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
  steps: [
    start,
    ...[
      legalStructure,
      identityStep("llc"), identityStep("corporation"),
      designee,
      addressStep("llc"), addressStep("corporation"),
      detailsStep("llc"), detailsStep("corporation"),
      activity,
    ].map(guarded),
    review, assignment,
  ],
  async confirmSubmission(ctx) {
    // Evidence is the EIN printed on the assignment page itself, not a value carried in memory.
    if (await irsUnavailable(ctx)) return null;
    const m = /\b(\d{2}-\d{7})\b/.exec(await ctx.page.locator("body").innerText());
    return m ? { reference: m[1]!, detail: "EIN shown on the IRS assignment page" } : null;
  },
  async collectArtifacts(ctx) {
    const out: { kind: string; label: string; contentType: string; body: Buffer }[] = [];
    // The official notice, when digital delivery offers it this session.
    const dl = ctx.page.getByRole("link", { name: /download|confirmation letter|cp ?575/i })
      .or(ctx.page.getByRole("button", { name: /download|confirmation letter|cp ?575/i })).first();
    if (await dl.count()) {
      try {
        const [download] = await Promise.all([ctx.page.waitForEvent("download", { timeout: 20_000 }), dl.click()]);
        // Local or Steel-hosted browser alike (a remote browser's file is not on this machine).
        out.push({ kind: "cp575", label: "CP 575 EIN confirmation letter", contentType: "application/pdf", body: await readDownload(download) });
      } catch (e) {
        await ctx.note(`CP 575 download did not complete: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    // The assignment page itself, as evidence (distinct from the official notice).
    try {
      out.push({ kind: "other", label: "EIN assignment page (printed)", contentType: "application/pdf", body: await ctx.page.pdf({ printBackground: true }) });
    } catch { /* page.pdf needs headless Chromium */ }
    return out;
  },
};
