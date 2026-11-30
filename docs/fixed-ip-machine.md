# The filing worker and its network (decision 4, revised 2026-11-23)

The worker runs the browser in the background: it opens Chromium when it picks up a filing,
with no laptop or open tab needed. One worker per filing service company in Scope 1 (each
subscriber files from its own setup); Keystone's is the first.

**What matters is not a static address.** Government portals block well-known cloud
data-center networks. A static IP rented from a cloud provider is blocked the same way, so
don't buy one on that basis. What matters per portal is whether it serves the worker's network.

| Portal | From our cloud container (2026-11-17 to -19) | Through a plain Steel session (2026-11-23) | From the Fly worker through Steel (2026-11-24) |
|---|---|---|---|
| NJ (formation, records, sign-in) | served | served | served |
| FL Sunbiz filing | served | served | served |
| FL payment (payment.floridados.gov, then securecheckout-fl.cdc.nicusa.com), 2026-11-30 | served to a browser (Cloudflare's check clears) | not tried | not tried |
| FL name search (search.sunbiz.org), 2026-11-30 | refused: Cloudflare's check never clears | refused: same | not tried (the engine uses the state's bulk data instead, docs/fl-name-check.md) |
| FL bulk data (sftp.floridados.gov, SFTP port 22), 2026-11-30 | not reachable from the cloud container (no outbound port 22) | not tried | not tried: the worker needs outbound port 22 |
| IRS EIN assistant | refused: "Access Denied" (Akamai) | served | served |
| NY DOS (filing, public inquiry) | refused: connection closed | served, after its JavaScript check clears | public inquiry served; online filing was still titled "Loading…" when read (the wait now covers that) |
| Missouri | refused: Cloudflare challenge | refused: Cloudflare's check did not clear (3 sessions, one waited 60 s) | served, for the first time |

Steel's public address changed with every session, and that was fine: no portal needs a fixed
one. The last column is the engine's own browser connection to Steel from the deployed worker
(`Check Fly deploy` workflow). Missouri passed once in four tries: treat it as unreliable; a run
that meets its check stops before submitting and tells the admin. NY additionally needs Keystone's logged-in service-company session (a saved sign-in, below).

**Per-portal routing.** Each portal's browser runs where its route says: on the worker's own
machine (direct), through a proxy on a line the portal serves, or in a Steel hosted browser
(`steel`). Keystone runs every portal on Steel (section 1):

```
BROWSER_PROXY=steel
```

A worker that has its own browser can instead send only the portals that refuse its network,
e.g. `SITE_PROXIES=IRS=steel,NY=steel`, with every other site direct. Missouri has no working hosted route today: file Missouri by
hand, or give it an office line (`MO=http://office:3128`) if Keystone ever has one. When a run
meets a bot check that does not clear, it stops before submitting anything and the admin is told
("Portal bot check"). The engine never solves or gets around one. `npm run probe-sites` shows
each portal through the route it would use, so it is the go/no-go check for any machine or route.

## 1. Pick the machine

**Keystone's choice (2026-11-23): every browser on Steel.** Steel hosts browsers only, not
programs: the worker program (and the API and Postgres) still run on a host, the same one
that runs the SpedReports robot that drives Steel today. With every browser on Steel that host
needs no browser of its own, so it can be any small container host:

- the `steel` image: `docker build --target steel .` (about 0.5 GB instead of 4 GB);
- `BROWSER_PROXY=steel` and no `SITE_PROXIES` entry other than `steel`;
- outbound HTTPS and WebSocket to `api.steel.dev` and `connect.steel.dev` on port 443, a
  Postgres the API shares, and no inbound port for the worker; 1 CPU and 1 GB RAM are plenty;
- `STEEL_API_KEY` (this worker's own key) and the saved sign-ins listed under "Steel hosted
  browsers" below.

The worker refuses to start, with a message naming the problem, if any site would still need a
local browser or the Steel key is missing. Missouri runs meet its bot check and stop before
submitting, with an admin notice: file Missouri by hand.

Other layouts, if that ever changes (the site check, step 3, decides; they can be combined):

- **A hosted worker (cloud VM or container) with Steel for the IRS and NY.** No office or
  always-on computer needed: NJ and FL go direct, the IRS and NY run in Steel's browsers
  (`SITE_PROXIES=IRS=steel,NY=steel`, see "Steel hosted browsers" below). No static IP needed.
- **A small always-on computer at the office** on the office internet line. An ordinary
  business connection, so it is the likeliest to pass the IRS and NY on its own.

Needs: Docker, 2 CPU, 4 GB RAM, 20 GB disk, US location.

**What waits on the web address.** `PUBLIC_BASE_URL` (for example
`https://filings.keystonefilings.com`, not decided yet) is the address in every approval and
admin link the engine sends. Set it on the API and the worker once it is decided, behind HTTPS
(step 4). Everything above works without it; links sent before then point at the placeholder.

## 2. Install

```bash
git clone https://github.com/keystonefilings/filing-engine && cd filing-engine
cp .env.example .env    # then edit .env on this machine
```

In `.env`, set at least `POSTGRES_PASSWORD`, `API_KEYS`, `APPROVAL_SIGNING_SECRET`,
`PUBLIC_BASE_URL` (the https address approval links will use), `WORKER_TENANTS` (the
service company this machine files for, e.g. `keystone`), and that company's NJ and NY
logins, scoped by its tenant id. Generate every key and secret with `openssl rand -hex 32`:
the API and worker refuse to start in production while one is missing, short or still a
`change-me` placeholder. `STAFF_API_KEYS` (`key:identity`, sent in `x-api-key`) is for
platform staff: only staff create or change tenant settings and decide drift reviews, and the
identity is recorded as the reviewer.

```
WORKER_TENANTS=keystone
VAULT_KEYSTONE_NJ_USERNAME=...
VAULT_KEYSTONE_NJ_PASSWORD=...
VAULT_KEYSTONE_NJ_TOTP_SEED=...      # only if the account uses an authenticator app
VAULT_KEYSTONE_MO_USERNAME=...
VAULT_KEYSTONE_MO_PASSWORD=...
VAULT_KEYSTONE_MO_TOTP_SEED=...     # only if the account uses an authenticator app
VAULT_KEYSTONE_NYGOV_USERNAME=...
VAULT_KEYSTONE_NYGOV_PASSWORD=...
VAULT_KEYSTONE_NYGOV_TOTP_SEED=...   # only if the ny.gov account uses an authenticator app
```

Type these on the machine. Do not send them by chat or email, and do not commit `.env`.

## Steel hosted browsers

A site routed `steel` runs in a fresh Steel session per filing run (`src/browser/steel.ts`),
reached over a CDP WebSocket (`wss://connect.steel.dev`, port 443), so the worker's own network
must allow outbound WebSockets. The engine creates every session plain and says so explicitly:
no Steel proxy, no CAPTCHA solving, no fingerprint injection, no "humanized" input, no session
recording (Steel records by default), a view-only live view, a 15-minute cap (the most Keystone's
Steel plan allows; `STEEL_SESSION_TIMEOUT_MS`) and release after 5 idle minutes. Every run ends
its session when it finishes or fails.

```
STEEL_API_KEY=...                  # this worker's own key, from the deployment's secret store
SITE_PROXIES=IRS=steel,NY=steel
STEEL_PROFILES=nygov:keystone=<profile id>  # saved sign-ins, from npm run steel-login (below)
```

Give each worker its own Steel key (not the SpedReports key), so either can be rotated alone.

**Saved sign-ins.** Runs on a logged-in account use a saved sign-in; the engine never types a
password. On Steel each lives in a Steel profile, created once by an operator signing in by hand
in Steel's live view:

| Profile | Account | Sign-in command |
|---|---|---|
| `nygov:keystone` | Keystone's ny.gov business login (NY payroll, NYS-100); each subscriber has its own `nygov:<tenant>` | `npm run steel-login -- nygov:keystone https://my.ny.gov/` |
| `ny:keystone` | Keystone's NY DOS filing account | `npm run steel-login -- ny:keystone https://filings.dos.ny.gov/ords/r/corpanc/efiling/1` |
| `nj:keystone` | Keystone's NJ business account | `npm run steel-login -- nj:keystone https://my.nj.gov/aui/Login` |
| `nj:<client id>` | a client's own NJ account, when the client files on it | same NJ command with the client's id |

Each prints a live-view link (do not share it: it controls the browser), waits for you to sign
in, then prints the `STEEL_PROFILES` entry to add. Run it again when a login expires. NJ and FL
filings that need no login (NJ payroll registration, Florida) need no saved sign-in.

**Before real filings run through Steel.** SSNs, state logins and payment pages would pass
through Steel's browsers. Recording is off in every session the engine creates; the rest is
Keystone's to settle with Steel:

- a data processing agreement with Steel;
- how long Steel keeps session logs, downloaded files and profiles, and how to delete them;
- who in Keystone can sign in to the Steel dashboard (it can open live sessions).

## 3. Check the sites from this machine

```bash
npm ci
npm run probe-sites
```

The probe opens each portal through the worker's own browser harness and the routes in `.env`,
Steel included, so it tests exactly what a filing run would do. Every line should say `ok`; a
portal that shows a bot check, a blank page or an unexpected page is never `ok`. The probe ends
by naming any portal that isn't reachable on its current route. Give just those portals a route that works (`SITE_PROXIES`, see above), or run
the worker on the other option in step 1, and run the probe again.

## 4. Run

```bash
docker compose up -d --build
```

The API listens on 127.0.0.1:8080. Put an HTTPS reverse proxy in front of it (for
example Caddy: `reverse_proxy 127.0.0.1:8080`) so clients can open approval links.
`DRY_RUN_DEFAULT=true` stays on until each adapter is marked complete.

## 5. After a restart

The worker settles anything it was in the middle of: a submit that may have gone out is
marked `needs_reconciliation`, a run that never reached submission is marked `failed`.
Nothing is re-run automatically; a person re-queues it.
