import { bootstrap } from "./bootstrap.js";
import { config } from "./config.js";
import { exitOnStartupProblems } from "./startup-check.js";
import { startWorkerHttp, WorkerLoop } from "./orchestrator/worker-loop.js";

// Refuse to start on settings that would lose data or fail every run on some site.
exitOnStartupProblems("worker");

/** Worker tier (fixed-IP VM, decision 4): outbound-only; pulls jobs, drives browsers, uploads artifacts. */
const workerId = process.env.WORKER_ID ?? `worker-${process.pid}`;
// A service company's own worker sets WORKER_TENANTS to its tenant id(s).
const workerTenants = (process.env.WORKER_TENANTS ?? "").split(",").map((t) => t.trim()).filter(Boolean);
const sys = await bootstrap({ withExecutor: true, workerId });

// Recovery touches only filings in this worker's tenants whose run lease lapsed, i.e. whose
// worker stopped renewing it. It runs on start and then every minute, so a stopped worker's
// filings are settled once its leases expire, while another live worker's runs are left alone.
let recovering = false;
async function recover() {
  if (recovering) return;
  recovering = true;
  try {
    const scope = { tenants: workerTenants };
    const flagged = await sys.service.reconcileOpenIntents(scope);
    if (flagged.length) console.warn("filings needing reconciliation:", flagged);
    const interrupted = await sys.service.recoverInterruptedRuns(scope);
    if (interrupted.length) console.warn("filings interrupted by a worker stop:", interrupted);
  } catch (e) {
    console.warn(`worker: recovery pass failed (${(e as Error).message.split("\n")[0]}); retrying next pass`);
  } finally {
    recovering = false;
  }
}
await recover();
const recoveryTimer = setInterval(() => void recover(), 60_000);
recoveryTimer.unref();

// Florida's entity names (src/fl-names), refreshed from the state's bulk data: the quarterly file when there is
// a new one, then each day's filings. A sync another worker is running is skipped (the index's lock).
let flNamesTimer: NodeJS.Timeout | undefined;
if (config.flNames.sync) {
  const { syncFromState } = await import("./fl-names/sync.js");
  const syncNames = async () => {
    try {
      const r = await syncFromState(sys.flNames, config.flNames, (m) => console.log(`fl-names: ${m}`));
      if (r.ran) console.log(`fl-names: ${r.quarterly ? `quarterly ${r.quarterly.file} loaded; ` : ""}${r.daily.length} daily file(s); ${r.rows ?? "?"} names`);
      else if (r.note) console.log(`fl-names: ${r.note}`);
    } catch (e) {
      console.warn(`fl-names: sync failed (${(e as Error).message.split("\n")[0]}); trying again next time`);
    }
  };
  setTimeout(() => void syncNames(), 120_000).unref();
  flNamesTimer = setInterval(() => void syncNames(), config.flNames.everyMs);
  flNamesTimer.unref();
}

const loop = new WorkerLoop({
  queue: sys.queue, run: (id, opts) => sys.service.runFiling(id, opts), workerId, tenants: workerTenants, idlePollMs: config.workerIdlePollMs,
});
const http = config.workerPort ? startWorkerHttp(config.workerPort, config.workerWakeToken, loop) : null;
if (http && !config.workerWakeToken) console.warn("worker: WORKER_WAKE_TOKEN is not set, so /wake is closed; new filings wait for the next periodic check");

// A deploy or restart sends SIGTERM: finish the filing in progress, take no new one, then exit.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => { console.log(`worker: ${signal}, stopping after the current filing`); loop.stop(); });
}
console.log("worker started");
await loop.runUntilStopped();
clearInterval(recoveryTimer);
if (flNamesTimer) clearInterval(flNamesTimer);
http?.close();
await sys.harness.close();
console.log("worker stopped");
process.exit(0);
