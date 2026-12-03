import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer } from "../fixtures/serve.js";
import { einOnlyRequest, seededStore, wire } from "./helpers.js";
import { RunExecutor } from "../src/orchestrator/run.js";
import { BrowserHarness } from "../src/browser/harness.js";
import { FsArtifactStore } from "../src/artifacts/store.js";
import { DriftReviewService } from "../src/drift-review/service.js";
import { adapterFor, irsEinAdapter } from "../src/adapters/index.js";
import { einEntityKind, IRS_UNAVAILABLE_AFTER_SUBMIT, irsName, irsUnavailable, splitPersonName } from "../src/adapters/irs-ein/adapter.js";
import type { StepContext } from "../src/adapters/types.js";
import { validateFiling, hasErrors } from "../src/domain/validation.js";
import { FilingRequest } from "../src/domain/filing.js";
import { StepRecorder } from "../src/browser/recorder.js";
import { MemoryStore } from "../src/store/memory.js";
import type { RunRecord } from "../src/store/types.js";

const SSN = "123-45-6789";
const SSN_DIGITS = "123456789";
const OPEN = new Date("2026-11-17T17:00:00Z");   // Tuesday 12:00 ET: assistant open
const CLOSED = new Date("2026-11-22T15:00:00Z"); // Sunday 10:00 ET: assistant closed until 6 p.m.

const einOnly = einOnlyRequest;

/** A NY business corporation, as on the live walk of 2026-12-03 (names and numbers replaced). */
function corpEinOnly(): Record<string, unknown> {
  const base = einOnly();
  const formation = base.formation as Record<string, unknown>;
  const ein = base.ein as Record<string, unknown>;
  return {
    ...base,
    formation: { ...formation, name: { baseName: "Hudson Ledger", designator: "Inc." }, nyEntityType: "business_corporation" },
    ein: {
      ...ein, startDate: "2026-12-01", closingMonth: 12, careOfName: "Accounts Dept.", mailingAddress: undefined,
      employees: { expected: false },
      businessActivity: { category: "Other", otherActivity: "Service", detail: "Bookkeeping services" },
    },
  };
}

let fx: Awaited<ReturnType<typeof startFixtureServer>>;
let harness: BrowserHarness;
let store: MemoryStore;
let artifacts: FsArtifactStore;
let executor: RunExecutor;

beforeAll(async () => {
  fx = await startFixtureServer();
  process.env.IRS_EIN_URL = `${fx.url}/irs-ein/start.html`;
  harness = new BrowserHarness({ chromiumPath: process.env.PW_CHROMIUM_PATH ?? null, profileDir: "var/test-profiles" });
  store = await seededStore();
  artifacts = new FsArtifactStore("var/test-artifacts");
  executor = new RunExecutor({ store, artifacts, harness, drift: new DriftReviewService(store), vault: { getCredential: async () => null }, firstObservationPolicy: "accept" });
});
afterAll(async () => { await harness.close(); await fx.close(); delete process.env.IRS_EIN_URL; });

async function domOf(run: RunRecord, screenKey: string): Promise<string> {
  const step = run.steps.find((s) => s.screenKey === screenKey && s.note === "filled");
  if (!step) throw new Error(`no filled step for ${screenKey}`);
  for (const id of step.artifactIds) {
    const a = await artifacts.get(id);
    if (a?.meta.kind === "dom_snapshot") return a.body.toString("utf8");
  }
  throw new Error(`no DOM snapshot for ${screenKey}`);
}
const selected = (html: string, id: string, value: string) =>
  new RegExp(`value="${value}" selected`).test(new RegExp(`<select[^>]*id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(html)?.[1] ?? "");

describe("EIN-only filings", () => {
  it("route to the IRS adapter and validate without the state formation rules", () => {
    const req = FilingRequest.parse(einOnly());
    expect(adapterFor(req)).toBe(irsEinAdapter);
    expect(hasErrors(validateFiling(req))).toBe(false); // no NY service-of-process / organizer checks
    const noStart = FilingRequest.parse(einOnly());
    delete (noStart.ein as Record<string, unknown>).startDate;
    expect(validateFiling(noStart).some((i) => i.path === "ein.startDate" && i.severity === "error")).toBe(true);
  });

  it("dry-runs the full interview and stops before Submit EIN Request", async () => {
    const w = wire(store, { executor, now: () => OPEN });
    const { filing, approvalLink } = await w.service.createFiling(einOnly());
    expect(filing.status).toBe("awaiting_approval");
    await w.service.onApprovalDecision(approvalLink!.split("/approve/")[1]!, "approve", {});
    await w.service.runFiling(filing.id);

    const f = (await store.getFiling(filing.id))!;
    const run = (await store.getRun(f.currentRunId!))!;
    expect(run.status).toBe("completed");
    expect(run.error).toContain('dry run stopped before "Submit EIN Request"');
    const screens = run.steps.map((s) => s.screenKey);
    // The live pages (docs/portal-maps/irs-ein-online.md): Legal Structure and Additional Details
    // reveal their later questions on the same page, so they are one screen each.
    for (const k of ["irs.start", "irs.legal_structure", "irs.identity", "irs.address", "irs.details", "irs.activity", "irs.review"]) {
      expect(screens).toContain(k);
    }
    for (const k of ["irs.llc_members", "irs.reason", "irs.regulatory", "irs.employees"]) expect(screens).not.toContain(k);
    expect(screens).not.toContain("irs.designee");   // owner route
    expect(screens).not.toContain("irs.assignment"); // never past the submit click
    expect(f.status).toBe("approved");               // a dry run leaves the filing where it was

    // Physical and mailing fields share labels ("City", "State"); each value landed in its own field.
    const address = await domOf(run, "irs.address");
    expect(address).toMatch(/id="street"[^>]*value="22 River Rd"/);
    expect(address).toMatch(/id="mail-street"[^>]*value="PO Box 100"/);
    expect(address).toMatch(/id="city"[^>]*value="Brooklyn"/);
    expect(address).toMatch(/id="mail-city"[^>]*value="Jersey City"/);
    expect(selected(address, "state", "NY")).toBe(true);
    expect(selected(address, "mail-state", "NJ")).toBe(true);

    // Revealed on the same page after LLC, then after the member count and state.
    const ls = await domOf(run, "irs.legal_structure");
    expect(ls).toMatch(/value="llc"[^>]*checked/);
    expect(ls).toMatch(/id="members"[^>]*value="1"/);
    expect(selected(ls, "phys", "NY")).toBe(true);
    expect(ls).toMatch(/value="new"[^>]*checked/);

    const details = await domOf(run, "irs.details");
    // The five Yes/No questions, then "Describe your employees" revealed by Yes to W-2 employees.
    for (const g of ["hv", "wg", "f720", "atf"]) expect(details).toMatch(new RegExp(`name="${g}" value="no"[^>]*checked`));
    expect(details).toMatch(/name="w2" value="yes"[^>]*checked/);
    expect(selected(details, "wages-month", "1")).toBe(true);
    expect(details).toMatch(/id="wages-year"[^>]*value="2027"/);
    expect(details).toMatch(/id="other"[^>]*value="2"/);
    expect(details).toMatch(/name="low" value="yes"[^>]*checked/);
    expect(details).toMatch(/id="legal-name"[^>]*value="Blue Harbor Consulting LLC"/);
    expect(selected(details, "formation-state", "NY")).toBe(true);
    expect(selected(details, "start-month", "11")).toBe(true);
    expect(await domOf(run, "irs.activity")).toMatch(/value="Manage real estate for others"[^>]*checked/);
  });

  it("never writes the SSN into an artifact, a run note, or a webhook", async () => {
    const w = wire(store, { executor, now: () => OPEN });
    const { filing, approvalLink } = await w.service.createFiling(einOnly());
    await w.service.onApprovalDecision(approvalLink!.split("/approve/")[1]!, "approve", {});
    await w.service.runFiling(filing.id);
    const f = (await store.getFiling(filing.id))!;
    const run = (await store.getRun(f.currentRunId!))!;

    const identity = await domOf(run, "irs.identity");
    expect(identity).not.toContain(SSN_DIGITS);
    expect(identity).not.toContain(SSN);
    expect(identity).not.toMatch(/id="first"[^>]*value=/); // every value stripped on a sensitive screen
    // Non-sensitive screens keep their values (the scrub is targeted, not global).
    expect(await domOf(run, "irs.address")).toMatch(/value="22 River Rd"/);

    const runJson = JSON.stringify(run);
    expect(runJson).not.toContain(SSN_DIGITS);
    expect(runJson).toContain("responsible party entered (SSN/ITIN masked)");
    const deliveries = JSON.stringify(await store.listDeliveries(filing.id));
    expect(deliveries).not.toContain(SSN_DIGITS);
    expect(deliveries).not.toContain(SSN);
  });

  it("dry-runs a corporation through its own pages: Corporations > Corporation, Care of, closing month, Other > Service", async () => {
    const req = FilingRequest.parse(corpEinOnly());
    expect(hasErrors(validateFiling(req))).toBe(false);
    const w = wire(store, { executor, now: () => OPEN });
    const { filing, approvalLink } = await w.service.createFiling(corpEinOnly());
    await w.service.onApprovalDecision(approvalLink!.split("/approve/")[1]!, "approve", {});
    await w.service.runFiling(filing.id);
    const f = (await store.getFiling(filing.id))!;
    const run = (await store.getRun(f.currentRunId!))!;
    expect(run.status).toBe("completed");
    expect(run.error).toContain('dry run stopped before "Submit EIN Request"');

    const screens = run.steps.map((s) => s.screenKey);
    for (const k of ["irs.legal_structure", "irs.corp_identity", "irs.corp_address", "irs.corp_details", "irs.activity", "irs.review"]) expect(screens).toContain(k);
    for (const k of ["irs.identity", "irs.address", "irs.details", "irs.corp_type"]) expect(screens).not.toContain(k);

    const ls = await domOf(run, "irs.legal_structure");
    expect(ls).toMatch(/value="co"[^>]*checked/);
    expect(ls).toMatch(/value="corp"[^>]*checked/);
    expect(ls).toMatch(/value="new"[^>]*checked/);
    expect(ls).not.toMatch(/id="members"[^>]*value=/); // a corporation has no member count

    expect(await domOf(run, "irs.corp_identity")).not.toContain(SSN_DIGITS); // still a masked screen
    expect(JSON.stringify(run)).not.toContain(SSN_DIGITS);

    const address = await domOf(run, "irs.corp_address");
    expect(address).toMatch(/id="street"[^>]*value="22 River Rd"/);
    expect(address).toMatch(/id="care-of"[^>]*value="Accounts Dept"/); // IRS characters only
    expect(address).toMatch(/name="hasmail" value="no"[^>]*checked/);

    const details = await domOf(run, "irs.corp_details");
    expect(details).toMatch(/id="legal-name"[^>]*value="Hudson Ledger Inc"/); // "." is not allowed
    expect(details).toMatch(/id="county"[^>]*value="Kings"/);
    expect(selected(details, "phys-state", "NY")).toBe(true);
    expect(selected(details, "formation-state", "NY")).toBe(true);
    expect(selected(details, "start-month", "12")).toBe(true);
    expect(details).toMatch(/id="start-year"[^>]*value="2026"/);
    expect(selected(details, "closing-month", "12")).toBe(true);
    expect(details).toMatch(/name="w2" value="no"[^>]*checked/);

    const activity = await domOf(run, "irs.activity");
    expect(activity).toMatch(/value="Other"[^>]*checked/);
    expect(activity).toMatch(/name="oa" value="Service"[^>]*checked/);
    expect(activity).toMatch(/id="service"[^>]*value="Bookkeeping services"/);
  });

  it("picks the interview branch from the entity type, and refuses the unwalked partnership branch", () => {
    expect(einEntityKind({ nyEntityType: "llc", njEntityType: "llc", floridaEntityType: "llc" })).toBe("llc");
    expect(einEntityKind({ nyEntityType: "business_corporation" })).toBe("corporation");
    expect(einEntityKind({ njEntityType: "for_profit_corporation" })).toBe("corporation");
    expect(einEntityKind({ floridaEntityType: "profit_corporation" })).toBe("corporation");
    expect(() => einEntityKind({ floridaEntityType: "limited_partnership" })).toThrow(/partnership branch is not walked yet/);
  });

  it("stops with nothing submitted when the assistant goes down before Submit EIN Request", async () => {
    process.env.IRS_EIN_URL = `${fx.url}/irs-ein/start.html?down=early`;
    try {
      const w = wire(store, { executor, now: () => OPEN });
      const { filing, approvalLink } = await w.service.createFiling(einOnly());
      await w.service.onApprovalDecision(approvalLink!.split("/approve/")[1]!, "approve", {});
      await w.service.runFiling(filing.id);
      const f = (await store.getFiling(filing.id))!;
      const run = (await store.getRun(f.currentRunId!))!;
      expect(run.status).toBe("failed");
      expect(run.error).toContain("IRS EIN assistant is currently unavailable");
      expect(run.error).toContain("nothing was submitted, try again later");
      expect(run.steps.map((s) => s.screenKey)).not.toContain("irs.identity"); // stopped right after Legal Structure
    } finally {
      process.env.IRS_EIN_URL = `${fx.url}/irs-ein/start.html`;
    }
  });

  it("after Submit EIN Request, reads the unavailable page as no evidence and says to check before applying again", async () => {
    const context = await harness.ephemeralContext("IRS");
    try {
      const page = await context.newPage();
      const ctx = { page } as unknown as StepContext;
      await page.goto(`${fx.url}/irs-ein/service-unavailable.html`);
      expect(await irsUnavailable(ctx)).toBe(true);
      expect(await irsEinAdapter.confirmSubmission!(ctx)).toBeNull();
      const review = irsEinAdapter.steps.find((s) => s.screen.screenKey === "irs.review")!;
      await expect(review.verify!(ctx)).rejects.toThrow(IRS_UNAVAILABLE_AFTER_SUBMIT);
      expect(IRS_UNAVAILABLE_AFTER_SUBMIT).toContain("one EIN per responsible party per day");
      await page.goto(`${fx.url}/irs-ein/assignment.html`);
      expect(await irsUnavailable(ctx)).toBe(false);
      expect((await irsEinAdapter.confirmSubmission!(ctx))?.reference).toBe("98-7654321");
    } finally {
      await harness.closeContext(context);
    }
  });

  it("is blocked before opening a browser when the IRS assistant is closed", async () => {
    const w = wire(store, { executor, now: () => CLOSED });
    const { filing, approvalLink } = await w.service.createFiling(einOnly());
    await w.service.onApprovalDecision(approvalLink!.split("/approve/")[1]!, "approve", {});
    await w.service.runFiling(filing.id);
    const f = (await store.getFiling(filing.id))!;
    expect(f.status).toBe("blocked");
    expect(f.lastError).toContain("IRS EIN assistant is closed");
  });
});

describe("StepRecorder masking", () => {
  it("masks form controls and scrubs the DOM only on sensitive screens", async () => {
    const shots: Record<string, unknown>[] = [];
    const page = {
      screenshot: async (o: Record<string, unknown>) => { shots.push(o); return Buffer.from("png"); },
      locator: (sel: string) => ({ sel }),
      content: async () => `<html><input value="${SSN}"></html>`,
      evaluate: async () => "<html><input></html>",
    } as never;
    const rec = new StepRecorder(artifacts, new MemoryStore(), { filingId: "f", runId: "r" }, new Set(["irs.identity"]));
    await rec.screenshot(page, "irs.identity");
    await rec.screenshot(page, "irs.address");
    expect(shots[0]!.mask).toBeDefined();
    expect(shots[1]!.mask).toBeUndefined();
    expect(await rec.domSnapshot(page, "irs.identity")).not.toContain(SSN);
    expect(await rec.domSnapshot(page, "irs.address")).toContain(SSN);
  });
});

describe("IRS name rendering", () => {
  it("splits responsible-party names and renders IRS-permitted characters only", () => {
    expect(splitPersonName("Mary Ann Smith Jr")).toEqual({ first: "Mary", middle: "Ann", last: "Smith", suffix: "Jr" });
    expect(splitPersonName("Sam Rivera")).toEqual({ first: "Sam", middle: undefined, last: "Rivera", suffix: undefined });
    expect(irsName("Smith, Jones & Co. L.L.C.")).toBe("Smith Jones & Co LLC");
  });
});
