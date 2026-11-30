import { Address, type FilingRequest } from "./filing.js";
import { portalAnswer, portalFlag, portalText } from "./portal-intake.js";

/**
 * How a Florida filing's people and addresses go into Sunbiz's one-page form (efile.sunbiz.org,
 * coretype.exe; field names and limits read from the live LLC form on Nov 30). The registered agent is
 * either a person (Last, First, Initial, Title) or a "Business to serve as RA", and either way a person
 * types the agent's signature. Intake answers (web/lib/intake/forms.ts, under intake.portal) are the most
 * precise source; otherwise the agent record and its name decide.
 */

/** Field lengths on the live form (maxlength). */
export const FL_LIMITS = {
  lastName: 20, firstName: 14, initial: 1, suffix: 7, businessName: 42, street: 42, city: 28, zip: 9,
  signature: 40, correspondenceName: 42, email: 60, title: 4, entityName: 192,
} as const;

const BUSINESS = /\b(l\.?\s?l\.?\s?c\.?|inc\.?|incorporated|corp\.?|corporation|company|co\.|ltd\.?|limited|l\.?\s?l\.?\s?p\.?|l\.?\s?p\.?|p\.?\s?l\.?\s?l\.?\s?c\.?|p\.?\s?a\.?|chartered|services?|agents?|agency|trust|bank|association|group|holdings|partners)(?=\W|$)/i;
/** A registered agent named like a company ("Acme Registered Agents, Inc."). */
export function looksLikeBusiness(name: string): boolean {
  return BUSINESS.test(name.trim());
}

const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;
export interface PersonName { last: string; first: string; initial?: string; suffix?: string }
/**
 * Splits a person's name into Sunbiz's Last / First / Initial / Title boxes. Takes "First [M.] Last [Jr.]"
 * or "Last, First [M] [Jr]" (the intake's manager field asks for the second).
 */
export function parsePersonName(full: string): PersonName {
  const clean = full.trim().replace(/\s+/g, " ");
  let last: string; let rest: string[];
  if (clean.includes(",")) {
    const [l, ...r] = clean.split(",");
    last = l!.trim();
    rest = r.join(" ").trim().split(" ").filter(Boolean);
  } else {
    const t = clean.split(" ");
    let suffix: string | undefined;
    if (t.length > 2 && SUFFIX.test(t[t.length - 1]!)) suffix = t.pop();
    last = t.pop() ?? "";
    rest = suffix ? [...t, suffix] : t;
  }
  let suffix: string | undefined;
  if (rest.length > 1 && SUFFIX.test(rest[rest.length - 1]!)) suffix = rest.pop();
  let initial: string | undefined;
  if (rest.length > 1 && /^[a-z]\.?$/i.test(rest[rest.length - 1]!)) initial = rest.pop()!.replace(".", "").toUpperCase();
  return { last, first: rest.join(" "), ...(initial ? { initial } : {}), ...(suffix ? { suffix } : {}) };
}

export interface FlAgentLike { name: string; kind?: "individual" | "business"; signerName?: string }
export type FlAgentFields =
  | { kind: "individual"; name: PersonName; signer: string }
  | { kind: "business"; businessName: string; signer: string };

/**
 * The agent as Sunbiz takes it. `own`: the agent is the filing's own (named on the intake), so the intake's
 * separate boxes and signer apply; an agent from the firm's settings or the filing company's service uses
 * its own record. Throws when a business agent has nobody to sign for it.
 */
export function flAgentFields(req: Pick<FilingRequest, "intake">, agent: FlAgentLike, own: boolean): FlAgentFields {
  const intakeKind = own ? portalText(req, "flAgentKind") : undefined;
  const signerFromIntake = own ? portalText(req, "flAgentSignerName") : undefined;
  if (intakeKind === "individual" && portalText(req, "flAgentLastName") && portalText(req, "flAgentFirstName")) {
    const name: PersonName = {
      last: portalText(req, "flAgentLastName")!, first: portalText(req, "flAgentFirstName")!,
      ...(portalText(req, "flAgentInitial") ? { initial: portalText(req, "flAgentInitial")!.slice(0, 1).toUpperCase() } : {}),
      ...(portalText(req, "flAgentSuffix") ? { suffix: portalText(req, "flAgentSuffix")! } : {}),
    };
    return { kind: "individual", name, signer: signerFromIntake ?? agent.signerName ?? `${name.first} ${name.last}` };
  }
  const kind = intakeKind === "business" || intakeKind === "individual" ? intakeKind : agent.kind ?? (looksLikeBusiness(agent.name) ? "business" : "individual");
  if (kind === "business") {
    const businessName = (intakeKind === "business" ? portalText(req, "flAgentBusinessName") : undefined) ?? agent.name;
    const signer = signerFromIntake ?? agent.signerName;
    if (!signer) throw new Error(`the registered agent ${businessName} is a business: Florida needs the name of the person who signs for it (the agent's signerName)`);
    return { kind: "business", businessName, signer };
  }
  return { kind: "individual", name: parsePersonName(agent.name), signer: signerFromIntake ?? agent.signerName ?? agent.name.trim() };
}

/** Whether the filing's own agent is a business with nobody named to sign for it (a validation error). */
export function flAgentNeedsSigner(req: Pick<FilingRequest, "intake">, agent: FlAgentLike | undefined): boolean {
  if (!agent) return false;
  try { flAgentFields(req, agent, true); return false; } catch { return true; }
}

const norm = (s: string | undefined) => (s ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
export function sameAddress(x: Address | undefined, y: Address | undefined): boolean {
  if (!x || !y) return false;
  return norm(x.street1) === norm(y.street1) && norm(x.street2) === norm(y.street2) && norm(x.city) === norm(y.city)
    && norm(x.state) === norm(y.state) && norm(x.zip).slice(0, 5) === norm(y.zip).slice(0, 5);
}

/**
 * Florida's separate mailing address: the request's own (formation.mailingAddress), else the intake's
 * (intake.portal.flMailingAddress, when "Mailing address is the same" was unticked). Undefined when it is
 * the principal address.
 */
export function flMailingAddress(req: FilingRequest): Address | undefined {
  const principal = req.formation?.mainBusinessAddress;
  let mail: Address | undefined = req.formation?.mailingAddress;
  if (!mail && !portalFlag(req, "flMailingSameAsPrincipal")) {
    const parsed = Address.safeParse(portalAnswer(req, "flMailingAddress"));
    if (parsed.success) mail = parsed.data;
  }
  return mail && !sameAddress(mail, principal) ? mail : undefined;
}

/** The name typed as a Florida LLC's Electronic Signature: the intake's, else the filing's signer or first member. */
export function flLlcSignerName(req: FilingRequest, defaultSigner?: string): string | undefined {
  const f = req.formation;
  return portalText(req, "flSignerName") ?? f?.signers[0]?.name ?? f?.members[0]?.name ?? defaultSigner;
}
