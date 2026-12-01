import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { startFixtureServer } from "../fixtures/serve.js";
import { RunExecutor } from "../src/orchestrator/run.js";
import { BrowserHarness } from "../src/browser/harness.js";
import { FsArtifactStore } from "../src/artifacts/store.js";
import { DriftReviewService } from "../src/drift-review/service.js";
import { FilingRequest } from "../src/domain/filing.js";
import { expectedFees } from "../src/fees/table.js";
import { nyFormationAdapter, readNyConfirmation, traRecordId } from "../src/adapters/ny-formation/adapter.js";
import { NY_SCREENS } from "../src/adapters/ny-formation/intents.js";
import { nyDepositUrl, openReplenish, parseBalance, replenish } from "../src/adapters/ny-dos/common.js";
import { structuralInventory } from "../src/resolver/types.js";
import type { SiteAdapter } from "../src/adapters/types.js";
import type { ApprovalRecord, FilingRecord } from "../src/store/types.js";
import { seededStore } from "./helpers.js";

/**
 * NY DOS formation past "File Document", over the replica laid out from the recording of a real LLC
 * filed on 2026-12-01 (docs/walks/ny-dos-2026-12-01.md): the greyed page while DOS files, then the
 * Confirmation page (DOS ID, Entity Name, File Number). Test data only; the DOS ID and file number in
 * the replica are made up.
 */
const addr = (street1: string) => ({ street1, city: "Brooklyn", state: "NY", zip: "11201" });
function nyLlc(formation: Record<string, unknown> = {}) {
  return FilingRequest.parse({
    tenantId: "keystone", clientCompanyId: "acme-cpa", idempotencyKey: `ny-${Math.random().toString(36).slice(2)}`,
    type: "formation", state: "NY", dryRun: false,
    formation: {
      name: { baseName: "Hudson Ledger", designator: "LLC" }, county: "Kings",
      managementStructure: "manager_managed", effectiveDate: "specific", effectiveDateValue: "2027-01-04",
      serviceOfProcess: { mode: "manual", person: { name: "Hudson Ledger LLC", address: addr("40 Water St") } },
      organizer: { name: "Dana Park", address: { ...addr("7 Front St"), street2: "Unit 3" } },
      filer: { name: "Keystone Filings LLC", address: addr("1 Main St") },
      members: [{ name: "Dana Park" }],
      additionalCertificates: { certificateOfStanding: true },
      ...formation,
    },
    contact: { firstName: "Dana", lastName: "Park", phone: "2125550100", email: "dana@example.test" },
    intake: { portal: { kind: "ny-llc", plainCopy: "on", customerReference: "ACME-42" } },
  });
}
const FEES = expectedFees("NY", "formation", { certificateOfStanding: true, plainCopy: true }); // $200 + $25 + $5

/** The live deposit is not built (the card vault is undecided): these runs start on the home page with the account already funded. */
const fundedAccount: SiteAdapter = { ...nyFormationAdapter, steps: nyFormationAdapter.steps.filter((s) => s !== openReplenish && s !== replenish) };

let fx: Awaited<ReturnType<typeof startFixtureServer>>;
let harness: BrowserHarness;
const artifacts = new FsArtifactStore("var/test-artifacts");
beforeAll(async () => {
  fx = await startFixtureServer();
  // Its own profile directory: the other NY test files open the same tenant's persistent profile.
  harness = new BrowserHarness({ chromiumPath: process.env.PW_CHROMIUM_PATH ?? null, profileDir: "var/test-profiles-ny-confirmation" });
});
afterAll(async () => { delete process.env.NY_FORMATION_URL; await harness.close(); await fx.close(); });

/** A live (not dry) run over the replica; `knobs` go on the home page's address (fixtures/ny-formation/home.html). */
async function liveRun(knobs: string, adapter = fundedAccount, request = nyLlc(), extra: Partial<Parameters<RunExecutor["execute"]>[0]> = {}) {
  process.env.NY_FORMATION_URL = `${fx.url}/ny-formation/home.html?${knobs}`;
  const store = await seededStore();
  const now = new Date().toISOString();
  const filing: FilingRecord = {
    id: randomUUID(), tenantId: "keystone", clientCompanyId: "acme-cpa", idempotencyKey: `idem-${Math.random()}`,
    status: "running", request, payloadHash: "h", createdAt: now, updatedAt: now, artifacts: [],
  };
  await store.createFiling(filing);
  const executor = new RunExecutor({ store, artifacts, harness, drift: new DriftReviewService(store), vault: { getCredential: async () => null }, firstObservationPolicy: "accept" });
  const outcome = await executor.execute({
    filing, approval: { id: "approval-1" } as ApprovalRecord, tenant: (await store.getTenant("keystone"))!,
    client: (await store.getClientCompany("acme-cpa"))!, adapter, dryRun: false, expectedFees: FEES, ...extra,
  });
  return { outcome, notes: outcome.run.steps.map((s) => s.note ?? ""), steps: outcome.run.steps, intents: [...store.intents.values()], filing: (await store.getFiling(filing.id))! };
}

async function domOf(steps: { screenKey: string; note?: string; artifactIds: string[] }[], screenKey: string) {
  for (const s of steps.filter((x) => x.screenKey === screenKey && x.note === "filled")) for (const id of s.artifactIds) {
    const a = await artifacts.get(id);
    if (a?.meta.kind === "dom_snapshot") return a.body.toString("utf8");
  }
  throw new Error(`no DOM snapshot for ${screenKey}`);
}
const valueOf = (html: string, id: string) => new RegExp(`id="${id}"[^>]*value="([^"]*)"`).exec(html)?.[1];

describe("NY DOS formation: File Document and the Confirmation page (Dec 1 recording)", () => {
  it("waits through DOS's greyed page without clicking again, and is submitted on the Confirmation page's DOS ID", async () => {
    const { outcome, notes, steps, intents, filing } = await liveRun("balance=230.00");
    expect(outcome.kind).toBe("submitted");
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ outcome: "submitted", evidence: { reference: "9900001" } });
    const record = /DOS transaction record (\d+) /.exec(notes.join("\n"))?.[1];
    expect(record).toBeTruthy();
    expect(intents[0]!.evidence!.detail).toBe(`NY DOS confirmation: DOS ID 9900001, file number 991231000001, entity name "Hudson Ledger LLC", transaction record ${record}`);
    expect(notes).toContain("draw-down balance $230.00 covers the total $230.00");
    expect(notes).toContain("fee check: ok");
    expect(filing.artifacts.map((a) => a.label)).toContain("NY DOS confirmation page");
    // The clauses the filing asks for are ticked, then their greyed-out choices made.
    const d = await domOf(steps, "ny.filing");
    expect(d).toMatch(/id="mgmt-on"[^>]*checked/);
    expect(d).toMatch(/value="managers"[^>]*checked/);
    expect(d).toMatch(/id="eff-on"[^>]*checked/);
    expect(d).toMatch(/value="date"[^>]*checked/);
    expect(valueOf(d, "eff-value")).toBe("2027-01-04"); // the unlabelled date box beside "on"
    expect(valueOf(d, "org-addr2")).toBe("Unit 3");
    expect(d).not.toMatch(/id="sop-email-on"[^>]*checked/); // no notice e-mail asked for
    // Payment Authorization was ticked only inside the guard, on this live run.
    expect(await domOf(steps, "ny.payment")).not.toMatch(/id="auth"[^>]*checked/);
  });

  it("the payment page the client approved in a dry run (decision 7) still matches once the deposit has landed", async () => {
    // The dry run captures Payment Information before the account is picked, so the balance (before the
    // deposit in the dry run, after it in the live run) is in neither capture.
    const dry = await liveRun("balance=.00", fundedAccount, nyLlc(), { dryRun: true, previewCapture: true });
    expect(dry.outcome.kind).toBe("dry_run_stop");
    const review = dry.outcome.kind === "dry_run_stop" ? dry.outcome.review : undefined;
    expect(review?.screenKey).toBe("ny.payment");
    const live = await liveRun("balance=230.00", fundedAccount, nyLlc(), { approvedReview: { screenKey: review!.screenKey, fingerprint: review!.fingerprint } });
    expect(live.notes).toContain("review page matches the one the client approved");
    expect(live.outcome.kind).toBe("submitted");
  });

  it("an error after File Document leaves the click open for reconciliation, with DOS's message, never pressed again", async () => {
    const { outcome, intents } = await liveRun("balance=230.00&outcome=error");
    expect(outcome.kind).toBe("needs_reconciliation");
    if (outcome.kind === "needs_reconciliation") {
      expect(outcome.error).toBe("NY DOS answered File Document with: 1 error has occurred: The document could not be filed. (replica). File Document was not pressed again; check the filing before anything else");
    }
    expect(intents).toHaveLength(1);
    expect(intents[0]!.clickedAt).toBeTruthy();
    expect(intents[0]!.outcome).toBeUndefined();
  });

  it("a balance that never shows stops a live run before File Document", async () => {
    const { outcome, intents } = await liveRun("balance=none");
    expect(outcome.kind).toBe("failed");
    if (outcome.kind === "failed") {
      expect(outcome.stage).toBe("ny.payment");
      expect(outcome.error).toBe("NY DOS: no Account Balance showed after picking the draw-down account, so it cannot be checked against the total $230.00; stopped before the final button");
    }
    expect(intents).toHaveLength(0);
  });

  it("a balance short of the total stops a live run before File Document", async () => {
    const { outcome, intents } = await liveRun("balance=205.00");
    expect(outcome.kind).toBe("failed");
    if (outcome.kind === "failed") expect(outcome.error).toBe("NY DOS: draw-down balance $205.00 does not cover the total $230.00");
    expect(intents).toHaveLength(0);
  });

  it("the full adapter still refuses a live run at the deposit, before any click", async () => {
    const { outcome, intents, steps } = await liveRun("balance=230.00", nyFormationAdapter);
    expect(outcome.kind).toBe("failed");
    if (outcome.kind === "failed") {
      expect(outcome.stage).toBe("ny.replenish");
      expect(outcome.error).toContain("live draw-down deposits are not built yet");
    }
    expect(intents).toHaveLength(0);
    expect(steps.some((s) => s.screenKey === "ny.menu")).toBe(true); // reached through the ecorp menu bar's entry
    expect(nyFormationAdapter.complete).toBe(false);
    expect(nyFormationAdapter.confirmSubmission).toBeTypeOf("function");
  });
});

describe("the NY DOS Confirmation page", () => {
  const url = "https://filings.dos.ny.gov/ords/r/corpanc/efiling/22?p22_tra_record_id=1900042&p22_ssl_result_message=APPROVAL&clear=22&session=1";
  const page = (name = "Hudson Ledger LLC") => [
    "Home", "Change Password", "Logout",
    "Articles of Organization for a Domestic Limited Liability Company - Confirmation",
    "Confirmation page", "Your document has been submitted for filing.",
    "DOS ID : 9900001", `Entity Name : ${name}`, "File Number : 991231000001",
    "A filing acknowledgement will be emailed to you at the email address you provided.", "Return Home",
  ].join("\n");
  const expected = { name: "Hudson Ledger LLC", recordId: "1900042" };

  it("reads the DOS ID, file number, entity name and transaction record, in either layout", () => {
    const want = { reference: "9900001", detail: 'NY DOS confirmation: DOS ID 9900001, file number 991231000001, entity name "Hudson Ledger LLC", transaction record 1900042' };
    expect(readNyConfirmation(page(), url, expected)).toEqual(want);
    // Labels and values in separate cells.
    const cells = page().replace("DOS ID : 9900001", "DOS ID :\t9900001").replace("Entity Name : Hudson Ledger LLC", "Entity Name :\nHudson Ledger LLC").replace("File Number : 991231000001", "File Number :\n991231000001");
    expect(readNyConfirmation(cells, url, expected)).toEqual(want);
    // The name compares without case: DOS shows it as typed here and in capitals in the e-mail.
    expect(readNyConfirmation(page("HUDSON  LEDGER LLC"), url, expected)?.detail).not.toContain("differs");
    // By the page's address alone when the heading is not read.
    expect(readNyConfirmation(page().replace(" - Confirmation", ""), url, expected)?.reference).toBe("9900001");
  });

  it("keeps the evidence and says so when the entity name shown is not the approved one", () => {
    const e = readNyConfirmation(page("Hudson Ledgers LLC"), url, expected);
    expect(e?.reference).toBe("9900001");
    expect(e?.detail).toBe('NY DOS confirmation: DOS ID 9900001, file number 991231000001, entity name "Hudson Ledgers LLC", transaction record 1900042; the entity name shown differs from the approved "Hudson Ledger LLC"');
  });

  it("is no evidence before the page, and a page it can't tie to this filing goes to reconciliation", () => {
    expect(readNyConfirmation("Payment Information\nFile Document", url, expected)).toBeNull();
    expect(readNyConfirmation(page().replace("Your document has been submitted for filing.", ""), url, expected)).toBeNull();
    expect(readNyConfirmation(page().replace(" - Confirmation", ""), "https://filings.dos.ny.gov/ords/r/corpanc/efiling/9?p9_tra_record_id=1900042", expected)).toBeNull();
    expect(() => readNyConfirmation(page(), url, { ...expected, recordId: "1900043" })).toThrow("NY DOS's Confirmation page is for transaction record 1900042, not this filing's 1900043");
    expect(() => readNyConfirmation(page().replace("DOS ID : 9900001", "").replace("File Number : 991231000001", ""), url, expected)).toThrow(/no DOS ID or File Number could be read/);
    expect(traRecordId("https://filings.dos.ny.gov/ords/r/corpanc/efiling/6?p6_tra_record_id=1900042&session=1")).toBe("1900042");
  });
});

describe("NY DOS page reading", () => {
  it("reads the account balance across cells, including DOS's \"$.00\"", () => {
    expect(parseBalance("Company Name:\nKEYSTONE FILINGS LLC\n* Drawdown Accounts:\nKEYSTONE FILINGS LLC - F12\nAccount Balance:\n$.00\n* Deposit Amount:")).toBe(0);
    expect(parseBalance("Payment\n* Select One:\tCredit Card\tDrawdown Account\nAccount Balance\t$205.00\nPayment Redirect")).toBe(205);
    expect(parseBalance("The deposit was successful. The new balance is listed below.\nService Company\nCompany Name:\nKEYSTONE FILINGS LLC - F12\nAccount Balance: $1,234.56")).toBe(1234.56);
    expect(parseBalance("Balance $0.00")).toBe(0); // the record flows' payment pages
    // Blank until an account is picked.
    expect(parseBalance("Account Balance:\n\n* Deposit Amount:\nPayment Authorization\nPlease check the box below to authorize payment:")).toBeNull();
    expect(parseBalance("Account Balance\n\nPayment Redirect\nCredit Card payments will be redirected to our credit card payment processor")).toBeNull();
  });

  it("works out the Drawdown Deposit page's address from a DOS page, keeping the session", () => {
    expect(nyDepositUrl("https://filings.dos.ny.gov/ords/r/corpanc/efiling/4?clear=4&session=123456")).toBe("https://filings.dos.ny.gov/ords/r/corpanc/ecorp/210?clear=210&session=123456");
    expect(nyDepositUrl("https://filings.dos.ny.gov/ords/r/corpanc/ecorp/ecorphome?session=9")).toBe("https://filings.dos.ny.gov/ords/r/corpanc/ecorp/210?clear=210&session=9");
    expect(nyDepositUrl("https://example.test/somewhere")).toBeNull();
  });

  it("leaves Payment Information's per-order fee rows and the balance out of its drift snapshot", () => {
    const inv = { url: "", title: "", headings: [], fields: [], prices: [
      { label: "Plain Copy ()", amountUsd: 5 }, { label: "Certificate Filing Fee :", amountUsd: 200 }, { label: "Tax on Shares :", amountUsd: 0 },
      { label: "Plain Copy Fee :", amountUsd: 5 }, { label: "Certified Copy Fee :", amountUsd: 0 }, { label: "Certificate of Existence Fee :", amountUsd: 25 },
      { label: "TOTAL FEE :", amountUsd: 230 }, { label: "Account Balance", amountUsd: 230 },
    ] };
    expect(structuralInventory(inv, NY_SCREENS.payment).prices.map((p) => p.label)).toEqual(["Plain Copy ()", "Certificate Filing Fee :", "Tax on Shares :"]);
  });
});
