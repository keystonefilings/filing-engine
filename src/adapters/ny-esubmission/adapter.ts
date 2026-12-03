import { mkdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PaperUploadDetails } from "../../domain/filing.js";
import { fillNyForm, formSignerName } from "../../pdf-forms/ny-dos.js";
import { appendDocuments, documentRefs } from "../../documents/supporting.js";
import { assumedNameCountyCounts } from "../../fees/paper-upload.js";
import { tenantVaultKey } from "../../settings/accounts.js";
import type { ScreenIntents } from "../../resolver/types.js";
import type { ScreenStep, SiteAdapter, StepContext, SubmissionEvidence } from "../types.js";
import { NY_ESUBMISSION_SCREENS } from "../ny-formation/intents.js";
import { copyCc } from "../copies.js";
import { drawdownPaymentStep, openReplenish, recordPaymentScreen, replenish } from "../ny-dos/common.js";

/**
 * NY DOS E-Submission (docs/portal-maps/ny-dos-corporations.md, Screen L): the engine fills the
 * state's own PDF form, signs it only when the client approved the filing, and uploads it.
 *
 *   prepay deposit (Screen M) → home → Certificate of Assumed Name: entity selection (search by DOS
 *   ID or name, pick the row) → Filing Selection (DOS fills the category and entity type from the
 *   record; the engine picks the filing type) / Application for Authority: Filing Selection →
 *   Proposed Entity Name → Filing Information (upload, counties, level of service, copies) →
 *   Payment (draw-down account, Payment Authorization, Submit = FINAL) → Filing Results (Work Order
 *   Number)
 *
 * The assumed-name route was walked live on 2026-12-03 for a business corporation
 * (docs/walks/ny-bcl-irs-corp-2026-12-03.md, part 3), to "Submission Success". The Application for
 * Authority route is still from the first recording. complete:false keeps both to dry runs until
 * the live deposit (Screen M) is built.
 */

function upload(ctx: StepContext): PaperUploadDetails {
  const u = ctx.filing.request.paperUpload;
  if (!u) throw new Error("paperUpload details missing");
  return u;
}

const ROUTE: Record<PaperUploadDetails["form"], { entry: RegExp; category: string; entityType: string; filingType: RegExp }> = {
  ny_application_for_authority: { entry: /initial organization filing/i, category: "FOREIGN", entityType: "Business Corporation", filingType: /application for authority/i },
  // The category and entity type come from the DOS record once the entity is picked.
  ny_assumed_name: { entry: /^assumed name filing$/i, category: "DOMESTIC", entityType: "Limited Liability Company", filingType: /certificate of assumed name/i },
};

const ENTITY_TYPE_FOR_LAW: Record<string, string> = {
  business_corporation: "Business Corporation",
  limited_liability_company: "Limited Liability Company",
  not_for_profit_corporation: "Not-for-Profit Corporation",
  revised_limited_partnership: "Limited Partnership",
  religious_corporations: "Religious Corporation",
};

/** "Hudson Ledger Inc." and "HUDSON LEDGER INC" are the same name: letters and digits only, upper case. */
const nameKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const PLEASE_SELECT = /please make a selection|select one|^$/i;

const HOME: ScreenIntents = { screenKey: "ny.esub.home", title: "On-Line Filing System home (service company)", intents: [] };
const ENTITY_SELECTION: ScreenIntents = {
  screenKey: "ny.esub.entity_selection",
  title: "E-Submission Amendment Entity Selection",
  intents: [
    // Typing in one box greys out the other (live 2026-12-03): the engine fills only one.
    { key: "dosId", labels: ["DOS ID"], kinds: ["text"], required: false },
    { key: "entityName", labels: ["Entity Name"], kinds: ["text"], required: false },
  ],
};
/** Screen L4: the draw-down payment page; its fee lines follow the form and the request. */
const PAYMENT: ScreenIntents = { ...recordPaymentScreen("ny.esub.payment", "Payment"), dynamicPrices: ["fee", "balance"] };

/** The generated PDF for this run, kept for the artifacts after submit. */
const generated = new Map<string, { name: string; body: Buffer }>();

const home: ScreenStep = {
  screen: HOME,
  async fill() {},
  async advance(ctx) {
    await ctx.actAndSettle(() => ctx.clickButton(ROUTE[upload(ctx).form].entry));
  },
};

/** The results grid's rows for this entity: by DOS ID when the request has one, else by the real name. */
function resultRows(ctx: StepContext) {
  const n = upload(ctx).assumedName!;
  return ctx.page.getByRole("row").filter({ hasText: n.dosId ?? n.realName });
}

const entitySelection: ScreenStep = {
  screen: ENTITY_SELECTION,
  async present(ctx) { return upload(ctx).form === "ny_assumed_name"; },
  async fill(ctx) {
    const n = upload(ctx).assumedName!;
    if (n.dosId) await ctx.set("dosId", n.dosId);
    else await ctx.set("entityName", n.realName);
    await ctx.actAndSettle(() => ctx.clickButton(/^search$/i));
    // The grid (Edit | Entity Name | DOS ID | Date of Initial DOS Filing | County | Entity Type |
    // Entity Status | Entitytypecategory) draws under the search boxes.
    const rows = resultRows(ctx);
    for (let waited = 0; (await rows.count()) === 0 && waited < 15_000; waited += 500) await ctx.page.waitForTimeout(500);
    const count = await rows.count();
    const who = n.dosId ? `DOS ID ${n.dosId}` : `"${n.realName}"`;
    if (count !== 1) throw new Error(`E-Submission entity search did not return exactly one match for ${who} (${count} found)`);
    const row = (await rows.first().innerText()).replace(/\s+/g, " ");
    if (n.dosId && !nameKey(row).includes(nameKey(n.realName))) {
      throw new Error(`DOS ID ${n.dosId} is "${row.trim()}" on the DOS records, not "${n.realName}"`);
    }
    if (/\binactive\b|dissolved|surrender|revoked/i.test(row)) throw new Error(`the entity is not active on the DOS records: ${row.trim()}`);
    await ctx.note(`entity found: ${row.trim()}`);
  },
  async advance(ctx) {
    // Picking the row (its Edit pencil or the name) opens Filing Selection; there is no Continue.
    await ctx.actAndSettle(() => resultRows(ctx).first().getByRole("link").first().click());
  },
};

/** The option label a select shows as chosen, if it is a real choice. */
function chosenLabel(field: ReturnType<StepContext["field"]>): string | undefined {
  const label = field?.options?.find((o) => o.value === field.value)?.label;
  return label && !PLEASE_SELECT.test(label.trim()) ? label : undefined;
}

const route: ScreenStep = {
  screen: NY_ESUBMISSION_SCREENS.route,
  async fill(ctx) {
    const u = upload(ctx);
    const r = ROUTE[u.form];
    const expectedType = u.form === "ny_assumed_name" ? ENTITY_TYPE_FOR_LAW[u.assumedName!.formedUnder] ?? r.entityType : r.entityType;
    const category = u.form === "ny_assumed_name" && u.assumedName!.foreignFictitiousName ? "FOREIGN" : r.category;
    let s = await ctx.resolve(NY_ESUBMISSION_SCREENS.route);
    if (u.form === "ny_assumed_name") {
      // DOS fills the category and the entity type from the record a moment after the page loads.
      for (let waited = 0; !chosenLabel(s.field("entityType")) && waited < 10_000; waited += 500) {
        await ctx.page.waitForTimeout(500);
        s = await ctx.resolve(NY_ESUBMISSION_SCREENS.route);
      }
    }
    const shownType = chosenLabel(s.field("entityType"));
    if (shownType) {
      const shownCategory = chosenLabel(s.field("businessCategory")) ?? "";
      if (!shownType.toUpperCase().includes(expectedType.toUpperCase()) || !shownCategory.toUpperCase().includes(category)) {
        throw new Error(`DOS lists the entity as ${shownType} (${shownCategory}); the request says ${category.toLowerCase()} ${expectedType.toLowerCase()}, which is priced differently`);
      }
      await ctx.note(`DOS filled the route from the record: ${shownCategory} / ${shownType}`);
    } else {
      // Each list loads after the one before it.
      await ctx.actAndSettle(() => s.set("businessCategory", category));
      s = await ctx.resolve(NY_ESUBMISSION_SCREENS.route);
      await ctx.actAndSettle(() => s.set("entityType", expectedType));
    }
    // The filing types load after the entity type (a spinner on the live page).
    let opt: { value: string; label: string } | undefined;
    for (let waited = 0; ; waited += 500) {
      s = await ctx.resolve(NY_ESUBMISSION_SCREENS.route);
      opt = s.field("filingType")?.options?.find((o) => r.filingType.test(o.label));
      if (opt || waited >= 10_000) break;
      await ctx.page.waitForTimeout(500);
    }
    if (!opt) throw new Error(`E-Submission has no filing type matching ${r.filingType} for ${expectedType}`);
    await s.set("filingType", opt.label);
  },
  async advance(ctx) { await ctx.actAndSettle(() => ctx.clickButton(/continue/i)); },
};

const proposedName: ScreenStep = {
  screen: NY_ESUBMISSION_SCREENS.proposedName,
  nameCheckGate: true,
  async present(ctx) { return upload(ctx).form === "ny_application_for_authority"; },
  async fill(ctx) {
    const a = upload(ctx).applicationForAuthority!;
    const nyName = a.fictitiousName || [a.corporateName, a.nameAddition].filter(Boolean).join(" ");
    await ctx.set("proposedName", nyName);
  },
  async advance(ctx) { await ctx.actAndSettle(() => ctx.clickButton(/continue/i)); },
};

const filingInformation: ScreenStep = {
  screen: NY_ESUBMISSION_SCREENS.filingInformation,
  async fill(ctx) {
    const u = upload(ctx);
    const sig = ctx.dryRun ? null : await ctx.signatureForForm(u.signatureId, formSignerName(u));
    // A real run never uploads an unsigned form: DOS rejects it and the fee is still charged.
    if (sig && !sig.ok) throw new Error(`the form can't be signed: ${sig.reason}`);
    const form = await fillNyForm(u, { dryRun: ctx.dryRun, signaturePng: sig?.ok ? sig.png : null });
    // Decision 19: the Certificate of Existence (and the Tax Commission consent) go in after the form, as one PDF.
    const docs: Buffer[] = [];
    for (const ref of documentRefs({ paperUpload: u })) {
      const d = await ctx.supportingDocument(ref.id, ref.kind);
      if (!d.ok) throw new Error(`the form can't be uploaded without it: ${d.reason}`);
      docs.push(d.body);
    }
    const pdf = Buffer.from(await appendDocuments(form, docs));
    const name = `${u.form === "ny_application_for_authority" ? "DOS-1335" : "DOS-1338"}-${ctx.filing.id.slice(0, 8)}${ctx.dryRun ? "-dry-run" : ""}.pdf`;
    generated.set(ctx.filing.id, { name, body: pdf });
    const dir = path.join(tmpdir(), "keystone-forms");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // The payment page shows the file's name ("File Name"), so the file on disk carries it too.
    const file = path.join(dir, `${Date.now()}-${name}`);
    await writeFile(file, pdf, { mode: 0o600 });
    try {
      await ctx.set("uploadDocument", file);
    } finally {
      await unlink(file).catch(() => {});
    }
    const contact = ctx.filing.request.contact;
    if (contact?.email) await ctx.set("email", contact.email);
    // V28: CC the firm's copy address, as on the online filing screen (adapters/copies.ts).
    const cc = copyCc(ctx);
    if (cc && cc.toLowerCase() !== contact?.email?.toLowerCase()) await ctx.set("ccEmail", cc);
    await ctx.set("customerReference", ctx.filing.request.idempotencyKey.slice(0, 30));
    // "Counties and Boroughs": a corporation's assumed name pays per county, counted here.
    const counts = u.form === "ny_assumed_name" ? assumedNameCountyCounts(u.assumedName!) : null;
    if (counts) {
      if (counts.other) await ctx.set("countiesOutsideNyc", String(counts.other));
      if (counts.nyc) await ctx.set("countiesInNyc", String(counts.nyc));
    }
    const levels = { routine: "ROUTINE", "24_hour": "24 HOUR", same_day: "SAME DAY", "2_hour": "2 HOUR" } as const;
    await ctx.set("levelOfService", levels[u.levelOfService]);
    if (u.plainCopy) await ctx.set("plainCopy", true);
    if (u.certifiedCopy) await ctx.set("certifiedCopy", true);
    await ctx.note(`uploaded ${name}${ctx.dryRun ? " (dry run, unsigned)" : " (signed)"}${docs.length ? ` with ${docs.length} supporting document${docs.length > 1 ? "s" : ""} after the form` : ""}`
      + (counts ? `; counties: ${counts.nyc} in New York City, ${counts.other} outside` : ""));
  },
  async advance(ctx) {
    await ctx.actAndSettle(() => ctx.clickButton(/continue/i));
    const text = (await ctx.page.locator("body").innerText()).toLowerCase();
    if (text.includes("file upload details not found")) throw new Error("E-Submission did not accept the uploaded PDF");
  },
};

// The account in force (or the only one listed), the balance against the approved total, then
// Payment Authorization and Submit inside the submit guard: a dry run stops before it is ticked.
const payment: ScreenStep = drawdownPaymentStep(PAYMENT);

/**
 * "Filing Results" after Submit (live 2026-12-03): "Submission Success", "The filing has been
 * successfully submitted for processing. You will be contacted when the filing is completed.",
 * and the Work Order Number (15 digits, the date as YYYYMMDD first). The filing is with a DOS
 * examiner then, not filed: its status shows on the E-Submission Dashboard under that number.
 */
export function readEsubmissionResult(text: string): SubmissionEvidence | null {
  if (!/successfully submitted for processing|submission success/i.test(text)) return null;
  const wo = /Work\s+Order\s+Number\s*:?\s*(\d{10,20})\b/i.exec(text)?.[1];
  if (!wo) return null;
  return { reference: wo, detail: `NY DOS E-Submission work order ${wo}: submitted for processing; DOS reviews it and reports by email, and the E-Submission Dashboard shows its status` };
}

export const nyESubmissionAdapter: SiteAdapter = {
  site: "NY",
  key: "ny-esubmission",
  complete: false,
  // The signed-in home page's address was not readable in the recording; set NY_DOS_HOME_URL once seen.
  entryUrl: () => process.env.NY_DOS_HOME_URL ?? "https://filings.dos.ny.gov/ords/r/corpanc/efiling",
  profileKey: (ctx) => `ny:${ctx.tenant.tenantId}`,
  credentialKey: (ctx) => tenantVaultKey(ctx.tenant, ctx.tenant.nyGovCredentialKey),
  // Prepay first, as for every NY DOS filing: the live walk ran short by the expedite fee and had
  // to top up and start the E-Submission again.
  steps: [openReplenish, replenish, home, entitySelection, route, proposedName, filingInformation, payment],
  async confirmSubmission(ctx) {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const evidence = readEsubmissionResult(await ctx.page.locator("body").innerText().catch(() => ""));
      if (evidence || Date.now() > deadline) return evidence;
      await ctx.page.waitForTimeout(1000);
    }
  },
  async collectArtifacts(ctx) {
    const out: { kind: string; label: string; contentType: string; body: Buffer }[] = [];
    const g = generated.get(ctx.filing.id);
    generated.delete(ctx.filing.id);
    if (g) out.push({ kind: "filed_form", label: g.name, contentType: "application/pdf", body: g.body });
    if (readEsubmissionResult(await ctx.page.locator("body").innerText().catch(() => ""))) {
      try {
        out.push({ kind: "other", label: "NY DOS E-Submission Filing Results (work order)", contentType: "application/pdf", body: await ctx.page.pdf({ printBackground: true }) });
      } catch { /* page.pdf needs headless Chromium */ }
    }
    return out;
  },
};
