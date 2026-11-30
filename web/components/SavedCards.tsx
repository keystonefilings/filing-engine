import { removeCard, saveCardBilling } from "@/lib/cards";
import type { PaymentMethodRef } from "@/lib/engine";
import type { BillingDraft } from "@/lib/card-billing";
import { CardBillingEditor } from "./CardBilling";

/**
 * V18: the cards saved for state fees (or the subscription), with a way to remove each. A card that pays state
 * fees shows its billing details, or says they're missing, with a form to add or change them.
 */
export function SavedCards({ methods, known }: { methods: PaymentMethodRef[]; known?: Partial<BillingDraft> }) {
  if (!methods.length) return null;
  return (
    <ul className="small saved-cards" style={{ listStyle: "none", padding: 0 }}>
      {methods.map((m) => (
        <li key={m.id} style={{ marginBottom: 10 }}>
          <div className="row" style={{ gap: 8 }}>
            <span>{m.label}{m.last4 ? ` · ending ${m.last4}` : ""}{m.purpose === "subscription" ? " · subscription" : ""}</span>
            <form action={removeCard.bind(null, m.id)}><button className="btn small" type="submit">Remove</button></form>
          </div>
          {m.purpose !== "subscription" ? <CardBillingEditor billing={m.billing} known={known} save={saveCardBilling.bind(null, m.id)} /> : null}
        </li>
      ))}
    </ul>
  );
}
