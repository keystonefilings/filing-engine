import { describe, expect, it } from "vitest";
import { njFormationRequest, seededStore, wire } from "./helpers.js";
import { FilingRequest } from "../src/domain/filing.js";
import { validateFiling } from "../src/domain/validation.js";

/**
 * Decided Dec 1: a formation is filed with the state first and its EIN applied for after the state
 * accepts it, in every state (Florida since Nov 26). On Dec 1 the IRS showed its outage page twice at
 * Submit while the NY filing waited; the person filed with the state and got the EIN later
 * (docs/walks/irs-ein-2026-12-01.md). Test data only.
 */
const EIN = {
  mode: "in_run", applicantRole: "owner",
  responsibleParty: { name: "Sam Rivera", ssn: "123-45-6789", title: "Member", address: { street1: "22 River Rd", city: "Hoboken", state: "NJ", zip: "07030" }, phone: "2015550100" },
  reason: "new_business", physicalState: "NJ", county: "Hudson",
  regulated: { highwayVehicle: false, wagering: false, form720: false, alcoholTobaccoFirearms: false },
  employees: { expected: false }, businessActivity: { category: "Construction", answers: ["No", "I construct NEW residential properties (homes, condominiums, townhouses)."] },
  noticeDelivery: "digital",
};

describe("a formation's EIN comes after the state (Dec 1)", () => {
  it("takes an in-run EIN as after the state's acceptance, in every state", async () => {
    const store = await seededStore();
    const w = wire(store);
    for (const state of ["NJ", "NY"] as const) {
      const created = await w.service.createFiling(njFormationRequest({ state, dryRun: true, ein: EIN } as never));
      expect(created.filing.request.ein?.mode, state).toBe("after_acceptance");
      expect(created.filing.request.ein?.formationState, state).toBe(state);
    }
    // Asked for directly, the request is only warned: the service files it state-first.
    const direct = validateFiling(FilingRequest.parse(njFormationRequest({ ein: EIN } as never))).filter((i) => i.path === "ein.mode");
    expect(direct.map((i) => i.severity)).toEqual(["warning"]);
  });

  it("starts the EIN application, under the formation's approval, only once the state accepts it", async () => {
    const store = await seededStore();
    const w = wire(store);
    const created = await w.service.createFiling(njFormationRequest({ dryRun: true, ein: EIN } as never));
    expect(created.issues.filter((i) => i.severity === "error")).toEqual([]);
    const approval = (await store.getApproval(created.filing.currentApprovalId!))!;
    await w.service.onApprovalDecision(approval.token, "approve", {});

    // The state run files the formation without an EIN; nothing goes to the IRS before acceptance.
    await store.updateFiling(created.filing.id, { status: "submitted" });
    expect(await w.service.startEinAfterAcceptance((await store.getFiling(created.filing.id))!)).toBeNull();
    await w.service.recordOutcome(created.filing.id, { outcome: "accepted", by: "staff", reference: "0000000" });

    const child = await store.findFilingByIdempotency("keystone", `${created.filing.request.idempotencyKey}:ein-after-acceptance`);
    expect(child?.request.type).toBe("ein_only");
    expect(child?.request.ein?.businessActivity?.answers).toEqual(EIN.businessActivity.answers);
    expect((child?.request.intake as { einForFilingId?: string }).einForFilingId).toBe(created.filing.id);
    expect(child?.status).toBe("queued");
  });

  it("never applies for a second EIN: a formation stored as in_run, or one that has its EIN already", async () => {
    const store = await seededStore();
    const w = wire(store);
    const created = await w.service.createFiling(njFormationRequest({ dryRun: true, ein: EIN } as never));
    const approval = (await store.getApproval(created.filing.currentApprovalId!))!;
    await w.service.onApprovalDecision(approval.token, "approve", {});
    const f = (await store.getFiling(created.filing.id))!;
    // Stored before Dec 1 as "in_run": still handled after acceptance.
    const legacy = { ...f, status: "accepted" as const, request: { ...f.request, ein: { ...f.request.ein!, mode: "in_run" as const } } };
    await store.updateFiling(f.id, { status: "accepted", request: legacy.request });
    expect(await w.service.startEinAfterAcceptance(legacy)).not.toBeNull();
    // Already holding an issued EIN: nothing more.
    expect(await w.service.startEinAfterAcceptance({ ...legacy, idempotencyKey: "other", request: { ...legacy.request, idempotencyKey: "other-key" }, ein: "12-3456789" })).toBeNull();
  });
});
