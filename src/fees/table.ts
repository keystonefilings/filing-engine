import { readFileSync } from "node:fs";
import path from "node:path";
import { normalizeLabel, type PriceItem } from "../resolver/types.js";

export interface FeeLine { label: string; amountUsd: number }

type FeeTable = Record<string, Record<string, unknown>>;

let cached: FeeTable | null = null;
export function loadFeeTable(file = path.resolve(process.env.FEE_TABLE_PATH ?? "config/fees.json")): FeeTable {
  if (!cached) cached = JSON.parse(readFileSync(file, "utf8")) as FeeTable;
  return cached;
}
export function resetFeeTableCache(): void { cached = null; }

export class FeeUnknownError extends Error {}

export interface FeeOptions {
  paymentMethod?: string;
  certificateOfStanding?: boolean;
  certifiedCopy?: boolean;
  plainCopy?: boolean;
  entityType?: string;
  floridaEntityType?: string;
  nyEntityType?: string;
  /** NJ formation: an LLC (default) or a for-profit corporation (DP). */
  njEntityType?: string;
  /** NY business corporation share answers, from which its Tax on Shares is quoted. */
  stockShares?: number;
  stockParValueUsd?: number;
  /** NY copy request: how many documents are copied. */
  documentCount?: number;
}

/**
 * NY business corporation's Tax on Shares, quoted from the share answers by the rule in the fee
 * table (NY.formation.entityFees.business_corporation.taxOnShares): Tax Law s.180, 5 cents a share
 * without par value or 1/20 of 1% of total par value, at least $10 (decision 16). The DOS page
 * computes its own figure; the approval carries this quote and the payment page's fee check stops
 * the run when the page shows a different amount.
 */
export function nyTaxOnShares(shares: number, parUsd: number | undefined, table: FeeTable = loadFeeTable()): number {
  const rule = ((table.NY?.formation as Record<string, any> | undefined)?.entityFees?.business_corporation?.taxOnShares) as
    { parValueRate?: number; noParPerShareUsd?: number; minimumUsd?: number } | undefined;
  if (!rule || typeof rule.parValueRate !== "number" || typeof rule.noParPerShareUsd !== "number") {
    throw new FeeUnknownError("NY Tax on Shares has no rule in the fee table");
  }
  const raw = parUsd ? shares * parUsd * rule.parValueRate : shares * rule.noParPerShareUsd;
  const tax = Math.round(raw * 100) / 100;
  // The minimum applies to any shares at all, however small their par value.
  return raw > 0 ? Math.max(tax, rule.minimumUsd ?? 0) : 0;
}

/** Expected charges for a filing, or FeeUnknownError when the table has no entry yet. */
export function expectedFees(
  state: "NY" | "NJ" | "MO" | "FL",
  type: string,
  opts: FeeOptions = {},
  table: FeeTable = loadFeeTable(),
): FeeLine[] {
  const entry = table[state]?.[type] as Record<string, any> | null | undefined;
  if (!entry) throw new FeeUnknownError(`No fee table entry for ${state}/${type}; read it on the walk first`);
  const lines: FeeLine[] = [];
  // Florida formation is priced by entity type (LLC $125, profit corp $70, LP $1000).
  const flEntity = state === "FL" && type === "formation" && opts.floridaEntityType && opts.floridaEntityType !== "llc"
    ? (entry.entityFees as Record<string, any> | undefined)?.[opts.floridaEntityType]
    : undefined;
  if (flEntity) {
    lines.push({ label: `${flEntity._source ? "" : ""}Florida ${opts.floridaEntityType!.replace(/_/g, " ")} filing fee`, amountUsd: flEntity.statutory });
    const svc2 = opts.paymentMethod ? entry.serviceFee?.[opts.paymentMethod] : undefined;
    if (typeof svc2 === "number" && svc2 > 0) lines.push({ label: `Service fee (${opts.paymentMethod})`, amountUsd: svc2 });
    if (opts.certificateOfStanding && typeof flEntity.certificate_of_status === "number") lines.push({ label: "Certificate of Status", amountUsd: flEntity.certificate_of_status });
    if (opts.certifiedCopy && typeof flEntity.certified_copy === "number") lines.push({ label: "Certified Copy", amountUsd: flEntity.certified_copy });
    return lines;
  }
  // NY formation: an LLC's Articles use the entry's own fee; a business corporation's Certificate of
  // Incorporation is priced under entityFees. Both take the same additional services below.
  const nyEntity = state === "NY" && type === "formation" && opts.nyEntityType && opts.nyEntityType !== "llc"
    ? (entry.entityFees as Record<string, any> | undefined)?.[opts.nyEntityType]
    : undefined;
  if (state === "NY" && type === "formation" && opts.nyEntityType && opts.nyEntityType !== "llc" && !nyEntity) {
    throw new FeeUnknownError(`NY formation price for ${opts.nyEntityType} has not been verified yet`);
  }
  // NJ formation: a for-profit corporation's Certificate of Incorporation is priced under
  // entityFees; its formation add-ons have not been seen at the checkout, so they are not priced.
  const njEntity = state === "NJ" && type === "formation" && opts.njEntityType && opts.njEntityType !== "llc"
    ? (entry.entityFees as Record<string, any> | undefined)?.[opts.njEntityType]
    : undefined;
  if (state === "NJ" && type === "formation" && opts.njEntityType && opts.njEntityType !== "llc") {
    if (!njEntity) throw new FeeUnknownError(`NJ formation price for ${opts.njEntityType} has not been verified yet`);
    if (opts.certificateOfStanding || opts.certifiedCopy) {
      throw new FeeUnknownError(`NJ ${opts.njEntityType.replace(/_/g, " ")}: the price of a certificate of standing or certified copy at formation has not been seen`);
    }
  }
  if (nyEntity) {
    lines.push({ label: nyEntity.label, amountUsd: nyEntity.statutory });
    if (opts.nyEntityType === "business_corporation" && opts.stockShares) {
      const tax = nyTaxOnShares(opts.stockShares, opts.stockParValueUsd, table);
      if (tax > 0) lines.push({ label: "Tax on Shares (quoted from the share answers; the state's page computes it)", amountUsd: tax });
    }
  } else if (njEntity) lines.push({ label: njEntity.label, amountUsd: njEntity.statutory });
  else if (entry.statutory) lines.push({ label: entry.statutory.label, amountUsd: entry.statutory.amountUsd });
  if (entry.perDocument) {
    // Priced per document selected (NY copy requests: $5 per plain copy).
    const n = opts.documentCount;
    if (!n || n < 1) throw new FeeUnknownError(`${state}/${type} is priced per document; the request must list the documents`);
    lines.push({ label: `${entry.perDocument.label} (${n} x $${entry.perDocument.amountUsd})`, amountUsd: Math.round(n * entry.perDocument.amountUsd * 100) / 100 });
  }
  if (entry.byEntityType) {
    // Price depends on the entity's type (NJ standing certificate: LLC $50, corporation $25).
    if (!opts.entityType) throw new FeeUnknownError(`${state}/${type} is priced by entity type; the request must give it`);
    const byType = entry.byEntityType[opts.entityType];
    if (!byType) throw new FeeUnknownError(`${state}/${type} price for entity type ${opts.entityType} has not been verified yet`);
    lines.push({ label: byType.label, amountUsd: byType.amountUsd });
  }
  const method = opts.paymentMethod;
  const svc = method ? entry.serviceFee?.[method] : undefined;
  if (method && entry.serviceFee && (svc === null || svc === undefined)) {
    throw new FeeUnknownError(`Service fee for ${state}/${type} with ${method} not yet recorded`);
  }
  if (typeof svc === "number" && svc > 0) lines.push({ label: `Service fee (${method})`, amountUsd: svc });
  if (opts.certificateOfStanding && entry.certificate_of_standing) {
    const c = entry.certificate_of_standing;
    lines.push({ label: c.label, amountUsd: c.amountUsd });
    const s = method ? c.serviceFee?.[method] : undefined;
    if (typeof s === "number" && s > 0) lines.push({ label: `${c.label} service fee`, amountUsd: s });
  }
  if (opts.certifiedCopy && entry.certified_copy) {
    const c = entry.certified_copy;
    lines.push({ label: c.label, amountUsd: c.amountUsd });
    const s = method ? c.serviceFee?.[method] : undefined;
    if (typeof s === "number" && s > 0) lines.push({ label: `${c.label} service fee`, amountUsd: s });
  }
  if (opts.plainCopy && entry.plain_copy) lines.push({ label: entry.plain_copy.label, amountUsd: entry.plain_copy.amountUsd });
  return lines;
}

export function totalUsd(lines: FeeLine[]): number {
  return Math.round(lines.reduce((s, l) => s + l.amountUsd, 0) * 100) / 100;
}

export interface FeeCheck {
  /** True only when the amount that will be charged is verified against the approval and cap. */
  ok: boolean;
  reason?: string;
  expectedTotal: number;
  liveTotal?: number;
  /** How the charge was verified: a total line on the page, or every charge line reconciled. */
  verifiedBy?: "total" | "lines";
  /** Every approved line is listed (enough for a price-list screen, not for payment). */
  linesListed: boolean;
  missing: FeeLine[];
  unexpected: PriceItem[];
}

const cents = (usd: number) => Math.round(usd * 100);
/** A line labelled as a total ("Total", "Cart Total", NY's "TOTAL FEE" / "Total Fees"), after normalizeLabel. */
const TOTAL_LABEL = /(^|\s)((cart|grand|order|amount) )?total( fees?| due)?$/;

/**
 * Compares what the payment screen shows against the approved fee lines. Payment is allowed
 * only when the payable amount is verified: a total line equal to the approved total, or, with
 * no total shown, every charge on the page accounted for one-for-one by an approved line. A
 * charge the approval does not cover, with no total to reconcile it, fails. The verified
 * amount must be within the cap.
 */
export function checkLiveFees(expected: FeeLine[], live: PriceItem[], capUsd?: number): FeeCheck {
  const expectedTotal = totalUsd(expected);
  const missing = expected.filter((e) => !live.some((p) => cents(p.amountUsd) === cents(e.amountUsd)));
  // Only a line labelled as a total ("Total", "Cart Total", NY's "TOTAL FEE" / "Total Fees"); table
  // headers that merely contain the word (NJ cart: "Description Statutory Fee Portal Admin Fee Total ...") do not count.
  const totals = live.filter((p) => TOTAL_LABEL.test(normalizeLabel(p.label)));
  const totalLine = totals.length ? totals.reduce((a, b) => (b.amountUsd > a.amountUsd ? b : a)) : undefined;
  const liveTotal = totalLine?.amountUsd;
  // One-for-one: each approved line accounts for one charge on the page. A line repeating the
  // approved total, or the total line itself, is not a separate charge.
  const pool = expected.filter((e) => e.amountUsd > 0).map((e) => cents(e.amountUsd));
  const unexpected: PriceItem[] = [];
  for (const p of live) {
    if (p.amountUsd <= 0 || p === totalLine) continue;
    const i = pool.indexOf(cents(p.amountUsd));
    if (i >= 0) { pool.splice(i, 1); continue; }
    if (cents(p.amountUsd) === cents(expectedTotal)) continue;
    unexpected.push(p);
  }
  const result: FeeCheck = { ok: false, expectedTotal, liveTotal, linesListed: missing.length === 0, missing, unexpected };
  if (missing.length) {
    result.reason = `expected fee lines not shown: ${missing.map((m) => `${m.label} $${m.amountUsd}`).join(", ")}`;
    return result;
  }
  if (liveTotal !== undefined) {
    if (cents(liveTotal) !== cents(expectedTotal)) {
      result.reason = `live total $${liveTotal} differs from approved total $${expectedTotal}`;
      return result;
    }
    result.verifiedBy = "total";
  } else if (unexpected.length) {
    result.reason = `no payable total shown, and charges not in the approval: ${unexpected.map((u) => `${u.label} $${u.amountUsd}`).join(", ")}`;
    return result;
  } else {
    result.verifiedBy = "lines";
  }
  const payable = liveTotal ?? expectedTotal;
  if (capUsd !== undefined && cents(payable) > cents(capUsd)) {
    result.verifiedBy = undefined;
    result.reason = `payable $${payable} exceeds approved cap $${capUsd}`;
    return result;
  }
  result.ok = true;
  return result;
}

/**
 * feeDisplay "total": a screen that shows one payable amount for the whole filing, not its lines.
 * Florida shows it twice: Sunbiz's Payment Page ("The charge amount for your Corporate filing is:
 * $125.00") and the NIC checkout ("Total $125.00"). Verified when the amount labelled as the total
 * (or, with no total line, the only amount on the screen) equals the approved total, nothing on the
 * screen is larger than it, and it is within the cap.
 */
export function checkPayableTotal(expected: FeeLine[], live: PriceItem[], capUsd?: number): FeeCheck {
  const expectedTotal = totalUsd(expected);
  const result: FeeCheck = { ok: false, expectedTotal, linesListed: false, missing: [], unexpected: [] };
  const shown = live.filter((p) => p.amountUsd > 0);
  const totals = shown.filter((p) => TOTAL_LABEL.test(normalizeLabel(p.label)));
  if (totals.length) {
    const differs = totals.find((t) => cents(t.amountUsd) !== cents(expectedTotal));
    if (differs) {
      result.liveTotal = differs.amountUsd;
      result.reason = `live total $${differs.amountUsd} differs from approved total $${expectedTotal}`;
      return result;
    }
  } else {
    const amounts = [...new Set(shown.map((p) => cents(p.amountUsd)))];
    if (amounts.length !== 1) {
      result.reason = amounts.length ? `no total line, and ${amounts.length} different amounts shown` : "no payable amount shown";
      return result;
    }
    if (amounts[0] !== cents(expectedTotal)) {
      result.liveTotal = amounts[0]! / 100;
      result.reason = `the charge shown $${result.liveTotal} differs from approved total $${expectedTotal}`;
      return result;
    }
  }
  result.liveTotal = expectedTotal;
  const over = shown.filter((p) => cents(p.amountUsd) > cents(expectedTotal));
  if (over.length) {
    result.unexpected = over;
    result.reason = `amounts above the approved total shown: ${over.map((u) => `${u.label} $${u.amountUsd}`).join(", ")}`;
    return result;
  }
  if (capUsd !== undefined && cents(expectedTotal) > cents(capUsd)) {
    result.reason = `payable $${expectedTotal} exceeds approved cap $${capUsd}`;
    return result;
  }
  result.verifiedBy = "total";
  result.ok = true;
  return result;
}
