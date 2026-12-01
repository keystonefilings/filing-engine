export type FieldKind =
  | "text" | "email" | "tel" | "number" | "date" | "password" | "textarea"
  | "select" | "radio" | "checkbox" | "file" | "button" | "hidden" | "other";

export interface FieldOption { value: string; label: string; ref?: string }

/** One live field as read from the page in this run. `ref` is only valid for this page load. */
export interface FieldDescriptor {
  ref: string;
  label: string;
  labelSource: string;
  kind: FieldKind;
  name?: string;
  required: boolean;
  requiredSource?: string;
  options?: FieldOption[];
  disabled: boolean;
  visible: boolean;
  /** The nearest heading before the field on the page (its section). */
  section?: string;
  checked?: boolean;
  value?: string;
}

export interface PriceItem { label: string; amountUsd: number }

export interface PageInventory {
  url: string;
  title: string;
  headings: string[];
  fields: FieldDescriptor[];
  prices: PriceItem[];
}

/** What drift is measured against: structure only, nothing that is per-run or cosmetic. */
export interface SnapshotField {
  label: string;
  kind: FieldKind;
  required: boolean;
  options?: string[];
}

export interface PageSnapshot {
  site: string;
  screenKey: string;
  fields: SnapshotField[];
  prices: PriceItem[];
  takenAt: string;
  fingerprint: string;
}

/** Adapter-declared meaning of a field on a screen. Labels are the wording seen on the walk. */
export interface FieldIntent {
  key: string;
  labels: string[];
  kinds?: FieldKind[];
  required: boolean;
  note?: string;
  /** Only fields under a heading containing this text match (forms that repeat "City" per section). */
  section?: string;
}

export interface ScreenIntents {
  screenKey: string;
  title: string;
  intents: FieldIntent[];
  /** Labels of fields on this screen we know about and deliberately leave alone (pre-checked boxes etc.). */
  knownUnused?: string[];
  /**
   * Label patterns (regex source) for fields that differ on every run by design, such as
   * one checkbox per search result. They are left out of the drift snapshot and of the
   * unmatched-field list; everything else on the screen is still checked.
   */
  dynamicFields?: string[];
  /**
   * Label patterns (regex source) for price lines whose amount follows the filing's own answers
   * (NY's Tax on Shares and the total that includes it; a copy request's per-document fee). They
   * are left out of the drift snapshot, so the next filing's amount is not drift; the fee check
   * still compares every line on the page with the approval before the irreversible click.
   */
  dynamicPrices?: string[];
  /**
   * Words in labels that follow the filing's own answers (regex source), dropped from labels before
   * the drift snapshot is taken and compared; filling still sees the page's own labels. The IRS names
   * the structure in its labels ("County where Multi Member Limited Liability Company (LLC) is
   * located" for two or more members, "Single Member" for one; docs/walks/irs-ein-2026-12-01.md), so
   * without this the screen would drift every time the member count changed between filings.
   */
  variableWords?: string[];
}

export function normalizeLabel(s: string): string {
  return s
    .toLowerCase()
    .replace(/\(required\)|\(optional\)|\*/g, " ")
    .replace(/[^a-z0-9$.% ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const TEXT_LIKE: ReadonlySet<FieldKind> = new Set(["text", "email", "tel", "number", "date", "password", "textarea"]);

export function kindsCompatible(want: FieldKind[] | undefined, have: FieldKind): boolean {
  if (!want || want.length === 0) return true;
  if (want.includes(have)) return true;
  return want.some((w) => TEXT_LIKE.has(w)) && TEXT_LIKE.has(have);
}

/**
 * The inventory without the screen's per-run fields and prices, and with its per-filing words taken
 * out of labels (see ScreenIntents.dynamicFields, dynamicPrices, variableWords).
 */
export function structuralInventory(inv: PageInventory, screen: Pick<ScreenIntents, "dynamicFields" | "dynamicPrices" | "variableWords">): PageInventory {
  const dyn = (screen.dynamicFields ?? []).map((r) => new RegExp(r, "i"));
  const dynPrices = (screen.dynamicPrices ?? []).map((r) => new RegExp(r, "i"));
  const words = (screen.variableWords ?? []).map((r) => new RegExp(r, "gi"));
  if (!dyn.length && !dynPrices.length && !words.length) return inv;
  const plain = (label: string) => words.reduce((l, r) => l.replace(r, " "), label).replace(/\s+/g, " ").trim();
  const fields = dyn.length ? inv.fields.filter((f) => !dyn.some((r) => r.test(f.label))) : inv.fields;
  return {
    ...inv,
    fields: words.length ? fields.map((f) => ({ ...f, label: plain(f.label) })) : fields,
    prices: dynPrices.length ? inv.prices.filter((p) => !dynPrices.some((r) => r.test(p.label))) : inv.prices,
  };
}
