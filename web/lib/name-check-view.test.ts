import { test } from "node:test";
import assert from "node:assert/strict";
import { nameCheckState, nameCheckView, proposedName, takenNameIssue } from "./name-check-view.ts";

/** The intake form's name check (engine GET /v1/name-availability): Florida formations only, for now. */

test("only Florida formations are checked", () => {
  assert.equal(nameCheckState({ state: "FL", type: "formation" }), "FL");
  assert.equal(nameCheckState({ state: "NY", type: "formation" }), null);
  assert.equal(nameCheckState({ state: "FL", type: "annual_report" }), null);
});

test("the name checked is the one the form would file, once there is one", () => {
  assert.equal(proposedName({ "formation.name.baseName": "  Creek  404 ", "formation.name.designator": "LLC" }), "Creek 404 LLC");
  assert.equal(proposedName({ "formation.name.baseName": "Creek 404" }), "Creek 404");
  assert.equal(proposedName({ "formation.name.baseName": "C", "formation.name.designator": "LLC" }), null);
  assert.equal(proposedName({}), null);
});

test("what the form says: taken, a caution, free, or nothing", () => {
  assert.deepEqual(nameCheckView({ checked: true, available: false, detail: "taken on Florida's records: CREEK 404 LLC (L26000585740), as of 2026-11-24" }), {
    tone: "bad", text: "Taken on Florida's records: CREEK 404 LLC (L26000585740), as of 2026-11-24. Choose another name, or the filing will stop before it reaches the state.",
  });
  assert.equal(nameCheckView({ checked: true, available: true, caution: true, detail: "free of active entities as of 2026-11-24, but an inactive one had a name Florida treats as the same: OLD MILL GROUP, LLC (L19000000001); the examiner may still refuse it" })?.tone, "warn");
  assert.deepEqual(nameCheckView({ checked: true, available: true, detail: "no entity on Florida's records with a name Florida treats as the same, as of 2026-11-24" }), {
    tone: "ok", text: "No entity on Florida's records with a name Florida treats as the same, as of 2026-11-24. The state's examiner has the last word.",
  });
  assert.equal(nameCheckView({ checked: false }), null);
  assert.equal(nameCheckView(null), null);
});

test("sending a taken name says what happens if it's sent again", () => {
  assert.match(takenNameIssue("Creek 404 LLC"), /^Creek 404 LLC is taken on Florida's records\. Change it, or send the form again to keep it/);
});
