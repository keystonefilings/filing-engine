import { config } from "./config.js";
import { MemoryStore } from "./store/memory.js";
import type { Store } from "./store/types.js";
import { FsArtifactStore, type ArtifactStore } from "./artifacts/store.js";
import { ApprovalService } from "./approvals/service.js";
import { WebhookDispatcher } from "./webhooks/dispatcher.js";
import { InMemoryQueue, type JobQueue } from "./orchestrator/queue.js";
import { EnvVault } from "./settings/vault.js";
import { DriftReviewService } from "./drift-review/service.js";
import { FilingService } from "./orchestrator/service.js";
import { RunExecutor } from "./orchestrator/run.js";
import { BrowserHarness } from "./browser/harness.js";
import { ConcurrencyLimiter } from "./orchestrator/locks.js";
import { NameResolutionService, DEFAULT_NAME_RESOLUTION_CONFIG } from "./name-resolution/service.js";
import { ReviewGateService } from "./review-gate/service.js";
import { RegisteredAgentService } from "./registered-agents/service.js";
import { Notifier } from "./comms/notifier.js";
import { LogChannelSender, type ChannelSender } from "./comms/senders.js";
import { ResendEmailSender } from "./comms/resend.js";
import { StaticNameGenerator, AnthropicNameGenerator, type NameCandidateGenerator } from "./name-resolution/generator.js";
import type { NameCheckerRegistry } from "./name-resolution/checker.js";

/** Wires one process. The API tier runs without an executor; the worker tier with one. */
export async function bootstrap(opts: { withExecutor: boolean; workerId?: string }) {
  let store: Store = new MemoryStore();
  let queue: JobQueue = new InMemoryQueue();
  const { MemoryFlNameIndex, PostgresFlNameIndex } = await import("./fl-names/index.js");
  // Florida's entity names from the state's bulk data (src/fl-names); empty until the first sync.
  let flNames: import("./fl-names/index.js").FlNameIndex = new MemoryFlNameIndex();
  if (config.databaseUrl) {
    // Shared database: the cloud tier and the fixed-IP worker meet in Postgres (store + queue).
    const { PostgresStore } = await import("./store/postgres.js");
    const { PgQueue } = await import("./orchestrator/pg-queue.js");
    const { FieldCipher: Cipher } = await import("./store/sensitive.js");
    const pgStore = await PostgresStore.connect(config.databaseUrl, { cipher: Cipher.fromSpec(config.dataEncryptionKey) });
    store = pgStore;
    queue = new PgQueue(pgStore.connectionPool);
    flNames = new PostgresFlNameIndex(pgStore.connectionPool);
  }
  // The API wakes a separate worker after queuing a filing (Fly.io); an in-process worker needs no wake.
  if (config.workerWakeUrl && !opts.withExecutor) {
    const { WakingQueue, WorkerWaker } = await import("./orchestrator/wake.js");
    queue = new WakingQueue(queue, new WorkerWaker(config.workerWakeUrl, config.workerWakeToken));
  }
  const artifacts: ArtifactStore = config.artifactBucket
    ? new (await import("./artifacts/s3.js")).S3ArtifactStore({ bucket: config.artifactBucket, ...config.artifactS3 })
    : new FsArtifactStore(config.artifactDir);
  const approvals = new ApprovalService({
    store, signingSecret: config.approvalSigningSecret, publicBaseUrl: config.publicBaseUrl, defaultTtlHours: config.approvalTtlHours,
  });
  const webhooks = new WebhookDispatcher(store);
  // V29: logins connected in the dashboard (sealed in the database) first, then environment variables.
  const { FieldCipher } = await import("./store/sensitive.js");
  const cipher = FieldCipher.fromSpec(config.dataEncryptionKey);
  const { DbVault, ChainVault } = await import("./settings/db-vault.js");
  const secrets = cipher ? new DbVault(store, cipher) : null;
  const vault = secrets ? new ChainVault([secrets, new EnvVault()]) : new EnvVault();
  const drift = new DriftReviewService(store);
  // The only language model in a filing: name alternatives when a chosen name is taken.
  const generator: NameCandidateGenerator = config.anthropicApiKey
    ? new AnthropicNameGenerator({ apiKey: config.anthropicApiKey, model: config.nameGeneratorModel })
    : new StaticNameGenerator();
  // Name availability per state. Florida's comes from the index of the state's bulk data (src/fl-names; the
  // state's own search refuses automated browsers); it says so when the index isn't loaded, and a check that
  // can't run is treated as "not checked". Other states: no checker yet, so the admin sees AI options marked
  // "not checked".
  const { flNameChecker } = await import("./fl-names/check.js");
  const nameCheckers: NameCheckerRegistry = { FL: flNameChecker(flNames) };
  const nameResolution = new NameResolutionService({
    store, generator, checkers: nameCheckers, signingSecret: config.approvalSigningSecret, publicBaseUrl: config.publicBaseUrl,
    config: { ...DEFAULT_NAME_RESOLUTION_CONFIG, ttlHours: config.approvalTtlHours },
  });
  const reviewGate = new ReviewGateService({ store, signingSecret: config.approvalSigningSecret, publicBaseUrl: config.publicBaseUrl, ttlHours: config.approvalTtlHours });
  // Registered-agent resolution: client's own agent, the filing company's per-state agent, or a third-party provider.
  const registeredAgents = new RegisteredAgentService({ vault });
  // Outbound communication. Email goes through Resend when RESEND_API_KEY is set; Slack, WhatsApp
  // and SMS senders are not built yet, so those messages (and email without a key) are recorded only.
  const email: ChannelSender = config.email.resendApiKey
    // CoFile's letterhead replies to the support address (merged spec 10D.1); an email to a firm's client
    // replies to the firm instead (src/comms/notifier.ts). CoFile's lockup and the two engravings load from the web
    // app's public folder; the ghost light and the document card from this engine (/email-assets).
    ? new ResendEmailSender({
      apiKey: config.email.resendApiKey, from: config.email.from, replyTo: config.email.replyTo ?? config.supportEmail, apiUrl: `${config.email.resendApiBase}/emails`,
      webBaseUrl: config.webBaseUrl, assetBaseUrl: `${config.publicBaseUrl.replace(/\/+$/, "")}/email-assets`,
    })
    : new LogChannelSender("email", { print: !config.production });
  if (config.production && !config.email.resendApiKey) {
    console.warn("RESEND_API_KEY is not set: approval links, password resets and notices are recorded, not emailed");
  }
  const notifier = new Notifier({ store, senders: { email }, defaultSender: new LogChannelSender("email"), publicBaseUrl: config.publicBaseUrl, artifacts, webBaseUrl: config.webBaseUrl, supportEmail: config.supportEmail, platformTenantId: config.platformTenantId });
  const harness = new BrowserHarness({ chromiumPath: config.chromiumPath, proxyServer: config.browserProxy, siteProxies: config.siteProxies, steel: config.steel, profileDir: config.browserProfileDir });
  const { BasisTheoryCardVault } = await import("./payments/card-vault.js");
  const { CardCodes } = await import("./payments/card-codes.js");
  const cardVault = config.basisTheoryApiKey ? new BasisTheoryCardVault({ apiKey: config.basisTheoryApiKey }) : undefined;
  const cardCodes = new CardCodes(store);
  const { InboundEmailService } = await import("./inbound/email.js");
  const inbound = new InboundEmailService({
    store, webhookSecret: config.email.inboundWebhookSecret, resendApiKey: config.email.resendApiKey ?? undefined,
    address: config.email.inboundAddress, apiBase: config.email.resendApiBase, email, webBaseUrl: config.webBaseUrl, platformName: config.platformName,
  });
  const { BillingService } = await import("./billing/service.js");
  const { parsePriceMap } = await import("./billing/pricing.js");
  const { StripeClient } = await import("./billing/stripe.js");
  const stripe = config.stripe.secretKey ? new StripeClient({ secretKey: config.stripe.secretKey, apiUrl: config.stripe.apiUrl }) : undefined;
  const { AgentServices } = await import("./registered-agents/agent-services.js");
  const agentServices = new AgentServices({
    store, platformTenantId: config.platformTenantId, providerName: config.registeredAgent.providerName,
    annualUsd: config.registeredAgent.annualUsd, stripe, email, opsEmail: config.opsEmail,
  });
  const billing = new BillingService({
    store, stripe,
    webhookSecret: config.stripe.webhookSecret, prices: config.stripe.prices, required: config.stripe.required,
    partnerPrices: parsePriceMap(config.stripe.partnerPrices),
    trialDays: config.stripe.trialDays, platformTenantId: config.platformTenantId, webBaseUrl: config.webBaseUrl,
  });
  const executor = opts.withExecutor ? new RunExecutor({ store, artifacts, harness, drift, vault, reviewGate, registeredAgents, cardVault, cardCodes, nameCheckers }) : undefined;
  const limiter = new ConcurrencyLimiter({
    "site:IRS": config.siteConcurrency.IRS, "site:NY": config.siteConcurrency.NY, "site:NJ": config.siteConcurrency.NJ,
  });
  const service = new FilingService({ store, approvals, webhooks, queue, vault, drift, nameResolution, reviewGate, registeredAgents, notifier, executor, cardCodes, billing, agentServices, limiter, artifacts, dryRunDefault: config.dryRunDefault, workerId: opts.workerId });
  const { TwilioChannel } = await import("./inbound/twilio.js");
  const { SlackChannel } = await import("./inbound/slack.js");
  const twilio = config.twilio.accountSid ? new TwilioChannel({ store, ...config.twilio, webhookUrl: `${config.publicBaseUrl}/v1/inbound/twilio`, webBaseUrl: config.webBaseUrl }) : undefined;
  const slack = config.slack.clientId ? new SlackChannel({ store, ...config.slack, cipher, publicBaseUrl: config.publicBaseUrl, webBaseUrl: config.webBaseUrl, stateSecret: config.approvalSigningSecret }) : undefined;
  return { store, artifacts, approvals, webhooks, queue, vault, secrets, drift, nameResolution, nameCheckers, nameGenerator: generator, flNames, reviewGate, registeredAgents, notifier, email, harness, executor, service, billing, inbound, twilio, slack, agentServices };
}
