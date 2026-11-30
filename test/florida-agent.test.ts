import { describe, expect, it } from "vitest";
import { FilingRequest } from "../src/domain/filing.js";
import { flAgentFields, flLlcSignerName, flMailingAddress, looksLikeBusiness, parsePersonName } from "../src/domain/fl-agent.js";
import { validateFiling } from "../src/domain/validation.js";

/** Florida's agent, mailing address and signer, as the live LLC form takes them (field names read Nov 30). */
const FL_ADDR = { street1: "100 Biscayne Blvd", city: "Miami", state: "FL", zip: "33132" };
function req(formation: object = {}, portal: Record<string, unknown> = {}) {
  return FilingRequest.parse({
    tenantId: "keystone", clientCompanyId: "acme-cpa", idempotencyKey: `fl-${Math.random().toString(36).slice(2)}`, type: "formation", state: "FL",
    formation: {
      name: { baseName: "Everglade Harbor Ventures", designator: "LLC" }, mainBusinessAddress: FL_ADDR,
      registeredAgent: { name: "Tessa Agentsson", address: { street1: "1 Capitol Way", city: "Tallahassee", state: "FL", zip: "32301" } },
      additionalCertificates: { certificateOfStanding: false, certifiedCopy: false }, ...formation,
    },
    contact: { firstName: "Dana", lastName: "Fields", phone: "3055550100", email: "dana@example.test" },
    ...(Object.keys(portal).length ? { intake: { portal } } : {}),
  });
}

describe("names into Sunbiz's Last / First / Initial / Title boxes", () => {
  it("reads First [M.] Last [Jr.] and Last, First [M]", () => {
    expect(parsePersonName("Ben Tyberg")).toEqual({ last: "Tyberg", first: "Ben" });
    expect(parsePersonName("John Q. Public Jr.")).toEqual({ last: "Public", first: "John", initial: "Q", suffix: "Jr." });
    expect(parsePersonName("Mary Ann Smith")).toEqual({ last: "Smith", first: "Mary Ann" });
    expect(parsePersonName("Payer, Pat Q")).toEqual({ last: "Payer", first: "Pat", initial: "Q" });
    expect(parsePersonName("Rivera, Sam Jr")).toEqual({ last: "Rivera", first: "Sam", suffix: "Jr" });
  });
  it("tells a company from a person", () => {
    for (const n of ["Registered Agents Inc.", "Northwest Registered Agent, LLC", "Corporation Service Company", "Harbor Agent Services", "Smith & Jones, P.A."]) expect(looksLikeBusiness(n)).toBe(true);
    for (const n of ["Tessa Agentsson", "Ben Tyberg", "Mary Ann Smith", "Tyra Banks"]) expect(looksLikeBusiness(n)).toBe(false);
  });
});

describe("the registered agent", () => {
  it("a person signs for themself", () => {
    const r = req();
    expect(flAgentFields(r, r.formation!.registeredAgent!, true)).toEqual({ kind: "individual", name: { last: "Agentsson", first: "Tessa" }, signer: "Tessa Agentsson" });
  });
  it("a business goes in Business to serve as RA, signed by the person named for it", () => {
    const agent = { name: "Harbor Agent Services Inc", signerName: "Tessa Agentsson" };
    expect(flAgentFields(req(), agent, false)).toEqual({ kind: "business", businessName: "Harbor Agent Services Inc", signer: "Tessa Agentsson" });
    expect(() => flAgentFields(req(), { name: "Harbor Agent Services Inc" }, false)).toThrow(/needs the name of the person who signs for it/);
    expect(flAgentFields(req(), { name: "Agentsson Harbor", kind: "business", signerName: "Tessa Agentsson" }, false).kind).toBe("business");
  });
  it("takes the intake's separate boxes and signer for the filing's own agent", () => {
    const own = req({}, { flAgentKind: "individual", flAgentFirstName: "Tessa", flAgentInitial: "m", flAgentLastName: "Agentsson", flAgentSuffix: "Jr", flAgentSignerName: "Tessa M Agentsson" });
    expect(flAgentFields(own, own.formation!.registeredAgent!, true)).toEqual({ kind: "individual", name: { last: "Agentsson", first: "Tessa", initial: "M", suffix: "Jr" }, signer: "Tessa M Agentsson" });
    const biz = req({ registeredAgent: { name: "Harbor Agent Services Inc", address: FL_ADDR } }, { flAgentKind: "business", flAgentBusinessName: "Harbor Agent Services Inc", flAgentSignerName: "Tessa Agentsson" });
    expect(flAgentFields(biz, biz.formation!.registeredAgent!, true)).toEqual({ kind: "business", businessName: "Harbor Agent Services Inc", signer: "Tessa Agentsson" });
    // Not the filing's own agent (the firm's saved one, or the filing company's): the intake's boxes don't apply.
    expect(flAgentFields(biz, { name: "Corporation Service Company", signerName: "Lee Clerk" }, false)).toEqual({ kind: "business", businessName: "Corporation Service Company", signer: "Lee Clerk" });
  });
  it("validation stops a business agent with nobody to sign for it", () => {
    const paths = (r: FilingRequest) => validateFiling(r).filter((i) => i.severity === "error").map((i) => i.path);
    expect(paths(req({ registeredAgent: { name: "Harbor Agent Services Inc", address: FL_ADDR } }))).toContain("formation.registeredAgent.signerName");
    expect(paths(req({ registeredAgent: { name: "Harbor Agent Services Inc", address: FL_ADDR, signerName: "Tessa Agentsson" } }))).not.toContain("formation.registeredAgent.signerName");
  });
});

describe("the mailing address and the signer", () => {
  const PO = { street1: "PO Box 77", city: "Brooklyn", state: "NY", zip: "11219" };
  it("a separate mailing address from the request or the intake; the principal address again is none", () => {
    expect(flMailingAddress(req({ mailingAddress: PO }))).toEqual(PO);
    expect(flMailingAddress(req({ mailingAddress: { ...FL_ADDR, street1: "100 BISCAYNE BLVD." } }))).toBeUndefined();
    expect(flMailingAddress(req({}, { flMailingSameAsPrincipal: "", flMailingAddress: PO }))).toEqual(PO);
    expect(flMailingAddress(req({}, { flMailingSameAsPrincipal: "on", flMailingAddress: PO }))).toBeUndefined();
    expect(flMailingAddress(req())).toBeUndefined();
  });
  it("the electronic signature is the intake's signer, else the filing's, never the agent", () => {
    expect(flLlcSignerName(req({ signers: [{ name: "Dana Fields" }] }, { flSignerName: "Pat Payer" }))).toBe("Pat Payer");
    expect(flLlcSignerName(req({ signers: [{ name: "Dana Fields" }] }))).toBe("Dana Fields");
    expect(flLlcSignerName(req())).toBeUndefined();
    expect(flLlcSignerName(req(), "Firm Default")).toBe("Firm Default");
  });
  it("a mailing address outside Florida is only a warning", () => {
    const ny = FilingRequest.parse({ ...req({ mailingAddress: PO }), state: "NY" });
    expect(validateFiling(ny).find((i) => i.path === "formation.mailingAddress")?.severity).toBe("warning");
  });
});
