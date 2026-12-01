import type { ScreenIntents } from "../../resolver/types.js";
import { NY_REPLENISH } from "../ny-dos/common.js";

/**
 * NY DOS Division of Corporations On-Line Filing System, signed in as the service company
 * (filings.dos.ny.gov/ords/r/corpanc/), built to the portal map of 2026-11-24
 * (docs/portal-maps/ny-dos-corporations.md, written from Keystone's screen recording up to each
 * flow's final button), the walk of 2026-11-18 (docs/walks/ny-irs-2026-11-18.md), and the recording
 * of a real LLC filed on 2026-12-01 (docs/walks/ny-dos-2026-12-01.md), which supplied the live labels
 * below; the older spellings stay as fallbacks.
 *
 * A run: service-company home (Screen A, ecorp) -> Replenish DD Account (Screen M, the prepay
 * deposit) -> Home -> filing selection (B, efiling) -> Proposed Entity Name (C) -> the one long form
 * (D1 business corporation, D2 LLC) -> Preview (E) -> Payment Information (F, File Document = FINAL)
 * -> Confirmation (DOS ID, entity name, file number).
 *
 * The long forms repeat labels per section ("Address", "City", "State", "Postal Code" under
 * Service of Process, Registered Agent, Organizer/Incorporator and Filer; "Check if Applicable:"
 * with a box reading "Include following statement (not required by statute)", and "Select One",
 * under each optional clause), so those intents name their section. Each address's second line has
 * no label of its own (the Filer's shows a lone "*"); the adapter fills it as the box after "Address".
 */
const SOP = "Service of Process";

/** Service of process, the same block on both forms. Manual fields show after "enter" is picked. */
const serviceOfProcess = [
  { key: "sopMode", labels: ["Select One", "Service of Process"], kinds: ["radio" as const], required: true, section: SOP, note: "enter the SOP information (preselected), or select a service company" },
  { key: "sopName", labels: ["Service of Process Name", "SOP Name", "Name"], kinds: ["text" as const], required: false, section: SOP, note: "C: enter mode; the entity button fills THE LLC / THE CORPORATION" },
  { key: "sopAddress1", labels: ["Address"], kinds: ["text" as const], required: false, section: SOP },
  { key: "sopAddress2", labels: ["Address 2", "Address Line 2"], kinds: ["text" as const], required: false, section: SOP, note: "no label on the live page: the box under Address" },
  { key: "sopCity", labels: ["City"], kinds: ["text" as const], required: false, section: SOP },
  { key: "sopState", labels: ["State"], kinds: ["select" as const, "text" as const], required: false, section: SOP, note: "NY by default" },
  { key: "sopZip", labels: ["Postal Code", "Zip"], kinds: ["text" as const], required: false, section: SOP },
  { key: "sopServiceCompany", labels: ["Select Service Company", "Service Company"], kinds: ["select" as const], required: false, section: SOP, note: "C: a pick autofills; DOS then gives that company the filer's contact details" },
  { key: "sopEmailClause", labels: ["Include following statement", "E-mail statement", "email statement", "electronic"], kinds: ["checkbox" as const], required: false, section: SOP },
  { key: "sopEmail", labels: ["E-mail", "Email"], kinds: ["email" as const, "text" as const], required: false, section: SOP, note: "C: greyed out until the e-mail statement is ticked" },
  { key: "sopEmailConfirm", labels: ["Confirm E-mail", "Confirm Email"], kinds: ["email" as const, "text" as const], required: false, section: SOP },
];
const filer = [
  { key: "filerName", labels: ["Filer Name"], kinds: ["text" as const], required: true, section: "Filer" },
  { key: "filerAddress1", labels: ["Address"], kinds: ["text" as const], required: true, section: "Filer" },
  { key: "filerAddress2", labels: ["Address 2", "Address Line 2"], kinds: ["text" as const], required: false, section: "Filer", note: "the box under Address; the live page marks it with a lone \"*\" (whether DOS enforces it is not known)" },
  { key: "filerCity", labels: ["City"], kinds: ["text" as const], required: true, section: "Filer" },
  { key: "filerState", labels: ["State"], kinds: ["select" as const, "text" as const], required: true, section: "Filer" },
  { key: "filerZip", labels: ["Postal Code", "Zip"], kinds: ["text" as const], required: true, section: "Filer" },
];
/** The optional clauses' box ("Check if Applicable:" is the row's label). */
const CLAUSE = "Include following statement";
/** Payment Information's fee rows that follow the order, and the balance (part 3 of the Dec 1 recording). */
const NY_PAYMENT_DYNAMIC_PRICES = ["^plain copy fee", "^certified copy fee", "^certificate of existence fee", "^total fee", "balance"];
/** Address autofill buttons on the forms: read, never needed (the engine types each address). */
const FORM_BUTTONS = ["Service Company Address", "SOP Address", "Organizer Address", "Incorporator Address", "Go Back", "Cancel", "Save for Later", "The LLC", "The Corporation"];

export const NY_SCREENS = {
  /** Screen M: fund the draw-down account with exactly this filing's approved total (shared by every NY DOS flow). */
  replenish: NY_REPLENISH,
  /** Screen A: service-company home; the formation entry is a link. */
  home: { screenKey: "ny.home", title: "On-Line Filings for Service Company Filers", intents: [] },
  /** Screen B: which formation document; links. */
  selection: { screenKey: "ny.filing_selection", title: "Formation: filing selection", intents: [] },
  /** Screen C. */
  entityName: {
    screenKey: "ny.entity_name",
    title: "Proposed Entity Name",
    intents: [
      { key: "entityName", labels: ["Name", "Proposed Entity Name", "Entity Name"], kinds: ["text"], required: true, note: "the full name with its type indicator (LLC, or Inc./Corp. for a corporation)" },
    ],
    knownUnused: ["Reset"],
  },
  /** Screen D2: Articles of Organization, Domestic LLC (one long page). */
  filing: {
    screenKey: "ny.filing",
    title: "Articles of Organization",
    intents: [
      { key: "openingStatement", labels: ["Include following statement", "THE UNDERSIGNED, being a natural person"], kinds: ["checkbox"], required: false, section: "Opening Statement", note: "natural-person organizer only" },
      { key: "llcName", labels: ["Name"], kinds: ["text"], required: true, section: "Limited Liability Company Name", note: "empty and editable on the live page (Dec 1): the approved name is typed; a name DOS carries over is compared instead" },
      { key: "englishTranslation", labels: ["English Translation"], kinds: ["text"], required: false, section: "Limited Liability Company Name" },
      { key: "purposes", labels: [CLAUSE, "Check if applicable", "Purposes"], kinds: ["checkbox"], required: false, section: "Purposes" },
      { key: "county", labels: ["County"], kinds: ["select"], required: true, section: "County", note: "independent of every address record" },
      ...serviceOfProcess,
      { key: "registeredAgentClause", labels: [CLAUSE, "Check if applicable"], kinds: ["checkbox"], required: false, section: "Registered Agent" },
      { key: "managementClause", labels: [CLAUSE, "Check if applicable", "Management Structure"], kinds: ["checkbox"], required: false, section: "Management Structure" },
      { key: "managementStructure", labels: ["Select One"], kinds: ["radio"], required: false, section: "Management Structure", note: "C: one/more members (preselected), class of members, one/more managers, class of managers; greyed out until the clause is ticked" },
      { key: "effectiveDateClause", labels: [CLAUSE, "Check if applicable"], kinds: ["checkbox"], required: false, section: "Effective Date" },
      { key: "effectiveDateMode", labels: ["Select One"], kinds: ["radio"], required: false, section: "Effective Date", note: "C: \"upon filing of these Articles...\" (preselected) / \"on\" a date" },
      { key: "effectiveDate", labels: ["Effective Date"], kinds: ["date", "text"], required: false, section: "Effective Date", note: "C: on-a-date branch; no label on the live page, a date box with a calendar beside \"on\"" },
      { key: "dissolutionClause", labels: [CLAUSE, "Check if applicable"], kinds: ["checkbox"], required: false, section: "Dissolution Date" },
      { key: "liabilityStatement", labels: [CLAUSE, "Check if applicable"], kinds: ["checkbox"], required: false, section: "Liability Statement" },
      { key: "organizerName", labels: ["Organizer Name"], kinds: ["text"], required: true, section: "Organizer" },
      { key: "organizerAddress1", labels: ["Address"], kinds: ["text"], required: true, section: "Organizer", note: "not marked required on the live page; the engine always types it" },
      { key: "organizerAddress2", labels: ["Address 2", "Address Line 2"], kinds: ["text"], required: false, section: "Organizer", note: "the box under Address" },
      { key: "organizerCity", labels: ["City"], kinds: ["text"], required: true, section: "Organizer" },
      { key: "organizerState", labels: ["State"], kinds: ["select", "text"], required: true, section: "Organizer" },
      { key: "organizerZip", labels: ["Postal Code", "Zip"], kinds: ["text"], required: true, section: "Organizer" },
      { key: "signature", labels: ["Signature"], kinds: ["text"], required: true, section: "Signature", note: "STOP: typed signature; the organizer's name, under the client's approval of this filing" },
      ...filer,
    ],
    knownUnused: FORM_BUTTONS,
  },
  /** Screen D1: Certificate of Incorporation, Domestic Business Corporation (BCL s.402). */
  bclFiling: {
    screenKey: "ny.bcl_filing",
    title: "Certificate of Incorporation",
    intents: [
      { key: "openingStatement", labels: ["Include following statement", "I, the undersigned, a natural person"], kinds: ["checkbox"], required: false, section: "Opening Statement" },
      { key: "corpName", labels: ["Name"], kinds: ["text"], required: true, section: "Corporation Name", note: "read-only and prefilled from Screen C on the Nov 24 map; typed when empty, as the LLC's is (not seen since)" },
      { key: "englishTranslation", labels: ["English Translation"], kinds: ["text"], required: false, section: "Corporation Name" },
      { key: "county", labels: ["County"], kinds: ["select"], required: true, section: "County" },
      { key: "shareCount", labels: ["Number of Shares"], kinds: ["text", "number"], required: true, section: "Shares" },
      { key: "shareValue", labels: ["Share Value"], kinds: ["select"], required: true, section: "Shares", note: "No Par Value (preselected) or Par Value" },
      { key: "parValue", labels: ["Par Value Amount", "Par Value per Share", "Par Value", "Par Amount"], kinds: ["text", "number"], required: false, section: "Shares", note: "C: shows when Share Value is Par Value (walk 2026-11-18); its exact label, format and cap were not captured" },
      ...serviceOfProcess,
      { key: "registeredAgentClause", labels: [CLAUSE, "Check if applicable"], kinds: ["checkbox"], required: false, section: "Registered Agent" },
      { key: "effectiveDateClause", labels: [CLAUSE, "Check if applicable"], kinds: ["checkbox"], required: false, section: "Effective Date" },
      { key: "effectiveDateMode", labels: ["Select One"], kinds: ["radio"], required: false, section: "Effective Date" },
      { key: "effectiveDate", labels: ["Effective Date"], kinds: ["date", "text"], required: false, section: "Effective Date" },
      { key: "durationClause", labels: [CLAUSE, "Check if applicable"], kinds: ["checkbox"], required: false, section: "Duration Date" },
      { key: "liabilityStatement", labels: [CLAUSE, "Check if applicable"], kinds: ["checkbox"], required: false, section: "Liability Statement", note: "BCL 719 director-liability text" },
      { key: "preemptiveRights", labels: [CLAUSE, "Check if applicable"], kinds: ["checkbox"], required: false, section: "Preemptive Rights" },
      { key: "incFirstName", labels: ["First Name"], kinds: ["text"], required: true, section: "Incorporator" },
      { key: "incMiddle", labels: ["Middle Initial"], kinds: ["text"], required: false, section: "Incorporator" },
      { key: "incLastName", labels: ["Last Name"], kinds: ["text"], required: true, section: "Incorporator" },
      { key: "incAddress1", labels: ["Address"], kinds: ["text"], required: true, section: "Incorporator" },
      { key: "incAddress2", labels: ["Address 2", "Address Line 2"], kinds: ["text"], required: false, section: "Incorporator" },
      { key: "incCity", labels: ["City"], kinds: ["text"], required: true, section: "Incorporator" },
      { key: "incState", labels: ["State"], kinds: ["select", "text"], required: true, section: "Incorporator" },
      { key: "incZip", labels: ["Postal Code", "Zip"], kinds: ["text"], required: true, section: "Incorporator" },
      { key: "signature", labels: ["Signature of Incorporator", "Signature"], kinds: ["text"], required: true, section: "Signature", note: "STOP: must equal the incorporator's name exactly" },
      ...filer,
    ],
    knownUnused: FORM_BUTTONS,
  },
  /** Screen E: "... - Preview", the rendered document (FIRST: the name ..., SECOND: the county ...); Continue. */
  review: { screenKey: "ny.review", title: "Preview", intents: [], knownUnused: ["Print Preview", "Go Back"] },
  /** Screen F: Payment Information; File Document is the FINAL button. */
  payment: {
    screenKey: "ny.payment",
    title: "Payment Information",
    intents: [
      { key: "customerReference", labels: ["Customer Reference Number"], kinds: ["text"], required: false },
      { key: "fein", labels: ["FEIN", "Federal Employee Identification Number of Entity Being Formed"], kinds: ["text"], required: false, note: "of the entity being formed, when one exists" },
      { key: "plainCopy", labels: ["Plain Copy"], kinds: ["checkbox"], required: false },
      { key: "certifiedCopy", labels: ["Certified Copy"], kinds: ["checkbox"], required: false },
      { key: "certificateOfExistence", labels: ["Certificate of Existence"], kinds: ["checkbox"], required: false },
      { key: "ccEmail", labels: ["Cc E-mail Address", "Cc Email Address"], kinds: ["email", "text"], required: false },
      { key: "paymentMethod", labels: ["Select One", "Payment"], kinds: ["radio"], required: true, section: "Payment", note: "Credit Card or Drawdown Account (preselected on the live page)" },
      // No label of its own on the live page: the adapter falls back to the one select in the Payment
      // section listing "<NAME> - F<nn>" accounts (ny-dos/common.ts findDrawdownSelect).
      { key: "drawdownAccount", labels: ["Drawdown Account", "Drawdown"], kinds: ["select"], required: false, section: "Payment", note: "C: shows with Drawdown Account; Account Balance stays blank until one is picked" },
      { key: "paymentAuthorization", labels: ["By checking this box I authorize", "Payment Authorization"], kinds: ["checkbox"], required: true, note: "STOP: ticked only inside the submit guard, on a live run" },
    ],
    knownUnused: ["Distribution E-mail Address", "Go Back"],
    // Every fee row is always shown ($0.00 when not ordered); the add-on rows and the total follow
    // what this filing ordered, and the balance shows once an account is picked. The filing fee and
    // the add-ons' own prices stay in the drift snapshot; the fee check still reads every line.
    dynamicPrices: NY_PAYMENT_DYNAMIC_PRICES,
  },
} satisfies Record<string, ScreenIntents>;

/**
 * The business corporation's Payment Information: the same fields, its own fee lines ($125 plus
 * the tax on shares the page computes), so its own approved snapshot. The Tax on Shares and the
 * total follow each filing's share answers, so they are left out of the drift snapshot; the fee
 * check compares them with the approval's quote, and a tax the page computes differently stops
 * the run before File Document.
 */
export const NY_BCL_PAYMENT: ScreenIntents = {
  ...NY_SCREENS.payment, screenKey: "ny.bcl_payment", title: "Payment Information (business corporation)",
  dynamicPrices: [...NY_PAYMENT_DYNAMIC_PRICES, "^tax on shares"],
};

/**
 * NY E-Submission upload envelope ("Filing Information"), verified on the Initial
 * Organization domestic LLC Articles upload. The engine generates the completed PDF and
 * fills this envelope, then uploads it; checkout after the upload is still V.
 */
export const NY_ESUBMISSION_SCREENS = {
  route: {
    screenKey: "ny.esub.route",
    title: "E-Submission route",
    intents: [
      { key: "businessCategory", labels: ["Business Category", "Category"], kinds: ["select"], required: true, note: "DOMESTIC or FOREIGN" },
      { key: "entityType", labels: ["Entity Type", "Type"], kinds: ["select"], required: true },
      { key: "filingType", labels: ["Filing Type", "Filing Type & Section of Law"], kinds: ["select"], required: true },
    ],
  },
  proposedName: {
    screenKey: "ny.esub.name",
    title: "Proposed Entity Name",
    intents: [{ key: "proposedName", labels: ["Proposed Entity Name", "Entity Name"], kinds: ["text"], required: true, note: "domestic LLC Articles asks for the name before Filing Information" }],
  },
  filingInformation: {
    screenKey: "ny.esub.filing_information",
    title: "Filing Information",
    intents: [
      { key: "submitterName", labels: ["Submitter Name", "Submitter"], kinds: ["text"], required: true, note: "R/D from the service-company profile" },
      { key: "submitterAddress1", labels: ["Address Line 1", "Address"], kinds: ["text"], required: true, note: "R/D profile" },
      { key: "submitterCity", labels: ["City"], kinds: ["text"], required: true },
      { key: "submitterState", labels: ["State"], kinds: ["select", "text"], required: true },
      { key: "submitterZip", labels: ["Postal", "Zip", "Zip Code"], kinds: ["text"], required: true },
      { key: "submitterAddress2", labels: ["Address Line 2"], kinds: ["text"], required: false },
      { key: "email", labels: ["Email Address", "Email"], kinds: ["email", "text"], required: true, note: "prefilled, editable" },
      { key: "ccEmail", labels: ["CC Email Address", "CC Email"], kinds: ["email", "text"], required: false },
      { key: "customerReference", labels: ["Customer Reference Number", "Reference"], kinds: ["text"], required: false, note: "optional unless the account requires it" },
      { key: "uploadDocument", labels: ["Upload Document", "Upload"], kinds: ["file"], required: true, note: "the completed, signed PDF for this filing type" },
      { key: "levelOfService", labels: ["Level Of Service", "Level of Service"], kinds: ["select", "radio"], required: true, note: "Routine $0 / 24 Hour $25 / Same Day $75 / 2 Hour $150" },
      { key: "plainCopy", labels: ["Plain Copy"], kinds: ["checkbox"], required: false, note: "+$5" },
      { key: "certifiedCopy", labels: ["Certified Copy"], kinds: ["checkbox"], required: false, note: "+$10" },
      { key: "statusCertificate", labels: ["Certificate of Status", "Status Short-Form", "Short-Form"], kinds: ["checkbox"], required: false, note: "+$25" },
    ],
  },
} satisfies Record<string, ScreenIntents>;

/** NY expedite tiers on the E-Submission screen (Level Of Service), USD. */
export const NY_EXPEDITE = { routine: 0, "24_hour": 25, same_day: 75, "2_hour": 150 } as const;
