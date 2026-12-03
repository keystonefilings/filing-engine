import { hasCorpIndicator, hasLlcIndicator, renderName } from "../../domain/name.js";
import type { ScreenStep, SiteAdapter, StepContext } from "../types.js";
import type { ScreenIntents } from "../../resolver/types.js";
import { tenantVaultKey } from "../../settings/accounts.js";
import { NY_BCL_PAYMENT, NY_SCREENS } from "./intents.js";
import { portalText, wantsPlainCopy } from "../../domain/portal-intake.js";
import { copyCc } from "../copies.js";
import { checkDrawdownCovers, clickLink, collectNyConfirmation, confirmNyFiling, money, openReplenish, pickDrawdown, replenish, whenShown } from "../ny-dos/common.js";
import { nyTaxOnShares } from "../../fees/table.js";

/**
 * NY DOS formation, signed in as the service company: a domestic LLC's Articles of Organization
 * or a domestic business corporation's Certificate of Incorporation. Built to the portal map of
 * 2026-11-24 (docs/portal-maps/ny-dos-corporations.md), screens A to F and M.
 *
 * Every NY DOS filing starts by funding the service company's draw-down account with exactly
 * the filing's approved total (the prepay step, Screen M), then files and pays from that
 * account (Screen F). Two irreversible actions, in order: the deposit (Elavon "Submit Payment")
 * and the filing ("File Document").
 *
 * complete:false — dry runs only. A dry run fills the deposit (account and amount) without
 * authorizing it or touching a card, then files up to Payment Information and stops before
 * "File Document"; neither Payment Authorization box is ever ticked. Not built yet: the live
 * deposit (the card vault for the account's NY state fees is an open decision, and entering a
 * card brings the engine into card-data scope). The page after "File Document" was seen on the
 * live filing of 2026-12-03 (Screen F2, docs/walks/ny-bcl-irs-corp-2026-12-03.md): the
 * confirmation reads its DOS ID and file number from there. The prepay steps and the draw-down
 * checks are shared with the other NY DOS flows (adapters/ny-dos/common.ts).
 *
 * Par-value shares (Screen D1 "Share Value", walk 2026-11-18): Par Value is picked and the par
 * amount typed into the field that appears. DOS computes the Tax On Shares itself. The approval
 * quotes it at $0 (fees/table.ts nyTaxOnShares; DOS charged $0.00 on the live filing of 2026-12-03)
 * and the payment page's fee check stops the run before File Document if the page shows a tax.
 */

function formation(ctx: StepContext) {
  const f = ctx.filing.request.formation;
  if (!f) throw new Error("formation details missing");
  return f;
}
const isCorp = (ctx: StepContext) => formation(ctx).nyEntityType === "business_corporation";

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
    const name = renderName(formation(ctx).name, "NY").nameField;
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

/** Service of process, the same block on both forms. */
async function fillServiceOfProcess(ctx: StepContext, screen: ScreenIntents) {
  const sop = formation(ctx).serviceOfProcess;
  if (!sop) throw new Error("NY requires service of process details");
  if (sop.mode === "manual") {
    await ctx.set("sopMode", "Enter");
    const s = await whenShown(ctx, screen, ["sopName", "sopAddress1", "sopCity", "sopZip"], "choosing to enter the service of process");
    const p = sop.person!;
    await s.set("sopName", p.name);
    await s.set("sopAddress1", p.address!.street1);
    if (p.address!.street2) await s.set("sopAddress2", p.address!.street2);
    await s.set("sopCity", p.address!.city);
    await s.set("sopState", p.address!.state);
    await s.set("sopZip", p.address!.zip);
    if (sop.noticeEmail) {
      await s.set("sopEmailClause", true);
      const e = await whenShown(ctx, screen, ["sopEmail", "sopEmailConfirm"], "the service of process e-mail statement");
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

/** Filer block, the same on both forms. */
async function fillFiler(ctx: StepContext, set: StepContext["set"]) {
  const filer = formation(ctx).filer ?? ctx.tenant.filer;
  if (!filer?.address) throw new Error("NY filer name and address missing");
  await set("filerName", filer.name);
  await set("filerAddress1", filer.address.street1);
  if (filer.address.street2) await set("filerAddress2", filer.address.street2);
  await set("filerCity", filer.address.city);
  await set("filerState", filer.address.state);
  await set("filerZip", filer.address.zip);
}

/**
 * The name on the long form must be the approved one. The 2026-11-24 recording showed it carried
 * over from Screen C, read-only; on the live filing of 2026-12-03 the corporation form opened with
 * the Name box empty and editable, and it was typed again. Empty: type the approved name. Filled:
 * it must be the approved name.
 */
async function carryName(ctx: StepContext, key: "llcName" | "corpName") {
  const f = ctx.field(key);
  const carried = f?.value?.trim();
  const want = renderName(formation(ctx).name, "NY").nameField;
  if (f && !carried && !f.disabled) {
    await ctx.set(key, want);
    await ctx.note("the form's Name box was empty; typed the approved name");
    return;
  }
  if (carried !== undefined && carried.toUpperCase() !== want.toUpperCase()) {
    throw new Error(`NY DOS form carries the name "${carried}", not the approved "${want}"`);
  }
}

async function fillEffectiveDate(ctx: StepContext, screen: ScreenIntents) {
  const f = formation(ctx);
  if (f.effectiveDate !== "specific") return; // upon filing: the clause stays off
  if (!f.effectiveDateValue) throw new Error("NY effective date: the date is missing");
  await ctx.set("effectiveDateClause", true);
  const s = await whenShown(ctx, screen, ["effectiveDateMode"], "the effective date clause");
  await s.set("effectiveDateMode", "On a date");
  const d = await whenShown(ctx, screen, ["effectiveDate"], "choosing a date");
  await d.set("effectiveDate", f.effectiveDateValue);
}

const llcForm: ScreenStep = {
  screen: NY_SCREENS.filing,
  async present(ctx) { return !isCorp(ctx); },
  async fill(ctx) {
    const f = formation(ctx);
    const organizer = f.organizer ?? ctx.tenant.organizer;
    if (!organizer?.address) throw new Error("NY organizer name and address missing");
    await carryName(ctx, "llcName");
    if (ctx.client.checkboxDefaults.nyOpeningStatement) await ctx.set("openingStatement", true);
    if (f.name.englishTranslation) await ctx.set("englishTranslation", f.name.englishTranslation);
    const county = f.county ?? ctx.client.countyDefault;
    if (!county) throw new Error("NY requires the county");
    await ctx.set("county", county);
    await fillServiceOfProcess(ctx, NY_SCREENS.filing);
    if (f.managementStructure) {
      await ctx.set("managementClause", true);
      const m = await whenShown(ctx, NY_SCREENS.filing, ["managementStructure"], "the management structure clause");
      await m.set("managementStructure", f.managementStructure === "manager_managed" ? "One or more managers" : "One or more members");
    }
    await fillEffectiveDate(ctx, NY_SCREENS.filing);
    const s = await ctx.resolve(NY_SCREENS.filing); // after the clauses above changed the page
    await s.set("organizerName", organizer.name);
    await s.set("organizerAddress1", organizer.address.street1);
    if (organizer.address.street2) await s.set("organizerAddress2", organizer.address.street2);
    await s.set("organizerCity", organizer.address.city);
    await s.set("organizerState", organizer.address.state);
    await s.set("organizerZip", organizer.address.zip);
    // STOP field: the typed signature is the organizer's name, under the client's approval of this filing.
    await s.set("signature", organizer.name);
    await fillFiler(ctx, s.set);
  },
  async advance(ctx) { await ctx.clickButton(/^continue/i); },
};

/**
 * The form shows "Tax On Shares $..." under Shares. It is recorded beside the approval's quote, as
 * evidence (par-value shares have not been seen live); the payment page's fee check is what stops a run on a different amount.
 */
async function noteTaxOnShares(ctx: StepContext, shares: number, parUsd: number | undefined) {
  const text = (await ctx.page.locator("body").innerText()).replace(/\s+/g, " ");
  const shown = /tax on shares\s*\$?\s*([\d,]+\.\d{2})/i.exec(text)?.[1];
  let quoted: string;
  try { quoted = `$${money(nyTaxOnShares())}`; } catch { quoted = "none in the fee table"; }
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
    const inc = f.incorporator;
    if (!inc?.address) throw new Error("NY business corporation: incorporator name and address missing");
    if (!f.stockShares) throw new Error("NY business corporation: the number of shares is missing");
    await carryName(ctx, "corpName");
    if (ctx.client.checkboxDefaults.nyOpeningStatement) await ctx.set("openingStatement", true);
    if (f.name.englishTranslation) await ctx.set("englishTranslation", f.name.englishTranslation);
    const county = f.county ?? ctx.client.countyDefault;
    if (!county) throw new Error("NY requires the county");
    await ctx.set("county", county);
    await ctx.set("shareCount", String(f.stockShares));
    if (f.stockParValueUsd) {
      await ctx.set("shareValue", "Par Value");
      const p = await whenShown(ctx, NY_SCREENS.bclFiling, ["parValue"], "choosing Par Value");
      await p.set("parValue", String(f.stockParValueUsd));
    } else {
      await ctx.set("shareValue", "No Par Value");
    }
    await noteTaxOnShares(ctx, f.stockShares, f.stockParValueUsd);
    await fillServiceOfProcess(ctx, NY_SCREENS.bclFiling);
    await fillEffectiveDate(ctx, NY_SCREENS.bclFiling);
    const s = await ctx.resolve(NY_SCREENS.bclFiling);
    const n = splitName(inc.name);
    await s.set("incFirstName", n.first);
    if (n.middle) await s.set("incMiddle", n.middle);
    await s.set("incLastName", n.last);
    await s.set("incAddress1", inc.address.street1);
    if (inc.address.street2) await s.set("incAddress2", inc.address.street2);
    await s.set("incCity", inc.address.city);
    await s.set("incState", inc.address.state);
    await s.set("incZip", inc.address.zip);
    // STOP field. DOS: "The Name of the Incorporator and the Signature of the Incorporator must be the same."
    await s.set("signature", [n.first, n.middle, n.last].filter(Boolean).join(" "));
    await fillFiler(ctx, s.set);
  },
  async advance(ctx) { await ctx.clickButton(/^continue/i); },
};

const review: ScreenStep = {
  screen: NY_SCREENS.review,
  async fill() { /* rendered preview */ },
  async advance(ctx) { await ctx.clickButton(/^continue/i); },
};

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
    if (ein && !/^00-0000000$/.test(ein)) {
      // On both recordings the FEIN box was greyed out like the page's other disabled boxes.
      if (ctx.field("fein")?.disabled) await ctx.note("the FEIN box is disabled on this page; the EIN was not entered");
      else await ctx.set("fein", ein);
    }
    if (wantsPlainCopy(req)) await ctx.set("plainCopy", true);
    if (extras.certifiedCopy) await ctx.set("certifiedCopy", true);
    if (extras.certificateOfStanding) await ctx.set("certificateOfExistence", true);
    await ctx.set("paymentMethod", "Drawdown Account");
    const s = await whenShown(ctx, NY_SCREENS.payment, ["drawdownAccount"], "choosing the draw-down account");
    await pickDrawdown(ctx, s.set, s.field);
    // The deposit funded exactly this total; the page's total is checked against the approval next.
    await checkDrawdownCovers(ctx);
  },
  async advance(ctx) {
    // Payment Authorization is ticked inside the guard, so a dry run never ticks it.
    await ctx.submit("File Document", async () => {
      await ctx.set("paymentAuthorization", true);
      await ctx.clickButton(/^file document$/i);
    });
  },
};

/** The same page for a business corporation, under its own screen (its fee lines differ). */
const bclPayment: ScreenStep = { ...payment, screen: NY_BCL_PAYMENT, async present(ctx) { return isCorp(ctx); } };

export const nyFormationAdapter: SiteAdapter = {
  site: "NY",
  key: "ny-formation",
  complete: false,
  entryUrl: () => process.env.NY_FORMATION_URL ?? "https://filings.dos.ny.gov/ords/r/corpanc/efiling/1",
  profileKey: (ctx) => `ny:${ctx.tenant.tenantId}`,
  credentialKey: (ctx) => tenantVaultKey(ctx.tenant, ctx.tenant.nyGovCredentialKey),
  steps: [openReplenish, replenish, home, selection, entityName, llcForm, bclForm, review, payment, bclPayment],
  async confirmSubmission(ctx) {
    return confirmNyFiling(ctx, renderName(formation(ctx).name, "NY").nameField);
  },
  collectArtifacts: collectNyConfirmation,
};
