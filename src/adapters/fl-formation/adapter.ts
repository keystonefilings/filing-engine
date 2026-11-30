import type { Dialog } from "playwright";
import { renderName, hasFlLlcEnding } from "../../domain/name.js";
import type { ScreenStep, SiteAdapter, StepContext, SubmissionEvidence } from "../types.js";
import { FL_SCREENS, FL_CORP_FORM, FL_LP_FORM, FL_CHECKOUT } from "./intents.js";
import { flAccount } from "../../settings/accounts.js";
import { cardRefsForFiling } from "../../payments/card-vault.js";
import type { CardBilling, PaymentMethodRef } from "../../settings/payments.js";
import type { FieldOption } from "../../resolver/types.js";

/**
 * Florida formation on Sunbiz (efile.sunbiz.org), three entity types, each walked to the
 * payment page on 2026-11-19 (test entry, nothing filed): LLC Articles of Organization
 * ($125), Profit Corporation Articles of Incorporation ($70), Limited Partnership
 * Certificate ($1000). All share the flow: disclaimer -> one long form -> review ->
 * pre-payment summary (tracking number) -> Payment Page (Credit Card or prepaid Sunbiz
 * E-file account). No login to file. Florida's form repeats labels across sections, so
 * fields are filled by their exact HTML name; the intents drive drift detection.
 *
 * The payment walk (2026-11-30, a real LLC filed and paid by card, docs/walks/florida-2026-11-30.md)
 * mapped what follows "Credit Card Payment": the state's NIC checkout (Customer Info, an Address
 * Verification pop-up, Payment Information, Submit Payment) and its receipt. "Credit Card Payment"
 * only opens the checkout; the irreversible click is the checkout's Submit Payment, and the run
 * counts as submitted only on the receipt ("Your payment was successfully processed.") naming this
 * filing's tracking number. A dry run goes into the checkout and stops at the card, before anything
 * is typed there. The LLC adapter is complete; the profit corporation and LP stay dry-run only until
 * one of each is filed (their review page and checkout line were not on the recording). Paying from
 * a prepaid Sunbiz E-file account stays dry-run only: the page after its button was not seen.
 *
 * Florida filings are examiner-reviewed (not instant), so an in-run EIN is refused
 * (validation); the EIN runs after state acceptance.
 */

function formation(ctx: StepContext) {
  const f = ctx.filing.request.formation;
  if (!f) throw new Error("formation details missing");
  return f;
}
const splitName = (n: string): [string, string] => { const p = n.trim().split(/\s+/); return p.length >= 2 ? [p[0]!, p.slice(1).join(" ")] : ["", n]; };

async function fillPrincipalAndAgent(ctx: StepContext) {
  const f = formation(ctx);
  const a = f.mainBusinessAddress;
  if (!a) throw new Error("FL requires the principal place of business address");
  await ctx.setByName("princ_addr1", a.street1);
  if (a.street2) await ctx.setByName("princ_addr2", a.street2);
  await ctx.setByName("princ_city", a.city);
  await ctx.setByName("princ_st", a.state);
  await ctx.setByName("princ_zip", a.zip);
  await ctx.setByName("princ_cntry", "US");
  await ctx.setByName("same_addr_flag", true);
  const agent = ctx.filing.registeredAgentResolution?.agent ?? f.registeredAgent ?? ctx.client.registeredAgent;
  if (!agent?.address) throw new Error("FL requires a registered agent with a Florida address");
  if (agent.address.state !== "FL") throw new Error("FL registered agent must have a Florida address");
  const [first, last] = splitName(agent.name);
  if (first) await ctx.setByName("ra_name_first_name", first);
  await ctx.setByName("ra_name_last_name", last);
  await ctx.setByName("ra_addr1", agent.address.street1);
  if (agent.address.street2) await setSuiteAfter(ctx, "ra_addr1", agent.address.street2);
  await ctx.setByName("ra_city", agent.address.city);
  await ctx.setByName("ra_zip", agent.address.zip);
  await ctx.setByName("ra_signature", agent.name);
}
async function fillEffectiveAndCerts(ctx: StepContext) {
  const f = formation(ctx);
  if (f.additionalCertificates.certificateOfStanding) await ctx.setByName("cos_num_flag", true);
  if (f.additionalCertificates.certifiedCopy) await ctx.setByName("cert_num_flag", true);
  if (f.effectiveDate === "specific" && f.effectiveDateValue) {
    const [y, m, d] = f.effectiveDateValue.split("-");
    await ctx.setByName("eff_date_mm", m!); await ctx.setByName("eff_date_dd", d!); await ctx.setByName("eff_date_yyyy", y!);
  }
}
async function fillCorrespondence(ctx: StepContext) {
  const r = ctx.filing.request;
  await ctx.setByName("ret_name", `${r.contact.firstName} ${r.contact.lastName}`);
  await ctx.setByName("ret_email_addr", r.contact.email);
  await ctx.setByName("email_addr_verify", r.contact.email);
}

/**
 * The form repeats "Suite, Apt. #, etc." for the principal, mailing and agent addresses. The agent's is
 * the text field right after its street line (ra_addr1); it is filled only when its label reads as one.
 */
async function setSuiteAfter(ctx: StepContext, anchorName: string, value: string) {
  const { fields } = await ctx.resolve({ screenKey: "fl.form", title: "Suite line", intents: [] });
  const inputs = fields.filter((f) => f.visible && f.kind !== "hidden" && f.kind !== "button");
  const i = inputs.findIndex((f) => f.name === anchorName);
  const next = i >= 0 ? inputs[i + 1] : undefined;
  if (!next?.name || !/suite|apt/i.test(next.label)) throw new Error(`FL form: no suite line after ${anchorName}; the agent's suite cannot be entered`);
  await ctx.setByName(next.name, value);
}

/** Accepts the browser alerts an action raises (window.alert / confirm), then stops listening. */
async function acceptingAlerts(ctx: StepContext, action: () => Promise<void>) {
  const seen: string[] = [];
  const onDialog = (d: Dialog) => { seen.push(d.message().slice(0, 80)); void d.accept().catch(() => undefined); };
  ctx.page.on("dialog", onDialog);
  try { await action(); } finally { ctx.page.off("dialog", onDialog); }
  if (seen.length) await ctx.note(`accepted the page's alert: "${seen[0]}..."`);
}

const bodyText = (ctx: StepContext) => ctx.page.locator("body").innerText();
const TRACKING = /Document Tracking #:\s*(\d{6,})/;
const paysByCard = (ctx: StepContext) => flAccount(ctx.tenant, ctx.client).paymentMethod === "credit_card";

const disclaimer: ScreenStep = {
  screen: FL_SCREENS.disclaimer,
  async fill(ctx) {
    // A live run that could not pay at the checkout stops here, before Sunbiz issues a tracking number.
    if (!ctx.dryRun && paysByCard(ctx)) {
      checkoutCustomer(ctx); // the card's billing details
      if (!ctx.paymentCards) throw new Error("this worker cannot read saved cards; Florida's checkout needs one");
    }
    await ctx.set("disclaimer", true);
  },
  async advance(ctx) { await ctx.clickButton(/^start new filing$/i); },
};
const review: ScreenStep = {
  screen: FL_SCREENS.review,
  reviewScreen: true, // beta review-gate stops here for admin review before the summary/payment
  async fill(ctx) { await ctx.note("review page reached"); },
  // Continue raises an alert ("Please review the filing for accuracy ... cannot be updated, removed,
  // cancelled or refunded."); its OK lets the page go on to corefile.exe (Nov 30 walk).
  async advance(ctx) { await acceptingAlerts(ctx, () => ctx.actAndSettle(() => ctx.clickButton(/^continue$/i))); },
};
const summary: ScreenStep = {
  screen: FL_SCREENS.summary,
  async fill(ctx) {
    const m = TRACKING.exec(await bodyText(ctx));
    if (!m) throw new Error("FL summary page shows no Document Tracking #");
    ctx.values.trackingNumber = m[1]!;
    await ctx.note(`tracking number ${m[1]}`);
  },
  async advance(ctx) { await ctx.actAndSettle(() => ctx.clickButton(/^continue$/i)); },
};
const payment: ScreenStep = {
  screen: FL_SCREENS.payment,
  paymentScreen: true,
  feeDisplay: "total", // "The charge amount for your Corporate filing is: $125.00", one amount for the filing
  async fill(ctx) {
    const shown = TRACKING.exec(await bodyText(ctx))?.[1];
    if (shown && ctx.values.trackingNumber && shown !== ctx.values.trackingNumber) throw new Error(`FL payment page shows tracking number ${shown}, not ${ctx.values.trackingNumber}`);
    const acct = flAccount(ctx.tenant, ctx.client);
    if (acct.paymentMethod === "sunbiz_account") {
      // Nobody has seen the page after "Sunbiz E-file Account Payment", so a live run could never read
      // evidence that it went through.
      if (!ctx.dryRun) throw new Error("FL payment from a Sunbiz E-file account is not mapped past its button (the Nov 30 walk paid by card); pay by credit card");
      if (!ctx.credential?.username) throw new Error("FL Sunbiz E-file account payment chosen but no account credential in the vault");
      await ctx.setByName("acct_number", ctx.credential.username);
      if (ctx.credential.password) await ctx.setByName("acct_password", ctx.credential.password);
      await ctx.setByName("email_addr", ctx.filing.request.contact.email);
    }
    await ctx.note(`payment page reached (method: ${acct.paymentMethod})`);
  },
  async advance(ctx) {
    if (!paysByCard(ctx)) {
      await ctx.submit("Sunbiz E-file Account Payment", () => ctx.clickButton(/^sunbiz e-file account payment$/i));
      return;
    }
    // Not the irreversible click: it opens the state's card checkout, where Submit Payment is.
    await ctx.clickButton(/^credit card payment$/i);
    await ctx.page.getByText(/Customer Information/i).first().waitFor({ state: "visible", timeout: 60_000 });
  },
};

/**
 * The cardholder for the checkout: the billing details saved with the filing's card (the first card
 * that pays it). A live run needs them; a dry run without them uses the filing's contact and principal
 * address, since nothing is paid.
 */
function checkoutCustomer(ctx: StepContext): { billing: CardBilling; card?: PaymentMethodRef } {
  const card = cardRefsForFiling(ctx.filing, ctx.tenant, ctx.client)[0];
  if (card?.billing) return { billing: card.billing, card };
  if (!ctx.dryRun) {
    throw new Error(card
      ? `the card ${card.label}${card.last4 ? ` ending ${card.last4}` : ""} has no billing details saved; Florida's checkout asks for the cardholder's name, billing address, phone and email`
      : "no card is set to pay this filing's state fees");
  }
  const c = ctx.filing.request.contact;
  const address = ctx.filing.request.formation?.mainBusinessAddress;
  if (!address) throw new Error("FL requires the principal place of business address");
  return { billing: { nameOnCard: `${c.firstName} ${c.lastName}`, firstName: c.firstName, lastName: c.lastName, address, phone: c.phone, email: c.email } };
}

/** Chooses the option `want` picks among a select's live options, by its label. */
async function choose(ctx: StepContext, key: string, want: (o: FieldOption) => boolean, what: string) {
  const opt = (ctx.field(key)?.options ?? []).find((o) => o.value !== "" && want(o));
  if (!opt) throw new Error(`FL checkout: no ${what} option`);
  await ctx.set(key, opt.label);
}
const startsWithCode = (code: string) => (o: FieldOption) => o.value.toUpperCase() === code || new RegExp(`^${code}\\b`, "i").test(o.label.trim());

/** After Next on Customer Info: the processor may offer a corrected address before the card form opens. */
async function settleAddressVerification(ctx: StepContext) {
  const page = ctx.page;
  const card = page.getByText(/Credit Card Number/i).first();
  const verify = page.locator("[role=dialog], .modal").filter({ hasText: /Address Verification/i }).first();
  await card.or(verify).first().waitFor({ state: "visible", timeout: 30_000 }).catch(async () => {
    throw new Error(`FL checkout did not accept the customer information: ${(await bodyText(ctx)).replace(/\s+/g, " ").slice(0, 300)}`);
  });
  if (await verify.isVisible()) {
    // The walk kept the preselected "Recommended Address" (the processor's spelling of the same
    // address) and pressed OK.
    await verify.getByRole("button", { name: /^ok$/i }).click();
    await ctx.note("address verification: kept the recommended address");
    await card.waitFor({ state: "visible", timeout: 30_000 });
  }
}

const checkoutCustomerInfo: ScreenStep = {
  screen: FL_CHECKOUT.customer,
  present: async (ctx) => paysByCard(ctx),
  async fill(ctx) {
    const { billing } = checkoutCustomer(ctx);
    const a = billing.address;
    await ctx.set("country", "United States");
    await ctx.set("firstName", billing.firstName);
    await ctx.set("lastName", billing.lastName);
    await ctx.set("street1", a.street1);
    if (a.street2) await ctx.set("street2", a.street2);
    await ctx.set("city", a.city);
    await choose(ctx, "state", startsWithCode(a.state), `state ${a.state}`);
    await ctx.set("zip", a.zip);
    await ctx.set("phone", billing.phone.replace(/\D/g, ""));
    await ctx.set("email", billing.email);
  },
  async advance(ctx) {
    await ctx.clickButton(/^next\b/i);
    await settleAddressVerification(ctx);
  },
};

/** The card Submit Payment charges: the filing's first card, read from the vault only now. */
async function cardToCharge(ctx: StepContext) {
  const { billing, card: ref } = checkoutCustomer(ctx);
  if (!ctx.paymentCards) throw new Error("this worker cannot read saved cards; Florida's checkout needs one");
  const card = (await ctx.paymentCards())[0];
  if (!card || !ref || card.label !== ref.label || (ref.last4 && card.last4 !== ref.last4)) {
    throw new Error(`the card ${ref?.label ?? ""} could not be read from the card vault`);
  }
  if (!card.cvc) throw new Error(`no security code for ${card.label} this hour`);
  return { card, billing };
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const checkoutCard: ScreenStep = {
  screen: FL_CHECKOUT.card,
  present: async (ctx) => paysByCard(ctx),
  paymentScreen: true,
  feeDisplay: "total", // the Transaction Detail above the card form: the filing's line and Total
  submitScreen: true,
  sensitive: true, // takes the card number and security code: screenshots masked, values stripped
  async fill(ctx) {
    if (ctx.dryRun) { await ctx.note("card form reached; a dry run types no card"); return; }
    const { card, billing } = await cardToCharge(ctx);
    await ctx.set("cardNumber", card.number);
    const mm = String(card.expMonth).padStart(2, "0");
    await choose(ctx, "expMonth", (o) => Number(o.value) === card.expMonth || new RegExp(`^${mm}\\b|^${MONTHS[card.expMonth - 1]}`, "i").test(o.label.trim()), `month ${mm}`);
    await choose(ctx, "expYear", (o) => o.value === String(card.expYear) || o.label.trim() === String(card.expYear), `year ${card.expYear}`);
    await ctx.set("securityCode", card.cvc!);
    await ctx.set("nameOnCard", billing.nameOnCard);
    await ctx.set("sameAddress", true);
    await ctx.note(`card ${card.label}${card.last4 ? ` ending ${card.last4}` : ""} entered`);
  },
  async advance(ctx) {
    if (ctx.dryRun) { await ctx.submit("Submit Payment", async () => undefined); return; } // stops here
    await ctx.clickButton(/^next\b/i);
    const submit = ctx.page.getByRole("button", { name: /^submit payment$/i });
    await submit.waitFor({ state: "visible", timeout: 30_000 }).catch(async () => {
      throw new Error(`FL checkout did not accept the card: ${(await bodyText(ctx)).replace(/\s+/g, " ").slice(0, 300)}`);
    });
    // Step 4 repeats what will be charged ("Visa ****8761"); it must be the card typed.
    const last4 = cardRefsForFiling(ctx.filing, ctx.tenant, ctx.client)[0]?.last4;
    if (last4 && !(await bodyText(ctx)).includes(last4)) throw new Error(`FL checkout's Submit Payment step does not show the card ending ${last4}`);
    await ctx.submit("Submit Payment", () => submit.click());
  },
};

/**
 * The NIC receipt (/Checkout/Receipt, Nov 30): "Payment Receipt Confirmation", "Your payment was
 * successfully processed.", the transaction lines and Total Amount Paid, then Customer Information
 * (Customer Name, Local Reference ID "<tracking #> NEW", Receipt Date, Receipt Time) and Payment
 * Information (Payment Type, Credit Card Type, masked number, Order ID, Name on Credit Card).
 * Evidence only when it names this filing's tracking number.
 */
export function readFlReceipt(text: string, trackingNumber?: string): SubmissionEvidence | null {
  if (!/Payment Receipt Confirmation/i.test(text) || !/payment was successfully processed/i.test(text)) return null;
  const local = /Local Reference ID[\s\S]{0,80}?\b(\d{9,15})\b/i.exec(text)?.[1] ?? /\b(\d{9,15})\s+NEW\b/.exec(text)?.[1];
  if (trackingNumber && local !== trackingNumber && !new RegExp(`\\b${trackingNumber}\\b`).test(text)) return null;
  const reference = trackingNumber ?? local;
  if (!reference) return null;
  const order = /Order ID[\s\S]{0,120}?\b(\d{6,})\b/i.exec(text)?.[1];
  const paid = /Total Amount Paid[\s\S]{0,60}?\$\s?([\d,]+\.\d{2})/i.exec(text)?.[1];
  const date = /Receipt Date[\s\S]{0,80}?(\d{1,2}\/\d{1,2}\/\d{4})/i.exec(text)?.[1];
  const time = /Receipt Time[\s\S]{0,80}?(\d{1,2}:\d{2}:\d{2}\s*[AP]M(?:\s+[A-Z]{2,4})?)/i.exec(text)?.[1];
  const parts = [`Sunbiz tracking number ${reference}`];
  if (order) parts.push(`NIC order ${order}`);
  if (paid) parts.push(`$${paid} paid`);
  if (date) parts.push(`receipt ${date}${time ? ` ${time}` : ""}`);
  return { reference, detail: `Florida payment receipt: ${parts.join(", ")}` };
}

/** What the checkout says when it answers Submit Payment without a receipt (a decline, an error). */
const NO_RECEIPT = /declined|could not be processed|unable to process|transaction failed|payment failed/i;

async function confirmFlSubmission(ctx: StepContext): Promise<SubmissionEvidence | null> {
  // "Please wait. Your payment is being processed." comes first, then the receipt page. Nothing is
  // recorded on the way: until the receipt loads, the page may still hold the card fields, and this
  // step is not masked.
  const page = ctx.page;
  const receipt = page.getByText(/Payment Receipt Confirmation/i).first();
  const processing = page.getByText(/Your payment is being processed/i).first();
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (await receipt.isVisible().catch(() => false)) break;
    if (Date.now() > deadline) return null;
    const text = await bodyText(ctx).catch(() => "");
    const answer = NO_RECEIPT.exec(text);
    if (answer && !(await processing.isVisible().catch(() => false))) {
      // Still an open click: the run goes to reconciliation with what the checkout said.
      const line = text.split("\n").find((l) => NO_RECEIPT.test(l))?.trim().slice(0, 200) ?? answer[0];
      throw new Error(`Florida's checkout answered Submit Payment without a receipt: "${line}"`);
    }
    await page.waitForTimeout(1000);
  }
  const evidence = readFlReceipt(await bodyText(ctx), ctx.values.trackingNumber);
  const paid = evidence && /\$([\d,]+\.\d{2}) paid/.exec(evidence.detail)?.[1];
  const approved = ctx.expectedFees.reduce((s, l) => s + l.amountUsd, 0);
  if (evidence && paid && Math.round(Number(paid.replace(/,/g, "")) * 100) !== Math.round(approved * 100)) {
    evidence.detail += ` (the approval was $${approved.toFixed(2)})`;
  }
  return evidence;
}

async function collectFlReceipt(ctx: StepContext) {
  if (!/Payment Receipt Confirmation/i.test(await bodyText(ctx))) return [];
  const label = "Florida payment receipt";
  try {
    return [{ kind: "filing_receipt", label, contentType: "application/pdf", body: await ctx.page.pdf({ printBackground: true }) }];
  } catch { // page.pdf needs headless Chromium
    return [{ kind: "filing_receipt", label, contentType: "image/png", body: await ctx.page.screenshot({ fullPage: true }) }];
  }
}

const llcForm: ScreenStep = {
  screen: FL_SCREENS.form,
  nameCheckGate: true, // FL has no pre-run availability check; the examiner decides
  async fill(ctx) {
    const f = formation(ctx);
    const name = renderName(f.name, "FL").nameField;
    if (!hasFlLlcEnding(name)) throw new Error("FL LLC name needs an LLC ending (LLC, L.L.C., Limited Liability Company, PLLC, P.L.L.C. or Chartered)");
    await fillEffectiveAndCerts(ctx);
    await ctx.setByName("corp_name", name);
    await fillPrincipalAndAgent(ctx);
    if (f.purpose) await ctx.setByName("purpose", f.purpose.slice(0, 240));
    await fillCorrespondence(ctx);
    const signer = f.signers[0] ?? f.members[0] ?? ctx.client.defaultSigner;
    await ctx.setByName("signature", signer?.name ?? (f.registeredAgent?.name ?? ""));
    for (const [i, person] of f.authorizedPersons.entries()) {
      const n = i + 1;
      await ctx.setByName(`off${n}_name_title`, person.title);
      if (person.entityName) await ctx.setByName(`off${n}_name_corp_name`, person.entityName);
      else if (person.name) { const [fn, ln] = splitName(person.name); if (fn) await ctx.setByName(`off${n}_name_first_name`, fn); await ctx.setByName(`off${n}_name_last_name`, ln); }
      if (person.address) { await ctx.setByName(`off${n}_name_addr1`, person.address.street1); await ctx.setByName(`off${n}_name_city`, person.address.city); await ctx.setByName(`off${n}_name_st`, person.address.state); await ctx.setByName(`off${n}_name_zip`, person.address.zip); }
    }
  },
  async advance(ctx) { await ctx.clickButton(/^continue$/i); },
};

const corpForm: ScreenStep = {
  screen: FL_CORP_FORM,
  nameCheckGate: true,
  async fill(ctx) {
    const f = formation(ctx);
    if (!f.stockShares) throw new Error("FL profit corporation requires the number of stock shares");
    if (!f.incorporator?.address) throw new Error("FL profit corporation requires an incorporator with an address");
    await fillEffectiveAndCerts(ctx);
    await ctx.setByName("corp_name", renderName(f.name, "FL").nameField);
    await ctx.setByName("stock_shares", String(f.stockShares));
    await fillPrincipalAndAgent(ctx);
    const inc = f.incorporator;
    await ctx.setByName("incorporator1", inc.name);
    await ctx.setByName("incorporator2", inc.address!.street1);
    await ctx.setByName("incorporator4", `${inc.address!.city}, ${inc.address!.state} ${inc.address!.zip}`);
    await ctx.setByName("signature", inc.name);
    if (f.purpose) await ctx.setByName("purpose", f.purpose.slice(0, 240)); else await ctx.setByName("purpose_flag", true);
    await fillCorrespondence(ctx);
    for (const [i, person] of f.authorizedPersons.entries()) {
      const n = i + 1;
      await ctx.setByName(`off${n}_name_title`, person.title);
      if (person.entityName) await ctx.setByName(`off${n}_name_corp_name`, person.entityName);
      else if (person.name) { const [fn, ln] = splitName(person.name); if (fn) await ctx.setByName(`off${n}_name_first_name`, fn); await ctx.setByName(`off${n}_name_last_name`, ln); }
      if (person.address) { await ctx.setByName(`off${n}_name_addr1`, person.address.street1); await ctx.setByName(`off${n}_name_city`, person.address.city); await ctx.setByName(`off${n}_name_st`, person.address.state); await ctx.setByName(`off${n}_name_zip`, person.address.zip); }
    }
  },
  async advance(ctx) { await ctx.clickButton(/^continue$/i); },
};

const lpForm: ScreenStep = {
  screen: FL_LP_FORM,
  nameCheckGate: true,
  async fill(ctx) {
    const f = formation(ctx);
    if (!f.generalPartners.length) throw new Error("FL limited partnership requires at least one general partner");
    await fillEffectiveAndCerts(ctx);
    await ctx.setByName("corp_name", renderName(f.name, "FL").nameField);
    if (f.isLLLP) await ctx.setByName("manager_flag", true);
    await fillPrincipalAndAgent(ctx);
    await fillCorrespondence(ctx);
    for (const [i, gp] of f.generalPartners.entries()) {
      const n = i + 1;
      if (gp.entityName) { await ctx.setByName(`off${n}_name_corp_name`, gp.entityName); if (gp.documentNumber) await ctx.setByName(`off${n}_name_doc_number`, gp.documentNumber); }
      else if (gp.name) { const [fn, ln] = splitName(gp.name); if (fn) await ctx.setByName(`off${n}_name_first_name`, fn); await ctx.setByName(`off${n}_name_last_name`, ln); }
      if (gp.address) { await ctx.setByName(`off${n}_name_addr1`, gp.address.street1); await ctx.setByName(`off${n}_name_city`, gp.address.city); await ctx.setByName(`off${n}_name_st`, gp.address.state); await ctx.setByName(`off${n}_name_zip`, gp.address.zip); }
      await ctx.setByName(`off${n}_name_signature`, gp.signature);
    }
  },
  async advance(ctx) { await ctx.clickButton(/^continue$/i); },
};

function buildFlAdapter(key: string, url: string, form: ScreenStep, complete: boolean): SiteAdapter {
  return {
    site: "FL",
    key,
    complete,
    paysWithCard: true, // the NIC checkout takes a card typed per filing
    entryUrl: () => process.env.FL_FORMATION_URL ?? url,
    profileKey: () => null,
    credentialKey: (ctx) => flAccount(ctx.tenant, ctx.client).accountCredentialKey,
    steps: [disclaimer, form, review, summary, payment, checkoutCustomerInfo, checkoutCard],
    confirmSubmission: confirmFlSubmission,
    collectArtifacts: collectFlReceipt,
  };
}

// LLC: filed and paid end to end on the Nov 30 walk. Corporation and LP: dry runs until one is filed.
export const flFormationAdapter = buildFlAdapter("fl-formation", "https://efile.sunbiz.org/llc_file.html", llcForm, true);
export const flProfitCorpAdapter = buildFlAdapter("fl-profit-corporation", "https://efile.sunbiz.org/profit_file.html", corpForm, false);
export const flLimitedPartnershipAdapter = buildFlAdapter("fl-limited-partnership", "https://efile.sunbiz.org/lp_file.html", lpForm, false);

/** The FL formation adapter for a given floridaEntityType. */
export function flAdapterFor(entityType: "llc" | "profit_corporation" | "limited_partnership"): SiteAdapter {
  return entityType === "profit_corporation" ? flProfitCorpAdapter : entityType === "limited_partnership" ? flLimitedPartnershipAdapter : flFormationAdapter;
}
