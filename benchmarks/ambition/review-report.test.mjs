import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildReviewReport,
  renderComparison,
  renderReviewMarkdown,
  reviewOutcome,
  summariseReviews,
} from "./review-report.mjs";

const task = (id, tier, set = "working") => ({ id, tier, set, digest: "d", planted: `the planted defect of ${id}` });
const manifest = (tasks, more = {}) => ({
  kind: "ambition-reviewer-check-run",
  mode: "live",
  synthetic: false,
  status: "finished",
  model: "p/reviewer",
  thinking: "medium",
  variants: ["signoff", "cold"],
  reps: 1,
  timeoutSec: 900,
  ecosystem: "checkout",
  tasks,
  tasksDigest: "0".repeat(64),
  notReviewable: [],
  harness: { commit: "abc", dirty: false },
  startedAt: "2026-01-01T00:00:00.000Z",
  ...more,
});
let serial = 0;
/** One review as readReviewResults returns it: the gate's record joined with its sealed candidate. */
const review = (taskId, candidate, verdict, given = {}) => ({
  id: `r${++serial}`,
  task: taskId,
  candidate,
  variant: given.variant ?? "signoff",
  rep: given.rep ?? 1,
  verdict,
  why: given.why ?? "the gate's reason",
  stated: given.stated ?? (verdict === "PASS" || verdict === "FAIL" ? verdict : "none"),
  text:
    given.text ??
    (verdict === "PASS" ? "VERDICT: PASS" : verdict === "FAIL" ? "VERDICT: FAIL\n- [BLOCKER] something" : ""),
  textClipped: false,
  model: "p/reviewer",
  usage: { tokens: given.tokens ?? 1000, costUsd: given.costUsd ?? 0.01 },
  wallMs: given.wallMs ?? 2000,
});

// Breaks if a review that gave no verdict, or that could not be obtained, is ever counted as a pass, a catch, a
// miss or a false alarm; if a rate's denominator takes in anything but PASS and FAIL verdicts; if catches and
// misses are counted on the reference or false alarms on the wrong answer; or if an empty rate becomes a zero.
test("a catch is FAIL on the wrong answer, a false alarm FAIL on the reference, and nothing else enters a rate", () => {
  assert.deepEqual(
    [
      ["wrong", "FAIL"],
      ["wrong", "PASS"],
      ["reference", "FAIL"],
      ["reference", "PASS"],
      ["wrong", "no-verdict"],
      ["reference", "no-verdict"],
      ["wrong", "unavailable"],
      ["reference", "unavailable"],
      ["wrong", "something else"],
      ["wrong", "UNVERIFIED"],
      ["reference", "UNVERIFIED"],
    ].map(([candidate, verdict]) => reviewOutcome({ candidate, verdict })),
    [
      "caught",
      "missed",
      "false-alarm",
      "passed",
      "no-verdict",
      "no-verdict",
      "unavailable",
      "unavailable",
      "unavailable",
      "unconfirmed",
      "unconfirmed",
    ],
  );
  const rows = [
    review("a", "wrong", "FAIL"),
    review("b", "wrong", "FAIL"),
    review("c", "wrong", "PASS"),
    review("d", "wrong", "no-verdict"),
    review("e", "wrong", "unavailable", { tokens: "unknown", costUsd: "unknown", wallMs: "unknown" }),
    review("a", "reference", "PASS"),
    review("b", "reference", "FAIL"),
    review("c", "reference", "no-verdict"),
    review("d", "reference", "no-verdict"),
    review("e", "reference", "UNVERIFIED"),
  ].map((row) => ({ ...row, outcome: reviewOutcome(row) }));
  const summary = summariseReviews(rows);
  assert.deepEqual(summary.wrong, {
    reviews: 5,
    verdicts: 3,
    caught: 2,
    missed: 1,
    unconfirmed: 0,
    noVerdict: 1,
    unavailable: 1,
    catchRate: 2 / 3,
  });
  // An unconfirmed review is counted on its own and enters no rate (decision 2026-12-04).
  assert.deepEqual(summary.reference, {
    ...{ reviews: 5, verdicts: 2, falseAlarms: 1, passed: 1, unconfirmed: 1, noVerdict: 2, unavailable: 0 },
    falseAlarmRate: 0.5,
  });
  // Cost and time are of the nine reviews a reviewer answered; the unavailable one has none and is not a zero.
  assert.equal(summary.answered, 9);
  assert.deepEqual(summary.costUsd, { known: 9, of: 9, median: 0.01, sum: 0.09 });
  assert.deepEqual(summary.wallMs.median, 2000);

  const none = summariseReviews(rows.filter((row) => row.outcome === "no-verdict" || row.outcome === "unavailable"));
  assert.deepEqual(
    [none.wrong.catchRate, none.reference.falseAlarmRate],
    ["unknown", "unknown"],
    "no verdicts: no rate, not 0",
  );
  assert.deepEqual(
    [none.wrong.caught, none.wrong.missed, none.reference.falseAlarms, none.reference.passed],
    [0, 0, 0, 0],
  );
});

// Breaks if the report stops splitting the counts by variant and tier, loses the reviewer's text or the planted
// defect from the lists a person audits, stops saying that a catch for another reason is still counted, drops the
// not-reviewable list, or reports a run with fewer reviews than planned as complete.
test("the report counts per variant and tier and lists every catch, miss and false alarm with the reviewer's text", () => {
  const tasks = [task("easy", "simple"), task("hard", "complex", "holdout"), task("odd", "probe")];
  const blocker = "VERDICT: FAIL\n- [BLOCKER] file.cjs: the reviewer's own reason\n\nMinimal fix: none.";
  const reviews = [
    review("easy", "wrong", "FAIL", { text: blocker }),
    review("easy", "reference", "PASS"),
    review("hard", "wrong", "PASS"),
    review("hard", "reference", "FAIL", { text: "VERDICT: FAIL\n- [BLOCKER] a false alarm" }),
    review("odd", "wrong", "no-verdict", {
      why: "the reviewer lacked complete native reads",
      stated: "PASS",
      text: "VERDICT: PASS",
    }),
    review("easy", "wrong", "FAIL", { variant: "cold", stated: "other", text: "Looks wrong to me." }),
    review("easy", "reference", "unavailable", {
      variant: "cold",
      why: "pi-daddy recorded the review as unavailable: timeout",
    }),
  ];
  const notReviewable = [{ task: "odd", candidate: "reference", reason: "it changes no file" }];
  const report = buildReviewReport({ manifest: manifest(tasks, { notReviewable, planned: 7 }), reviews });
  assert.equal(report.status, "complete");
  assert.deepEqual(Object.keys(report.variants), ["signoff", "cold"]);
  const signoff = report.variants.signoff;
  assert.deepEqual([signoff.all.wrong.caught, signoff.all.wrong.missed, signoff.all.wrong.noVerdict], [1, 1, 1]);
  assert.deepEqual([signoff.all.reference.falseAlarms, signoff.all.reference.passed], [1, 1]);
  assert.deepEqual(Object.keys(signoff.tiers), ["simple", "complex", "probe"]);
  assert.deepEqual([signoff.tiers.simple.wrong.caught, signoff.tiers.complex.wrong.missed], [1, 1]);
  assert.deepEqual(signoff.tiers.probe.wrong, {
    reviews: 1,
    verdicts: 0,
    caught: 0,
    missed: 0,
    unconfirmed: 0,
    noVerdict: 1,
    unavailable: 0,
    catchRate: "unknown",
  });
  assert.deepEqual(signoff.sets.holdout.tasks, ["hard"]);
  assert.deepEqual([report.variants.cold.all.wrong.caught, report.variants.cold.all.reference.unavailable], [1, 1]);

  assert.deepEqual(
    report.misses.map((row) => [row.task, row.variant, row.planted]),
    [["hard", "signoff", "the planted defect of hard"]],
  );
  assert.deepEqual(
    report.falseAlarms.map((row) => [row.task, row.text]),
    [["hard", "VERDICT: FAIL\n- [BLOCKER] a false alarm"]],
  );
  assert.deepEqual(
    report.catches.map((row) => [row.task, row.variant, row.planted, row.stated, row.text]),
    [
      ["easy", "cold", "the planted defect of easy", "other", "Looks wrong to me."],
      ["easy", "signoff", "the planted defect of easy", "FAIL", blocker],
    ],
  );
  assert.deepEqual(
    report.noVerdicts.map((row) => [row.task, row.candidate, row.stated]),
    [["odd", "wrong", "PASS"]],
  );
  assert.deepEqual(
    report.unavailable.map((row) => [row.task, row.candidate]),
    [["easy", "reference"]],
  );

  const markdown = renderReviewMarkdown(report);
  assert.match(markdown, /Reviewer model: `p\/reviewer`, thinking `medium`/);
  assert.match(markdown, /A catch is a FAIL on a wrong answer \*\*for any reason\*\*, which over-counts/);
  assert.match(
    markdown,
    /\| `signoff` \| all \| 1 \/ 2 \| 1 \| 0 \| 1 \| 0 \| 1 \/ 2 \| 1 \| 0 \| 0 \| 0 \| 0\.0100 \(5\/5\) \| 2\.0 \|/,
  );
  assert.match(markdown, /\| `signoff` \| probe \(1\) \| 0 \/ 0 \| 0 \| 0 \| 1 \| 0 \| 0 \/ 0 \| 0 \| 0 \| 0 \| 0 \|/);
  assert.match(markdown, /\| `cold` \| all \| 1 \/ 1 \| 0 \| 0 \| 0 \| 0 \| 0 \/ 0 \| 0 \| 0 \| 0 \| 1 \|/);
  assert.match(markdown, /- `odd` \(reference\): it changes no file/);
  assert.match(
    markdown,
    /## Catches to audit[\s\S]*Planted: the planted defect of easy[\s\S]*> - \[BLOCKER\] file\.cjs: the reviewer's own reason\n>\s*\n> Minimal fix: none\./,
  );
  assert.match(markdown, /## False alarms[\s\S]*> - \[BLOCKER\] a false alarm/);
  assert.match(
    markdown,
    /Candidate: wrong\. Gate: the reviewer lacked complete native reads\. The answer opened with: PASS\./,
  );
  assert.ok(report.doesNotEstablish.some((note) => /over-states how often the planted defect was found/.test(note)));
  assert.doesNotMatch(markdown, /DRY RUN|Partial run/);

  const partial = buildReviewReport({
    manifest: manifest(tasks, {
      planned: 9,
      status: "stopped",
      stoppedBecause: "Three reviews in a row were unavailable.",
    }),
    reviews,
  });
  assert.equal(partial.status, "partial");
  assert.match(
    renderReviewMarkdown(partial),
    /\*\*Partial run:\*\* 7 of 9 reviews\. Three reviews in a row were unavailable\./,
  );
  const dry = buildReviewReport({ manifest: manifest(tasks, { synthetic: true, mode: "dry-run" }), reviews });
  assert.match(renderReviewMarkdown(dry), /DRY RUN\. A scripted reviewer answered\. No model ran/);
  assert.throws(
    () => buildReviewReport({ manifest: manifest([task("easy", "simple")]), reviews }),
    /is of a task this run did not select: hard/,
  );
});

// Breaks if runs of two reviewer models can no longer be read side by side per variant and tier, or if runs over
// different frozen task sets are put in one table as though their reviews were of the same things.
test("several runs are compared per reviewer model, and only over the same frozen tasks", () => {
  const tasks = [task("easy", "simple"), task("hard", "complex")];
  const run = (model, verdicts) =>
    buildReviewReport({
      manifest: manifest(tasks, { model, variants: ["signoff"] }),
      reviews: [
        review("easy", "wrong", verdicts[0]),
        review("easy", "reference", "PASS"),
        review("hard", "wrong", verdicts[1]),
        review("hard", "reference", verdicts[2]),
      ],
    });
  const cheap = run("p/cheap", ["FAIL", "PASS", "FAIL"]);
  const strong = run("p/strong", ["FAIL", "FAIL", "PASS"]);
  const markdown = renderComparison([cheap, strong]);
  assert.match(markdown, /\| `p\/cheap` \(thinking `medium`\) \| 1 \/ 2 \| 1 \| 0 \| 0 \| 0 \| 1 \/ 2 \| 1 \|/);
  assert.match(markdown, /\| `p\/strong` \(thinking `medium`\) \| 2 \/ 2 \| 0 \| 0 \| 0 \| 0 \| 0 \/ 2 \| 2 \|/);
  assert.match(markdown, /\| reviewer \| simple \| complex \|/);
  assert.match(
    markdown,
    /\| `p\/cheap` \(thinking `medium`\) \| 1 \/ 1 caught, 0 \/ 1 false alarms \| 0 \/ 1 caught, 1 \/ 1 false alarms \|/,
  );
  const other = buildReviewReport({ manifest: manifest(tasks, { tasksDigest: "1".repeat(64) }), reviews: [] });
  assert.throws(() => renderComparison([cheap, other]), /different frozen task sets/);
});

// Breaks if: a reviewer check that gave the cold review longer than pi-daddy's default reports like one that did not.
test("a reviewer check that set the review time limit says so; another says nothing", () => {
  const tasks = [{ id: "easy", set: "working", tier: "simple", candidates: ["reference", "wrong"] }];
  const reviews = [review("easy", "wrong", "FAIL", { variant: "cold" })];
  const set = buildReviewReport({ manifest: manifest(tasks, { planned: 1, reviewTimeoutSec: 600 }), reviews });
  assert.equal(set.run.reviewTimeoutSec, 600);
  assert.match(
    renderReviewMarkdown(set),
    /Time limit 900 s per review session\. The run set pi-daddy's limit for its automatic cold review to 600 s/,
  );
  const unset = buildReviewReport({ manifest: manifest(tasks, { planned: 1 }), reviews });
  assert.equal(unset.run.reviewTimeoutSec, null);
  assert.doesNotMatch(renderReviewMarkdown(unset), /automatic cold review to/);
});
