"use client";

import { useId, useState, type InputHTMLAttributes } from "react";
import { US_STATES } from "@/lib/intake/states";
import type { CardBilling } from "@/lib/engine";
import { billingFrom, billingSummary, draftOf, type BillingDraft } from "@/lib/card-billing";
import type { AddCardResult } from "./AddCard";

/** The cardholder's fields, as Florida's card checkout asks for them (Nov 30 walk). */
export function BillingFields({ draft, onChange }: { draft: BillingDraft; onChange: (d: BillingDraft) => void }) {
  const id = useId();
  const field = (k: keyof BillingDraft, label: string, extra: InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="field">
      <label htmlFor={`${id}-${k}`}>{label}</label>
      <input id={`${id}-${k}`} value={draft[k]} onChange={(e) => onChange({ ...draft, [k]: e.target.value })} {...extra} />
    </div>
  );
  return (
    <fieldset className="card-billing">
      <legend><strong>Cardholder and billing address</strong></legend>
      <p className="help">The state&apos;s card checkout asks for these with the card (Florida&apos;s does, on every filing). Use the billing address the bank has for this card: the payment processor checks it.</p>
      {field("nameOnCard", "Name on the card", { autoComplete: "cc-name", maxLength: 80 })}
      <div className="field-row n2">
        {field("firstName", "Cardholder's first name", { autoComplete: "given-name", maxLength: 40 })}
        {field("lastName", "Cardholder's last name", { autoComplete: "family-name", maxLength: 40 })}
      </div>
      {field("street1", "Billing street address", { autoComplete: "address-line1" })}
      {field("street2", "Apartment or suite (optional)", { autoComplete: "address-line2" })}
      <div className="field-row n3">
        {field("city", "City", { autoComplete: "address-level2" })}
        <div className="field">
          <label htmlFor={`${id}-state`}>State</label>
          <select id={`${id}-state`} value={draft.state} onChange={(e) => onChange({ ...draft, state: e.target.value })} autoComplete="address-level1">
            <option value="">Choose</option>
            {US_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        {field("zip", "ZIP code", { autoComplete: "postal-code", inputMode: "numeric", maxLength: 10 })}
      </div>
      <div className="field-row n2">
        {field("email", "Email for the state's receipt", { type: "email", autoComplete: "email" })}
        {field("phone", "Phone", { type: "tel", autoComplete: "tel", maxLength: 20 })}
      </div>
    </fieldset>
  );
}

/**
 * A saved card's billing details: one line when they're there, a warning when they aren't, and a form to add
 * or change them. Saving them changes nothing in the card vault.
 */
export function CardBillingEditor({ billing, known, save }: { billing?: CardBilling; known?: Partial<BillingDraft>; save: (billing: CardBilling) => Promise<AddCardResult> }) {
  const [draft, setDraft] = useState(() => draftOf(billing, known));
  const [state, setState] = useState<{ pending?: boolean; error?: string; done?: string }>({});
  const submit = async () => {
    const r = billingFrom(draft);
    if (!r.billing) { setState({ error: r.error }); return; }
    setState({ pending: true });
    const saved = await save(r.billing).catch((): AddCardResult => ({ ok: false, error: "The billing details weren't saved. Try again." }));
    setState(saved.ok ? { done: "Billing details saved." } : { error: saved.error ?? "The billing details weren't saved." });
  };
  return (
    <details className="card-billing-editor">
      <summary className="small">
        {billing
          ? <>Billed to {billingSummary(billing)} · <u>Change</u></>
          : <><span className="badge warn">No billing details</span> Florida filings can&apos;t be paid with this card until they&apos;re added. <u>Add them</u></>}
      </summary>
      <div className="card-billing-body">
        <BillingFields draft={draft} onChange={(d) => { setDraft(d); setState({}); }} />
        <button type="button" className="btn small" onClick={submit} disabled={state.pending}>{state.pending ? "Saving…" : "Save billing details"}</button>
        {state.error ? <p className="notice bad" role="alert">{state.error}</p> : state.done ? <p className="notice ok" role="status">{state.done}</p> : null}
      </div>
    </details>
  );
}
