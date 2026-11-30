import { test } from "node:test";
import assert from "node:assert/strict";
import { billingFrom, billingSummary, draftOf, knownFromFirm, knownFromPerson } from "./card-billing.ts";

/** Nov 30: Florida's card checkout asks for the cardholder and billing address; the card forms collect them. */

const filled = () => draftOf(undefined, {
  nameOnCard: " Harbor Test Filings Inc ", firstName: "Pat", lastName: "Payer", street1: "77 Harbor St", city: "Brooklyn", state: "ny", zip: "11201",
  phone: "(212) 555-0100", email: "payer@example.test",
});

test("a filled draft becomes the engine's billing details, trimmed, without an empty suite", () => {
  assert.deepEqual(billingFrom(filled()).billing, {
    nameOnCard: "Harbor Test Filings Inc", firstName: "Pat", lastName: "Payer",
    address: { street1: "77 Harbor St", city: "Brooklyn", state: "NY", zip: "11201" },
    phone: "(212) 555-0100", email: "payer@example.test",
  });
  assert.equal(billingFrom({ ...filled(), street2: "Apt 4B" }).billing?.address.street2, "Apt 4B");
});

test("says what to fix first", () => {
  assert.equal(billingFrom({ ...filled(), nameOnCard: "  " }).error, "Add the name on the card.");
  assert.equal(billingFrom({ ...filled(), state: "" }).error, "Add the state.");
  assert.equal(billingFrom({ ...filled(), zip: "1120" }).error, "The ZIP code is 5 digits, or ZIP+4.");
  assert.equal(billingFrom({ ...filled(), zip: "11201-1234" }).error, undefined);
  assert.equal(billingFrom({ ...filled(), phone: "call me" }).error, "Check the phone number.");
  assert.equal(billingFrom({ ...filled(), email: "payer@" }).error, "Check the email.");
});

test("saved details win over what the page knows; one line sums them up", () => {
  const saved = billingFrom(filled()).billing!;
  assert.equal(draftOf(saved, { nameOnCard: "Other Inc", city: "Albany" }).city, "Brooklyn");
  assert.equal(billingSummary(saved), "Harbor Test Filings Inc · Brooklyn, NY 11201");
});

test("starts from the firm's own details, or the subscriber's named filer", () => {
  assert.deepEqual(knownFromFirm({
    name: "Harbor CPA LLC", mainBusinessAddress: { street1: "1 Main St", city: "Albany", state: "NY", zip: "12207" },
    partner: { contactName: "Pat Lee Payer", contactEmail: "pat@example.test", phone: "5185550100" },
  }), { nameOnCard: "Harbor CPA LLC", firstName: "Pat", lastName: "Lee Payer", street1: "1 Main St", city: "Albany", state: "NY", zip: "12207", email: "pat@example.test", phone: "5185550100" });
  assert.deepEqual(knownFromFirm({ name: "Solo" }), { nameOnCard: "Solo" });
  assert.deepEqual(knownFromPerson({ name: "Dana Fields", address: { street1: "2 Elm St", city: "Newark", state: "NJ", zip: "07102" } }), { firstName: "Dana", lastName: "Fields", street1: "2 Elm St", city: "Newark", state: "NJ", zip: "07102" });
  assert.deepEqual(knownFromPerson(undefined), {});
});
