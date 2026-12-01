# CoFile filing engine

API + webhook service whose worker drives government filing sites live. See `docs/plan-review.md` for the plan, decisions and walk checklists, and `docs/filing-auto-fill-mapping.md` for the field map from the Nov 14 walk.

## Layout
- `src/domain` canonical filing request, name model (NJ: base name + designator; NY/IRS: full name), per-state validation, lifecycle states, webhook event catalog
- `src/settings` tenant and client-company settings, settings snapshot/hash, vault interface (secrets fetched at run time)
- `src/approvals` pre-run link approval (decision 2): signed single-use token, payload hash binding, masked review page
- `src/webhooks` signed deliveries with backoff and dead-letter
- `src/resolver` live page -> field inventory (labels, required flags, options, prices), label-based intent matching, drift detection
- `src/drift-review` halt records, mapping proposals, reviewer decisions (decision 6)
- `src/fees` fee table (`config/fees.json`) and live fee check (decision 5)
- `src/fl-names` Florida name check: an index of Florida's entity names from the state's public bulk data, compared the way the statute compares names (`docs/fl-name-check.md`; `npm run fl-names`)
- `src/orchestrator` queue, per-site/per-account concurrency, pre-flight, run executor, filing service
- `src/browser` Playwright harness, step recorder, submit guard (dry run) and error types
- `src/adapters` per-site screen sequences expressed as field intents, never selectors: `nj-formation`, `nj-standing`, `fl-formation` (LLC: complete since the Nov 30 payment walk, a real filing paid through the state's NIC card checkout, `docs/walks/florida-2026-11-30.md`; the profit corporation and LP adapters still dry-run only), `ny-formation` (mapped from the Nov 18 walk), `irs-ein` (mapped through EIN Assignment and the CP 575 download from the Dec 1 recordings of a real multi-member LLC, `docs/walks/irs-ein-2026-12-01.md`, including the IRS's outage page after Submit; dry runs only until the engine's own supervised run on the live site), `mo-formation` (from the state guide)
- `tools/` walk recorder and site check
- `src/api` Fastify routes; `src/index.ts` cloud tier; `src/worker.ts` fixed-IP worker tier
- `fixtures/` wizard replicas for development and tests; `db/schema.sql` Postgres schema

## Run
```bash
cp .env.example .env
npm run dev          # API on :8080 with in-process worker (dry-run default)
npm run fixtures     # NJ wizard replica on :4310
npm test
```
Point the NJ adapter at the replica with `NJ_FORMATION_URL=http://127.0.0.1:4310/nj-formation/welcome.html`.

## Front end (web/)
A Next.js app for Vercel, separate from the engine. It talks to the engine only through the public API. See `web/.env.example`.
- `/`: the landing page (adapted from `site/landing.html`) with the enterprise contact form; `/login` email or Google sign-in for everyone; `/signup` partner sign-up for CPA, payroll and CFO firms, by email and password or with "Continue with Google" (`/signup/google` finishes a Google sign-up). Decided Nov 27: the account opens at once, signed in, with no approval step and nothing to wait for; `PARTNER_SIGNUP_MODE=approval` restores the older confirm-then-review flow.
- `/p/<slug>`: a firm's dashboard. Partner firms get ours, co-branded with their logo, plus a setup guide (details, branding, payment routing, registered agents: ours at $59 a year per business or their own, decided Nov 27; and "Who's named on your filings", per-state role settings from `web/lib/state-roles.ts`: which answers clients may choose for service of process, registered agent, organizer, filer and signer, the firm itself among them, and which the firm fixes) and a Billing page where the firm sees, changes and cancels its plan and reaches its card, billing details and invoices (Stripe's portal). New filings go state, then filing type, then a short form (paired fields, optional questions folded, "Same as" for addresses). Client intake links at `/i/<token>`.
- `/dashboard`: enterprise (API keys, webhooks, usage, firms, filings, setup for payment routing, portal logins and portal defaults, team). The platform tenant also sees partner sign-ups and enterprise requests.
- `/docs`, `/openapi.json`: API docs.

Cards and state logins are never stored by us: payment settings hold only vault references, and connecting cards and logins opens once the vault provider is chosen.
```bash
cd web && npm install && npm run dev   # :3000
npm test && npm run typecheck && npx next build
```

## Deployment and walks
- `docs/deploy-fly.md`: the deployment on Fly.io with a Neon database, Fly object storage and every browser on Steel.
- `docs/fixed-ip-machine.md`: which portals serve which network, Steel setup and saved sign-ins, and other layouts (a single machine with docker compose); `npm run probe-sites` checks the routes.
- `docs/walks/HOW-TO-RUN-THE-WALKS.md`: `npm run walk -- <name> --url <start>` records a person-driven walk and blocks Pay/Submit.
- `docs/walks/CHATGPT-WALK-INSTRUCTIONS.md`: hand this to an assistant helping on a person's computer; it ends with a fixed report format.
- `docs/walks/2026-11-17.md`: what the Nov 17 walks found.
- `docs/scope.md`: the two products (Scope 1 platform for filing service companies; Scope 2 CoFile's front end for CPAs, title and payroll companies) and the four levels.
- `docs/onboarding/service-company.md`: what a filing service company answers when it subscribes (its accounts, people, channels, defaults and locks for its customers).
- `site/landing.html`: the platform landing page (published as a private Claude page; editable design in the Figma file "Filing Engine — Landing page"). It is page content only: the publisher adds the html/head/body wrapper.
- `docs/onboarding/customer-firm.md`: what each customer firm answers; becomes `policies` on its record and fills each filing.

## Safety defaults
- `DRY_RUN_DEFAULT=true`: every run stops before the irreversible click and records a `dry_run_stop` submit intent.
- Adapters marked `complete: false` refuse non-dry runs.
- A submit intent stays open after the irreversible click until the adapter's `confirmSubmission` reads evidence (confirmation number, receipt, EIN). Any error while it is open, or no evidence, ends in `needs_reconciliation`; nothing is ever re-run automatically. Adapters without `confirmSubmission` only dry-run.
- Each run holds a lease on its filing, renewed while the worker is alive. Recovery (on start and every minute, limited to `WORKER_TENANTS`) only settles filings whose lease lapsed, so starting a second worker never touches another worker's runs.
- A payment screen passes the fee check only when the payable amount is verified: a total line equal to the approved total, or every charge line matched one-for-one. Screens marked `feeDisplay: "price_list"` (NJ formation) can be previewed in a dry run, but a live run stops there.
- Dry-run previews are a flag on the queued job; the approved request is never changed, and the placeholder EIN is never stored.
- A formation is filed with the state first; its EIN is applied for once the state accepts it, as its own `ein_only` filing under the formation's approval (every state since Dec 1, decision 9 in `docs/plan-review.md`). A request for an EIN "in the same run" is taken that way, so the IRS's hours and outages never hold up a state filing.
- Tenant settings and drift reviews require a platform staff key (`STAFF_API_KEYS`, `key:identity`, presented in `x-api-key`); a drift decision records the staff identity. A tenant's key manages only its own client companies and cannot claim a client-company id another tenant holds.
- In production (`NODE_ENV=production`, as the image sets) the API and worker refuse to start without real values for `API_KEYS`, `STAFF_API_KEYS` and `APPROVAL_SIGNING_SECRET` (see `src/startup-check.ts` for the full list).
- First observation of a screen halts for review unless `firstObservationPolicy: "accept"` is set (bootstrap/fixtures only).
