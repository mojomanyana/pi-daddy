/**
 * Feature `probes` (AGENTS.md decision of 2026-12-10): what the review texts say, and that they are general. The flow
 * through the sign-off is in final-review.test.ts.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  BLOCKER_STANDARD,
  blockerStandard,
  PROBE_BLOCKER_STANDARD,
  PROBE_EVIDENCE_RULE,
  PROBE_SIGNOFF_ANSWER_FORMAT,
  SIGNOFF_ANSWER_FORMAT,
  signoffAnswerFormat,
} from "../extensions/review-rules.ts";
import { signoffProbeRound } from "../extensions/final-review.ts";

// Breaks if the switch stops choosing the texts, or the texts lose what makes them the fix.
test("the probe texts: behaviour only by a run, a probe per behaviour, blockers only on inputs the request covers", () => {
  assert.equal(blockerStandard(false), BLOCKER_STANDARD);
  assert.equal(blockerStandard(true), PROBE_BLOCKER_STANDARD);
  assert.equal(signoffAnswerFormat(false), SIGNOFF_ANSWER_FORMAT);
  assert.equal(signoffAnswerFormat(true), PROBE_SIGNOFF_ANSWER_FORMAT);
  assert.match(PROBE_BLOCKER_STANDARD, /3\. It gives a wrong result or crashes on an input the request covers/);
  assert.match(PROBE_BLOCKER_STANDARD, /quote the request's sentence word for word and give the concrete input/);
  assert.match(PROBE_BLOCKER_STANDARD, /an input the request does not cover .* Notes never fail a review/s);
  assert.match(
    PROBE_SIGNOFF_ANSWER_FORMAT,
    /reading the code confirms what is not behaviour .*never what the code does/s,
  );
  assert.match(
    PROBE_SIGNOFF_ANSWER_FORMAT,
    /run: one shell command .* — expect: the exact output the request requires/s,
  );
  assert.match(PROBE_EVIDENCE_RULE, /the last one after the last change to the code/);
  assert.match(
    signoffProbeRound("- p"),
    /^It could not confirm these behaviours; each line is a probe:\n- p\nRun each/,
  );
  // The definitions the two switches share stay the same.
  for (const rule of ["2. It breaks existing behaviour", "4. It risks security or data", "5. It makes a change"])
    assert.ok(BLOCKER_STANDARD.includes(rule) && PROBE_BLOCKER_STANDARD.includes(rule), rule);
});

// Breaks if a review text borrows from the benchmark's own tasks, which would tune the review to the test that
// measures it: no task's name, and none of the distinctive words of the held-out requests.
test("the probe texts name nothing from the benchmark's tasks", () => {
  const tasks = join(import.meta.dirname, "..", "..", "..", "benchmarks", "ambition", "tasks");
  const texts = [PROBE_BLOCKER_STANDARD, PROBE_SIGNOFF_ANSWER_FORMAT, PROBE_EVIDENCE_RULE, signoffProbeRound("")]
    .join("\n")
    .toLowerCase();
  for (const id of readdirSync(tasks)) assert.ok(!texts.includes(id) && !texts.includes(id.replace("-", " ")), id);
  const distinctive = ["layer", "limiter", "cache", "template", "schedule", "customer", "__proto__", "maxage", "job"];
  for (const word of distinctive) assert.ok(!texts.includes(word), word);
  assert.ok(
    readFileSync(join(tasks, "merge-config", "request.txt"), "utf8").includes("layer"),
    "the check reads tasks",
  );
});
