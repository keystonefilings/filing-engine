import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServer } from "../fixtures/serve.js";
import { einOnlyRequest, seededStore, wire } from "./helpers.js";
import { RunExecutor } from "../src/orchestrator/run.js";
import { BrowserHarness } from "../src/browser/harness.js";
import { FsArtifactStore } from "../src/artifacts/store.js";
import { DriftReviewService } from "../src/drift-review/service.js";
import { adapterFor, irsEinAdapter } from "../src/adapters/index.js";
import { checkSummary, irsAddressText, irsName, noticeName, pageRows, pickChoice, readEinAssignment, splitPersonName, stateOption } from "../src/adapters/irs-ein/adapter.js";
import { IRS_SCREENS } from "../src/adapters/irs-ein/intents.js";
import { labelScore, MATCH_THRESHOLD } from "../src/resolver/match.js";
import { diffSnapshots, snapshotFromInventory } from "../src/resolver/drift.js";
import { structuralInventory, type PageInventory } from "../src/resolver/types.js";
import { randomUUID } from "node:crypto";
import type { ApprovalRecord, FilingRecord } from "../src/store/types.js";
import type { FilingRequest as FilingRequestT } from "../src/domain/filing.js";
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
/** The option chosen in a select, by its text ("New York (NY)"). */
const chosen = (html: string, id: string, text: string) =>
  new RegExp(`<option[^>]*selected[^>]*>${text.replace(/[()]/g, "\\$&")}</option>`).test(new RegExp(`<select[^>]*id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(html)?.[1] ?? "");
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
    // The live options read "New York (NY)"; the replica's values are numbers, so this is the text match.
    expect(chosen(address, "state", "New York (NY)")).toBe(true);
    expect(chosen(address, "mail-state", "New Jersey (NJ)")).toBe(true);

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

/**
 * The multi-member route recorded on 2026-12-01 (docs/walks/irs-ein-2026-12-01.md): two members,
 * no employees, Construction > not a single trade > new residential, letter downloaded digitally.
 * Test data only; nothing from the recording.
 */
function recordedRoute(einOver: Record<string, unknown> = {}): FilingRequestT {
  const base = einOnly();
  const ein = base.ein as Record<string, unknown>;
  return FilingRequest.parse({
    ...base,
    formation: { ...(base.formation as object), name: { baseName: "Harbor Row Development", designator: "LLC" }, members: [{ name: "Sam Rivera" }, { name: "Lee Park" }] },
    ein: {
      ...ein, memberCount: 2, startDate: "2026-12-01", mailingAddress: undefined,
      employees: { expected: false },
      businessActivity: { category: "Construction", answers: ["No", "I construct NEW residential properties (homes, condominiums, townhouses)."] },
      ...einOver,
    },
  });
}

async function runIrs(request: FilingRequestT, dryRun: boolean, startUrl?: string) {
  const now = new Date().toISOString();
  const filing: FilingRecord = {
    id: randomUUID(), tenantId: "keystone", clientCompanyId: "acme-cpa", idempotencyKey: `idem-${Math.random()}`,
    status: "running", request, payloadHash: "h", createdAt: now, updatedAt: now, artifacts: [],
  };
  await store.createFiling(filing);
  const before = process.env.IRS_EIN_URL;
  if (startUrl) process.env.IRS_EIN_URL = startUrl;
  try {
    const outcome = await executor.execute({
      filing, approval: dryRun ? null : ({ id: "approval-1" } as ApprovalRecord), tenant: (await store.getTenant("keystone"))!,
      client: (await store.getClientCompany("acme-cpa"))!, adapter: irsEinAdapter, dryRun, expectedFees: [],
    });
    const intents = [...store.intents.values()].filter((i) => i.filingId === filing.id);
    return { outcome, run: outcome.run, notes: outcome.run.steps.map((x) => x.note ?? ""), intents, filing: (await store.getFiling(filing.id))! };
  } finally {
    process.env.IRS_EIN_URL = before;
  }
}

describe("the multi-member route recorded on Dec 1", () => {
  it("matches the live Additional Details wording, which names the structure in full", () => {
    const live: Record<string, string> = {
      county: "County where Multi Member Limited Liability Company (LLC) is located",
      physicalStateDetail: "State/Territory where the Multi Member Limited Liability Company (LLC) is located",
      startMonth: "Multi Member Limited Liability Company (LLC) Start Date",
      legalName: "Legal name of Multi Member Limited Liability Company (LLC) (must match articles of organization, if filed)",
    };
    for (const [key, label] of Object.entries(live)) {
      const intent = IRS_SCREENS.details.intents.find((i) => i.key === key)!;
      expect(Math.max(...intent.labels.map((l) => labelScore(l, label))), key).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
    }
  });

  it("a filing with another member count is not drift: the structure words stay out of the snapshot", () => {
    const page = (words: string): PageInventory => ({ url: "u", title: "t", headings: [], prices: [], fields: [
      { ref: "f1", label: `County where ${words} Limited Liability Company (LLC) is located*`, labelSource: "label-for", kind: "text", required: true, disabled: false, visible: true },
    ] });
    const snap = (words: string) => snapshotFromInventory("IRS", "irs.details", structuralInventory(page(words), IRS_SCREENS.details));
    expect(diffSnapshots(snap("Single Member"), snap("Multi Member")).substantive).toBe(false);
    expect(snap("Multi Member").fields[0]!.label).toBe("county where limited liability company llc is located");
  });

  it("dry-runs two members and Construction's follow-ups, reads the summary back, and stops before Submit", async () => {
    const { outcome, run, notes, intents } = await runIrs(recordedRoute(), true);
    expect(outcome.kind).toBe("dry_run_stop");
    expect(run.error).toContain('dry run stopped before "Submit EIN Request"');
    expect(notes).toContain("2 members: a multi-member LLC, a partnership for the IRS unless it elects otherwise (Form 8832 or 2553)");
    expect(notes.filter((n) => n.startsWith("business activity follow-up"))).toHaveLength(2);
    expect(notes.some((n) => /^review summary matches this filing \(17 rows\)$/.test(n))).toBe(true);
    expect(intents.map((i) => i.outcome)).toEqual(["dry_run_stop"]);

    expect(await domOf(run, "irs.legal_structure")).toMatch(/id="members"[^>]*value="2"/);
    const details = await domOf(run, "irs.details");
    expect(details).toContain(">Multi Member</span> Limited Liability Company (LLC) is located"); // the live wording, worded by member count
    expect(selected(details, "phys-state", "NY")).toBe(true);
    expect(selected(details, "start-month", "12")).toBe(true);
    expect(details).toMatch(/name="w2" value="no"[^>]*checked/);
    const activity = await domOf(run, "irs.activity");
    expect(activity).toMatch(/value="Construction"[^>]*checked/);
    expect(activity).toMatch(/name="con-single" value="no"[^>]*checked/);
    expect(activity).toMatch(/value="new-residential"[^>]*checked/);
  });

  it("a live run waits out the processing page, confirms on the EIN shown, and saves the CP 575 B letter", async () => {
    const { outcome, intents, filing, notes } = await runIrs(recordedRoute(), false);
    expect(outcome.kind).toBe("submitted");
    if (outcome.kind === "submitted") expect(outcome.ein).toBe("98-7654321");
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ outcome: "submitted", evidence: { reference: "98-7654321" } });
    expect(intents[0]!.evidence!.detail).toBe("EIN shown on the IRS assignment page; legal name HARBOR ROW DEVELOPMENT LLC; name control HARB");
    expect(notes).toContain("EIN assigned; name control HARB");
    const letter = filing.artifacts.find((a) => a.kind === "cp575");
    expect(letter?.label).toBe("CP 575 B EIN confirmation letter");
    const body = (await artifacts.get(letter!.id))!;
    expect(body.meta.contentType).toBe("application/pdf");
    expect(body.body.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("stops before Submit when the summary shows something other than what was entered", async () => {
    const { outcome, run, intents } = await runIrs(recordedRoute(), false, `${fx.url}/irs-ein/start.html?twist=county`);
    expect(outcome.kind).not.toBe("submitted");
    expect(run.error).toContain('Review & Submit differs from this filing, so it was not submitted: County: the page shows "QUEENS", this filing entered "KINGS"');
    expect(intents).toEqual([]); // no submit intent: the click was never made
  });

  it("stops, before anything is sent, at a follow-up question it has no answer for", async () => {
    const { run, intents } = await runIrs(recordedRoute({ businessActivity: { category: "Construction" } }), true);
    expect(run.error).toContain('the IRS asks "Do you focus on a single construction trade (concrete, framing, glass, roofing, siding, electrical, plumbing, HVAC, flooring, etc.)?" (Yes / No) after Construction');
    expect(intents).toEqual([]);
  });

  it("refuses an answer that fits more than one choice", async () => {
    const { run } = await runIrs(recordedRoute({ businessActivity: { category: "Construction", answers: ["No", "residential"] } }), true);
    expect(run.error).toContain('"residential" fits more than one of the choices for "Please choose one of the following:"');
  });

  it("the outage page after Submit leaves the click open for reconciliation, with the IRS's words", async () => {
    const { outcome, run, intents, filing } = await runIrs(recordedRoute(), false, `${fx.url}/irs-ein/start.html?twist=outage`);
    expect(outcome.kind).toBe("needs_reconciliation");
    expect(run.error).toContain("currently unavailable");
    expect(run.error).toContain("after Submit EIN Request and no EIN; whether it took the application is unknown: check before applying again");
    expect(intents).toHaveLength(1);
    expect(intents[0]!.clickedAt).toBeDefined();
    expect(intents[0]!.outcome).toBeUndefined(); // never closed without evidence
    expect(filing.artifacts.map((a) => a.label)).toContain("IRS page after Submit EIN Request, no EIN shown (printed)");
    expect(filing.artifacts.some((a) => a.kind === "cp575")).toBe(false);
  });

  it("the outage page before Submit stops the run as unavailable, with nothing sent", async () => {
    const { outcome, run, intents } = await runIrs(recordedRoute(), false, `${fx.url}/irs-ein/start.html?twist=outage-early`);
    expect(outcome.kind).toBe("failed");
    expect(run.error).toContain("the IRS EIN assistant is unavailable");
    expect(run.error).toContain("nothing was sent, try again later");
    expect(intents).toEqual([]);
  });

  it("answers Other > Consulting > Yes and types the kind of consulting (Nov 24 map)", async () => {
    // Also the live reason wording "Hired employee(s)", which "Hired employees" did not reach.
    const { run, outcome, notes } = await runIrs(recordedRoute({ reason: "hired_employees", businessActivity: { category: "Other", answers: ["Consulting", "Yes"], detail: "Management" } }), true);
    expect(outcome.kind).toBe("dry_run_stop");
    expect(await domOf(run, "irs.legal_structure")).toMatch(/value="hired"[^>]*checked/);
    expect(notes.some((n) => n.startsWith("review summary matches this filing"))).toBe(true);
    const activity = await domOf(run, "irs.activity");
    expect(activity).toMatch(/name="other-act" value="Consulting"[^>]*checked/);
    expect(activity).toMatch(/name="advice" value="yes"[^>]*checked/);
    expect(activity).toMatch(/id="consulting"[^>]*value="Management"/);
  });
});

describe("reading the IRS's own pages", () => {
  // innerText of the recorded layouts: table rows read "Label<TAB>Value".
  const assignment = [
    "EIN Assignment", "Congratulations! Your EIN has been successfully assigned.", "Print Page", "Help with saving and printing your letter",
    "Your EIN", "Your EIN Details", "EIN assigned\t12-3456789", "Legal name\tEXAMPLE TEST LLC", "Name control\tEXAM",
    "Confirmation letter\tThis confirmation letter is your official IRS notice and contains important information regarding your EIN:",
  ].join("\n");

  it("reads the EIN, legal name and name control from EIN Assignment", () => {
    const rows = { "EIN assigned": "12-3456789", "Legal name": "EXAMPLE TEST LLC", "Name control": "EXAM" };
    expect(readEinAssignment(rows, assignment)).toEqual({ assigned: true, ein: "12-3456789", legalName: "EXAMPLE TEST LLC", nameControl: "EXAM" });
    expect(readEinAssignment({}, "Your application is being processed").ein).toBeUndefined();
  });

  it("reads label/value rows from the page: tables, lists, empty rows and two-line values", async () => {
    const context = await harness.ephemeralContext("IRS");
    try {
      const page = await context.newPage();
      await page.setContent(`<h3>Addresses</h3><table>
        <tr><th>Physical Location</th><td>22 RIVER RD<br>BROOKLYN NY 11201</td></tr>
        <tr><th>Mail directed To</th><td></td></tr></table>
        <h3>Responsible Party of the LLC</h3><table><tr><td><strong>Name</strong></td><td>SAM RIVERA MBR</td></tr></table>
        <dl><dt>State/Territory</dt><dd>NY</dd><dt>State/Territory where articles of organization are (or will be) filed</dt><dd>NJ</dd></dl>
        <div hidden><span>County</span><span>HIDDEN</span></div>`);
      expect(await pageRows(page, ["Physical Location", "Mail directed To", "Name", "State/Territory", "State/Territory where articles of organization are (or will be) filed", "County"])).toEqual({
        "Physical Location": "22 RIVER RD\nBROOKLYN NY 11201", "Mail directed To": "", "Name": "SAM RIVERA MBR",
        "State/Territory": "NY", "State/Territory where articles of organization are (or will be) filed": "NJ",
      });
    } finally { await context.close(); }
  });

  it("picks a state by its exact option, never a near miss", () => {
    const live = ["Alaska (AK)", "Alabama (AL)", "California (CA)", "Iowa (IA)", "Illinois (IL)", "Indiana (IN)", "Maine (ME)", "Maryland (MD)", "Massachusetts (MA)", "Nevada (NV)", "New York (NY)", "Virginia (VA)", "West Virginia (WV)"]
      .map((label, i) => ({ value: String(i + 1), label }));
    for (const [code, want] of [["AL", "Alabama (AL)"], ["MA", "Massachusetts (MA)"], ["IA", "Iowa (IA)"], ["IN", "Indiana (IN)"], ["VA", "Virginia (VA)"], ["NY", "New York (NY)"]] as const) {
      expect(stateOption(live, code)).toBe(want);
    }
    expect(stateOption([{ value: "NJ", label: "New Jersey" }], "NJ")).toBe("New Jersey");
    expect(stateOption([{ value: "x", label: "New Jersey" }], "NJ")).toBe("New Jersey");
    expect(stateOption(live, "NJ")).toBeUndefined();
  });

  it("keeps only the characters the IRS allows in a street or city", () => {
    expect(irsAddressText("22 River Rd., Suite #4")).toBe("22 River Rd Suite 4");
    expect(irsAddressText("1/2 Main St - Rear")).toBe("1/2 Main St - Rear");
  });

  it("compares the summary and only notes rows it cannot find", () => {
    const r = checkSummary({ "Legal name": "EXAMPLE TEST LLC", "Phone Number": "212-555-0100" }, [
      { label: "Legal name", want: "EXAMPLE TEST LLC", same: (s) => s === "EXAMPLE TEST LLC" },
      { label: "Phone Number", want: "2125550199", same: (s) => s.replace(/\D/g, "") === "2125550199" },
      { label: "County", want: "KINGS", same: () => true },
    ]);
    expect(r.matched).toEqual(["Legal name"]);
    expect(r.missing).toEqual(["County"]);
    expect(r.mismatches).toEqual(['Phone Number: the page shows "212-555-0100", this filing entered "2125550199"']);
  });

  it("names the notice from the downloaded file", () => {
    expect(noticeName("CP_575_B (6).pdf")).toBe("CP 575 B");
    expect(noticeName("CP575G.pdf")).toBe("CP 575 G");
    expect(noticeName("CP_575.pdf")).toBe("CP 575");
    expect(noticeName("letter.pdf")).toBe("CP 575");
  });

  it("takes a follow-up answer only when it names exactly one choice", () => {
    const kinds = ["I construct NEW residential properties (homes, condominiums, townhouses).", "I am involved in the remodeling of existing residential structures."];
    expect(pickChoice("q", kinds, "I construct NEW residential properties (homes, condominiums, townhouses).")).toBe(kinds[0]);
    expect(pickChoice("q", kinds, "remodeling")).toBe(kinds[1]);
    expect(() => pickChoice("q", kinds, "residential")).toThrow(/fits more than one/);
    expect(() => pickChoice("q", ["Yes", "No"], "Maybe")).toThrow(/fits none/);
  });
});

describe("EIN request checks from the Dec 1 recording", () => {
  const issues = (ein: Record<string, unknown>) => validateFiling(FilingRequest.parse(einOnly({ ein: { ...(einOnly().ein as object), ...ein } })));

  it("refuses a trade name with an entity ending, which the IRS does not take", () => {
    expect(issues({ tradeName: "Harbor Builders L.L.C." }).some((i) => i.path === "ein.tradeName" && i.severity === "error")).toBe(true);
    expect(issues({ tradeName: "Harbor Builders" }).some((i) => i.path === "ein.tradeName")).toBe(false);
  });

  it("warns that an LLC's closing month is December online", () => {
    expect(issues({ closingMonth: 6 }).some((i) => i.path === "ein.closingMonth" && i.severity === "warning")).toBe(true);
    expect(issues({}).some((i) => i.path === "ein.closingMonth")).toBe(false);
  });

  it("warns when the activity has no follow-up answers", () => {
    expect(issues({ businessActivity: { category: "Construction" } }).some((i) => i.path === "ein.businessActivity.answers")).toBe(true);
    expect(issues({ businessActivity: { category: "Construction", answers: ["No", "I construct NEW residential properties"] } }).some((i) => i.path === "ein.businessActivity.answers")).toBe(false);
  });
});
