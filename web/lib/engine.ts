/**
 * Server-side client for the filing engine API. Every call runs on the server (route handlers,
 * server components, server actions); API keys never reach the browser.
 */
import type { LogoInfo } from "./design/logo.ts";

export class EngineError extends Error {
  constructor(public readonly status: number, public readonly body: unknown, message: string) { super(message); }
}

export function engineBaseUrl(): string {
  const u = process.env.ENGINE_API_URL?.replace(/\/+$/, "");
  if (u) return u;
  if (process.env.NODE_ENV === "production") throw new Error("ENGINE_API_URL is not set");
  return "http://127.0.0.1:8080";
}

/** Calls the engine. Pass null as the key only for its public routes (sign-in, partner sign-up, contact form). */
export async function engine<T = unknown>(apiKey: string | null, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${engineBaseUrl()}${path}`, {
    method: init.method ?? "GET",
    headers: { ...(apiKey ? { "x-api-key": apiKey } : {}), ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  let body: unknown = text;
  try { body = text ? JSON.parse(text) : null; } catch { /* keep text */ }
  if (!res.ok) {
    const msg = typeof body === "object" && body && "error" in body ? String((body as { error: unknown }).error) : `engine answered ${res.status}`;
    throw new EngineError(res.status, body, msg);
  }
  return body as T;
}

/** The engine refused the key itself: the session expired, was signed out, or the password changed. */
export function sessionEnded(e: unknown): boolean {
  return e instanceof EngineError && e.status === 401 && (e.body as { error?: string } | null)?.error === "invalid api key";
}

// ---- Shapes the front end reads (a subset of the engine's records) ----

export interface Account { tenantId: string; name: string; configured: boolean; branding: { displayName?: string; logoUrl?: string; supportEmail?: string }; webhookEndpointCount: number }

/** The engine's reading of a firm's uploaded logo (src/brand/logo-analysis.ts; lib/design/logo.ts), of logoArtifactId only. */
export type PortalLogoInfo = LogoInfo & { artifactId: string };

export interface PortalBrand { slug: string; publicPages?: boolean; displayName?: string; logoUrl?: string; logoArtifactId?: string; logoInfo?: PortalLogoInfo; font?: string; fontArtifactId?: string; primaryColor?: string; secondaryColor?: string; supportEmail?: string; filingKinds?: string[] }

export interface RoleAddress { street1: string; street2?: string; city: string; state: string; zip: string }
export interface RolePerson { name: string; title?: string; email?: string; address?: RoleAddress }
export type RoleCandidate = "partner" | "saved" | "ours" | "entity" | "the_llc" | "member" | "client" | "other" | "service_company" | "filing_company" | "none";
export interface StateRoleSettings { firm?: RolePerson; signer?: RolePerson; roles?: Record<string, { offer?: RoleCandidate[]; fixed?: RoleCandidate } | undefined> }

export interface ClientCompany {
  /** Who "the filing company" is in this firm's authorizations (the engine works it out). */
  filerName?: string;
  /** Decision 9: our registered agent service, where it's offered to this firm (partner firms). */
  ourAgent?: { provider: string; annualUsd: number; states: string[] } | null;
  clientCompanyId: string;
  tenantId: string;
  name: string;
  defaultState?: string;
  einMode?: string;
  approvers?: { channel: string; address: string; name?: string }[];
  portal?: PortalBrand;
  /** Set on firms that signed up themselves (partners of the platform). */
  partner?: PartnerProfile;
  payments?: PaymentSettings;
  /** Decided Nov 27: which agent the firm's forms start with: ours (filing_company) or its own saved agents (client_provided). */
  registeredAgentChoice?: "none" | "client_provided" | "filing_company";
  /** Nov 27: per-state role settings (lib/state-roles.ts): the firm in each state, its signer there, and what each role offers or fixes. */
  stateRoles?: Record<string, StateRoleSettings | undefined>;
  /** V22: the firm's saved registered agent per state. */
  registeredAgentsByState?: Record<string, { name: string; email?: string; address?: { street1: string; street2?: string; city: string; state: string; zip: string } } | undefined>;
  [k: string]: unknown;
}

export interface Filing {
  id: string;
  missingInformation?: { path: string; label: string }[];
  /** V18: approved, waiting for the card's security code. */
  awaitingCardCode?: { methodId: string; label: string; last4?: string };
  tenantId: string;
  clientCompanyId: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  ein?: string;
  lastError?: string;
  artifacts: { id: string; kind: string; label: string }[];
  request: {
    type: string;
    state: string;
    dryRun?: boolean;
    contact?: { firstName: string; lastName: string; email: string; phone: string };
    formation?: { name?: { baseName: string; designator: string }; floridaEntityType?: string };
    payroll?: { legalName?: string };
    standing?: { entityName?: string };
    intake?: Record<string, unknown>;
    [k: string]: unknown;
  };
}

export interface Run { id: string; status: string; startedAt: string; endedAt?: string; dryRun: boolean; steps: { screenKey: string; at: string; note?: string }[]; error?: string }

export interface ApiKeyInfo { id: string; name: string; prefix: string; createdAt: string; revokedAt?: string; lastUsedAt?: string }

export interface WebhookEndpointInfo { url: string; events?: string[]; secretHint: string }

export interface Usage {
  tenantId: string;
  generatedAt: string;
  filings: { total: number; live: number; byStatus: Record<string, number>; byType: Record<string, number>; byState: Record<string, number>; byClientCompany: Record<string, number>; byMonth: Record<string, number> };
  webhooks: Record<string, number>;
  apiKeys: { live: number; revoked: number };
}

export interface CreateFilingResult { filing: Filing; approvalLink?: string; issues?: { path: string; message: string; severity: string }[] }

export function filingTitle(f: Filing): string {
  const r = f.request;
  const n = r.formation?.name ? `${r.formation.name.baseName} ${r.formation.name.designator}` : r.payroll?.legalName ?? r.standing?.entityName ?? "";
  return n || `${r.state} ${r.type.replace(/_/g, " ")}`;
}

// ---- Accounts, sign-up and self-service setup ----

export type CompanyType = "cpa" | "payroll" | "cfo" | "title" | "other";

export interface PublicUser {
  id: string; email: string; name: string; kind: "enterprise" | "partner"; tenantId: string; clientCompanyId?: string;
  status: "pending" | "active" | "rejected" | "disabled"; createdAt: string; lastSignInAt?: string; decidedAt?: string;
  signup?: { companyName: string; companyType: CompanyType; phone?: string; website?: string; states?: string[]; expectedVolume?: string };
}

export interface SignInResult { user: PublicUser; sessionKey: string; expiresAt: string }

export interface Inquiry { id: string; createdAt: string; name: string; company: string; email: string; phone?: string; states?: string; volume?: string; message?: string; status?: string; tenantId?: string; decidedBy?: string }

/**
 * The cardholder as a state's card checkout asks for it (engine settings/payments.ts CardBilling). Florida's
 * checkout takes the customer's name, the card's billing address (the processor checks it), a phone, an email
 * for the receipt and the name on the card. Not card data: the number and security code stay in the vault.
 */
export interface CardBilling {
  nameOnCard: string; firstName: string; lastName: string;
  address: { street1: string; street2?: string; city: string; state: string; zip: string };
  phone: string; email: string;
}
export interface PaymentMethodRef { id: string; label: string; provider: string; brand?: string; last4?: string; expMonth?: number; expYear?: number; purpose: "state_fees" | "subscription"; billing?: CardBilling }
export interface StatePortalPayment { method: "stored_card" | "stored_echeck"; kinds: string[] }
export interface PaymentRouting { mode: "single" | "per_filing"; defaultMethodId?: string; fallbackMethodId?: string; byFilingKind: Record<string, string>; subscriptionMethodId?: string; statePortal?: { NJ?: StatePortalPayment } }

export interface PaymentSettings { methods: PaymentMethodRef[]; routing: PaymentRouting }

export interface PortalDefaultField { id: string; label: string; type: "boolean" | "number" | "select"; options?: { value: string; label: string }[]; help?: string }
export interface PortalInfo { id: string; state: "NY" | "NJ" | "FL" | "MO" | "US"; name: string; needsLogin: boolean; pays: string; defaults: PortalDefaultField[] }

export interface AccountSetup {
  configured: boolean;
  payments: PaymentSettings;
  portalLogins: Record<string, { connectedAt: string; connectedBy?: string }>;
  portalDefaults: Record<string, Record<string, string | number | boolean>>;
  /** V30: who the subscriber names on its filings, and its own registered agent per state. */
  filingDefaults?: { organizer?: NamedPerson; filer?: NamedPerson; signer?: NamedPerson; copyEmail?: string; registeredAgents: Record<string, { name: string; email?: string; address?: { street1: string; street2?: string; city: string; state: string; zip: string } } | undefined> };
  portals: PortalInfo[];
}

export interface NamedPerson { name: string; title?: string; address?: { street1: string; street2?: string; city: string; state: string; zip: string } }

export interface PartnerProfile {
  companyType?: CompanyType; contactName?: string; contactEmail?: string; phone?: string; website?: string;
  states?: string[];
  setupDone?: ("details" | "branding" | "payments")[];
}
