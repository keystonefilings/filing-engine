import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer } from "../fixtures/serve.js";
import { seededStore, wire } from "./helpers.js";
import { RunExecutor } from "../src/orchestrator/run.js";
import { BrowserHarness } from "../src/browser/harness.js";
import { FsArtifactStore } from "../src/artifacts/store.js";
import { DriftReviewService } from "../src/drift-review/service.js";
import { nyESubmissionAdapter, readEsubmissionResult } from "../src/adapters/ny-esubmission/adapter.js";
import { parseBalance } from "../src/adapters/ny-dos/common.js";
import type { StepContext } from "../src/adapters/types.js";
import type { MemoryStore } from "../src/store/memory.js";
import type { RunRecord } from "../src/store/types.js";

/*
 * NY DOS E-Submission, Certificate of Assumed Name for a business corporation, against the replica in
 * fixtures/ny-formation (esub-*.html), laid out as the live walk of 2026-12-03 showed it
 * (docs/walks/ny-bcl-irs-corp-2026-12-03.md, part 3; names and numbers replaced).
 */
const addr = { street1: "22 River Rd", city: "Brooklyn", state: "NY", zip: "11201" };
const contact = { firstName: "Dana", lastName: "Park", phone: "2125550100", email: "dana@example.test" };
const assumedReq = (over: Record<string, unknown> = {}) => ({
  tenantId: "keystone", clientCompanyId: "acme-cpa", idempotencyKey: `idem-${Math.random().toString(36).slice(2)}`,
  type: "paper_upload", state: "NY", contact,
  paperUpload: {
    form: "ny_assumed_name", levelOfService: "24_hour", plainCopy: true,
    assumedName: {
      dosId: "7700001", realName: "Hudson Ledger Inc.", formedUnder: "business_corporation", assumedName: "Hudson Books",
      principalPlace: addr, counties: ["Kings"], locations: [addr],
      signer: { name: "Dana Park", capacity: "officer" }, filer: { name: "Pat Filer", company: "Keystone Filings", address: addr },
      ...over,
    },
  },
});

let fx: Awaited<ReturnType<typeof startFixtureServer>>;
let harness: BrowserHarness;
let store: MemoryStore;
let artifacts: FsArtifactStore;
let executor: RunExecutor;

beforeAll(async () => {
  fx = await startFixtureServer();
  process.env.NY_DOS_HOME_URL = `${fx.url}/ny-formation/home.html`;
  harness = new BrowserHarness({ chromiumPath: process.env.PW_CHROMIUM_PATH ?? null, profileDir: "var/test-profiles" });
  store = await seededStore();
  artifacts = new FsArtifactStore("var/test-artifacts");
  executor = new RunExecutor({ store, artifacts, harness, drift: new DriftReviewService(store), vault: { getCredential: async () => null }, firstObservationPolicy: "accept" });
});
afterAll(async () => { await harness.close(); await fx.close(); delete process.env.NY_DOS_HOME_URL; });

async function domOf(run: RunRecord, screenKey: string): Promise<string> {
  const step = run.steps.find((s) => s.screenKey === screenKey && s.note === "filled");
  if (!step) throw new Error(`no filled step for ${screenKey}`);
  for (const id of step.artifactIds) {
    const a = await artifacts.get(id);
    if (a?.meta.kind === "dom_snapshot") return a.body.toString("utf8").replace(/<script\b[\s\S]*?<\/script>/g, "");
  }
  throw new Error(`no DOM snapshot for ${screenKey}`);
}
const valueOf = (html: string, id: string) => new RegExp(`id="${id}"[^>]*value="([^"]*)"`).exec(html)?.[1];
const checked = (html: string, id: string) => new RegExp(`id="${id}"[^>]*checked`).test(html);
function selected(html: string, id: string, value: string): boolean {
  const inner = new RegExp(`<select[^>]*id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(html)?.[1] ?? "";
  const opt = /<option[^>]*selected[^>]*>[^<]*/.exec(inner)?.[0] ?? "";
  return opt.includes(`value="${value}"`) || opt.endsWith(`>${value}`);
}
const notes = (run: RunRecord) => run.steps.map((s) => s.note ?? "");

async function dryRun(raw: Record<string, unknown>) {
  const w = wire(store, { executor });
  const { filing, approvalLink, issues } = await w.service.createFiling(raw);
  expect(issues.filter((i) => i.severity === "error")).toEqual([]);
  await w.service.onApprovalDecision(approvalLink!.split("/approve/")[1]!, "approve", {});
  await w.service.runFiling(filing.id);
  const f = (await store.getFiling(filing.id))!;
  return { filing: f, run: (await store.getRun(f.currentRunId!))! };
}

describe("NY E-Submission: Certificate of Assumed Name (dry run, as walked live 2026-12-03)", () => {
  it("prepays, finds the entity, lets DOS fill the route, uploads with the county count, and stops before Submit", async () => {
    const { run } = await dryRun(assumedReq());
    expect(run.status).toBe("completed");
    expect(run.error).toContain('dry run stopped before "Submit"');

    const screens = run.steps.map((s) => s.screenKey);
    const order = ["ny.replenish", "ny.esub.home", "ny.esub.entity_selection", "ny.esub.route", "ny.esub.filing_information", "ny.esub.payment"];
    expect(order.map((k) => screens.indexOf(k))).toEqual([...order.map((k) => screens.indexOf(k))].sort((a, b) => a - b));
    for (const k of order) expect(screens).toContain(k);
    expect(screens).not.toContain("ny.esub.name");

    // The deposit is the whole approved total: $25 + one New York City county $100 + 24 hour $25 + plain copy $5.
    expect(valueOf(await domOf(run, "ny.replenish"), "deposit")).toBe("155.00");

    const search = await domOf(run, "ny.esub.entity_selection");
    expect(valueOf(search, "dos-id")).toBe("7700001");
    expect(valueOf(search, "entity-name")).toBeUndefined(); // one box only
    expect(notes(run).some((n) => n.startsWith("entity found:") && n.includes("HUDSON LEDGER INC."))).toBe(true);

    const r = await domOf(run, "ny.esub.route");
    expect(selected(r, "cat", "DOMESTIC")).toBe(true);
    expect(selected(r, "type", "DOMESTIC BUSINESS CORPORATION")).toBe(true);
    expect(selected(r, "filing", "CERTIFICATE OF ASSUMED NAME")).toBe(true);
    expect(notes(run)).toContain("DOS filled the route from the record: DOMESTIC / DOMESTIC BUSINESS CORPORATION");

    const info = await domOf(run, "ny.esub.filing_information");
    expect(valueOf(info, "counties-nyc")).toBe("1");
    expect(valueOf(info, "counties")).toBeUndefined();
    expect(selected(info, "los", "24H")).toBe(true);
    expect(checked(info, "plain")).toBe(true);
    expect(checked(info, "certified")).toBe(false);
    expect(valueOf(info, "email")).toBe("dana@example.test");
    expect(notes(run).some((n) => n.includes("(dry run, unsigned); counties: 1 in New York City, 0 outside"))).toBe(true);

    const pay = await domOf(run, "ny.esub.payment");
    expect(selected(pay, "dd", "F12")).toBe(true);
    expect(checked(pay, "auth")).toBe(false); // never ticked on a dry run
    expect(notes(run)).toContain("fee check: ok");
    // "$.00" is how DOS shows an empty account.
    expect(notes(run)).toContain("dry run: draw-down balance $0.00 (no deposit was made) against the total $155.00");
  });

  it("stops at Filing Selection when DOS lists the entity as another kind than the request says", async () => {
    const { run } = await dryRun(assumedReq({ formedUnder: "limited_liability_company" }));
    expect(run.status).toBe("failed");
    expect(run.error).toContain("DOS lists the entity as DOMESTIC BUSINESS CORPORATION (DOMESTIC); the request says domestic limited liability company");
    expect(run.steps.map((s) => s.screenKey)).not.toContain("ny.esub.filing_information");
  });

  it("stops when the DOS ID belongs to another name", async () => {
    const { run } = await dryRun(assumedReq({ realName: "Harbor Stone Inc." }));
    expect(run.status).toBe("failed");
    expect(run.error).toContain('DOS ID 7700001 is "');
    expect(run.error).toContain('not "Harbor Stone Inc."');
  });
});

describe("NY E-Submission evidence and draw-down balance", () => {
  it("reads the Work Order Number from Filing Results, and nothing else counts", () => {
    const live = [
      "Filing Results", "Submission Success",
      "The filing has been successfully submitted for processing. You will be contacted when the filing is completed. You can also check the status on the E-Submission dashboard.",
      "Work Order Number:", "202612030000017", "Go To Dashboard", "Home",
    ].join("\n");
    expect(readEsubmissionResult(live)?.reference).toBe("202612030000017");
    expect(readEsubmissionResult(live)?.detail).toContain("submitted for processing");
    expect(readEsubmissionResult(live.replace("202612030000017", ""))).toBeNull();
    expect(readEsubmissionResult("Payment\nWork Order Number: 202612030000017")).toBeNull();
  });

  it("confirms from the replica's Filing Results page", async () => {
    const context = await harness.ephemeralContext("NY");
    try {
      const page = await context.newPage();
      await page.goto(`${fx.url}/ny-formation/esub-results.html`);
      const ctx = { page } as unknown as StepContext;
      expect((await nyESubmissionAdapter.confirmSubmission!(ctx))?.reference).toBe("202612030000017");
    } finally {
      await harness.closeContext(context);
    }
  });

  it("reads an empty account written as $.00", () => {
    expect(parseBalance("Drawdown Accounts: KEYSTONE - F12\nAccount Balance: $.00")).toBe(0);
    expect(parseBalance("Account Balance: $130.00")).toBe(130);
    expect(parseBalance("Balance: $1,155.00")).toBe(1155);
    expect(parseBalance("Account Balance:")).toBeNull();
  });
});
