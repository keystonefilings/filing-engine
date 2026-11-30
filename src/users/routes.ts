import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { InquiryRecord, Store, UserRecord } from "../store/types.js";
import { ClientCompanySettings, RoleCandidate, TenantSettings } from "../settings/schema.js";
import { CardBilling, PaymentRouting, PaymentSettings } from "../settings/payments.js";
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from "./password.js";
import { mintSessionKey, type SessionClaims } from "./session-token.js";
import { PORTALS, portalDefaultsProblems } from "./portals.js";
import { RateLimiter } from "./rate-limit.js";
import type { ChannelSender, OutboundMessage } from "../comms/senders.js";
import { proseLetter } from "../comms/letter.js";
import { FONT_CHOICES } from "../settings/fonts.js";
import { PORTAL_LOGIN_KEYS, type DbVault } from "../settings/db-vault.js";
import type { GoogleIdTokens } from "./google.js";

/**
 * Dashboard accounts.
 *  - Sign-in (public): email + password -> a signed session key the front end presents for the person.
 *  - Partner sign-up (public): a CPA, payroll or CFO firm signs up on the landing page, with an email
 *    and password or with Google. It joins the platform's own tenant (Scope 2). Decided Nov 27: the
 *    account opens at once, signed in, with nothing to wait for (PARTNER_SIGNUP_MODE "automatic", the
 *    default). "approval" keeps the older flow: confirm the email, then wait for the platform to approve.
 *  - Enterprise accounts are never self-serve: the landing page takes a contact request, and platform
 *    staff create the subscriber's first user after approving it.
 *  - Self-service settings a signed-in person may change: partner profile, branding, payment routing;
 *    enterprise payment routing and portal defaults. Cards and portal logins are vault references only.
 *  - Password reset (public): an emailed single-use link, valid an hour, that dies with any password
 *    change or sign-out-everywhere; and change password for a signed-in person. Both end every session.
 */

/**
 * A partner firm's address is also its public pages' address (cofile.app/<slug>/<service>),
 * so it can never be a path the site itself uses.
 */
export const RESERVED_SLUGS = new Set([
  "login", "signup", "docs", "dashboard", "p", "i", "logo", "join", "logout", "forgot-password", "reset-password",
  "verify-email", "session-ended", "invite-expired", "openapi.json", "api", "admin", "approve", "static", "_next",
  "favicon.ico", "robots.txt", "sitemap.xml", "pricing", "about", "contact", "help", "support", "terms", "privacy", "security",
  "cofile", "keystone", "keystonefilings", "www", "app", "mail", "status",
  // Round 3 (Nov 26): the public pages behind the home page.
  "how-it-works", "for-firms", "what-we-file", "faq", "platforms",
]);
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export type PartnerSignupMode = "approval" | "automatic";

export interface Auth {
  tenantId: string;
  /** Set for a dashboard session. */
  user?: UserRecord;
  /** The session key's claims, for a dashboard session. */
  session?: SessionClaims;
  /** Partner sessions are limited to this client company. */
  partnerOf?: string;
}

export interface UsersDeps {
  store: Store;
  authOf: (req: FastifyRequest) => Promise<Auth | null>;
  staffOf: (req: FastifyRequest) => string | null;
  sessionSecret: string;
  platformTenantId: string;
  partnerSignupMode: PartnerSignupMode;
  /** Sends the password-reset email. Absent: the link is created but not sent. */
  email?: ChannelSender;
  /** The web front end; the reset link opens its /reset-password page. */
  webBaseUrl: string;
  /** V29: where connected portal logins are sealed; absent without DATA_ENCRYPTION_KEY. */
  secrets?: DbVault;
  /** Ours, named at the end of the account emails. */
  supportEmail?: string;
  /** V37: checks Google ID tokens for "Sign in with Google". Absent: that route refuses. */
  google?: GoogleIdTokens;
  now?: () => Date;
}

const SESSION_TTL = { enterprise: 12 * 3600, partner: 7 * 24 * 3600 } as const;
const RESET_TTL_MINUTES = 60;
const VERIFY_TTL_DAYS = 7;
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

const email = z.string().trim().toLowerCase().email().max(200);
const SignInBody = z.object({ email, password: z.string().min(1).max(200) });
const ResetRequestBody = z.object({ email });
const VerifyBody = z.object({ token: z.string().min(10).max(300) });
const ResetConfirmBody = z.object({ token: z.string().min(10).max(300), password: z.string().max(200) });
const ChangePasswordBody = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().max(200) });

const sha256 = (s: string) => createHash("sha256").update(s).digest();
/** A reset link's token: the user id (to find the record) and a secret (only its hash is stored). */
function readResetToken(token: string): { userId: string; secret: string } | null {
  const i = token.indexOf(".");
  if (i < 1) return null;
  return { userId: token.slice(0, i), secret: token.slice(i + 1) };
}
const PartnerSignupBody = z.object({
  companyName: z.string().trim().min(2).max(120),
  companyType: z.enum(["cpa", "payroll", "cfo", "title", "other"]),
  name: z.string().trim().min(2).max(120),
  email,
  password: z.string().max(200),
  phone: z.string().trim().max(40).optional(),
  website: z.string().trim().url().startsWith("https://").max(200).optional(),
  states: z.array(z.enum(["NY", "NJ", "FL", "MO"])).max(4).optional(),
  expectedVolume: z.string().max(40).optional(),
  /** The Terms and Privacy Policy version the person agreed to (the web form requires it). */
  termsVersion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
/** Sign up with Google: the firm's details with Google's ID token in place of an email and password. */
const GooglePartnerSignupBody = PartnerSignupBody.omit({ email: true, password: true, name: true }).extend({
  idToken: z.string().min(10).max(8000),
  nonce: z.string().min(1).max(200),
  /** The person's name as they typed it; Google's name claim otherwise. */
  name: z.string().trim().min(2).max(120).optional(),
});
const InquiryBody = z.object({
  name: z.string().trim().min(2).max(120),
  company: z.string().trim().min(2).max(120),
  email,
  phone: z.string().trim().max(40).optional(),
  states: z.string().max(80).optional(),
  volume: z.string().max(40).optional(),
  message: z.string().trim().max(2000).optional(),
  /** Hidden field; people leave it empty, form-filling bots don't. */
  website: z.string().max(0).optional(),
});
const NewUserBody = z.object({ email, name: z.string().trim().min(2).max(120), password: z.string().max(200) });
/** Nov 27: a partner's per-state role settings, one state per entry (null clears the state). */
const ROLE_STATES = z.enum(["NY", "NJ", "FL", "MO"]);
const RoleAddressIn = z.object({ street1: z.string().trim().min(2).max(120), street2: z.string().trim().max(120).optional(), city: z.string().trim().min(2).max(80), state: ROLE_STATES, zip: z.string().regex(/^\d{5}(-\d{4})?$/) });
const StateRoleSettingsIn = z.object({
  firm: z.object({ name: z.string().trim().min(2).max(160), address: RoleAddressIn }).nullable().optional(),
  signer: z.object({ name: z.string().trim().min(2).max(160), title: z.string().trim().max(80).optional() }).nullable().optional(),
  roles: z.record(z.string().regex(/^[a-zA-Z]{1,40}$/), z.object({ offer: z.array(RoleCandidate).max(10).default([]), fixed: RoleCandidate.optional() })).optional(),
});
const StateRolesIn = z.partialRecord(ROLE_STATES, z.union([StateRoleSettingsIn, z.null()]))
  .refine((m) => Object.entries(m).every(([st, v]) => !v?.firm || v.firm.address.state === st), { message: "the firm's address must be in that state" });
const ProfileBody = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  partner: z.object({
    companyType: z.enum(["cpa", "payroll", "cfo", "title", "other"]).optional(),
    contactName: z.string().trim().max(120).optional(),
    contactEmail: z.string().email().optional(),
    phone: z.string().trim().max(40).optional(),
    website: z.string().url().startsWith("https://").optional(),
    setupDone: z.array(z.enum(["details", "branding", "payments"])).optional(),
  }).optional(),
  brand: z.object({
    /** The firm's address: its portal and its public pages. */
    slug: z.string().trim().toLowerCase().regex(SLUG_PATTERN, "use 1 to 40 lowercase letters, digits and dashes").optional(),
    displayName: z.string().trim().min(1).max(80).optional(),
    logoUrl: z.string().url().startsWith("https://").optional(),
    primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    font: z.enum(FONT_CHOICES).optional(),
    secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    supportEmail: z.string().email().optional(),
    /** V25: the services (filing kinds) the firm offers its clients; empty = all. */
    filingKinds: z.array(z.string().regex(/^[a-z0-9-]{2,40}$/)).max(60).optional(),
  }).optional(),
  paymentRouting: PaymentRouting.optional(),
  /** V31: where the state's copies of this firm's filings also go (null clears; else its contact email). */
  copyEmail: z.string().trim().toLowerCase().email().nullable().optional(),
  /** Decided Nov 27: the firm's forms start with ours (the platform's resold agent, $59 a year per business) or its own saved agents. */
  registeredAgentChoice: z.enum(["client_provided", "filing_company"]).optional(),
  /** Nov 27: per-state role settings (web/lib/state-roles.ts): the firm in each state, its signer there, and what each role offers or fixes. */
  stateRoles: StateRolesIn.optional(),
  /** V22: the firm's registered agent per state (null removes one). */
  registeredAgents: z.partialRecord(z.enum(["NY", "NJ", "FL", "MO"]), z.union([z.object({
    name: z.string().trim().min(2).max(160),
    email: z.string().email().optional(),
    /** Florida: a person or a business, and who types the agent's signature (needed for a business). */
    kind: z.enum(["individual", "business"]).optional(),
    signerName: z.string().trim().min(2).max(40).optional(),
    address: z.object({ street1: z.string().trim().min(2).max(120), street2: z.string().trim().max(120).optional(), city: z.string().trim().min(2).max(80), state: z.enum(["NY", "NJ", "FL", "MO"]), zip: z.string().regex(/^\d{5}(-\d{4})?$/) }),
  }), z.null()])).optional()
    .refine((m) => !m || Object.entries(m).every(([st, a]) => !a || a.address.state === st), { message: "each agent's address must be in its own state" }),
});
const DecisionBody = z.object({ action: z.enum(["approve", "reject"]) });
/** Accounts made before email confirmation existed have no emailVerification and count as confirmed. */
export const emailConfirmed = (u: UserRecord) => !u.emailVerification || !!u.emailVerifiedAt;

export function publicUser(u: UserRecord) {
  return {
    id: u.id, email: u.email, name: u.name, kind: u.kind, tenantId: u.tenantId, clientCompanyId: u.clientCompanyId,
    status: u.status, createdAt: u.createdAt, lastSignInAt: u.lastSignInAt, signup: u.signup, decidedAt: u.decidedAt,
    emailConfirmed: emailConfirmed(u),
  };
}


export function slugFor(name: string): string {
  const s = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return s || "firm";
}

/**
 * A portal address for a firm: the one it has, or one made from its name that no other firm
 * in the tenant uses (smith-cpa, then smith-cpa-2 and so on). Nobody types it.
 */
export async function portalSlugFor(store: Store, tenantId: string, c: { clientCompanyId: string; name: string; portal?: { slug?: string } }): Promise<string> {
  if (c.portal?.slug) return c.portal.slug;
  const taken = new Set((await store.listClientCompanies(tenantId)).filter((o) => o.clientCompanyId !== c.clientCompanyId).map((o) => o.portal?.slug ?? ""));
  const base = slugFor(c.name);
  let slug = base;
  for (let i = 2; taken.has(slug) || RESERVED_SLUGS.has(slug); i++) slug = `${base}-${i}`;
  return slug;
}

/** One state's settings replace that state's; a null clears it; the firm, signer and roles each keep their old value when not sent. */
function mergeStateRoles(prev: ClientCompanySettings["stateRoles"], sent: z.infer<typeof StateRolesIn>): ClientCompanySettings["stateRoles"] {
  const out = { ...(prev ?? {}) } as NonNullable<ClientCompanySettings["stateRoles"]>;
  for (const [st, v] of Object.entries(sent) as [keyof typeof out, z.infer<typeof StateRoleSettingsIn> | null | undefined][]) {
    if (v === undefined) continue;
    if (v === null) { delete out[st]; continue; }
    const was = out[st];
    out[st] = {
      firm: v.firm === undefined ? was?.firm : v.firm ?? undefined,
      signer: v.signer === undefined ? was?.signer : v.signer ?? undefined,
      roles: v.roles ?? was?.roles ?? {},
    };
  }
  return out;
}

export function registerUsers(app: FastifyInstance, deps: UsersDeps): void {
  const now = deps.now ?? (() => new Date());
  // Public endpoints are reached through the front end, so the client address is mostly the front end's.
  // Limits are per email and overall; the per-email lockout below is the main brake on guessing.
  const signInLimit = new RateLimiter(60, 60_000);
  const publicFormLimit = new RateLimiter(30, 3_600_000);

  /**
   * Sends an account email without holding up the response. The provider reports a refused send
   * (unverified domain, bad key, rate limit) as ok: false rather than throwing, so both are logged;
   * otherwise a refused email leaves no trace. The address and link are not logged (links are credentials).
   */
  const sendAccountEmail = (to: { address: string; name?: string }, msg: OutboundMessage, what: string) => {
    if (!deps.email) return;
    void deps.email.send(to, msg).then(
      (r) => { if (!r.ok) console.error(`${what} email not sent: ${r.detail ?? "refused"}`); },
      (e) => console.error(`${what} email failed`, (e as Error).message),
    );
  };

  const requireAuth =async (req: FastifyRequest, reply: FastifyReply): Promise<Auth | null> => {
    const a = await deps.authOf(req);
    if (!a) void reply.code(401).send({ error: "invalid api key" });
    return a;
  };
  /** A subscriber's key or one of its enterprise users (never a partner session). */
  const requireTenantScope = async (req: FastifyRequest, reply: FastifyReply): Promise<string | null> => {
    const a = await requireAuth(req, reply);
    if (!a) return null;
    if (a.partnerOf) { void reply.code(403).send({ error: "not available to partner accounts" }); return null; }
    return a.tenantId;
  };

  const issue = (u: UserRecord) => {
    const ttl = SESSION_TTL[u.kind];
    const claims: SessionClaims = {
      sub: u.id, tenantId: u.tenantId, kind: u.kind, exp: Math.floor(now().getTime() / 1000) + ttl, gen: u.sessionGen, jti: randomBytes(12).toString("base64url"),
      ...(u.kind === "partner" && u.clientCompanyId ? { clientCompanyId: u.clientCompanyId } : {}),
    };
    return { sessionKey: mintSessionKey(deps.sessionSecret, claims), expiresAt: new Date(claims.exp * 1000).toISOString() };
  };

  // ---- Sign-in ----
  app.post("/v1/auth/sign-in", async (req, reply) => {
    const parsed = SignInBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "enter your email and password" });
    if (!signInLimit.take("all")) return reply.code(429).send({ error: "too many sign-in attempts; try again in a minute" });
    const { email: em, password } = parsed.data;
    const u = await deps.store.findUserByEmail(em);
    const at = now();
    if (u?.lockedUntil && u.lockedUntil > at.toISOString()) {
      await verifyPassword(password, await dummyHash());
      return reply.code(429).send({ error: `too many wrong passwords; try again after ${LOCK_MINUTES} minutes` });
    }
    const ok = u ? await verifyPassword(password, u.passwordHash) : (await verifyPassword(password, await dummyHash()), false);
    if (!u || !ok) {
      if (u) {
        const fails = (u.failedSignIns ?? 0) + 1;
        await deps.store.updateUser(u.id, fails >= MAX_FAILS
          ? { failedSignIns: 0, lockedUntil: new Date(at.getTime() + LOCK_MINUTES * 60_000).toISOString() }
          : { failedSignIns: fails });
      }
      return reply.code(401).send({ error: "that email and password don't match an account" });
    }
    if (!emailConfirmed(u)) return reply.code(403).send({ error: "confirm your email first: open the link we sent when you signed up", status: "unverified" });
    if (u.status === "pending") return reply.code(403).send({ error: "your account is waiting for approval", status: "pending" });
    if (u.status !== "active") return reply.code(403).send({ error: "this account can't sign in", status: u.status });
    if (u.kind === "partner" && !u.clientCompanyId) return reply.code(403).send({ error: "your account is waiting for approval", status: "pending" });
    await deps.store.updateUser(u.id, { failedSignIns: 0, lockedUntil: undefined, lastSignInAt: at.toISOString() });
    return { user: publicUser(u), ...issue(u) };
  });

  // V37: sign in with Google, for an existing account whose email Google has verified.
  app.post("/v1/auth/google", async (req, reply) => {
    if (!deps.google) return reply.code(404).send({ error: "Google sign-in isn't set up" });
    const body = (req.body ?? {}) as { idToken?: unknown; nonce?: unknown };
    if (typeof body.idToken !== "string" || typeof body.nonce !== "string" || body.idToken.length > 8000) return reply.code(422).send({ error: "send idToken and nonce" });
    if (!signInLimit.take("all")) return reply.code(429).send({ error: "too many sign-in attempts; try again in a minute" });
    const id = await deps.google.verify(body.idToken, body.nonce).catch(() => null);
    if (!id) return reply.code(401).send({ error: "Google didn't confirm this sign-in" });
    let u = await deps.store.findUserByEmail(id.email);
    // The front end offers to set up a filing desk for this Google account; the identity is checked again then.
    if (!u) return reply.code(404).send({ error: "no account uses this Google email", status: "no_account", email: id.email, name: id.name });
    // Google has confirmed the address, which is what our confirmation email checks.
    if (!emailConfirmed(u)) u = await deps.store.updateUser(u.id, { emailVerifiedAt: now().toISOString() });
    if (u.status === "pending") return reply.code(403).send({ error: "your account is waiting for approval", status: "pending" });
    if (u.status !== "active") return reply.code(403).send({ error: "this account can't sign in", status: u.status });
    if (u.kind === "partner" && !u.clientCompanyId) return reply.code(403).send({ error: "your account is waiting for approval", status: "pending" });
    await deps.store.updateUser(u.id, { lastSignInAt: now().toISOString() });
    return { user: publicUser(u), ...issue(u) };
  });

  app.get("/v1/me", async (req, reply) => {
    const a = await requireAuth(req, reply);
    if (!a) return reply;
    if (!a.user) return reply.code(404).send({ error: "this key isn't a signed-in person" });
    return { user: publicUser(a.user) };
  });

  // Ends this session only (signing out on one device).
  app.post("/v1/auth/sign-out", async (req, reply) => {
    const a = await requireAuth(req, reply);
    if (!a) return reply;
    if (!a.user || !a.session) return reply.code(404).send({ error: "this key isn't a signed-in person" });
    const nowSec = Math.floor(now().getTime() / 1000);
    // A key from before session ids existed can only be ended with sign-out-everywhere.
    if (!a.session.jti) return { ok: true, ended: false };
    const kept = (a.user.revokedSessions ?? []).filter((r) => r.exp > nowSec).slice(-49);
    await deps.store.updateUser(a.user.id, { revokedSessions: [...kept, { jti: a.session.jti, exp: a.session.exp }] });
    return { ok: true, ended: true };
  });

  // Ends every session of the signed-in person (sign out everywhere).
  app.post("/v1/auth/sign-out-everywhere", async (req, reply) => {
    const a = await requireAuth(req, reply);
    if (!a) return reply;
    if (!a.user) return reply.code(404).send({ error: "this key isn't a signed-in person" });
    await deps.store.updateUser(a.user.id, { sessionGen: a.user.sessionGen + 1 });
    return { ok: true };
  });

  // ---- Password reset and change ----
  const resetLimit = new RateLimiter(3, 3_600_000);
  const resetAllLimit = new RateLimiter(200, 3_600_000);
  app.post("/v1/auth/password-reset", async (req, reply) => {
    const parsed = ResetRequestBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "enter your email" });
    // The same answer whether or not the email has an account, so the form can't be used to find out.
    const answer = { ok: true, message: "If that email has an account, a link to reset the password is on its way." };
    if (!resetAllLimit.take("all") || !resetLimit.take(parsed.data.email)) return reply.code(202).send(answer);
    const u = await deps.store.findUserByEmail(parsed.data.email);
    if (!u || u.status !== "active") return reply.code(202).send(answer);
    const secret = randomBytes(32).toString("base64url");
    const at = now();
    await deps.store.updateUser(u.id, {
      passwordReset: { tokenHash: sha256(secret).toString("hex"), expiresAt: new Date(at.getTime() + RESET_TTL_MINUTES * 60_000).toISOString(), sessionGen: u.sessionGen, requestedAt: at.toISOString() },
    });
    const link = `${deps.webBaseUrl}/reset-password?token=${encodeURIComponent(`${u.id}.${secret}`)}`;
    // Not awaited: how long a send takes must not tell the caller whether the account exists.
    sendAccountEmail({ address: u.email, name: u.name }, {
      subject: "Reset your password",
      body: `Someone asked to reset the password for the CoFile account ${u.email}. Open the link below within ${RESET_TTL_MINUTES} minutes to choose a new one. It works once.\n\nIf this wasn't you, ignore this email: your password stays the same.`,
      link,
      linkLabel: "Choose a new password",
    }, "password reset");
    return reply.code(202).send(answer);
  });

  app.post("/v1/auth/password-reset/confirm", async (req, reply) => {
    const parsed = ResetConfirmBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "this reset link isn't complete; open it again from the email" });
    const bad = () => reply.code(410).send({ error: "this reset link has expired or was already used; ask for a new one" });
    const t = readResetToken(parsed.data.token);
    const u = t ? await deps.store.getUser(t.userId) : null;
    const r = u?.passwordReset;
    if (!t || !u || !r || r.usedAt || r.expiresAt <= now().toISOString() || r.sessionGen !== u.sessionGen || u.status !== "active") return bad();
    const want = Buffer.from(r.tokenHash, "hex");
    const got = sha256(t.secret);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return bad();
    const pw = passwordProblem(parsed.data.password, u.email);
    if (pw) return reply.code(422).send({ error: pw, issues: [{ path: "password", message: pw }] });
    const at = now().toISOString();
    await deps.store.updateUser(u.id, {
      passwordHash: await hashPassword(parsed.data.password), sessionGen: u.sessionGen + 1,
      failedSignIns: 0, lockedUntil: at, passwordReset: { ...r, usedAt: at },
    });
    return { ok: true, email: u.email };
  });

  app.post("/v1/auth/change-password", async (req, reply) => {
    const a = await requireAuth(req, reply);
    if (!a) return reply;
    if (!a.user) return reply.code(404).send({ error: "this key isn't a signed-in person" });
    const parsed = ChangePasswordBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "enter your current and new password" });
    const u = a.user;
    if (u.lockedUntil && u.lockedUntil > now().toISOString()) return reply.code(429).send({ error: `too many wrong passwords; try again after ${LOCK_MINUTES} minutes` });
    if (!(await verifyPassword(parsed.data.currentPassword, u.passwordHash))) {
      const fails = (u.failedSignIns ?? 0) + 1;
      await deps.store.updateUser(u.id, fails >= MAX_FAILS
        ? { failedSignIns: 0, lockedUntil: new Date(now().getTime() + LOCK_MINUTES * 60_000).toISOString() }
        : { failedSignIns: fails });
      return reply.code(401).send({ error: "your current password isn't right" });
    }
    const pw = passwordProblem(parsed.data.newPassword, u.email);
    if (pw) return reply.code(422).send({ error: pw, issues: [{ path: "newPassword", message: pw }] });
    // Every other session ends; this one gets a fresh key.
    const next = await deps.store.updateUser(u.id, { passwordHash: await hashPassword(parsed.data.newPassword), sessionGen: u.sessionGen + 1, failedSignIns: 0 });
    return { user: publicUser(next), ...issue(next) };
  });

  // ---- Partner sign-up ----
  /**
   * The partner user a sign-up makes, not yet stored. Email sign-ups in approval mode confirm their
   * email first (a link is made here and sent by the caller); a Google sign-up's email is already
   * confirmed by Google, and an automatic sign-up opens at once without the step.
   */
  const partnerUser = (d: Omit<z.infer<typeof PartnerSignupBody>, "password">, passwordHash: string, confirm: "link" | "confirmed" | "skip"): { user: UserRecord; secret?: string } => {
    const at = now();
    const secret = confirm === "link" ? randomBytes(32).toString("base64url") : undefined;
    const user: UserRecord = {
      id: randomUUID(), email: d.email, name: d.name, kind: "partner", tenantId: deps.platformTenantId, status: "pending",
      passwordHash, sessionGen: 0, createdAt: at.toISOString(),
      signup: { companyName: d.companyName, companyType: d.companyType, phone: d.phone, website: d.website, states: d.states, expectedVolume: d.expectedVolume },
      ...(d.termsVersion ? { termsAccepted: { version: d.termsVersion, at: at.toISOString() } } : {}),
      ...(secret ? { emailVerification: { tokenHash: sha256(secret).toString("hex"), expiresAt: new Date(at.getTime() + VERIFY_TTL_DAYS * 86_400_000).toISOString(), sentAt: at.toISOString() } } : {}),
      ...(confirm === "confirmed" ? { emailVerifiedAt: at.toISOString() } : {}),
    };
    return { user, secret };
  };

  /**
   * Automatic mode (the default since Nov 27): the firm is made and the person is signed in at once,
   * with nothing to wait for. The welcome email goes out in the background.
   */
  const openAtOnce = async (reply: FastifyReply, u: UserRecord, signedUpWith: "password" | "google") => {
    const opened = await approvePartner(u, "automatic");
    sendOpened(opened, signedUpWith);
    return reply.code(201).send({ status: "active", approvalRequired: false, user: publicUser(opened), ...issue(opened) });
  };

  /** A sign-up for an email that already has an account: a plain answer, so the person logs in instead. */
  const alreadyHasAccount = (reply: FastifyReply) => reply.code(409).send({ error: "an account already uses this email; log in instead", status: "exists" });

  app.post("/v1/signups/partner", async (req, reply) => {
    const parsed = PartnerSignupBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const d = parsed.data;
    const pw = passwordProblem(d.password, d.email);
    if (pw) return reply.code(422).send({ error: "validation failed", issues: [{ path: "password", message: pw }] });
    if (!publicFormLimit.take("signup")) return reply.code(429).send({ error: "too many sign-ups right now; try again later" });
    const passwordHash = await hashPassword(d.password);
    if (deps.partnerSignupMode === "automatic") {
      if (await deps.store.findUserByEmail(d.email)) return alreadyHasAccount(reply);
      const { user } = partnerUser(d, passwordHash, "skip");
      try {
        await deps.store.createUser(user);
      } catch {
        return alreadyHasAccount(reply);
      }
      return openAtOnce(reply, user, "password");
    }
    // Approval mode: every sign-up confirms its email first, then waits for the platform to approve it.
    const answer = { status: "verify_email", approvalRequired: true };
    // Same answer as a new sign-up, so the form can't be used to find out who has an account.
    if (await deps.store.findUserByEmail(d.email)) return reply.code(202).send(answer);
    const { user, secret } = partnerUser(d, passwordHash, "link");
    try {
      await deps.store.createUser(user);
    } catch {
      return reply.code(202).send(answer);
    }
    sendVerification(user, secret!);
    return reply.code(202).send(answer);
  });

  /**
   * Sign up with Google: the web app ran Google's sign-in and hands us the ID token (checked here, as
   * at sign-in) with the firm's details. Google has confirmed the email, so there is no link to open.
   * The account has no password of its own until the person chooses one ("Forgot your password").
   */
  app.post("/v1/signups/partner/google", async (req, reply) => {
    if (!deps.google) return reply.code(404).send({ error: "Google sign-in isn't set up" });
    const parsed = GooglePartnerSignupBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    if (!signInLimit.take("all") || !publicFormLimit.take("signup")) return reply.code(429).send({ error: "too many sign-ups right now; try again later" });
    const { idToken, nonce, ...rest } = parsed.data;
    const id = await deps.google.verify(idToken, nonce).catch(() => null);
    if (!id) return reply.code(401).send({ error: "Google didn't confirm this sign-in", status: "google_failed" });
    if (await deps.store.findUserByEmail(id.email)) return alreadyHasAccount(reply);
    const d = { ...rest, email: id.email, name: rest.name ?? id.name ?? id.email.split("@")[0]! };
    const { user } = partnerUser(d, await hashPassword(randomBytes(24).toString("base64url")), "confirmed");
    try {
      await deps.store.createUser(user);
    } catch {
      return alreadyHasAccount(reply);
    }
    if (deps.partnerSignupMode === "automatic") return openAtOnce(reply, user, "google");
    return reply.code(202).send({ status: "pending", approvalRequired: true });
  });

  /** The welcome once a filing desk is open: after approval, or at once in automatic mode. */
  const sendOpened = (u: UserRecord, signedUpWith: "password" | "google" | "approved") => {
    const firm = u.signup?.companyName ?? "your firm";
    const how = signedUpWith === "google" ? "Log in with Google, with the same account you signed up with." : "Log in with the email and password you chose.";
    const opened = {
      subject: signedUpWith === "approved" ? "Your partner account is open" : "Your filing desk is open",
      body: `${signedUpWith === "approved" ? `Your account for ${firm} is approved.` : `Your filing desk for ${firm} is ready.`} ${how} Then set up your filing desk in three short steps: your firm, your branding and how state fees are paid. You can try a practice filing right away.${deps.supportEmail ? `\n\nQuestions? Email ${deps.supportEmail}.` : ""}`,
    };
    sendAccountEmail({ address: u.email, name: u.name }, {
      ...opened,
      link: `${deps.webBaseUrl}/login`,
      linkLabel: "Log in",
      // A welcome: the blank Name Plate's place under the letterhead (decision 35), empty until it is engraved.
      letter: proseLetter(opened.subject, opened.body, { vignette: "blank-plate" }),
    }, signedUpWith === "approved" ? "approval" : "welcome");
  };

  const sendVerification = (u: UserRecord, secret: string) => {
    const subject = "Confirm your email for CoFile";
    const body = `Confirm that ${u.email} is your email to finish setting up the partner account for ${u.signup?.companyName ?? "your firm"}. The link works for ${VERIFY_TTL_DAYS} days.\n\nIf you didn't sign up, ignore this email.`;
    sendAccountEmail({ address: u.email, name: u.name }, {
      subject, body,
      link: `${deps.webBaseUrl}/verify-email?token=${encodeURIComponent(`${u.id}.${secret}`)}`,
      linkLabel: "Confirm my email",
      // The firm's name as typed at sign-up, in 600 (merged spec 10D.13).
      letter: proseLetter(subject, body, { strong: u.signup?.companyName ? [u.signup.companyName] : [] }),
    }, "confirmation");
  };

  // The link in the confirmation email. The web page asks for a button press first, so a mail
  // scanner opening the link does not confirm anything.
  app.post("/v1/auth/verify-email", async (req, reply) => {
    const parsed = VerifyBody.safeParse(req.body);
    const bad = () => reply.code(410).send({ error: "this confirmation link has expired or isn't valid; ask for a new one" });
    if (!parsed.success) return bad();
    const t = readResetToken(parsed.data.token);
    const u = t ? await deps.store.getUser(t.userId) : null;
    const v = u?.emailVerification;
    if (!t || !u || !v) return bad();
    const want = Buffer.from(v.tokenHash, "hex");
    const got = sha256(t.secret);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return bad();
    if (u.emailVerifiedAt) return { ok: true, status: u.status };
    if (v.expiresAt <= now().toISOString()) return bad();
    let next = await deps.store.updateUser(u.id, { emailVerifiedAt: now().toISOString() });
    if (deps.partnerSignupMode === "automatic" && next.kind === "partner" && next.status === "pending" && next.signup) next = await approvePartner(next, "automatic");
    return { ok: true, status: next.status };
  });

  const verifyResendLimit = new RateLimiter(3, 3_600_000);
  app.post("/v1/auth/verify-email/resend", async (req, reply) => {
    const parsed = ResetRequestBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "enter your email" });
    const answer = { ok: true, message: "If that email has an account waiting for confirmation, a new link is on its way." };
    if (!resetAllLimit.take("all") || !verifyResendLimit.take(parsed.data.email)) return reply.code(202).send(answer);
    const u = await deps.store.findUserByEmail(parsed.data.email);
    if (!u || emailConfirmed(u) || (u.status !== "pending" && u.status !== "active")) return reply.code(202).send(answer);
    const secret = randomBytes(32).toString("base64url");
    const at = now();
    const updated = await deps.store.updateUser(u.id, {
      emailVerification: { tokenHash: sha256(secret).toString("hex"), expiresAt: new Date(at.getTime() + VERIFY_TTL_DAYS * 86_400_000).toISOString(), sentAt: at.toISOString() },
    });
    sendVerification(updated, secret);
    return reply.code(202).send(answer);
  });

  /** Creates the firm for an approved partner sign-up and activates the user. */
  const approvePartner = async (u: UserRecord, by: string): Promise<UserRecord> => {
    const s = u.signup!;
    const existing = new Set((await deps.store.listClientCompanies(u.tenantId)).flatMap((c) => [c.clientCompanyId, c.portal?.slug ?? ""]));
    const base = slugFor(s.companyName);
    let slug = base;
    for (let i = 2; existing.has(slug) || RESERVED_SLUGS.has(slug) || (await deps.store.getClientCompany(`firm-${slug}`)); i++) slug = `${base}-${i}`;
    const company = ClientCompanySettings.parse({
      clientCompanyId: `firm-${slug}`, tenantId: u.tenantId, name: s.companyName,
      portal: { slug, displayName: s.companyName },
      partner: { companyType: s.companyType, contactName: u.name, contactEmail: u.email, phone: s.phone, website: s.website, states: s.states, setupDone: [] },
    });
    await deps.store.putClientCompany(company);
    return deps.store.updateUser(u.id, { status: "active", clientCompanyId: company.clientCompanyId, decidedAt: now().toISOString(), decidedBy: by });
  };

  app.get("/v1/partner-signups", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const users = (await deps.store.listUsers(tenantId)).filter((u) => u.kind === "partner" && u.signup);
    return { mode: tenantId === deps.platformTenantId ? deps.partnerSignupMode : "approval", signups: users.map(publicUser).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
  });

  app.post("/v1/partner-signups/:id/decision", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const parsed = DecisionBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: parsed.error.issues });
    const u = await deps.store.getUser((req.params as { id: string }).id);
    if (!u || u.tenantId !== tenantId || u.kind !== "partner" || !u.signup) return reply.code(404).send({ error: "not found" });
    if (u.status !== "pending") return reply.code(409).send({ error: `already ${u.status}` });
    const a = await deps.authOf(req);
    const by = a?.user?.email ?? "api key";
    if (parsed.data.action === "reject") {
      return { user: publicUser(await deps.store.updateUser(u.id, { status: "rejected", decidedAt: now().toISOString(), decidedBy: by })) };
    }
    const approved = await approvePartner(u, by);
    // The sign-up page told them we'd email once the account opens.
    sendOpened(approved, "approved");
    return { user: publicUser(approved) };
  });

  // ---- Enterprise contact requests ----
  app.post("/v1/inquiries", async (req, reply) => {
    const parsed = InquiryBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    if (parsed.data.website) return reply.code(202).send({ received: true });
    if (!publicFormLimit.take("inquiry")) return reply.code(429).send({ error: "too many requests right now; try again later" });
    const { website: _w, ...d } = parsed.data;
    const rec: InquiryRecord = { id: randomUUID(), kind: "enterprise", ...d, createdAt: now().toISOString(), status: "new" };
    await deps.store.createInquiry(rec);
    return reply.code(202).send({ received: true });
  });

  app.get("/v1/inquiries", async (req, reply) => {
    // Requests are for the platform, so only the platform's own tenant (or staff) reads them.
    if (!deps.staffOf(req)) {
      const tenantId = await requireTenantScope(req, reply);
      if (!tenantId) return reply;
      if (tenantId !== deps.platformTenantId) return reply.code(403).send({ error: "platform only" });
    }
    return { inquiries: await deps.store.listInquiries() };
  });

  // V32: staff decide an enterprise request. Approve creates the subscriber and its first user,
  // and emails that person a link (7 days) to set their own password; nobody else ever knows it.
  app.post("/v1/inquiries/:id/decision", async (req, reply) => {
    const staff = deps.staffOf(req);
    let by = staff ?? "";
    if (!staff) {
      const tenantId = await requireTenantScope(req, reply);
      if (!tenantId) return reply;
      if (tenantId !== deps.platformTenantId) return reply.code(403).send({ error: "platform only" });
      by = (await deps.authOf(req))?.user?.email ?? "api key";
    }
    const parsed = z.object({ action: z.enum(["approve", "decline"]), tenantId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/).optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "send action: approve or decline" });
    const q = await deps.store.getInquiry((req.params as { id: string }).id);
    if (!q) return reply.code(404).send({ error: "not found" });
    if (q.status === "approved" || q.status === "declined") return reply.code(409).send({ error: `already ${q.status}` });
    const at = now().toISOString();
    if (parsed.data.action === "decline") return { inquiry: await deps.store.updateInquiry(q.id, { status: "declined", decidedAt: at, decidedBy: by }) };
    if (await deps.store.findUserByEmail(q.email)) return reply.code(409).send({ error: "that email already has an account" });
    let tenantId = parsed.data.tenantId ?? slugFor(q.company);
    if (parsed.data.tenantId && (await deps.store.getTenant(tenantId))) return reply.code(409).send({ error: "that account id is taken" });
    for (let i = 2; tenantId === deps.platformTenantId || (await deps.store.getTenant(tenantId)); i++) tenantId = `${slugFor(q.company)}-${i}`;
    await deps.store.putTenant(TenantSettings.parse({ tenantId, name: q.company }));
    const u: UserRecord = {
      id: randomUUID(), email: q.email, name: q.name, kind: "enterprise", tenantId, status: "active",
      // A random password nobody knows: the person sets their own from the email.
      passwordHash: await hashPassword(randomBytes(24).toString("base64url")), sessionGen: 0, createdAt: at, createdBy: by,
    };
    await deps.store.createUser(u);
    const secret = randomBytes(32).toString("base64url");
    await deps.store.updateUser(u.id, { passwordReset: { tokenHash: sha256(secret).toString("hex"), expiresAt: new Date(now().getTime() + 7 * 86_400_000).toISOString(), sessionGen: 0, requestedAt: at } });
    const ready = {
      subject: "Your CoFile account is ready",
      body: `Welcome, ${u.name}. The enterprise account for ${q.company} is set up. Open the link below to choose your password; it works for 7 days.\n\nAfter that you can add your team, API keys and webhooks from the dashboard.${deps.supportEmail ? `\n\nQuestions? Email ${deps.supportEmail}.` : ""}`,
    };
    sendAccountEmail({ address: u.email, name: u.name }, {
      ...ready,
      link: `${deps.webBaseUrl}/reset-password?token=${encodeURIComponent(`${u.id}.${secret}`)}`,
      linkLabel: "Set my password",
      letter: proseLetter(ready.subject, ready.body, { vignette: "blank-plate" }),
    }, "welcome");
    const inquiry = await deps.store.updateInquiry(q.id, { status: "approved", decidedAt: at, decidedBy: by, tenantId });
    return reply.code(201).send({ inquiry, tenantId, user: publicUser(u) });
  });

  // V36: invite a person at one of the subscriber's firms. They get their own account, limited to
  // that firm (a partner session), and set their own password from the email. No key is in any link.
  app.post("/v1/client-companies/:id/staff", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const c = await deps.store.getClientCompany((req.params as { id: string }).id);
    if (!c || c.tenantId !== tenantId) return reply.code(404).send({ error: "not found" });
    if (!c.portal?.slug) return reply.code(409).send({ error: "set up the firm's portal first" });
    const parsed = z.object({ email, name: z.string().trim().min(2).max(120).optional() }).safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "enter the person's email" });
    if (await deps.store.findUserByEmail(parsed.data.email)) return reply.code(409).send({ error: "that email already has an account" });
    const at = now();
    const by = (await deps.authOf(req))?.user?.email ?? "api key";
    const u: UserRecord = {
      id: randomUUID(), email: parsed.data.email, name: parsed.data.name ?? parsed.data.email.split("@")[0]!, kind: "partner", tenantId,
      clientCompanyId: c.clientCompanyId, status: "active", passwordHash: await hashPassword(randomBytes(24).toString("base64url")),
      sessionGen: 0, createdAt: at.toISOString(), createdBy: by,
    };
    await deps.store.createUser(u);
    const secret = randomBytes(32).toString("base64url");
    await deps.store.updateUser(u.id, { passwordReset: { tokenHash: sha256(secret).toString("hex"), expiresAt: new Date(at.getTime() + 7 * 86_400_000).toISOString(), sessionGen: 0, requestedAt: at.toISOString() } });
    const link = `${deps.webBaseUrl}/reset-password?token=${encodeURIComponent(`${u.id}.${secret}`)}`;
    const firmName = c.portal.displayName ?? c.name;
    sendAccountEmail({ address: u.email, name: u.name }, {
      subject: `You're invited to ${firmName}'s filing portal`,
      body: `${by === "api key" ? "You've been given" : `${by} has given you`} access to ${firmName}'s filing portal. Open the link below to choose your password; it works for 7 days. Then log in with this email.`,
      link,
      linkLabel: "Set my password",
    }, "invite");
    return reply.code(201).send({ user: publicUser(u), link, expiresAt: new Date(at.getTime() + 7 * 86_400_000).toISOString() });
  });

  // ---- Users of a subscriber ----
  // Staff create a subscriber's first enterprise user once its request is approved.
  app.post("/v1/tenants/:id/users", async (req, reply) => {
    const staff = deps.staffOf(req);
    if (!staff) return reply.code(403).send({ error: "platform staff only" });
    return createEnterpriseUser(req, reply, (req.params as { id: string }).id, staff);
  });
  // A subscriber adds its own team.
  app.get("/v1/users", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    return { users: (await deps.store.listUsers(tenantId)).filter((u) => u.kind === "enterprise").map(publicUser) };
  });
  app.post("/v1/users", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const a = await deps.authOf(req);
    return createEnterpriseUser(req, reply, tenantId, a?.user?.email ?? "api key");
  });

  async function createEnterpriseUser(req: FastifyRequest, reply: FastifyReply, tenantId: string, by: string) {
    const parsed = NewUserBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const pw = passwordProblem(parsed.data.password, parsed.data.email);
    if (pw) return reply.code(422).send({ error: "validation failed", issues: [{ path: "password", message: pw }] });
    if (await deps.store.findUserByEmail(parsed.data.email)) return reply.code(409).send({ error: "that email already has an account" });
    const u: UserRecord = {
      id: randomUUID(), email: parsed.data.email, name: parsed.data.name, kind: "enterprise", tenantId, status: "active",
      passwordHash: await hashPassword(parsed.data.password), sessionGen: 0, createdAt: now().toISOString(), createdBy: by,
    };
    await deps.store.createUser(u);
    return reply.code(201).send({ user: publicUser(u) });
  }

  // ---- Partner self-service: profile, brand and which card pays which filing ----
  app.put("/v1/client-companies/:id/profile", async (req, reply) => {
    const a = await requireAuth(req, reply);
    if (!a) return reply;
    const id = (req.params as { id: string }).id;
    if (a.partnerOf && a.partnerOf !== id) return reply.code(404).send({ error: "not found" });
    const c = await deps.store.getClientCompany(id);
    if (!c || c.tenantId !== a.tenantId) return reply.code(404).send({ error: "not found" });
    const parsed = ProfileBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const b = parsed.data;
    if (b.brand?.slug && b.brand.slug !== c.portal?.slug) {
      if (RESERVED_SLUGS.has(b.brand.slug)) return reply.code(422).send({ error: "validation failed", issues: [{ path: "brand.slug", message: "that address is reserved; pick another" }] });
      const taken = (await deps.store.listClientCompanies(c.tenantId)).some((o) => o.clientCompanyId !== c.clientCompanyId && o.portal?.slug === b.brand!.slug);
      if (taken) return reply.code(409).send({ error: "validation failed", issues: [{ path: "brand.slug", message: "another firm already uses that address" }] });
    }
    const next = {
      ...c,
      ...(b.name ? { name: b.name } : {}),
      ...(b.partner ? { partner: { setupDone: [], ...c.partner, ...b.partner } } : {}),
      // A logo link the firm types replaces an uploaded logo (the upload is shown first otherwise).
      ...(b.brand ? { portal: { ...c.portal, ...b.brand, slug: b.brand.slug ?? await portalSlugFor(deps.store, c.tenantId, c), ...(b.brand.logoUrl ? { logoArtifactId: undefined } : {}) } } : {}),
      ...(b.paymentRouting ? { payments: { methods: c.payments?.methods ?? [], routing: b.paymentRouting } } : {}),
      ...(b.copyEmail !== undefined ? { copyEmail: b.copyEmail ?? undefined } : {}),
      ...(b.registeredAgents ? { registeredAgentsByState: Object.fromEntries(Object.entries({ ...c.registeredAgentsByState, ...b.registeredAgents }).filter(([, v]) => v)) } : {}),
      ...(b.registeredAgentChoice ? { registeredAgentChoice: b.registeredAgentChoice } : {}),
      ...(b.stateRoles ? { stateRoles: mergeStateRoles(c.stateRoles, b.stateRoles) } : {}),
    };
    const checked = ClientCompanySettings.safeParse(next);
    if (!checked.success) return reply.code(422).send({ error: "validation failed", issues: checked.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    await deps.store.putClientCompany(checked.data);
    return { clientCompany: checked.data };
  });

  // ---- Enterprise self-service: payment routing, portal defaults, portal catalog ----
  app.get("/v1/portals", async () => ({ portals: PORTALS }));

  app.get("/v1/account/setup", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const t = await deps.store.getTenant(tenantId);
    return {
      configured: !!t,
      payments: t?.payments ?? { methods: [], routing: PaymentRouting.parse({}) },
      portalLogins: Object.fromEntries(Object.entries(t?.portalLogins ?? {}).map(([k, v]) => [k, { connectedAt: v.connectedAt, connectedBy: v.connectedBy }])),
      portalDefaults: t?.portalDefaults ?? {},
      filingDefaults: { organizer: t?.organizer, filer: t?.filer, signer: t?.signer, copyEmail: t?.copyEmail, registeredAgents: t?.registeredAgentProvisioning?.selfByState ?? {} },
      portals: PORTALS,
    };
  });

  app.put("/v1/account/payment-routing", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const t = await deps.store.getTenant(tenantId);
    if (!t) return reply.code(409).send({ error: "tenant settings are not set up yet; ask the platform to configure the tenant first" });
    const parsed = PaymentSettings.safeParse({ methods: t.payments?.methods ?? [], routing: req.body });
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    await deps.store.putTenant(TenantSettings.parse({ ...t, payments: parsed.data }));
    return { payments: parsed.data };
  });

  // V29: connect a state portal login. Write-only: the login is sealed and never sent back.
  const LoginBody = z.object({ username: z.string().trim().min(1).max(200), password: z.string().min(1).max(500), totpSeed: z.string().trim().regex(/^[A-Z2-7 =]{16,128}$/i, "the authenticator key is the letters and digits the site showed when you set up the app").optional() });
  app.put("/v1/account/portal-logins/:portal", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const portal = (req.params as { portal: string }).portal;
    const where = PORTAL_LOGIN_KEYS[portal];
    if (!where) return reply.code(404).send({ error: "no such portal login" });
    if (!deps.secrets) return reply.code(501).send({ error: "connecting logins needs DATA_ENCRYPTION_KEY on the server" });
    const t = await deps.store.getTenant(tenantId);
    if (!t) return reply.code(409).send({ error: "tenant settings are not set up yet; ask the platform to configure the tenant first" });
    const parsed = LoginBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const keyName = (t[where.setting] as string | undefined) || where.fallback;
    const vaultKey = `${tenantId}/${keyName}`;
    await deps.secrets.put(vaultKey, tenantId, { username: parsed.data.username, password: parsed.data.password, ...(parsed.data.totpSeed ? { totpSeed: parsed.data.totpSeed.replace(/[\s=]/g, "").toUpperCase() } : {}) });
    const a = await deps.authOf(req);
    const next = TenantSettings.parse({ ...t, [where.setting]: keyName, portalLogins: { ...t.portalLogins, [portal]: { vaultKey, connectedAt: now().toISOString(), connectedBy: a?.user?.email ?? "api key" } } });
    await deps.store.putTenant(next);
    return { portal, connectedAt: next.portalLogins[portal]!.connectedAt, connectedBy: next.portalLogins[portal]!.connectedBy };
  });

  app.delete("/v1/account/portal-logins/:portal", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const portal = (req.params as { portal: string }).portal;
    const t = await deps.store.getTenant(tenantId);
    const entry = t?.portalLogins[portal];
    if (!t || !entry) return reply.code(404).send({ error: "that login isn't connected" });
    await deps.secrets?.remove(entry.vaultKey);
    const { [portal]: _gone, ...rest } = t.portalLogins;
    await deps.store.putTenant(TenantSettings.parse({ ...t, portalLogins: rest }));
    return { portal, disconnected: true };
  });

  // V18: cards saved from Basis Theory's fields. Only the token and what tells cards apart arrive here.
  const NewCard = z.object({
    provider: z.literal("basis_theory"), providerRef: z.string().regex(/^[0-9a-f-]{36}$/i, "a Basis Theory token id"),
    label: z.string().trim().min(1).max(60), brand: z.string().max(20).optional(), last4: z.string().regex(/^\d{4}$/).optional(),
    expMonth: z.number().int().min(1).max(12).optional(), expYear: z.number().int().min(2024).max(2100).optional(),
    purpose: z.enum(["state_fees", "subscription"]).default("state_fees"),
    /** The cardholder and billing address a state's card checkout asks for (Florida's NIC checkout). */
    billing: CardBilling.optional(),
  });
  const addCard = (methods: { id: string }[], card: z.infer<typeof NewCard>) => {
    const id = `card-${randomBytes(4).toString("hex")}`;
    if (methods.length >= 10) return null;
    return { id, ...card };
  };
  const issues = (e: z.ZodError) => e.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  /** Sets (or, with null, clears) one saved card's billing details. Null when there is no such card. */
  const withBilling = (p: PaymentSettings | undefined, methodId: string, billing: CardBilling | null) => {
    if (!p?.methods.some((m) => m.id === methodId)) return null;
    const methods = p.methods.map((m) => {
      if (m.id !== methodId) return m;
      const { billing: _old, ...rest } = m;
      return billing ? { ...rest, billing } : rest;
    });
    return PaymentSettings.parse({ ...p, methods });
  };
  // A card saved before billing details existed gets them here; the vault's token is not touched.
  const BillingBody = z.object({ billing: CardBilling.nullable() });
  app.post("/v1/account/payment-methods", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const t = await deps.store.getTenant(tenantId);
    if (!t) return reply.code(409).send({ error: "tenant settings are not set up yet" });
    const parsed = NewCard.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const card = addCard(t.payments?.methods ?? [], parsed.data);
    if (!card) return reply.code(409).send({ error: "ten cards at most" });
    const methods = [...(t.payments?.methods ?? []), card];
    const routing = { ...PaymentRouting.parse(t.payments?.routing ?? {}), ...(card.purpose === "state_fees" && !t.payments?.routing?.defaultMethodId ? { defaultMethodId: card.id } : {}) };
    await deps.store.putTenant(TenantSettings.parse({ ...t, payments: PaymentSettings.parse({ methods, routing }) }));
    return reply.code(201).send({ method: card });
  });
  app.delete("/v1/account/payment-methods/:methodId", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const t = await deps.store.getTenant(tenantId);
    const id = (req.params as { methodId: string }).methodId;
    if (!t?.payments?.methods.some((m) => m.id === id)) return reply.code(404).send({ error: "not found" });
    const r = t.payments.routing;
    const routing = { ...r, defaultMethodId: r.defaultMethodId === id ? undefined : r.defaultMethodId, fallbackMethodId: r.fallbackMethodId === id ? undefined : r.fallbackMethodId,
      subscriptionMethodId: r.subscriptionMethodId === id ? undefined : r.subscriptionMethodId, byFilingKind: Object.fromEntries(Object.entries(r.byFilingKind).filter(([, v]) => v !== id)) };
    await deps.store.putTenant(TenantSettings.parse({ ...t, payments: PaymentSettings.parse({ methods: t.payments.methods.filter((m) => m.id !== id), routing }) }));
    return { removed: id };
  });
  app.put("/v1/account/payment-methods/:methodId/billing", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const t = await deps.store.getTenant(tenantId);
    const parsed = BillingBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: issues(parsed.error) });
    const id = (req.params as { methodId: string }).methodId;
    const payments = withBilling(t?.payments, id, parsed.data.billing);
    if (!t || !payments) return reply.code(404).send({ error: "not found" });
    await deps.store.putTenant(TenantSettings.parse({ ...t, payments }));
    return { method: payments.methods.find((m) => m.id === id) };
  });
  app.post("/v1/client-companies/:id/payment-methods", async (req, reply) => {
    const a = await requireAuth(req, reply);
    if (!a) return reply;
    const cid = (req.params as { id: string }).id;
    if (a.partnerOf && a.partnerOf !== cid) return reply.code(404).send({ error: "not found" });
    const c = await deps.store.getClientCompany(cid);
    if (!c || c.tenantId !== a.tenantId) return reply.code(404).send({ error: "not found" });
    const parsed = NewCard.safeParse(req.body);
    if (!parsed.success || parsed.data.purpose !== "state_fees") return reply.code(422).send({ error: "validation failed", issues: parsed.success ? [{ path: "purpose", message: "a firm saves cards for state fees" }] : parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const card = addCard(c.payments?.methods ?? [], parsed.data);
    if (!card) return reply.code(409).send({ error: "ten cards at most" });
    const routing = { ...PaymentRouting.parse(c.payments?.routing ?? {}), ...(!c.payments?.routing?.defaultMethodId ? { defaultMethodId: card.id } : {}) };
    await deps.store.putClientCompany(ClientCompanySettings.parse({ ...c, payments: PaymentSettings.parse({ methods: [...(c.payments?.methods ?? []), card], routing }) }));
    return reply.code(201).send({ method: card });
  });
  app.delete("/v1/client-companies/:id/payment-methods/:methodId", async (req, reply) => {
    const a = await requireAuth(req, reply);
    if (!a) return reply;
    const { id: cid, methodId } = req.params as { id: string; methodId: string };
    if (a.partnerOf && a.partnerOf !== cid) return reply.code(404).send({ error: "not found" });
    const c = await deps.store.getClientCompany(cid);
    if (!c || c.tenantId !== a.tenantId || !c.payments?.methods.some((m) => m.id === methodId)) return reply.code(404).send({ error: "not found" });
    const r = c.payments.routing;
    const routing = { ...r, defaultMethodId: r.defaultMethodId === methodId ? undefined : r.defaultMethodId, fallbackMethodId: r.fallbackMethodId === methodId ? undefined : r.fallbackMethodId,
      byFilingKind: Object.fromEntries(Object.entries(r.byFilingKind).filter(([, v]) => v !== methodId)) };
    await deps.store.putClientCompany(ClientCompanySettings.parse({ ...c, payments: PaymentSettings.parse({ methods: c.payments.methods.filter((m) => m.id !== methodId), routing }) }));
    return { removed: methodId };
  });
  app.put("/v1/client-companies/:id/payment-methods/:methodId/billing", async (req, reply) => {
    const a = await requireAuth(req, reply);
    if (!a) return reply;
    const { id: cid, methodId } = req.params as { id: string; methodId: string };
    if (a.partnerOf && a.partnerOf !== cid) return reply.code(404).send({ error: "not found" });
    const c = await deps.store.getClientCompany(cid);
    if (!c || c.tenantId !== a.tenantId) return reply.code(404).send({ error: "not found" });
    const parsed = BillingBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: issues(parsed.error) });
    const payments = withBilling(c.payments, methodId, parsed.data.billing);
    if (!payments) return reply.code(404).send({ error: "not found" });
    await deps.store.putClientCompany(ClientCompanySettings.parse({ ...c, payments }));
    return { method: payments.methods.find((m) => m.id === methodId) };
  });

  // V30: who is named on the subscriber's filings: organizer, filer, signer, and its own
  // registered agent per state (used when a client asks the filing company for the agent).
  const AddressIn = z.object({ street1: z.string().trim().min(2).max(120), street2: z.string().trim().max(120).optional(), city: z.string().trim().min(2).max(80), state: z.string().regex(/^[A-Z]{2}$/), zip: z.string().regex(/^\d{5}(-\d{4})?$/) });
  const PersonIn = z.object({ name: z.string().trim().min(2).max(160), title: z.string().trim().max(80).optional(), address: AddressIn.optional() });
  const FilingDefaultsBody = z.object({
    organizer: PersonIn.nullable().optional(), filer: PersonIn.nullable().optional(), signer: PersonIn.nullable().optional(),
    /** V31: also CC'd on the state's copies (adapters/copies.ts); null clears it. */
    copyEmail: z.string().trim().toLowerCase().email().nullable().optional(),
    registeredAgents: z.partialRecord(z.enum(["NY", "NJ", "FL", "MO"]), z.union([z.object({ name: z.string().trim().min(2).max(160), email: z.string().email().optional(), kind: z.enum(["individual", "business"]).optional(), signerName: z.string().trim().min(2).max(40).optional(), address: AddressIn }), z.null()])).optional()
      .refine((m) => !m || Object.entries(m).every(([st, a]) => !a || a.address.state === st), { message: "each agent's address must be in its own state" }),
  });
  app.put("/v1/account/filing-defaults", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const t = await deps.store.getTenant(tenantId);
    if (!t) return reply.code(409).send({ error: "tenant settings are not set up yet; ask the platform to configure the tenant first" });
    const parsed = FilingDefaultsBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: "validation failed", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const b = parsed.data;
    const pick = <K extends "organizer" | "filer" | "signer">(k: K) => (b[k] === undefined ? t[k] : b[k] ?? undefined);
    const selfByState = b.registeredAgents
      ? Object.fromEntries(Object.entries({ ...t.registeredAgentProvisioning?.selfByState, ...b.registeredAgents }).filter(([, v]) => v))
      : t.registeredAgentProvisioning?.selfByState;
    const next = TenantSettings.parse({ ...t, organizer: pick("organizer"), filer: pick("filer"), signer: pick("signer"), registeredAgentProvisioning: { ...t.registeredAgentProvisioning, selfByState },
      copyEmail: b.copyEmail === undefined ? t.copyEmail : b.copyEmail ?? undefined });
    await deps.store.putTenant(next);
    return { organizer: next.organizer, filer: next.filer, signer: next.signer, copyEmail: next.copyEmail, registeredAgents: next.registeredAgentProvisioning?.selfByState ?? {} };
  });

  app.put("/v1/account/portal-defaults/:portal", async (req, reply) => {
    const tenantId = await requireTenantScope(req, reply);
    if (!tenantId) return reply;
    const t = await deps.store.getTenant(tenantId);
    if (!t) return reply.code(409).send({ error: "tenant settings are not set up yet; ask the platform to configure the tenant first" });
    const portal = (req.params as { portal: string }).portal;
    const body = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).safeParse(req.body);
    if (!body.success) return reply.code(422).send({ error: "send an object of defaults" });
    const problems = portalDefaultsProblems(portal, body.data);
    if (problems.length) return reply.code(422).send({ error: "validation failed", issues: problems.map((message) => ({ path: portal, message })) });
    await deps.store.putTenant(TenantSettings.parse({ ...t, portalDefaults: { ...t.portalDefaults, [portal]: body.data } }));
    return { portal, defaults: body.data };
  });
}
