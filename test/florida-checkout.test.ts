import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { startFixtureServer } from "../fixtures/serve.js";
import { RunExecutor, type RunDeps } from "../src/orchestrator/run.js";
import { MemoryFlNameIndex } from "../src/fl-names/index.js";
import { flNameChecker } from "../src/fl-names/check.js";
import { flNameKey } from "../src/fl-names/records.js";
import { BrowserHarness } from "../src/browser/harness.js";
import { FsArtifactStore } from "../src/artifacts/store.js";
import { DriftReviewService } from "../src/drift-review/service.js";
import { FilingRequest } from "../src/domain/filing.js";
import { checkPayableTotal, expectedFees } from "../src/fees/table.js";
import { flFormationAdapter, flLimitedPartnershipAdapter, flProfitCorpAdapter } from "../src/adapters/index.js";
import { readFlReceipt } from "../src/adapters/fl-formation/adapter.js";
import { PaymentSettings } from "../src/settings/payments.js";
import { cardRefsForFiling, type CardVault } from "../src/payments/card-vault.js";
import type { ApprovalRecord, FilingRecord } from "../src/store/types.js";
import type { MemoryStore } from "../src/store/memory.js";
import type { TenantSettings } from "../src/settings/schema.js";
import { seededStore } from "./helpers.js";

/**
 * Florida LLC over the replica of Sunbiz and the state's NIC card checkout, laid out from the Nov 30
 * payment walk (docs/walks/florida-2026-11-30.md). Test data only.
 */
const GOOD = "11111111-2222-4333-8444-555555555555";
const DECLINED = "11111111-2222-4333-8444-666666666666";
const BILLING = {
  nameOnCard: "Harbor Test Filings Inc", firstName: "Pat", lastName: "Payer",
  address: { street1: "77 Harbor", street2: "4B", city: "Brooklyn", state: "NY" as const, zip: "11201" },
  phone: "(212) 555-0100", email: "payer@example.test",
};
const reads: string[] = [];
const vault: CardVault = {
  async getCard(id) {
    reads.push(id);
    if (id === GOOD) return { number: "4111111111111111", expMonth: 9, expYear: 2031, cvc: "123" };
    if (id === DECLINED) return { number: "4000000000000002", expMonth: 1, expYear: 2030, cvc: "456" };
    return null;
  },
  async getCode() { return null; },
};

const FL_ADDR = { street1: "100 Biscayne Blvd", city: "Miami", state: "FL", zip: "33132" };
function flRequest(formation: object = {}, portal?: Record<string, unknown>) {
  return FilingRequest.parse({
    tenantId: "keystone", clientCompanyId: "acme-cpa", idempotencyKey: `fl-${Math.random().toString(36).slice(2)}`,
    type: "formation", state: "FL", dryRun: false,
    formation: {
      name: { baseName: "Everglade Harbor Ventures", designator: "LLC" },
      mainBusinessAddress: FL_ADDR,
      registeredAgent: { name: "Tessa Agentsson", address: { street1: "1 Capitol Way", street2: "Suite 200", city: "Tallahassee", state: "FL", zip: "32301" } },
      signers: [{ name: "Dana Fields", title: "Authorized Member" }],
      additionalCertificates: { certificateOfStanding: false, certifiedCopy: false },
      ...formation,
    },
    contact: { firstName: "Dana", lastName: "Fields", phone: "3055550100", email: "dana@example.test" },
    ...(portal ? { intake: { portal } } : {}),
  });
}

let fx: Awaited<ReturnType<typeof startFixtureServer>>;
let harness: BrowserHarness;
const artifacts = new FsArtifactStore("var/test-artifacts");
beforeAll(async () => {
  fx = await startFixtureServer();
  process.env.FL_FORMATION_URL = `${fx.url}/fl-formation/llc_file.html`;
  harness = new BrowserHarness({ chromiumPath: process.env.PW_CHROMIUM_PATH ?? null, profileDir: "var/test-profiles" });
});
afterAll(async () => { delete process.env.FL_FORMATION_URL; await harness.close(); await fx.close(); });

async function storeWith(card?: { token: string; billing?: boolean }) {
  const store = await seededStore();
  if (card) {
    const payments = PaymentSettings.parse({
      methods: [{ id: "visa", label: "Office Visa", provider: "basis_theory", providerRef: card.token, last4: card.token === GOOD ? "1111" : "0002", ...(card.billing === false ? {} : { billing: BILLING }) }],
      routing: { defaultMethodId: "visa" },
    });
    await store.putTenant({ ...(await store.getTenant("keystone"))!, payments });
    await store.putClientCompany({ ...(await store.getClientCompany("acme-cpa"))!, payments });
  }
  return store;
}

async function run(store: MemoryStore, dryRun: boolean, tenantOver: Partial<TenantSettings> = {}, request = flRequest(), deps: Partial<RunDeps> = {}) {
  const now = new Date().toISOString();
  const filing: FilingRecord = {
    id: randomUUID(), tenantId: "keystone", clientCompanyId: "acme-cpa", idempotencyKey: `idem-${Math.random()}`,
    status: "running", request, payloadHash: "h", createdAt: now, updatedAt: now, artifacts: [],
  };
  await store.createFiling(filing);
  const executor = new RunExecutor({
    store, artifacts, harness, drift: new DriftReviewService(store), vault: { getCredential: async () => null },
    firstObservationPolicy: "accept", cardVault: vault, ...deps,
  });
  reads.length = 0;
  const outcome = await executor.execute({
    filing, approval: { id: "approval-1" } as ApprovalRecord, tenant: { ...(await store.getTenant("keystone"))!, ...tenantOver },
    client: (await store.getClientCompany("acme-cpa"))!, adapter: flFormationAdapter, dryRun,
    expectedFees: expectedFees("FL", "formation", { paymentMethod: "credit_card" }),
  });
  const notes = outcome.run.steps.map((s) => s.note ?? "");
  return { outcome, notes, filing: (await store.getFiling(filing.id))!, intents: [...store.intents.values()], steps: outcome.run.steps };
}

describe("Florida LLC through the state's card checkout (Nov 30 walk)", () => {
  it("a dry run goes into the checkout and stops at the card, before anything is typed there", async () => {
    const { outcome, notes, intents, steps } = await run(await storeWith({ token: GOOD }), true);
    expect(outcome.kind).toBe("dry_run_stop");
    if (outcome.kind === "dry_run_stop") expect(outcome.stoppedBefore).toBe("Submit Payment");
    const screens = new Set(steps.map((s) => s.screenKey));
    for (const k of ["fl.disclaimer", "fl.form", "fl.review", "fl.summary", "fl.payment", "fl.checkout.customer", "fl.checkout.card"]) expect(screens).toContain(k);
    expect(notes).toContain("tracking number 300000000017");
    expect(notes.some((n) => n.startsWith("accepted the page's alert: \"Please review the filing for accuracy"))).toBe(true);
    expect(notes).toContain("address verification: kept the recommended address");
    expect(notes.filter((n) => n === "fee check: ok")).toHaveLength(2); // Sunbiz's Payment Page and the checkout's Total
    expect(notes).toContain("card form reached; a dry run types no card");
    expect(reads).toEqual([]); // the vault is never read in a dry run
    expect(intents.map((i) => i.outcome)).toEqual(["dry_run_stop"]);
  });

  it("a live run pays, and is submitted only on the receipt naming the filing's tracking number", async () => {
    const { outcome, notes, intents, filing, steps } = await run(await storeWith({ token: GOOD }), false);
    expect(outcome.kind).toBe("submitted");
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ outcome: "submitted", evidence: { reference: "300000000017" } });
    expect(intents[0]!.evidence!.detail).toBe("Florida payment receipt: Sunbiz tracking number 300000000017, NIC order 323000001, $125.00 paid, receipt 11/30/2026 10:36:56 AM EST");
    expect(notes).toContain("card Office Visa ending 1111 entered");
    expect(filing.artifacts.map((a) => a.kind)).toContain("filing_receipt");
    // The card's number never reaches the run record, a DOM snapshot or the receipt.
    expect(JSON.stringify(steps)).not.toContain("4111111111111111");
    const ids = [...steps.flatMap((s) => s.artifactIds), ...filing.artifacts.map((a) => a.id)];
    for (const id of ids) {
      const a = await artifacts.get(id);
      if (a && a.meta.contentType === "text/html") expect(a.body.toString("utf8")).not.toContain("4111111111111111");
    }
    expect(reads).toEqual([GOOD]);
  });

  it("a declined card leaves the click open for reconciliation, never failed or re-runnable", async () => {
    const { outcome, intents } = await run(await storeWith({ token: DECLINED }), false);
    expect(outcome.kind).toBe("needs_reconciliation");
    if (outcome.kind === "needs_reconciliation") expect(outcome.error).toBe("Florida's checkout answered Submit Payment without a receipt: \"The transaction was declined. Please use a different card.\"");
    expect(intents).toHaveLength(1);
    expect(intents[0]!.outcome).toBeUndefined();
    expect(intents[0]!.clickedAt).toBeTruthy();
  });

  it("a card with no billing details stops on the first screen, before Sunbiz issues a tracking number", async () => {
    const { outcome, intents } = await run(await storeWith({ token: GOOD, billing: false }), false);
    expect(outcome.kind).toBe("failed");
    if (outcome.kind === "failed") {
      expect(outcome.stage).toBe("fl.disclaimer");
      expect(outcome.error).toContain("has no billing details saved");
    }
    expect(intents).toHaveLength(0);
    expect(reads).toEqual([]);
  });

  it("refuses a live payment from a prepaid Sunbiz E-file account (the page after its button is unmapped)", async () => {
    const { outcome, intents } = await run(await storeWith(), false, { flPaymentMethod: "sunbiz_account", flSunbizAccountCredentialKey: "SUNBIZ" } as Partial<TenantSettings>);
    expect(outcome.kind).toBe("failed");
    if (outcome.kind === "failed") {
      expect(outcome.stage).toBe("fl.payment");
      expect(outcome.error).toContain("not mapped past its button");
    }
    expect(intents).toHaveLength(0);
  });

  it("types a business agent, a separate mailing address, a manager and the intake's signer into the live form's fields", async () => {
    const PO = { street1: "PO Box 77", city: "Brooklyn", state: "NY", zip: "11219" };
    const request = flRequest({
      mainBusinessAddress: { ...FL_ADDR, zip: "33132-0001" },
      registeredAgent: { name: "Harbor Agent Services Inc", address: { street1: "1 Capitol Way", street2: "Suite 200", city: "Tallahassee", state: "FL", zip: "32301-1234" } },
      signers: [],
      authorizedPersons: [{ title: "MGR", name: "Payer, Pat Q", address: { street1: "9 Elm St", street2: "Unit 2", city: "Brooklyn", state: "NY", zip: "11219" } }],
    }, { flAgentKind: "business", flAgentBusinessName: "Harbor Agent Services Inc", flAgentSignerName: "Tessa Agentsson", flMailingSameAsPrincipal: "", flMailingAddress: PO, flSignerName: "Pat Payer" });
    const { outcome, steps, notes } = await run(await storeWith({ token: GOOD }), true, {}, request);
    expect(outcome.kind).toBe("dry_run_stop");
    expect(notes).toContain("registered agent: a business, signed for by a person");
    // The replica's review page lists what the form sent, field by field.
    const reviewDom = await (async () => {
      for (const s of steps.filter((x) => x.screenKey === "fl.review")) for (const id of s.artifactIds) {
        const a = await artifacts.get(id);
        if (a?.meta.contentType === "text/html") return a.body.toString("utf8");
      }
      return "";
    })();
    const sent = [...reviewDom.matchAll(/<li>([a-z0-9_]+) = ([^<]*)<\/li>/g)].reduce<Record<string, string>>((o, m) => ({ ...o, [m[1]!]: m[2]!.replace(/&amp;/g, "&") }), {});
    expect(sent).toMatchObject({
      ra_name_corp_name: "HARBOR AGENT SERVICES INC", ra_addr1: "1 CAPITOL WAY", ra_addr2: "SUITE 200", ra_city: "TALLAHASSEE", ra_zip: "323011234", ra_signature: "TESSA AGENTSSON",
      princ_zip: "331320001", princ_cntry: "US",
      mail_addr1: "PO BOX 77", mail_city: "BROOKLYN", mail_st: "NY", mail_zip: "11219", mail_cntry: "US",
      off1_name_title: "MGR", off1_name_last_name: "PAYER", off1_name_first_name: "PAT", off1_name_m_name: "Q", off1_name_addr1: "9 ELM ST, UNIT 2", off1_name_cntry: "US",
      signature: "PAT PAYER",
    });
    for (const absent of ["ra_name_last_name", "ra_name_first_name", "same_addr_flag"]) expect(sent[absent]).toBeUndefined();
  });

  it("a person agent and no separate mailing address tick 'same as principal'", async () => {
    const { steps } = await run(await storeWith({ token: GOOD }), true);
    let dom = "";
    for (const s of steps.filter((x) => x.screenKey === "fl.review")) for (const id of s.artifactIds) { const a = await artifacts.get(id); if (!dom && a?.meta.contentType === "text/html") dom = a.body.toString("utf8"); }
    expect(dom).toContain("<li>same_addr_flag = ON</li>");
    expect(dom).toContain("<li>ra_name_last_name = AGENTSSON</li>");
    expect(dom).toContain("<li>ra_name_first_name = TESSA</li>");
    expect(dom).toContain("<li>ra_signature = TESSA AGENTSSON</li>");
    expect(dom).toContain("<li>signature = DANA FIELDS</li>");
    expect(dom).not.toContain("ra_name_corp_name");
  });

  it("a name already on Florida's records stops the run before anything is entered at Sunbiz", async () => {
    const index = new MemoryFlNameIndex();
    await index.upsert([{ docNumber: "L26000000777", name: "EVERGLADE HARBOUR VENTURE, L.L.C.", key: flNameKey("Everglade Harbor Ventures LLC"), status: "A", filingType: "FLAL" }]);
    await index.setMeta({ baselineAt: "2026-10-05T06:00:00Z", dailyThrough: "20261127" });
    const { outcome, steps, intents } = await run(await storeWith({ token: GOOD }), true, {}, flRequest(), { nameCheckers: { FL: flNameChecker(index) } });
    expect(outcome.kind).toBe("name_unavailable");
    if (outcome.kind === "name_unavailable") expect(outcome.requestedName.name).toBe("Everglade Harbor Ventures LLC");
    expect(steps.map((s) => s.screenKey).filter((k) => k !== "fl.disclaimer")).toEqual([]); // never past the first screen
    expect(intents).toHaveLength(0);
  });

  it("a free name is noted and the run goes on; an index not loaded yet is noted too", async () => {
    const index = new MemoryFlNameIndex();
    await index.setMeta({ baselineAt: "2026-10-05T06:00:00Z", dailyThrough: "20261127" });
    const free = await run(await storeWith({ token: GOOD }), true, {}, flRequest(), { nameCheckers: { FL: flNameChecker(index) } });
    expect(free.outcome.kind).toBe("dry_run_stop");
    expect(free.notes.some((n) => n.startsWith("name check: no entity on Florida's records"))).toBe(true);
    const unloaded = await run(await storeWith({ token: GOOD }), true, {}, flRequest(), { nameCheckers: { FL: flNameChecker(new MemoryFlNameIndex()) } });
    expect(unloaded.outcome.kind).toBe("dry_run_stop");
    expect(unloaded.notes.some((n) => n.startsWith("name not checked: Florida's name index hasn't been loaded"))).toBe(true);
  });

  it("files LLCs for real; the corporation and LP stay dry runs; all three pay with a card", () => {
    expect(flFormationAdapter.complete).toBe(true);
    expect(flProfitCorpAdapter.complete).toBe(false);
    expect(flLimitedPartnershipAdapter.complete).toBe(false);
    for (const a of [flFormationAdapter, flProfitCorpAdapter, flLimitedPartnershipAdapter]) {
      expect(a.paysWithCard).toBe(true);
      expect(a.confirmSubmission).toBeTypeOf("function");
    }
  });
});

describe("the NIC receipt", () => {
  const rows = [
    "Payment Receipt Confirmation", "Your payment was successfully processed.",
    "Transaction Summary", "Description\tAmount", "Total Payment To Division of Corporations\t$125.00", "Service Fee\t$0.00", "Total Amount Paid\t$125.00",
    "Customer Information", "Customer Name\tPat Payer\tReceipt Date\t11/30/2026", "Local Reference ID\t300000000017 NEW\tReceipt Time\t10:36:56 AM EST",
    "Payment Information", "Payment Type\tCredit Card\tCredit Card Number\t******1111", "Credit Card Type\tVISA\tOrder ID\t323000001",
  ].join("\n");
  // The same page read with labels and values in separate columns.
  const columns = [
    "Payment Receipt Confirmation", "Your payment was successfully processed.", "Total Amount Paid", "$125.00",
    "Customer Name", "Local Reference ID", "Pat Payer", "300000000017 NEW", "Receipt Date", "Receipt Time", "11/30/2026", "10:36:56 AM EST",
    "Payment Type", "Credit Card Type", "Credit Card", "VISA", "Credit Card Number", "Order ID", "Name on Credit Card", "******1111", "323000001", "Harbor Test Filings Inc",
  ].join("\n");

  it("reads the tracking number, order, amount and time in either layout", () => {
    const want = { reference: "300000000017", detail: "Florida payment receipt: Sunbiz tracking number 300000000017, NIC order 323000001, $125.00 paid, receipt 11/30/2026 10:36:56 AM EST" };
    expect(readFlReceipt(rows, "300000000017")).toEqual(want);
    expect(readFlReceipt(columns, "300000000017")).toEqual(want);
    expect(readFlReceipt(rows)).toEqual(want); // from Local Reference ID when the summary's number is not known
  });
  it("is no evidence for another filing, or without the success line", () => {
    expect(readFlReceipt(rows, "300000000099")).toBeNull();
    expect(readFlReceipt(rows.replace("Your payment was successfully processed.", "Your payment could not be processed."), "300000000017")).toBeNull();
    expect(readFlReceipt("Please wait. Your payment is being processed.", "300000000017")).toBeNull();
  });
});

describe("fee check on a screen that shows one payable total", () => {
  const fees = (...amounts: number[]) => amounts.map((amountUsd, i) => ({ label: `line ${i}`, amountUsd }));
  it("passes when the only amount, or the Total line, is the approved total", () => {
    expect(checkPayableTotal(fees(125), [{ label: "The charge amount for your Corporate filing is:", amountUsd: 125 }])).toMatchObject({ ok: true, verifiedBy: "total" });
    // Add-ons: Sunbiz shows one charge ($160), not the $125 + $5 + $30 lines the approval lists.
    expect(checkPayableTotal(fees(125, 5, 30), [{ label: "The charge amount for your Corporate filing is:", amountUsd: 160 }]).ok).toBe(true);
    expect(checkPayableTotal(fees(125), [{ label: "300000000017 NEW New Limited Liability Company 1", amountUsd: 125 }, { label: "Total", amountUsd: 125 }]).ok).toBe(true);
  });
  it("fails on a different total, an amount above it, several amounts with no total, or the cap", () => {
    expect(checkPayableTotal(fees(125), [{ label: "The charge amount for your Corporate filing is:", amountUsd: 130 }]).reason).toBe("the charge shown $130 differs from approved total $125");
    expect(checkPayableTotal(fees(125), [{ label: "Total", amountUsd: 128.75 }]).reason).toBe("live total $128.75 differs from approved total $125");
    expect(checkPayableTotal(fees(125), [{ label: "Total", amountUsd: 125 }, { label: "Convenience fee", amountUsd: 130 }]).ok).toBe(false);
    expect(checkPayableTotal(fees(125), [{ label: "Filing", amountUsd: 100 }, { label: "Agent", amountUsd: 25 }]).reason).toBe("no total line, and 2 different amounts shown");
    expect(checkPayableTotal(fees(125), []).reason).toBe("no payable amount shown");
    expect(checkPayableTotal(fees(125), [{ label: "Total", amountUsd: 125 }], 100).reason).toBe("payable $125 exceeds approved cap $100");
  });
});

describe("Florida's cards", () => {
  it("a prepaid Sunbiz E-file account pays instead of a saved card", async () => {
    const store = await storeWith({ token: GOOD });
    const filing = { request: flRequest() } as FilingRecord;
    const client = (await store.getClientCompany("acme-cpa"))!;
    const tenant = (await store.getTenant("keystone"))!;
    expect(cardRefsForFiling(filing, tenant, client).map((r) => r.id)).toEqual(["visa"]);
    expect(cardRefsForFiling(filing, { ...tenant, flPaymentMethod: "sunbiz_account" }, client)).toEqual([]);
  });
  it("billing details are optional and validated when given", () => {
    const parse = (billing?: object) => PaymentSettings.safeParse({ methods: [{ id: "v", label: "Visa", provider: "basis_theory", providerRef: GOOD, ...(billing ? { billing } : {}) }] }).success;
    expect(parse()).toBe(true);
    expect(parse(BILLING)).toBe(true);
    expect(parse({ ...BILLING, email: "not-an-email" })).toBe(false);
    expect(parse({ ...BILLING, address: { ...BILLING.address, zip: "1120" } })).toBe(false);
  });
});
