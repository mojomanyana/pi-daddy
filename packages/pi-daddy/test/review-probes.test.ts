/**
 * Feature `probes` (AGENTS.md decisions of 2026-12-10): what the review texts say, and that they are general; the
 * user's request and the probes' runs as a review is given them. The flow through the sign-off is in
 * final-review.test.ts.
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
  originalRequestSection,
  PROBE_SIGNOFF_ANSWER_FORMAT,
  SIGNOFF_ANSWER_FORMAT,
  SIGNOFF_PROBES_FIRST,
  signoffAnswerFormat,
} from "../extensions/review-rules.ts";
import { signoffProbeRound } from "../extensions/final-review.ts";
import {
  beginReviewEvidence,
  noteToolEnd,
  noteToolStart,
  probeCommands,
  reviewEvidence,
} from "../extensions/review-evidence.ts";
import type { GrantsSession } from "../extensions/session.ts";

// Breaks if the switch stops choosing the texts, or the texts lose what makes them the fix.
test("the probe texts: behaviour only by a run, a probe per behaviour, blockers only on inputs the request covers", () => {
  assert.equal(blockerStandard(false), BLOCKER_STANDARD);
  assert.equal(blockerStandard(true), PROBE_BLOCKER_STANDARD);
  assert.equal(signoffAnswerFormat(false), SIGNOFF_ANSWER_FORMAT);
  assert.equal(signoffAnswerFormat(true), PROBE_SIGNOFF_ANSWER_FORMAT);
  assert.match(PROBE_BLOCKER_STANDARD, /3\. It gives a wrong result or crashes on an input the request covers/);
  assert.match(PROBE_BLOCKER_STANDARD, /quote the sentence of the ORIGINAL REQUEST word for word \(the user's words/);
  assert.match(PROBE_BLOCKER_STANDARD, /an input the request does not cover .* Notes never fail a review/s);
  assert.match(
    PROBE_SIGNOFF_ANSWER_FORMAT,
    /reading the code confirms what is not behaviour .*never what the code does/s,
  );
  assert.match(
    PROBE_SIGNOFF_ANSWER_FORMAT,
    /run: one shell command .* — expect: the exact output the request requires/s,
  );
  assert.match(PROBE_SIGNOFF_ANSWER_FORMAT, /a run of one case confirms that case only/);
  assert.match(PROBE_EVIDENCE_RULE, /The PROBE RUNS section shows the last recorded run of each probe's command/);
  assert.match(PROBE_EVIDENCE_RULE, /no recorded run of its command stays unconfirmed, unless another run/);
  // 2026-12-11: one probe per case, probes that print what they expect, and a mismatch checked before it blocks.
  assert.match(PROBE_SIGNOFF_ANSWER_FORMAT, /write one probe for each case no run shows/);
  assert.match(PROBE_SIGNOFF_ANSWER_FORMAT, /print everything its expectation names: when something finishes later/);
  assert.match(PROBE_EVIDENCE_RULE, /a blocker only when what its run printed contradicts its expectation and that/);
  assert.match(PROBE_EVIDENCE_RULE, /printed nothing for part of its expectation leaves that part unconfirmed/);
  assert.match(SIGNOFF_PROBES_FIRST, /^Before the call, run for each behaviour the request states one command/);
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
  const session = { depth: 0 } as GrantsSession;
  beginReviewEvidence(session);
  const texts = [
    PROBE_BLOCKER_STANDARD,
    PROBE_SIGNOFF_ANSWER_FORMAT,
    PROBE_EVIDENCE_RULE,
    signoffProbeRound(""),
    SIGNOFF_PROBES_FIRST,
    originalRequestSection(""),
    reviewEvidence(session, ["true"]),
  ]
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

// Breaks if the probe lines stop yielding their commands (with or without backticks, a written \n kept as written),
// so the review after a probe round would again be shown no run of them (decision 2026-12-10, second).
test("probeCommands reads the command of each probe line, in backticks or not", () => {
  const answer = [
    '- "the total is rounded" — run: `node -e "console.log(`x`)"` — expect: `{"a":3}`',
    '- "empty input" — run: node -e "console.log(1)" — expect: 1',
    "- \"many lines\" - run: `node - <<'EOF'\\nconsole.log(2)\\nEOF` -- expect: 2",
    "- a remark that is no probe",
  ].join("\n");
  assert.deepEqual(probeCommands(answer), [
    'node -e "console.log(`x`)"',
    'node -e "console.log(1)"',
    "node - <<'EOF'\\nconsole.log(2)\\nEOF",
  ]);
});

// Breaks if the review after a probe round again sees a probe's run cut at 300 characters, misses it outside the
// last five runs, cannot tell a probe nobody ran, or sees one run twice. In the gpt-6-luna probes run of
// 2026-12-10, 20 of 51 probes were shown only cut and 18 not at all, and reviews asked again for probes already run.
test("the evidence shows the last run of each probe in full, and names a probe that never ran", () => {
  const session = { depth: 0 } as GrantsSession;
  beginReviewEvidence(session);
  const long = `node -e "${"const x = 1; ".repeat(40)}console.log('long probe')"`;
  const multi = "node - <<'EOF'\nconsole.log('two lines')\nEOF";
  let id = 0;
  const run = (command: string, output: string) => {
    const call = `t${++id}`;
    noteToolStart(session, call, "bash", { command });
    noteToolEnd(session, call, { content: [{ type: "text", text: output }] }, false);
  };
  run(long, "long probe");
  noteToolStart(session, "e1", "edit", { path: "app.js" });
  run(multi, "two lines");
  for (let n = 0; n < 6; n++) run(`echo other ${n}`, `other ${n}`);
  const before = reviewEvidence(session)!;
  assert.ok(!before.includes("long probe") && !before.includes("PROBE RUNS"), "without probes: the last runs only");
  const probes = [long, "node - <<'EOF'\\nconsole.log('two lines')\\nEOF", "node -e \"console.log('never ran')\""];
  const text = reviewEvidence(session, probes)!;
  const [section, rest] = text.split("=== EVIDENCE:");
  assert.match(section, /^=== PROBE RUNS: THE LAST RECORDED RUN OF EACH PROBE THE LAST REVIEW WROTE/);
  assert.ok(section.includes(`--- probe 1 · run 1 of 8 · before later edits · exit 0 ---\n$ ${long}\nlong probe`));
  assert.ok(section.includes(`--- probe 2 · run 2 of 8 · after the last edit · exit 0 ---\n$ ${multi}\ntwo lines`));
  assert.ok(section.includes("--- probe 3 · no recorded run of its command ---"));
  assert.ok(!rest.includes("long probe") && !rest.includes("two lines"), "a probe's run is not shown twice");
  assert.ok(rest.includes("other 5"), "the other runs follow");
});

// Breaks if the section stops saying whose words these are, or a long request is cut without saying so.
test("the original request reaches the review whole up to 8,000 characters, with what was left out counted", () => {
  const short = originalRequestSection("Add a CSV export.");
  assert.match(short, /^=== ORIGINAL REQUEST \(the user's words as Daddy recorded them/);
  assert.match(short, /The worker's task above is its own summary of this\./);
  assert.ok(short.endsWith("\nAdd a CSV export."));
  const long = originalRequestSection("a".repeat(8_100));
  assert.ok(long.endsWith(`${"a".repeat(10)}\n… (100 more characters not shown)`));
});
