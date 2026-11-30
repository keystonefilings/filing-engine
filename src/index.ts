import { bootstrap } from "./bootstrap.js";
import { buildServer } from "./api/server.js";
import { config } from "./config.js";
import { parseApiKeys, parseStaffKeys } from "./api/keys.js";
import { exitOnStartupProblems } from "./startup-check.js";
import { purgeSensitive } from "./store/sensitive.js";
import { GoogleIdTokens } from "./users/google.js";
import { ResendDomains } from "./comms/resend-domains.js";

/**
 * Cloud tier: API + approval pages + webhook delivery. With WORKER_ENABLED=true the
 * same process also drains the queue (development). In production the worker runs
 * on the fixed-IP VM (src/worker.ts) against the shared Postgres queue.
 */
// Refuse to start on settings that would leave the API open, lose data or stall filings.
exitOnStartupProblems("api");
const sys = await bootstrap({ withExecutor: config.workerEnabled, workerId: process.env.WORKER_ID ?? "api-inprocess" });
const app = buildServer({
  service: sys.service, approvals: sys.approvals, store: sys.store, artifacts: sys.artifacts, publicBaseUrl: config.publicBaseUrl,
  nameResolution: sys.nameResolution, nameCheckers: sys.nameCheckers, nameGenerator: sys.nameGenerator, reviewGate: sys.reviewGate,
  apiKeys: parseApiKeys(process.env.API_KEYS, config.production),
  staffKeys: parseStaffKeys(process.env.STAFF_API_KEYS, config.production),
  // Dashboard session keys are signed with the approval-link secret (domain-separated).
  sessionSecret: config.approvalSigningSecret,
  platformTenantId: config.platformTenantId, billing: sys.billing, inbound: sys.inbound, twilio: sys.twilio, slack: sys.slack, supportEmail: config.supportEmail, agentServices: sys.agentServices,
  google: config.googleClientId ? new GoogleIdTokens({ clientId: config.googleClientId }) : undefined,
  // Partner sign-ups wait for approval unless this is set to "automatic".
  // Decided Nov 27: partner accounts open at once; "approval" keeps the older review flow.
  partnerSignupMode: process.env.PARTNER_SIGNUP_MODE === "approval" ? "approval" : "automatic",
  emailDomains: config.email.resendApiKey ? new ResendDomains({ apiKey: config.email.resendApiKey, apiBase: config.email.resendApiBase }) : undefined,
  platformEmailDomains: [config.email.from.replace(/^.*@/, "").replace(/>.*$/, "").trim().toLowerCase()].filter(Boolean),
  email: sys.email, webBaseUrl: config.webBaseUrl, platformName: config.platformName, webhooks: sys.webhooks, secrets: sys.secrets ?? undefined,
});

setInterval(() => void sys.webhooks.processDue(), 15_000).unref();
// SSNs of filings finished SENSITIVE_RETENTION_DAYS ago are replaced by their masked form.
const purge = () => void purgeSensitive(sys.store, { retentionDays: config.sensitiveRetentionDays })
  .then((ids) => { if (ids.length) console.log(`purged SSNs from ${ids.length} finished filing(s)`); })
  .catch((e) => console.warn(`SSN purge failed: ${(e as Error).message.split("\n")[0]}`));
purge();
setInterval(purge, 3_600_000).unref();
// Decision 9: each registered agent service's due year goes on the firm's next Stripe invoice.
setInterval(() => void sys.agentServices.chargeDue().catch((e: Error) => console.error("agent service charges failed", e.message)), 3_600_000).unref();
if (config.workerEnabled) {
  // Same lease-aware recovery as the worker tier, on start and then periodically.
  const recover = async () => {
    try {
      await sys.service.reconcileOpenIntents();
      await sys.service.recoverInterruptedRuns();
    } catch (e) { console.error("recovery pass failed", e); }
  };
  await recover();
  setInterval(() => void recover(), 60_000).unref();
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const job = await sys.queue.dequeue("api-inprocess");
      if (job?.kind === "run_filing" && job.filingId) await sys.service.runFiling(job.filingId, { dryRun: job.dryRun }).catch((e) => console.error("run failed", e));
      if (job) await sys.queue.complete(job.id);
    } finally { busy = false; }
  }, 2_000).unref();
}

await app.listen({ port: config.port, host: "0.0.0.0" });
console.log(`filing engine listening on ${config.publicBaseUrl} (worker ${config.workerEnabled ? "on" : "off"}, dry-run default ${config.dryRunDefault})`);

// A deploy or restart sends SIGTERM. Inside a container this process is PID 1, which ignores the
// signal unless it handles it, so stop serving and exit instead of waiting to be killed.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    console.log(`api: ${signal}, stopping`);
    void app.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
