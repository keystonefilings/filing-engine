import type { ScreenIntents } from "../../resolver/types.js";

/**
 * Florida Division of Corporations (Sunbiz), domestic LLC Articles of Organization
 * (efile.sunbiz.org/llc_file.html). Walked to the payment page on 2026-11-19 (test entry,
 * nothing filed), then filed and paid end to end on 2026-11-30 (a real LLC, recorded:
 * docs/walks/florida-2026-11-30.md). No login is needed to file; payment is a credit card at
 * the state's NIC checkout or a prepaid Sunbiz E-file account at the Payment Page.
 *
 * Flow: disclaimer (llc_file.html) -> one long form (coretype.exe) -> review (coredisp.exe;
 * its Continue raises a browser alert, OK) -> pre-payment summary with tracking number
 * (corefile.exe) -> Payment Page (corenrtn.exe) -> "Credit Card Payment" -> NIC checkout
 * (securecheckout-fl.cdc.nicusa.com/Checkout/Payment): Customer Info, an Address Verification
 * pop-up, Payment Information, Submit Payment -> receipt (/Checkout/Receipt).
 * Field labels are the exact wording captured from the live form.
 */
export const FL_SCREENS = {
  disclaimer: {
    screenKey: "fl.disclaimer",
    title: "Disclaimer",
    intents: [
      { key: "disclaimer", labels: ["I have read and accept the terms of this disclaimer"], kinds: ["checkbox"], required: true },
    ],
    knownUnused: ["Tracking Number:", "PIN:", "Update Filing"],
  },
  form: {
    screenKey: "fl.form",
    title: "Articles of Organization",
    intents: [
      // Effective date (optional)
      { key: "effDateMonth", labels: ["(MM"], kinds: ["text"], required: false, note: "effective date month, optional" },
      { key: "effDateDay", labels: ["/DD"], kinds: ["text"], required: false },
      { key: "effDateYear", labels: ["/YYYY)"], kinds: ["text"], required: false },
      // Optional certificates (+$5 / +$30)
      { key: "certificateOfStatus", labels: ["Certificate of Status"], kinds: ["checkbox"], required: false, note: "+$5" },
      { key: "certifiedCopy", labels: ["Certified Copy"], kinds: ["checkbox"], required: false, note: "+$30" },
      // Name
      { key: "name", labels: ["Limited Liability Company Name"], kinds: ["text"], required: true, note: "must contain an LLC indicator" },
      // Principal address
      { key: "princStreet1", labels: ["Address"], kinds: ["text"], required: true },
      { key: "princStreet2", labels: ["Suite, Apt. #, etc."], kinds: ["text"], required: false },
      { key: "princCity", labels: ["City,"], kinds: ["text"], required: true },
      { key: "princState", labels: ["State"], kinds: ["text"], required: true },
      { key: "princZip", labels: ["Zip Code"], kinds: ["text"], required: true },
      { key: "princCountry", labels: ["Country"], kinds: ["text"], required: true },
      // Mailing
      { key: "mailSame", labels: ["Mailing address same as principal address"], kinds: ["checkbox"], required: false },
      { key: "mailStreet1", labels: ["Address"], kinds: ["text"], required: false, note: "C: when mailing differs" },
      { key: "mailCity", labels: ["City,"], kinds: ["text"], required: false },
      { key: "mailState", labels: ["State"], kinds: ["text"], required: false },
      { key: "mailZip", labels: ["Zip Code"], kinds: ["text"], required: false },
      { key: "mailCountry", labels: ["Country"], kinds: ["text"], required: false },
      // Registered agent (Florida address; person name OR business name)
      { key: "raLastName", labels: ["Last Name"], kinds: ["text"], required: false, note: "C: individual agent" },
      { key: "raFirstName", labels: ["First Name"], kinds: ["text"], required: false },
      { key: "raInitial", labels: ["Initial"], kinds: ["text"], required: false },
      { key: "raSuffix", labels: ["Title (Sr., Jr., etc.)"], kinds: ["text"], required: false },
      { key: "raBusinessName", labels: ["Business to serve as RA"], kinds: ["text"], required: false, note: "C: entity agent, instead of a person" },
      { key: "raStreet1", labels: ["Address"], kinds: ["text"], required: true, note: "Florida street address" },
      { key: "raStreet2", labels: ["Suite, Apt. #, etc."], kinds: ["text"], required: false },
      { key: "raCity", labels: ["City,"], kinds: ["text"], required: true },
      { key: "raZip", labels: ["Zip Code"], kinds: ["text"], required: true, note: "state is implicitly FL" },
      { key: "raSignature", labels: ["Registered Agent Signature"], kinds: ["text"], required: true },
      // Purpose (optional, 240 chars)
      { key: "purpose", labels: ["(Maximum of 240 characters.)"], kinds: ["textarea"], required: false },
      // Correspondence
      { key: "correspondenceName", labels: ["Name"], kinds: ["text"], required: true },
      { key: "correspondenceEmail", labels: ["E-mail Address"], kinds: ["text", "email"], required: true },
      { key: "correspondenceEmailConfirm", labels: ["Re-enter E-mail Address"], kinds: ["text", "email"], required: true },
      // Signature of a member / authorized representative
      { key: "signature", labels: ["Electronic Signature"], kinds: ["text"], required: true },
    ],
    // Authorized persons (off1..off6) are optional and added per person via the FL_AUTHORIZED_PERSON intents.
    knownUnused: ["Continue", "reset", "(Maximum of 240 characters.)"],
  },
  review: {
    screenKey: "fl.review",
    title: "Filing Information (review)",
    intents: [],
    knownUnused: ["Continue"],
  },
  summary: {
    screenKey: "fl.summary",
    title: "Online Filing Information (pre-payment)",
    intents: [],
    knownUnused: ["Continue"],
    // "The charge for your filing is: $ 125.00" follows the add-ons the filing ordered.
    dynamicPrices: ["charge"],
  },
  payment: {
    screenKey: "fl.payment",
    title: "Payment Page",
    intents: [
      { key: "accountNumber", labels: ["Sunbiz E-file account number"], kinds: ["text"], required: false, note: "C: when paying by the prepaid account" },
      { key: "accountPassword", labels: ["Password"], kinds: ["password"], required: false, note: "C: prepaid account" },
      { key: "accountEmail", labels: ["E-mail Address"], kinds: ["text", "email"], required: false },
    ],
    knownUnused: ["Credit Card Payment", "Sunbiz E-file Account Payment"],
    // "The charge amount for your Corporate filing is: $125.00" (the same words for an LLC).
    dynamicPrices: ["charge"],
  },
} satisfies Record<string, ScreenIntents>;

/**
 * The state's card checkout: "Florida Department of State E-Payment Processing Services", run by NIC
 * (Tyler) at securecheckout-fl.cdc.nicusa.com/Checkout/Payment?token=..., reached from Sunbiz's
 * Payment Page by "Credit Card Payment". Walked with a real, paid LLC filing on 2026-11-30. One page in
 * four steps (1 Payment Type, 2 Customer Info, 3 Payment Information, 4 Submit Payment); Payment Type
 * comes chosen (Credit/Debit Card). The Transaction Detail table above them shows the tracking number
 * with "NEW" (SKU), "New Limited Liability Company", the amount and a Total, so those lines differ per
 * filing and are left out of the drift snapshot; the fee check still reads them.
 */
const CHECKOUT_PRICES = ["\\bnew\\b", "total"];
export const FL_CHECKOUT = {
  customer: {
    screenKey: "fl.checkout.customer",
    title: "Customer Information (state card checkout)",
    intents: [
      { key: "country", labels: ["Country"], kinds: ["select"], required: true, note: "United States is preselected" },
      { key: "firstName", labels: ["First Name"], kinds: ["text"], required: true },
      { key: "lastName", labels: ["Last Name"], kinds: ["text"], required: true },
      { key: "street1", labels: ["Address"], kinds: ["text"], required: true },
      { key: "street2", labels: ["Address 2"], kinds: ["text"], required: false },
      { key: "city", labels: ["City"], kinds: ["text"], required: true },
      { key: "state", labels: ["State"], kinds: ["select"], required: true, note: "options read \"NY - New York\"" },
      { key: "zip", labels: ["ZIP/Postal Code"], kinds: ["text"], required: true },
      { key: "phone", labels: ["Phone Number"], kinds: ["text", "tel"], required: true },
      { key: "email", labels: ["Email"], kinds: ["text", "email"], required: true, note: "the payment receipt is emailed here" },
    ],
    knownUnused: ["Next", "Cancel"],
    dynamicPrices: CHECKOUT_PRICES,
  },
  card: {
    screenKey: "fl.checkout.card",
    title: "Payment Information (state card checkout)",
    intents: [
      { key: "cardNumber", labels: ["Credit Card Number"], kinds: ["text", "tel"], required: true, note: "Visa, Mastercard, Discover, Amex; the type is detected" },
      { key: "expMonth", labels: ["Expiration Month"], kinds: ["select"], required: true, note: "options read \"09 - September\"" },
      { key: "expYear", labels: ["Expiration Year"], kinds: ["select"], required: true, note: "options read \"2031\"" },
      { key: "securityCode", labels: ["Security Code"], kinds: ["text", "tel", "password"], required: true },
      { key: "nameOnCard", labels: ["Name on Credit Card"], kinds: ["text"], required: true },
      { key: "sameAddress", labels: ["Payment Address is the same as Customer Information"], kinds: ["checkbox"], required: true, note: "ticked by default; the billing address is the customer's" },
    ],
    knownUnused: ["Next", "Cancel", "Edit"],
    dynamicPrices: CHECKOUT_PRICES,
  },
} satisfies Record<string, ScreenIntents>;

/** One authorized person (off<N>) on the FL form. Title codes: MGR, AMBR, AP, AR. Optional. */
export const FL_AUTHORIZED_PERSON = [
  { key: "apTitle", labels: ["Title"], kinds: ["text" as const], required: true, note: "MGR / AMBR / AP / AR" },
  { key: "apLastName", labels: ["Last Name"], kinds: ["text" as const], required: false },
  { key: "apFirstName", labels: ["First Name"], kinds: ["text" as const], required: false },
  { key: "apEntityName", labels: ["Entity Name to serve as MGR"], kinds: ["text" as const], required: false },
  { key: "apStreet1", labels: ["Street Address"], kinds: ["text" as const], required: false },
  { key: "apCity", labels: ["City,"], kinds: ["text" as const], required: false },
  { key: "apState", labels: ["State"], kinds: ["text" as const], required: false },
  { key: "apZip", labels: ["Zip Code"], kinds: ["text" as const], required: false },
];

/** FL online formation entity types and their start URLs + fee keys (fees in config/fees.json FL). */
export const FL_ENTITY_TYPES = {
  llc: { url: "https://efile.sunbiz.org/llc_file.html", feeKey: "statutory", label: "Articles of Organization (LLC)" },
  profit_corp: { url: "https://efile.sunbiz.org/profit_file.html", feeKey: "profit_corp", label: "Articles of Incorporation (Profit Corporation)" },
  limited_partnership: { url: "https://efile.sunbiz.org/lp_file.html", feeKey: "limited_partnership", label: "Certificate of Limited Partnership" },
} as const;

/**
 * FL Profit Corporation — Articles of Incorporation (efile.sunbiz.org/profit_file.html),
 * walked to payment 2026-11-19. Shares the disclaimer/review/summary/payment screens with
 * the LLC; only the form differs (corporate name, stock shares, incorporator, officers).
 */
export const FL_CORP_FORM = {
  screenKey: "fl.corp.form",
  title: "Articles of Incorporation (Profit Corporation)",
  intents: [
    { key: "corporateName", labels: ["Corporate Name"], kinds: ["text" as const], required: true, note: "must contain Inc/Corp/etc." },
    { key: "stockShares", labels: ["Corporate Stock Shares"], kinds: ["text" as const], required: true },
    { key: "princStreet1", labels: ["Address"], kinds: ["text" as const], required: true },
    { key: "princCity", labels: ["City,"], kinds: ["text" as const], required: true },
    { key: "raSignature", labels: ["Registered Agent Signature"], kinds: ["text" as const], required: true },
    { key: "incorporatorName", labels: ["Name"], kinds: ["text" as const], required: true },
    { key: "incorporatorSignature", labels: ["Electronic Signature of Incorporator"], kinds: ["text" as const], required: true },
    { key: "purposeFlag", labels: ["Corporate purpose is", "Any and all lawful"], kinds: ["checkbox" as const], required: false },
    { key: "correspondenceEmail", labels: ["E-mail Address"], kinds: ["text" as const, "email" as const], required: true },
  ],
  knownUnused: ["Continue", "reset", "(Maximum of 240 characters.)", "Certificate of Status", "Certified Copy"],
} satisfies ScreenIntents;

/**
 * FL Limited Partnership — Certificate (efile.sunbiz.org/lp_file.html), walked to payment
 * 2026-11-19. General partners each sign; an optional LLLP election.
 */
export const FL_LP_FORM = {
  screenKey: "fl.lp.form",
  title: "Certificate of Limited Partnership",
  intents: [
    { key: "partnershipName", labels: ["Limited Partnership Name"], kinds: ["text" as const], required: true },
    { key: "lllpFlag", labels: ["check box if limited partnership", "limited liability limited partnership"], kinds: ["checkbox" as const], required: false },
    { key: "princStreet1", labels: ["Address"], kinds: ["text" as const], required: true },
    { key: "princCity", labels: ["City,"], kinds: ["text" as const], required: true },
    { key: "raSignature", labels: ["Registered Agent Signature"], kinds: ["text" as const], required: true },
    { key: "correspondenceEmail", labels: ["E-mail Address"], kinds: ["text" as const, "email" as const], required: true },
  ],
  knownUnused: ["Continue", "reset", "Certificate of Status", "Certified Copy"],
} satisfies ScreenIntents;
