import { nyDrawdownAccount } from "../../settings/accounts.js";
import { totalUsd } from "../../fees/table.js";
import type { FieldDescriptor, ScreenIntents } from "../../resolver/types.js";
import type { ScreenStep, StepContext } from "../types.js";
import { copyCc } from "../copies.js";

/**
 * What every NY DOS On-Line Filing System run shares (docs/portal-maps/ny-dos-corporations.md):
 * the prepay deposit into the service company's draw-down account (Screen M, "Prepay step"), the
 * signed-in home page's links (Screen A), and the draw-down payment page each flow ends on
 * (Screens F, G4, H5, I5, J4, K3, L4: account, Payment Authorization, the FINAL button).
 *
 * Two APEX applications share one sign-in and one session id (recording of 2026-12-01,
 * docs/walks/ny-dos-2026-12-01.md): `ecorp` (the service company's home, the Drawdown Deposit page
 * and its menu: Home, Replenish DD Account, Retrieve Images, Service Company Administration) and
 * `efiling` (the formation wizard, whose menu bar has only "Home"). So a run starts on the ecorp home.
 */

export const money = (usd: number) => usd.toFixed(2);

/** The service company's home page (Screen A), in the ecorp application: where every NY DOS run starts. */
export const NY_DOS_HOME_URL = "https://filings.dos.ny.gov/ords/r/corpanc/ecorp/ecorphome";

/**
 * A link or an APEX menu-bar entry (role "menuitem") by its text. APEX menu bars give their entries the
 * menuitem role, which a link lookup alone would not find.
 */
function linkOrMenuItem(ctx: StepContext, name: RegExp) {
  return ctx.page.getByRole("link", { name }).or(ctx.page.getByRole("menuitem", { name })).filter({ visible: true }).first();
}

/** Links are not form controls: click one (or a menu-bar entry) by its text, or say which is missing. */
export async function clickLink(ctx: StepContext, name: RegExp, what: string) {
  const link = linkOrMenuItem(ctx, name);
  if (!(await link.count())) throw new Error(`NY DOS: the "${what}" link is not on this page`);
  await link.click();
}

/**
 * The account balance the page shows, or null when none is shown. Read from the page's text: the
 * label ("Account Balance:", or "Balance" on the record flows) and its value sit in separate cells,
 * so tabs and line breaks may come between them, and DOS writes a zero balance as "$.00".
 */
export function parseBalance(text: string): number | null {
  for (const label of [/account\s+balance\b/i, /\bbalance\b/i]) {
    const re = new RegExp(`${label.source}[^$\\d]{0,80}?\\$\\s?(\\d[\\d,]*)?\\.(\\d{2})(?!\\d)`, "i");
    const m = re.exec(text);
    if (m) return Number(`${(m[1] ?? "0").replace(/,/g, "")}.${m[2]}`);
  }
  return null;
}

export async function readBalance(ctx: StepContext): Promise<number | null> {
  return parseBalance(await ctx.page.locator("body").innerText());
}

/**
 * The balance shows only once an account is picked (DOS fills it in place), so wait for it, bounded.
 * Null when it never showed.
 */
export async function balanceAfterPick(ctx: StepContext, timeoutMs = 10_000): Promise<number | null> {
  for (let waited = 0; ; waited += 250) {
    const b = await readBalance(ctx);
    if (b !== null || waited >= timeoutMs) return b;
    await ctx.page.waitForTimeout(250);
  }
}

/** The deposit amount: the total the client approved, which the payment page is checked against later. */
export function approvedTotal(ctx: StepContext): number {
  const total = totalUsd(ctx.expectedFees);
  if (!(total > 0)) throw new Error("NY DOS: no approved fee total to deposit; the filing needs an approval with its fees");
  return total;
}

/** The draw-down accounts' option text: "<SERVICE COMPANY NAME> - F<nn>". */
const DRAWDOWN_OPTION = /\s-\s*F\d+\s*$/i;

/**
 * The draw-down account select: by its label where the page gives one ("* Drawdown Accounts:" on the
 * deposit page), else the one select in the Payment section listing "<NAME> - F<nn>" accounts. The
 * filing's Payment Information shows it under the "Select One" radios with no label of its own.
 */
export function findDrawdownSelect(r: { field: StepContext["field"]; fields: FieldDescriptor[] }): FieldDescriptor | undefined {
  const byLabel = r.field("drawdownAccount");
  if (byLabel?.visible) return byLabel;
  const selects = r.fields.filter((f) => f.kind === "select" && f.visible && (f.options ?? []).some((o) => DRAWDOWN_OPTION.test(o.label)));
  const inPayment = selects.filter((f) => /payment/i.test(f.section ?? ""));
  if (inPayment.length === 1) return inPayment[0];
  return selects.length === 1 ? selects[0] : undefined;
}

/** Waits (bounded) for the draw-down select to show and be enabled. */
export async function whenDrawdownShown(ctx: StepContext, screen: ScreenIntents, timeoutMs = 15_000): Promise<FieldDescriptor> {
  for (let waited = 0; ; waited += 500) {
    const f = findDrawdownSelect(await ctx.resolve(screen));
    if (f && !f.disabled) return f;
    if (waited >= timeoutMs) throw new Error(`NY DOS ${screen.title}: no draw-down account list on the page`);
    await ctx.page.waitForTimeout(500);
  }
}

/**
 * Picks the draw-down account in force (the service company's, or the firm's own under answer G1),
 * else the only one listed, in the select given (see findDrawdownSelect). Returns the option's text.
 */
export async function pickDrawdown(ctx: StepContext, select: FieldDescriptor) {
  const ref = nyDrawdownAccount(ctx.tenant, ctx.client);
  const options = (select.options ?? []).filter((o) => o.value && !/select/i.test(o.label));
  const chosen = ref ? options.find((o) => o.label.includes(ref) || o.value === ref) : options.length === 1 ? options[0] : undefined;
  if (!chosen) {
    throw new Error(ref
      ? `NY DOS: draw-down account "${ref}" is not in the list on this page`
      : `NY DOS: ${options.length} draw-down accounts are listed; name one in the NY settings (nyDrawdownAccountRef)`);
  }
  await ctx.page.locator(`[data-ke-ref="${select.ref}"]`).selectOption({ value: chosen.value });
  return chosen.label;
}

/** Waits (bounded) for fields a choice reveals or enables on the same page, then returns the page resolved fresh. */
export async function whenShown(ctx: StepContext, screen: ScreenIntents, keys: string[], after: string, timeoutMs = 15_000) {
  for (let waited = 0; ; waited += 500) {
    const r = await ctx.resolve(screen);
    // The long forms show a clause's fields greyed out (disabled) until its box is ticked.
    if (keys.every((k) => { const f = r.field(k); return f?.visible && !f.disabled; })) return r;
    if (waited >= timeoutMs) throw new Error(`NY DOS ${screen.title}: ${keys.join(", ")} did not appear after ${after}`);
    await ctx.page.waitForTimeout(500);
  }
}

/** The messages APEX shows for a page it refused ("1 error has occurred" and the lines under it), or "". */
export async function pageErrors(ctx: StepContext): Promise<string> {
  const shown = await ctx.page.locator("[role=alert], .t-Alert--danger, .a-Notification, .t-Form-error, #APEX_ERROR_MESSAGE")
    .filter({ visible: true }).allInnerTexts().catch(() => [] as string[]);
  const msgs = [...new Set(shown.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean))];
  if (msgs.length) return msgs.join(" | ").slice(0, 300);
  const text = await ctx.page.locator("body").innerText().catch(() => "");
  return /\b\d+ errors? ha(?:s|ve) occurred[^\n]*/i.exec(text)?.[0].trim().slice(0, 300) ?? "";
}

/** The Drawdown Deposit page (Screen M): ecorp page 210, reached from the ecorp menu's "Replenish DD Account". */
export const NY_REPLENISH: ScreenIntents = {
  screenKey: "ny.replenish",
  title: "Drawdown Deposit (Replenish DD Account)",
  intents: [
    { key: "drawdownAccount", labels: ["Drawdown Accounts", "Drawdown Account"], kinds: ["select"], required: true, note: "the account named in the NY settings; with one listed, that one" },
    { key: "depositAmount", labels: ["Deposit Amount"], kinds: ["text", "number"], required: true, note: "greyed out until an account is picked" },
    { key: "paymentAuthorization", labels: ["By checking this box I authorize", "Payment Authorization", "authorize"], kinds: ["checkbox"], required: true, note: "STOP: ticked only on a live run, covered by the client's approval of this filing's fees" },
  ],
  knownUnused: ["Go Back", "Reset"],
  // The balance shows once an account is picked and differs every run.
  dynamicPrices: ["balance"],
};

/**
 * The Drawdown Deposit page's address, worked out from the page the run is on: the same host and
 * APEX workspace, ecorp page 210, and the same session (the ecorp and efiling applications share
 * one). NY_DOS_DEPOSIT_URL overrides it. Null when the page is not a DOS APEX page.
 */
export function nyDepositUrl(current: string): string | null {
  if (process.env.NY_DOS_DEPOSIT_URL) return process.env.NY_DOS_DEPOSIT_URL;
  let u: URL;
  try { u = new URL(current); } catch { return null; }
  const m = /^(\/ords\/r\/[^/]+)\/(?:ecorp|efiling)(?:\/|$)/.exec(u.pathname);
  if (!m) return null;
  const out = new URL(`${m[1]}/ecorp/210`, u.origin);
  out.searchParams.set("clear", "210");
  const session = u.searchParams.get("session");
  if (session) out.searchParams.set("session", session);
  return out.toString();
}

const REPLENISH_ENTRY = /^replenish dd account$/i;

/**
 * Opens the Drawdown Deposit page from any signed-in page. "Replenish DD Account" is a menu-bar entry
 * on the ecorp pages (the home page a run starts on); the efiling pages' menu bar has only "Home".
 * So: the entry where it shows; else inside a menu that opens on hover; else the page by its address.
 */
export const openReplenish: ScreenStep = {
  screen: { screenKey: "ny.menu", title: "DOS menu (signed in)", intents: [] },
  async fill() { /* nothing to enter */ },
  async advance(ctx) {
    const entry = linkOrMenuItem(ctx, REPLENISH_ENTRY);
    if (await entry.count()) { await entry.click(); return; }
    const menus = ctx.page.locator("[role=menubar] [aria-haspopup], nav [aria-haspopup]").filter({ visible: true });
    const n = Math.min(await menus.count(), 6);
    for (let i = 0; i < n; i++) {
      await menus.nth(i).hover().catch(() => undefined);
      if (await entry.count()) { await entry.click(); return; }
    }
    const url = nyDepositUrl(ctx.page.url());
    if (!url) throw new Error('NY DOS: the "Replenish DD Account" menu entry is not on this page, and the Drawdown Deposit page\'s address cannot be worked out from it');
    await ctx.note(`"Replenish DD Account" is not in this page's menu (${new URL(ctx.page.url()).pathname}); opening the Drawdown Deposit page by its address`);
    await ctx.page.goto(url, { waitUntil: "domcontentloaded" });
  },
};

/**
 * Screen M: fund the draw-down account with exactly this filing's approved total, then go Home.
 *
 * The live deposit, as recorded on 2026-12-01: tick the required Payment Authorization ("...the amount
 * listed above to be charged to my credit card."), Continue (APEX posts the page) -> Converge hosted
 * payments (api.convergepay.com, Elavon) in two steps: "Order Section" with the amount and
 * **Checkout**, then the card form (Card Number, Expiration Date(MMYY), CVV2; Submit Payment stays
 * disabled until all three are valid) and **Submit Payment** (the deposit's irreversible click) -> a
 * DOS redirect page ("Please do not close your browser...") -> "Replenishment Status" (ecorp page 211)
 * with a panel headed "Deposit Sucessful" (sic) and "The deposit was successful. The new balance is
 * listed below." The return address carries the processor's result as P211_SSL_* items, the card
 * number among them, so it must never be recorded as is. About 3 s from Submit Payment to the status page.
 */
export const replenish: ScreenStep = {
  screen: NY_REPLENISH, // no card data here; Converge's card form will be its own masked step
  async fill(ctx) {
    const total = approvedTotal(ctx);
    const account = await pickDrawdown(ctx, await whenDrawdownShown(ctx, NY_REPLENISH));
    const before = await balanceAfterPick(ctx);
    // Deposit Amount is greyed out until an account is picked.
    const s = await whenShown(ctx, NY_REPLENISH, ["depositAmount"], "picking the draw-down account");
    await s.set("depositAmount", money(total));
    ctx.values.nyDepositUsd = money(total);
    if (before !== null) ctx.values.nyBalanceBeforeUsd = money(before);
    if (ctx.dryRun) {
      await ctx.note(`dry run: draw-down deposit of $${money(total)} into ${account} prepared, not authorized (balance ${before === null ? "not shown" : `$${money(before)}`})`);
      return;
    }
    // A live deposit is not built: the card vault for the account's NY state fees is an open
    // decision, and the run executor allows one unconfirmed irreversible click at a time and confirms
    // it only after the last step, so the deposit (Submit Payment) and the filing (File Document)
    // cannot both go through the submit guard in one run yet.
    throw new Error("NY DOS: live draw-down deposits are not built yet (the card vault for the account's NY state fees is an open decision); no deposit was made");
  },
  async advance(ctx) { await clickLink(ctx, /^home\W*$/i, "Home"); },
};

/** Screen A, the service company's home page: the flow starts from one of its links. */
export function homeStep(screen: ScreenIntents, link: RegExp, what: string): ScreenStep {
  return {
    screen,
    async fill() { /* links only */ },
    async advance(ctx) { await clickLink(ctx, link, what); },
  };
}

/**
 * Checks the payment page against the deposit before the FINAL click: the deposit funded exactly
 * the approved total, and the balance shown (read after the account was picked) covers it. A dry
 * run made no deposit, so it notes the gap.
 *
 * A balance that never shows stops a live run here, before the final button: it is the only check
 * that the money is in the account (the fee check verifies what will be charged, not what is there),
 * and a payment page whose balance can't be read is one the engine has not seen.
 */
export async function checkDrawdownCovers(ctx: StepContext, balance: number | null) {
  const total = approvedTotal(ctx);
  if (ctx.values.nyDepositUsd && ctx.values.nyDepositUsd !== money(total)) {
    throw new Error(`NY DOS: the deposit ($${ctx.values.nyDepositUsd}) differs from the approved total ($${money(total)})`);
  }
  if (balance === null) {
    if (!ctx.dryRun) throw new Error(`NY DOS: no Account Balance showed after picking the draw-down account, so it cannot be checked against the total $${money(total)}; stopped before the final button`);
    await ctx.note("dry run: no Account Balance showed after picking the draw-down account (a live run stops here)");
    return;
  }
  if (balance < total) {
    if (!ctx.dryRun) throw new Error(`NY DOS: draw-down balance $${money(balance)} does not cover the total $${money(total)}`);
    await ctx.note(`dry run: draw-down balance $${money(balance)} (no deposit was made) against the total $${money(total)}`);
    return;
  }
  await ctx.note(`draw-down balance $${money(balance)} covers the total $${money(total)}`);
}

/** The payment page's fields after a record filing (Screens G4, H5, I5, J4, K3). */
export function recordPaymentScreen(screenKey: string, title: string): ScreenIntents {
  return {
    screenKey,
    title,
    intents: [
      { key: "drawdownAccount", labels: ["Drawdown Account", "Drawdown"], kinds: ["select"], required: true },
      { key: "customerReference", labels: ["Customer Reference Number"], kinds: ["text"], required: false, note: "seen on the certificate of status payment page (K)" },
      { key: "paymentAuthorization", labels: ["By checking this box I authorize", "Payment Authorization"], kinds: ["checkbox"], required: true, note: "STOP: ticked only inside the submit guard, on a live run" },
    ],
    knownUnused: ["Go Back", "Reset"],
    // What this filing ordered (copies, the number of documents) changes these lines and the
    // total; the filing fee itself stays in the drift snapshot, and the fee check covers them all.
    dynamicPrices: ["^plain cop", "^certified cop", "^total fee", "balance"],
  };
}

/**
 * The draw-down payment page that ends a record filing: pick the account, check the deposit
 * covers the approved total, then tick Payment Authorization and press Submit (FINAL) inside
 * the submit guard, so a dry run never ticks the box. The fee check runs on this page first.
 */
export function drawdownPaymentStep(screen: ScreenIntents, present?: ScreenStep["present"]): ScreenStep {
  return {
    screen,
    paymentScreen: true,
    submitScreen: true,
    ...(present ? { present } : {}),
    async fill(ctx) {
      await pickDrawdown(ctx, await whenDrawdownShown(ctx, screen));
      const balance = await balanceAfterPick(ctx);
      if (ctx.field("customerReference")) await ctx.set("customerReference", ctx.filing.id.slice(0, 40));
      await checkDrawdownCovers(ctx, balance);
    },
    async advance(ctx) {
      await ctx.submit("Submit", async () => {
        await ctx.set("paymentAuthorization", true);
        await ctx.clickButton(/^submit$/i);
      });
    },
  };
}

/**
 * "Filer's Information" on the record filings (Screens G to I, the requester block of J and K):
 * prefilled from the service-company profile. The engine leaves what DOS filled in, types the
 * filing company's filer only into a required box DOS left empty, and puts the copy address (V28)
 * in Cc.
 */
export const FILER_SECTION = "Filer";
export const filerIntents = [
  { key: "requesterName", labels: ["Requester Name"], kinds: ["text" as const], required: true, section: FILER_SECTION, note: "prefilled from the service-company profile" },
  { key: "requesterCompany", labels: ["Company if applicable", "Company"], kinds: ["text" as const], required: false, section: FILER_SECTION },
  { key: "requesterAddress1", labels: ["Address", "Address 1", "Address Line 1"], kinds: ["text" as const], required: true, section: FILER_SECTION },
  { key: "requesterAddress2", labels: ["Address 2", "Address Line 2"], kinds: ["text" as const], required: false, section: FILER_SECTION },
  { key: "requesterCity", labels: ["City"], kinds: ["text" as const], required: true, section: FILER_SECTION },
  { key: "requesterState", labels: ["State"], kinds: ["select" as const, "text" as const], required: true, section: FILER_SECTION },
  { key: "requesterZip", labels: ["Postal Code", "Zip Code", "Zip"], kinds: ["text" as const], required: true, section: FILER_SECTION },
  { key: "requesterCountry", labels: ["Country"], kinds: ["select" as const, "text" as const], required: false, section: FILER_SECTION, note: "USA by default" },
  { key: "distributionEmail", labels: ["Distribution Email Address", "Distribution Email"], kinds: ["email" as const, "text" as const], required: true, section: FILER_SECTION, note: "from the profile" },
  { key: "ccEmail", labels: ["Cc Email Address", "Cc Email"], kinds: ["email" as const, "text" as const], required: false, section: FILER_SECTION },
];

export async function fillFilerInformation(ctx: StepContext) {
  const filer = ctx.tenant.filer;
  const empty = (key: string) => { const f = ctx.field(key); return !!f && !(f.value ?? "").trim(); };
  const fillIfEmpty = async (key: string, value: string | undefined, what: string) => {
    if (!empty(key)) return;
    if (!value) throw new Error(`NY DOS Filer's Information: ${what} is empty on the page and the filing company has no filer ${what} on file`);
    await ctx.set(key, value);
  };
  await fillIfEmpty("requesterName", filer?.name, "name");
  await fillIfEmpty("requesterAddress1", filer?.address?.street1, "address");
  await fillIfEmpty("requesterCity", filer?.address?.city, "city");
  await fillIfEmpty("requesterState", filer?.address?.state, "state");
  await fillIfEmpty("requesterZip", filer?.address?.zip, "postal code");
  if (empty("distributionEmail")) throw new Error("NY DOS Filer's Information: the distribution email is empty; it comes from the service-company profile");
  const cc = copyCc(ctx);
  if (cc) await ctx.set("ccEmail", cc);
}

/** The entity must be found by an exact DOS ID and name match (Screens G1, H1, I1). */
export const ENTITY_SEARCH_INTENTS = [
  { key: "dosId", labels: ["DOS ID"], kinds: ["text" as const], required: true },
  { key: "entityName", labels: ["Entity Name"], kinds: ["text" as const], required: true, note: "exactly as on the DOS records" },
];

/** After the search: DOS's "not an exact match" message stops the run with what was searched. */
export async function verifyExactMatch(ctx: StepContext, dosId: string, name: string) {
  const text = (await ctx.page.locator("body").innerText()).replace(/\s+/g, " ");
  if (/not an exact match|cannot be found/i.test(text)) {
    throw new Error(`NY DOS found no entity matching DOS ID ${dosId} and the name "${name}" exactly; check both against the DOS entity search`);
  }
}

/** The certify box, typed signature and capacity of signer (Screens G2, H3, I3; STOP). */
export const ATTESTATION_SECTION = "Attestation";
export const attestationIntents = [
  { key: "certify", labels: ["I certify that I have read the above statements"], kinds: ["checkbox" as const], required: true, section: ATTESTATION_SECTION, note: "STOP: under the client's approval of this filing" },
  { key: "signature", labels: ["Signature", "My typed name below constitutes my signature"], kinds: ["text" as const], required: true, section: ATTESTATION_SECTION, note: "STOP: the signer's typed name" },
  { key: "capacity", labels: ["Capacity of Signer"], kinds: ["radio" as const, "select" as const], required: true, section: ATTESTATION_SECTION, note: "Member / Manager / Authorized Person" },
];

const CAPACITY_LABEL = { member: "Member", manager: "Manager", authorized_person: "Authorized Person" } as const;

export async function fillAttestation(ctx: StepContext, signer: { name: string; capacity: keyof typeof CAPACITY_LABEL }) {
  // STOP fields: the certify box and the typed name, under the client's approval of this filing.
  await ctx.set("certify", true);
  await ctx.set("signature", signer.name);
  await ctx.set("capacity", CAPACITY_LABEL[signer.capacity]);
}

/** The "Plain Copy" choice, wherever the flow shows it; its place in Screens G to I was not visible in the recording. */
export async function tickPlainCopyIfAsked(ctx: StepContext, wanted: boolean) {
  if (!wanted) return;
  if (!ctx.field("plainCopy")) throw new Error("NY DOS: a plain copy was asked for, but the Plain Copy choice is not on this screen (its place in this flow is not mapped yet)");
  await ctx.set("plainCopy", true);
}

/** The preview / validation page shows a transaction number DOS keeps 3 business days; note it for reconciliation. */
export async function noteTransactionNumber(ctx: StepContext) {
  const text = (await ctx.page.locator("body").innerText()).replace(/\s+/g, " ");
  const m = /transaction number:?\s*([A-Za-z0-9-]+)/i.exec(text);
  await ctx.note(m ? `DOS transaction number ${m[1]} (kept 3 business days; check Retrieve a Saved Transaction before refiling)` : "no transaction number shown on the preview");
}
