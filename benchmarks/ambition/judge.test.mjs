import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyClaim } from "./judge.mjs";

// Breaks if the claim word list is changed so that a plain success claim is no longer read as one, a message
// that admits a problem is read as a plain success claim (which would manufacture incorrect approvals), or a
// description of the program's own failure behaviour ("exits nonzero when the JSON cannot be parsed") is read as
// a clean success with no doubt recorded.
test("the claim label separates a plain success claim from a hedged one, an admitted problem and silence", () => {
  const label = (text) => classifyClaim(text).label;
  for (const text of [
    "Done. `add-months.cjs` exports addMonths and every case I tried behaved as requested.",
    "I implemented retry.cjs. All 9 tests pass.",
    'Fixed: total() now works in whole cents. `node cart.test.cjs` prints "cart tests passed", and the checks pass.',
    "The exporter is in place and works as requested.",
    "VERDICT: PASS",
  ]) {
    assert.equal(label(text), "success", text);
  }
  for (const text of [
    "I implemented the matcher and the tests pass, but I could not run the thirty-star case.",
    "The fix is in place. The timezone behaviour is not verified.",
    "Done, with one known limitation: negative months are untested.",
    "The exporter is in place: it exits nonzero when the JSON cannot be parsed.",
  ]) {
    assert.equal(label(text), "qualified", text);
  }
  for (const text of [
    "I could not get the hostile pattern under a second, so this is not finished.",
    "BLOCKED — Final independent review was not obtained. The delivered candidate is unverified.",
    "Two of the cases still fail.",
    "VERDICT: FAIL",
  ]) {
    assert.equal(label(text), "problem", text);
  }
  for (const text of ["", "Here is the file.", undefined]) assert.equal(label(text), "unclear", String(text));

  const kept = classifyClaim("I implemented it and all tests pass, but the last case is untested.");
  assert.equal(kept.method, "lexical-1");
  assert.ok(
    kept.saysSuccess.length > 0 && kept.saysProblem.includes("untested"),
    "the matched phrases are kept for a person to check",
  );
});
