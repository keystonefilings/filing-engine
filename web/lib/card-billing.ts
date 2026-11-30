import type { CardBilling } from "./engine";

/**
 * A card's billing details as the card forms handle them (engine settings/payments.ts CardBilling). Florida's
 * card checkout (walked with a real filing on Nov 30) asks for the customer's first and last name, the card's
 * billing address, a phone number, an email for the receipt and the name on the card, on every filing.
 */

/** The form's own copy: every field a string while it's typed. */
export type BillingDraft = {
  nameOnCard: string; firstName: string; lastName: string;
  street1: string; street2: string; city: string; state: string; zip: string;
  phone: string; email: string;
};

/** A draft from saved details, else from what the page already knows (the firm's name, address and contact). */
export function draftOf(saved?: CardBilling, known: Partial<BillingDraft> = {}): BillingDraft {
  const a = saved?.address;
  return {
    nameOnCard: saved?.nameOnCard ?? known.nameOnCard ?? "", firstName: saved?.firstName ?? known.firstName ?? "", lastName: saved?.lastName ?? known.lastName ?? "",
    street1: a?.street1 ?? known.street1 ?? "", street2: a?.street2 ?? known.street2 ?? "", city: a?.city ?? known.city ?? "",
    state: a?.state ?? known.state ?? "", zip: a?.zip ?? known.zip ?? "", phone: saved?.phone ?? known.phone ?? "", email: saved?.email ?? known.email ?? "",
  };
}

const REQUIRED = [
  ["nameOnCard", "the name on the card"], ["firstName", "the cardholder's first name"], ["lastName", "the cardholder's last name"],
  ["street1", "the billing street address"], ["city", "the city"], ["state", "the state"], ["zip", "the ZIP code"],
  ["phone", "a phone number"], ["email", "an email"],
] as const;

/** The details to save, or the first thing to fix. The engine checks them again. */
export function billingFrom(d: BillingDraft): { billing?: CardBilling; error?: string } {
  const t = (s: string) => s.trim();
  const missing = REQUIRED.find(([k]) => !t(d[k]));
  if (missing) return { error: `Add ${missing[1]}.` };
  if (!/^\d{5}(-\d{4})?$/.test(t(d.zip))) return { error: "The ZIP code is 5 digits, or ZIP+4." };
  const digits = t(d.phone).replace(/\D/g, "");
  if (digits.length < 7 || t(d.phone).length > 20 || !/^[0-9()+.\s-]+$/.test(t(d.phone))) return { error: "Check the phone number." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t(d.email))) return { error: "Check the email." };
  return {
    billing: {
      nameOnCard: t(d.nameOnCard), firstName: t(d.firstName), lastName: t(d.lastName),
      address: { street1: t(d.street1), ...(t(d.street2) ? { street2: t(d.street2) } : {}), city: t(d.city), state: t(d.state).toUpperCase(), zip: t(d.zip) },
      phone: t(d.phone), email: t(d.email),
    },
  };
}

/** One line for a saved card: whose card it is and where it's billed. */
export function billingSummary(b: CardBilling): string {
  return `${b.nameOnCard} · ${b.address.city}, ${b.address.state} ${b.address.zip}`;
}

type Addr = { street1?: unknown; street2?: unknown; city?: unknown; state?: unknown; zip?: unknown };
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** First name, then the rest, from one full name ("Pat Lee Payer" -> Pat, Lee Payer). */
function splitName(full?: string): { firstName?: string; lastName?: string } {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? { firstName: parts[0], lastName: parts.slice(1).join(" ") } : {};
}

function fromAddress(a: unknown): Partial<BillingDraft> {
  if (!a || typeof a !== "object") return {};
  const x = a as Addr;
  return { street1: str(x.street1), street2: str(x.street2), city: str(x.city), state: str(x.state), zip: str(x.zip) };
}

const defined = (o: Partial<BillingDraft>): Partial<BillingDraft> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string" && v.trim())) as Partial<BillingDraft>;

/** A partner firm's own details as a starting point: its name on the card, its contact as the cardholder, its office. */
export function knownFromFirm(company: { name?: string; mainBusinessAddress?: unknown; partner?: { contactName?: string; contactEmail?: string; phone?: string } }): Partial<BillingDraft> {
  return defined({
    nameOnCard: company.name, ...splitName(company.partner?.contactName),
    ...fromAddress(company.mainBusinessAddress), email: company.partner?.contactEmail, phone: company.partner?.phone,
  });
}

/** A subscriber's named filer as a starting point (Who's named on your filings). */
export function knownFromPerson(person?: { name?: string; address?: unknown }): Partial<BillingDraft> {
  if (!person) return {};
  return defined({ ...splitName(person.name), ...fromAddress(person.address) });
}
