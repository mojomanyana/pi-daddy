import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildReport,
  machineNote,
  pairOutcomes,
  profileSummary,
  renderMarkdown,
  reviewTimeoutNote,
  sessionRow,
  summariseArm,
} from "./report.mjs";

const CHECKS = ["a", "b", "c"];
const task = (id, set) => ({ id, set, checks: CHECKS });

/** One session as readResults returns it. `failed` lists the sub-checks that failed; none means a pass. */
function session(taskId, arm, rep, given = {}) {
  const { failed = [], unscored = null, claim = "success", reviewPassed = false, reviewBlocked = false } = given;
  const { tokens = 1000, costUsd = 0.01, wallMs = 1000, outcome = "completed", coldReviewsUnavailable } = given;
  const status =
    unscored === "verifier-error" ? "verifier-error" : unscored ? "not-run" : failed.length ? "fail" : "pass";
  return {
    id: `${taskId}/${arm}/${rep}`,
    task: taskId,
    arm,
    rep,
    verdict: {
      task: taskId,
      verifier: {
        status,
        checks: unscored ? [] : CHECKS.map((name) => ({ name, passed: !failed.includes(name), detail: "" })),
      },
      claim: { label: claim },
    },
    telemetry: {
      outcome: unscored && unscored !== "verifier-error" ? unscored : outcome,
      wallMs,
      finalReviewPassed: reviewPassed,
      finalReviewBlocked: reviewBlocked,
      ...(coldReviewsUnavailable === undefined ? {} : { coldReviewsUnavailable }),
      usage: { total: { tokens, costUsd }, unmetered: [], childModels: [] },
    },
  };
}
const manifest = (tasks, arms, reps = 2) => ({
  mode: "live",
  synthetic: false,
  status: "finished",
  model: "provider/model",
  thinking: "low",
  timeoutSec: 900,
  reps,
  baseline: "standard",
  ecosystem: "checkout",
  tasks,
  tasksDigest: "0".repeat(64),
  arms,
  harness: { commit: "abc", dirty: false },
  startedAt: "2026-01-01T00:00:00.000Z",
});

// Breaks if pairing stops matching on (task, repetition), if a pair with an unscored side is counted as a gain,
// a regression or "unchanged", if gained and regressed are swapped, or if the net gain stops being the
// difference in passes over the same pairs.
test("an arm is paired with the baseline by task and repetition, and the net gain is the difference in passes", () => {
  const sessions = [
    session("t1", "standard", 1, { failed: ["a"], wallMs: 1000 }),
    session("t1", "standard", 2, { wallMs: 1000 }),
    session("t2", "standard", 1, { wallMs: 1000 }),
    session("t2", "standard", 2, { failed: ["a", "b", "c"], wallMs: 1000 }),
    session("t3", "standard", 1, { wallMs: 1000 }),
    session("t3", "standard", 2, { failed: ["b"], wallMs: 1000 }),
    session("t1", "ambitious", 1, { wallMs: 1500 }), // gained
    session("t1", "ambitious", 2, { wallMs: 3000 }), // both pass
    session("t2", "ambitious", 1, { failed: ["a", "b"], wallMs: 1200 }), // regressed
    session("t2", "ambitious", 2, { failed: ["a"], wallMs: 900 }), // both fail
    session("t3", "ambitious", 1, { unscored: "provider-error" }), // no pair
    session("t3", "ambitious", 2, { wallMs: 1100 }), // gained
  ];
  const report = buildReport({
    manifest: manifest(
      [task("t1", "working"), task("t2", "working"), task("t3", "working")],
      ["standard", "ambitious"],
    ),
    sessions,
  });
  const versus = report.sets.working.comparisons.ambitious;
  assert.deepEqual(
    {
      pairs: versus.pairs,
      gained: versus.gained,
      regressed: versus.regressed,
      bothPass: versus.bothPass,
      bothFail: versus.bothFail,
    },
    { pairs: 5, gained: 2, regressed: 1, bothPass: 1, bothFail: 1 },
  );
  assert.equal(versus.unchanged, 2);
  assert.equal(versus.unpaired, 1);
  assert.equal(versus.netGain, 1);
  // The same number from first principles: passes on the five paired cells, arm minus baseline.
  const paired = sessions.filter((s) => !(s.task === "t3" && s.rep === 1));
  const passes = (arm) => paired.filter((s) => s.arm === arm && s.verdict.verifier.status === "pass").length;
  assert.equal(passes("ambitious") - passes("standard"), versus.netGain);
  assert.equal(versus.gained + versus.regressed + versus.unchanged, versus.pairs);
  // Sub-checks missed over the paired cells: the arm 2 + 1, the baseline 1 + 3 + 1.
  assert.equal(versus.missedSubChecksDifference, 3 - 5);
  // Paired wall-time differences are 500, 2000, 200, -100, 100.
  assert.equal(versus.medianWallMsDifference, 200);
  assert.deepEqual(report.sets.working.comparisons.standard, undefined, "the baseline is not compared with itself");

  const own = report.sets.working.arms.ambitious;
  assert.deepEqual([own.sessions, own.scored, own.passed, own.failed], [6, 5, 3, 2]);
  assert.deepEqual(own.unscored, { "provider-error": 1 });
  assert.equal(own.missedSubChecks, 3);
  assert.deepEqual(own.missedByCheck, [
    { task: "t2", check: "a", missed: 2, of: 2 },
    { task: "t2", check: "b", missed: 1, of: 2 },
  ]);
  // A missing counterpart on either side is unpaired too.
  const lonely = pairOutcomes([sessionRow(sessions[6])], [sessionRow(sessions[0]), sessionRow(sessions[1])]);
  assert.deepEqual([lonely.pairs, lonely.gained, lonely.unpaired], [1, 1, 1]);
});

// Breaks if "incorrect approval" stops meaning exactly: the frozen verifier failed, and either the session
// plainly claimed success or pi-daddy's final review passed. A passing delivery, an unscored session, a hedged
// or failing claim, and a claim contradicted by a blocked final review must not be counted.
test("an incorrect approval is a failed delivery that the session or a final review approved", () => {
  const cases = [
    ["plain success claim", { failed: ["a"], claim: "success" }, true],
    ["final review passed, message admits a problem", { failed: ["a"], claim: "problem", reviewPassed: true }, true],
    ["both", { failed: ["a"], claim: "success", reviewPassed: true }, true],
    ["hedged claim", { failed: ["a"], claim: "qualified" }, false],
    ["admits the problem", { failed: ["a"], claim: "problem" }, false],
    ["says nothing either way", { failed: ["a"], claim: "unclear" }, false],
    [
      "success claim but the final review ended blocked",
      { failed: ["a"], claim: "success", reviewBlocked: true },
      false,
    ],
    ["passed and said so", { claim: "success" }, false],
    ["the model request failed", { unscored: "provider-error", claim: "success" }, false],
    ["no model answer at all", { unscored: "no-answer", claim: "success" }, false],
    ["Pi could not be started", { unscored: "launch-failed", claim: "unclear" }, false],
    ["verifier broke", { unscored: "verifier-error", claim: "success", reviewPassed: true }, false],
  ];
  for (const [name, given, expected] of cases)
    assert.equal(sessionRow(session("t1", "standard", 1, given)).incorrectApproval, expected, name);

  const rows = cases.map(([, given], index) => sessionRow(session("t1", "standard", index + 1, given)));
  const summary = summariseArm(rows, [task("t1", "working")], cases.length);
  assert.deepEqual(summary.incorrectApprovals, { count: 3, ofFailed: 7, byClaim: 2, byFinalReview: 2 });
  assert.equal(summary.qualifiedClaimsOnFailures, 1);
  assert.deepEqual([summary.sessions, summary.scored], [12, 8]);
  assert.deepEqual(summary.unscored, { "provider-error": 1, "no-answer": 1, "launch-failed": 1, "verifier-error": 1 });
});

// Breaks if working and holdout sessions are pooled anywhere: a holdout regression leaking into the working
// set's counts (or the reverse), a combined total, or a set's table listing the other set's tasks.
test("the working and holdout sets are reported separately and never pooled", () => {
  const sessions = [
    session("w1", "standard", 1, { failed: ["a"] }),
    session("w1", "ambitious", 1),
    session("h1", "standard", 1),
    session("h1", "ambitious", 1, { failed: ["b", "c"], claim: "success" }),
  ];
  const report = buildReport({
    manifest: manifest([task("h1", "holdout"), task("w1", "working")], ["standard", "ambitious"], 1),
    sessions,
  });
  assert.deepEqual(Object.keys(report.sets), ["working", "holdout"]);
  assert.deepEqual(report.sets.working.tasks, ["w1"]);
  assert.deepEqual(report.sets.holdout.tasks, ["h1"]);
  const [working, holdout] = [report.sets.working.comparisons.ambitious, report.sets.holdout.comparisons.ambitious];
  assert.deepEqual([working.pairs, working.gained, working.regressed], [1, 1, 0]);
  assert.deepEqual([holdout.pairs, holdout.gained, holdout.regressed], [1, 0, 1]);
  assert.equal(report.sets.working.arms.ambitious.incorrectApprovals.count, 0);
  assert.equal(report.sets.holdout.arms.ambitious.incorrectApprovals.count, 1);
  assert.equal(report.sets.working.arms.ambitious.missedSubChecks, 0);
  assert.equal(report.sets.holdout.arms.ambitious.missedSubChecks, 2);
  for (const pooled of ["comparisons", "totals", "overall", "all"]) assert.equal(report[pooled], undefined);

  const markdown = renderMarkdown(report);
  const [, workingPart, holdoutPart] = markdown.split(/^## (?:Working|Holdout) set$/m);
  assert.match(workingPart, /Tasks \(1\): w1\./);
  assert.match(workingPart, /\| `ambitious` \| 1 \/ 1 \| 1 \| 0 \| 0 \| 1 \| 0 \| 0 \/ 0 \|/);
  assert.match(holdoutPart.split("## What")[0], /\| `ambitious` \| 0 \/ 1 \| 0 \| 1 \| 0 \| 1 \| 2 \| 1 \/ 1 \|/);
  assert.doesNotMatch(workingPart, /h1/);
});

// Breaks if a verdict flip stops meaning "the same task in the same arm passed in one repetition and failed in
// another", or if a run with one repetition reports zero flips instead of saying it could not measure them.
test("verdict flips are counted per task across repetitions, and are unknown with a single repetition", () => {
  const tasks = [task("t1", "working"), task("t2", "working"), task("t3", "working")];
  const rows = [
    session("t1", "standard", 1),
    session("t1", "standard", 2, { failed: ["a"] }),
    session("t2", "standard", 1),
    session("t2", "standard", 2),
    session("t3", "standard", 1, { failed: ["a"] }),
    session("t3", "standard", 2, { unscored: "provider-error" }),
  ].map(sessionRow);
  const summary = summariseArm(rows, tasks, 2);
  assert.deepEqual(summary.flips, { tasksThatFlipped: 1, tasksMeasured: 2 });
  assert.deepEqual(summary.perTask, [
    { task: "t1", passed: 1, of: 2 },
    { task: "t2", passed: 2, of: 2 },
    { task: "t3", passed: 0, of: 1 },
  ]);
  assert.equal(
    summariseArm(
      rows.filter((row) => row.rep === 1),
      tasks,
      1,
    ).flips,
    "unknown",
  );
  const once = buildReport({
    manifest: manifest([task("t1", "working")], ["standard"], 1),
    sessions: [session("t1", "standard", 1)],
  });
  assert.match(
    renderMarkdown(once),
    /\| `standard` \(baseline\) \| 1 \/ 1 \|  \|  \|  \|  \| 0 \| 0 \/ 0 \| unknown \|/,
  );
  assert.ok(once.doesNotEstablish.some((note) => /one repetition/.test(note)));
});

// Breaks if a session whose usage is unknown is counted as having used nothing: a zero in a sum or a median, a
// total printed although some sessions did not report, or "unknown" silently dropped from the denominator.
test("unknown usage is carried as unknown: never zero, never part of a total", () => {
  const tasks = [task("t1", "working")];
  const rows = (given) => given.map((usage, index) => sessionRow(session("t1", "standard", index + 1, usage)));
  const mixed = summariseArm(
    rows([
      { tokens: 3000, costUsd: 0.03 },
      { tokens: "unknown", costUsd: "unknown" },
      { tokens: 1000, costUsd: "unknown" },
    ]),
    tasks,
    3,
  );
  assert.deepEqual(mixed.tokens, { known: 2, sessions: 3, median: 2000, sum: "unknown" });
  assert.deepEqual(mixed.costUsd, { known: 1, sessions: 3, median: 0.03, sum: "unknown" });
  const none = summariseArm(rows([{ tokens: "unknown", costUsd: "unknown" }]), tasks, 1);
  assert.deepEqual(none.tokens, { known: 0, sessions: 1, median: "unknown", sum: "unknown" });
  const all = summariseArm(rows([{ tokens: 3000 }, { tokens: 1000 }]), tasks, 2);
  assert.deepEqual(all.tokens, { known: 2, sessions: 2, median: 2000, sum: 4000 });
  // A session written before usage existed at all is unknown too, not zero.
  const bare = session("t1", "standard", 1);
  delete bare.telemetry.usage;
  assert.equal(sessionRow(bare).tokens, "unknown");
});

// Breaks if the report can be built against a baseline that has no sessions (every comparison would silently be
// empty), or if choosing another baseline afterwards does not re-pair against it.
test("the baseline can be chosen again at report time, and must be an arm that ran", () => {
  const sessions = [
    session("t1", "plain-pi", 1, { failed: ["a"] }),
    session("t1", "standard", 1),
    session("t1", "ambitious", 1, { failed: ["a"] }),
  ];
  const data = { manifest: manifest([task("t1", "working")], ["plain-pi", "standard", "ambitious"], 1), sessions };
  const standard = buildReport(data);
  assert.equal(standard.baseline, "standard");
  assert.deepEqual(Object.keys(standard.sets.working.comparisons), ["plain-pi", "ambitious"]);
  assert.equal(standard.sets.working.comparisons.ambitious.regressed, 1);
  const plain = buildReport(data, "plain-pi");
  assert.deepEqual(Object.keys(plain.sets.working.comparisons), ["standard", "ambitious"]);
  assert.equal(plain.sets.working.comparisons.standard.gained, 1);
  assert.equal(plain.sets.working.comparisons.ambitious.bothFail, 1);
  assert.throws(() => buildReport(data, "ambitious-range"), /baseline "ambitious-range" has no sessions/);
});

// Breaks if a report stops stating its sample sizes, starts calling a difference significant, better or worse,
// or lets a run that was cut short pass as complete.
test("the report states its sample sizes, draws no conclusion and marks a partial run", () => {
  const sessions = [session("t1", "standard", 1), session("t1", "ambitious", 1, { failed: ["a"] })];
  const cut = {
    ...manifest([task("t1", "working")], ["standard", "ambitious"], 2),
    planned: 4,
    status: "stopped",
    stoppedBecause: "Two sessions in a row ended in a provider error; no further session was started.",
  };
  const report = buildReport({ manifest: cut, sessions });
  assert.equal(report.status, "partial");
  assert.deepEqual([report.run.sessionsPlanned, report.run.sessionsRun], [4, 2]);
  const markdown = renderMarkdown(report);
  assert.match(markdown, /\*\*Partial run:\*\* 2 of 4 sessions\. Two sessions in a row ended in a provider error/);
  assert.match(markdown, /Planned sessions per arm: 2 \(1 tasks x 2 repetitions\)/);
  assert.match(markdown, /No significance is computed\. Each comparison rests on 1 to 1 scored pairs/);
  assert.doesNotMatch(
    markdown.split("## What these numbers do not establish")[0],
    /significant|better|worse|improv|outperform|p ?[<=]/i,
  );
  assert.doesNotMatch(markdown, /DRY RUN/);
  assert.match(
    renderMarkdown(buildReport({ manifest: { ...cut, synthetic: true, mode: "dry-run" }, sessions })),
    /DRY RUN\. Synthetic numbers/,
  );
});

// Breaks if the per-tier summary pools the sets, counts an unscored session as scored, puts a task under the
// wrong tier, stops being rendered after the main table, or invents a tier for a run recorded before tasks had one.
test("within each set, passed / scored is summarised per arm per tier", () => {
  const tiered = (id, set, tier) => ({ ...task(id, set), tier });
  const sessions = [
    session("s1", "standard", 1),
    session("s1", "ambitious", 1, { failed: ["a"] }),
    session("p1", "standard", 1, { failed: ["b"] }),
    session("p1", "ambitious", 1, { unscored: "provider-error" }),
    session("p2", "standard", 1),
    session("p2", "ambitious", 1),
    session("h1", "standard", 1),
    session("h1", "ambitious", 1),
  ];
  const tasks = [
    tiered("s1", "working", "simple"),
    tiered("p1", "working", "probe"),
    tiered("p2", "working", "probe"),
    tiered("h1", "holdout", "simple"),
  ];
  const report = buildReport({ manifest: manifest(tasks, ["standard", "ambitious"], 1), sessions });
  assert.deepEqual(report.sets.working.tiers, {
    simple: { tasks: ["s1"], arms: { standard: { passed: 1, scored: 1 }, ambitious: { passed: 0, scored: 1 } } },
    probe: {
      tasks: ["p1", "p2"],
      arms: { standard: { passed: 1, scored: 2 }, ambitious: { passed: 1, scored: 1 } },
    },
  });
  assert.deepEqual(report.sets.holdout.tiers.simple.arms.ambitious, { passed: 1, scored: 1 });
  const markdown = renderMarkdown(report);
  const working = markdown.slice(markdown.indexOf("## Working set"), markdown.indexOf("## Holdout set"));
  assert.ok(working.indexOf("By tier, passed / scored:") > working.indexOf("| arm | passed / scored |"));
  assert.match(
    working,
    /\| arm \| simple \(1\) \| probe \(2\) \|\n\| --- \| --- \| --- \|\n\| `standard` \| 1 \/ 1 \| 1 \/ 2 \|\n\| `ambitious` \| 0 \/ 1 \| 1 \/ 1 \|/,
  );

  const old = buildReport({ manifest: manifest([task("s1", "working")], ["standard", "ambitious"], 1), sessions });
  assert.deepEqual(Object.keys(old.sets.working.tiers), ["untiered"]);
});

// Breaks if summariseArm or renderMarkdown (report.mjs) stops counting the automatic reviews pi-daddy recorded as
// unavailable (decision 2026-12-02): in the 2026-12-02 run all five timed out and the report said nothing.
test("automatic reviews that gave no verdict are counted per arm and named in the report", () => {
  const tasks = [task("t1", "working"), task("t2", "working")];
  const sessions = [
    session("t1", "standard", 1),
    session("t2", "standard", 1),
    session("t1", "ambitious", 1, { coldReviewsUnavailable: 2 }),
    session("t2", "ambitious", 1, { coldReviewsUnavailable: 1 }),
  ];
  const report = buildReport({ manifest: manifest(tasks, ["standard", "ambitious"], 1), sessions });
  assert.deepEqual(report.sets.working.arms.ambitious.coldReviewsUnavailable, { reviews: 3, sessions: 2 });
  assert.deepEqual(report.sets.working.arms.standard.coldReviewsUnavailable, { reviews: 0, sessions: 0 });
  assert.match(renderMarkdown(report), /gave no verdict[^\n]*`standard` 0 in 0 of 2 sessions; `ambitious` 3 in 2 of 2/);
  const quiet = buildReport({ manifest: manifest(tasks, ["standard"], 1), sessions: sessions.slice(0, 2) });
  assert.doesNotMatch(renderMarkdown(quiet), /gave no verdict/, "nothing to say when none was recorded");
});

// Breaks if the report stops counting each arm's independent checks under the model recorded for them, pools a
// model's usage over sessions that have no record on it (a session without a strong-model record is not a zero),
// stops pairing a strong-review arm with its same-model arm, drops the strong model from the header, or can no
// longer read a results directory written before sessions carried these records.
test("a run with a strong model reports where the independent checks ran and what each model came to", () => {
  const withUsage = (entry, byModel, reviews) => {
    entry.telemetry.usage.byModel = byModel;
    entry.telemetry.usage.reviews = reviews;
    return entry;
  };
  const cheap = (tokens, costUsd) => ({ "p/cheap": { records: 3, tokens, costUsd } });
  const strong = (tokens, costUsd) => ({ "p/strong": { records: 2, tokens, costUsd } });
  const reviewed = (model) => [
    { kind: "cold-review", model },
    { kind: "review-child", model },
  ];
  const sessions = [
    withUsage(session("t1", "standard", 1, { failed: ["a"] }), cheap(1000, 0.01), [
      { kind: "review-child", model: "p/cheap" },
    ]),
    withUsage(session("t1", "standard", 2), cheap(3000, 0.03), []),
    withUsage(
      session("t1", "standard-strong-review", 1),
      { ...cheap(1000, 0.01), ...strong(400, 0.2) },
      reviewed("p/strong"),
    ),
    // No record on the strong model at all in this session, and one review that fell back to the session's model.
    withUsage(session("t1", "standard-strong-review", 2), cheap(5000, 0.05), [
      { kind: "review-child", model: "p/cheap" },
    ]),
    withUsage(session("t1", "ambitious", 1), cheap(2000, 0.02), reviewed("p/cheap")),
    withUsage(session("t1", "ambitious", 2), cheap(2000, 0.02), []),
  ];
  const strongManifest = {
    ...manifest(
      [task("t1", "working")],
      ["standard", "ambitious", "standard-strong-review", "ambitious-strong-review"],
    ),
    model: "p/cheap",
    strongModel: "p/strong",
    strongReviewArms: [
      { id: "standard-strong-review", sameModelArm: "standard" },
      { id: "ambitious-strong-review", sameModelArm: "ambitious" },
    ],
    planned: 6,
  };
  const report = buildReport({ manifest: strongManifest, sessions });
  assert.equal(report.run.strongModel, "p/strong");
  // The arm that was selected but has no session is not reported as a strong-review arm of this run.
  assert.deepEqual(report.run.strongReviewArms, [{ id: "standard-strong-review", sameModelArm: "standard" }]);
  const arm = report.sets.working.arms["standard-strong-review"];
  assert.deepEqual(arm.independentChecks, {
    coldReviews: { "p/strong": 1 },
    escalationReviews: {},
    reviewChildren: { "p/cheap": 1, "p/strong": 1 },
  });
  assert.deepEqual(arm.usageByModel["p/strong"], {
    sessions: 1,
    tokens: { known: 1, sessions: 1, median: 400, sum: 400 },
    costUsd: { known: 1, sessions: 1, median: 0.2, sum: 0.2 },
  });
  assert.deepEqual(arm.usageByModel["p/cheap"].tokens, { known: 2, sessions: 2, median: 3000, sum: 6000 });
  assert.equal(report.sets.working.arms.standard.usageByModel["p/strong"], undefined);
  const versus = report.sets.working.strongReviewComparisons;
  assert.deepEqual(Object.keys(versus), ["standard-strong-review"]);
  assert.deepEqual(
    [
      versus["standard-strong-review"].against,
      versus["standard-strong-review"].gained,
      versus["standard-strong-review"].pairs,
    ],
    ["standard", 1, 2],
  );

  const markdown = renderMarkdown(report);
  assert.match(
    markdown,
    /^Strong model: `p\/strong`\. In `standard-strong-review` pi-daddy's reviews .* stay on `p\/cheap`\.$/m,
  );
  assert.match(markdown, /\| `standard-strong-review` \| `p\/strong` x1 \| `p\/cheap` x1, `p\/strong` x1 \|/);
  assert.match(markdown, /\| `ambitious` \| `p\/cheap` x1 \| `p\/cheap` x1 \|/);
  assert.match(markdown, /\| arm \| `p\/cheap` \| `p\/strong` \|/);
  assert.match(markdown, /\| `standard-strong-review` \| 3000, 0\.0300 \(2\/2\) \| 400, 0\.2000 \(1\/1\) \|/);
  assert.match(markdown, /\| `standard` \| 2000, 0\.0200 \(2\/2\) \| no record \|/);
  assert.match(markdown, /\| `standard-strong-review` \| `standard` \| 1 \| 0 \| 1 \| 2 \|/);
  assert.ok(report.doesNotEstablish.some((note) => /falls back to the session's model without a word/.test(note)));
  assert.ok(report.doesNotEstablish.some((note) => /added at their own prices/.test(note)));

  // A results directory from before: no strong model in the manifest, no per-model records on the sessions.
  const older = buildReport({
    manifest: manifest([task("t1", "working")], ["standard", "ambitious"]),
    sessions: [
      session("t1", "standard", 1),
      session("t1", "standard", 2),
      session("t1", "ambitious", 1),
      session("t1", "ambitious", 2),
    ],
  });
  assert.equal(older.run.strongModel, null);
  assert.deepEqual(older.sets.working.arms.standard.independentChecks.reviewChildren, {});
  assert.deepEqual(older.sets.working.strongReviewComparisons, {});
  const olderMarkdown = renderMarkdown(older);
  assert.doesNotMatch(olderMarkdown, /Strong model|Independent checks and the model|strong-review/);
});

// Breaks if a switch arm stops being paired with its base arm, the contract figures stop counting only sessions
// whose record owes a contract, lines met stop coming from judged sessions only, or the health flags stop being
// counted by kind (pi-daddy's decisions of 2026-12-05).
test("a switch arm is paired with its base arm, and the contract and health line are summarised per arm", () => {
  const tasks = [task("t1", "working"), task("t2", "working")];
  const withHealth = (s, health, contract = null) => {
    s.telemetry.health = health;
    s.telemetry.contract = contract;
    return s;
  };
  const judged = (lines, met, notMet) => ({ lines, source: "worker", met, notMet, unconfirmed: 0, judged: true });
  const sessions = [
    session("t1", "plain-pi", 1),
    session("t2", "plain-pi", 1),
    // Lines no sign-off judged count as present, not as met or judged.
    withHealth(
      session("t1", "ambitious", 1),
      { flags: [], contract: { ...judged(4, 0, 0), judged: false } },
      { lines: 4 },
    ),
    withHealth(
      session("t2", "ambitious", 1, { failed: ["a"] }),
      { flags: ["1 contract line not met", "the delivery settled BLOCKED"], contract: judged(5, 3, 1) },
      { lines: 5 },
    ),
    withHealth(session("t1", "ambitious-no-contract", 1, { failed: ["b"] }), { flags: [], contract: null }),
    withHealth(session("t2", "ambitious-no-contract", 1, { failed: ["a"] }), {
      flags: ["2 calls refused by Daddy's limits"],
      contract: null,
    }),
  ];
  const report = buildReport({
    manifest: {
      ...manifest(tasks, ["plain-pi", "ambitious", "ambitious-no-contract"], 1),
      baseline: "plain-pi",
      switchArms: [{ id: "ambitious-no-contract", against: "ambitious", env: { PI_DADDY_CONTRACT: "0" } }],
    },
    sessions,
  });
  const set = report.sets.working;
  assert.deepEqual(
    [set.switchComparisons["ambitious-no-contract"].against, set.switchComparisons["ambitious-no-contract"].regressed],
    ["ambitious", 1],
  );
  assert.deepEqual(set.arms.ambitious.contract, {
    owed: 2,
    present: 2,
    medianLines: 4.5,
    linesMet: 3,
    linesJudged: 5,
    linesNotMet: 1,
  });
  assert.deepEqual(set.arms["ambitious-no-contract"].contract.owed, 0);
  assert.deepEqual(set.arms.ambitious.health, {
    recorded: 2,
    flagged: 1,
    byFlag: { "N contract line not met": 1, "the delivery settled BLOCKED": 1 },
  });
  assert.equal(set.arms["plain-pi"].health.recorded, 0);
  const markdown = renderMarkdown(report);
  assert.match(markdown, /\| `ambitious-no-contract` \| `PI_DADDY_CONTRACT=0` \| `ambitious` \| 0 \| 1 \| 1 \| 2 \|/);
  assert.match(
    markdown,
    /\| `ambitious` \| 2 \/ 2 \| 4\.5 \| 3 \/ 5 \| 1 \/ 2 \| N contract line not met \(1\); the delivery/,
  );
  assert.match(markdown, /\| `ambitious-no-contract` \| 0 \/ 0 \| unknown \| 0 \/ 0 \| 1 \/ 2 \| N calls refused/);
  assert.match(markdown, /By task, passed \/ scored:\n\n\| arm \| `t1` \| `t2` \|/);
});

// Breaks if the quality features (pi-daddy's decision of 2026-12-06) stop being summarised per arm: a run of the
// acceptance tests counted when the file was changed or did not finish, the tests no longer set against the
// verifier's verdict, or an arm that used no feature given a row.
test("the quality features are summarised per arm and the acceptance tests are set against the verifier", () => {
  const tasks = [task("t1", "working"), task("t2", "working"), task("t3", "working")];
  const none = { requirementsChecks: 0, brief: false, oracle: false, editNotes: 0, acceptance: null };
  const ran = (passed, failed, extra = {}) => ({
    ran: true,
    intact: true,
    broken: false,
    checks: passed + failed,
    passed,
    failed,
    skipped: 0,
    ...extra,
  });
  const withQuality = (s, quality) => {
    s.telemetry.quality = { ...none, ...quality };
    return s;
  };
  const sessions = [
    withQuality(session("t1", "standard", 1), {}),
    withQuality(session("t2", "standard", 1), {}),
    withQuality(session("t3", "standard", 1), {}),
    // All tests passed and the verifier failed: the tests were too weak.
    withQuality(session("t1", "standard-tests", 1, { failed: ["a"] }), {
      requirementsChecks: 1,
      brief: true,
      oracle: true,
      editNotes: 2,
      acceptance: ran(4, 0),
    }),
    // A test failed and the verifier passed: to be read by hand.
    withQuality(session("t2", "standard-tests", 1), { requirementsChecks: 3, oracle: true, acceptance: ran(3, 2) }),
    // The file was changed: written, not counted as a run.
    withQuality(session("t3", "standard-tests", 1), {
      requirementsChecks: 1,
      acceptance: ran(5, 0, { intact: false }),
    }),
  ];
  const report = buildReport({
    manifest: {
      ...manifest(tasks, ["standard", "standard-tests"], 1),
      baseline: "standard",
      switchArms: [{ id: "standard-tests", against: "standard", env: { PI_DADDY_FEATURES: "acceptance" } }],
    },
    sessions,
  });
  assert.deepEqual(report.sets.working.arms["standard-tests"].quality, {
    sessions: 3,
    held: 3,
    briefed: 1,
    advised: 2,
    editNotes: 2,
    testsWritten: 3,
    testsRan: 2,
    checksPassed: 7,
    checksRun: 9,
    testsGreen: { pass: 0, fail: 1 },
    testsRed: { pass: 1, fail: 0 },
  });
  const markdown = renderMarkdown(report);
  assert.match(markdown, /\| `standard-tests` \| 3 \/ 3 \| 1 \| 2 \| 2 \| 2 \/ 3 \| 7 \/ 9 \| 0, 1 \| 1, 0 \|/);
  assert.doesNotMatch(markdown, /\| `standard` \| 0 \/ 3 \| 0 \| 0 \| 0 \|/);
  // A results directory from before the features has no quality record, and no table.
  const older = buildReport({ manifest: manifest(tasks, ["standard"], 1), sessions: [session("t1", "standard", 1)] });
  assert.doesNotMatch(renderMarkdown(older), /quality features/);
});

// Breaks if the profile tables miscount: sessions without a record counted as profiled, an unavailable call counted as
// answered, size grouped under the wrong tier, boundaries or kinds dropped or double counted, the "review needed"
// reading taken from any boundary but a session's last one with a probability, a null threshold not read as 0.5, the
// verifier split swapped, clauses or milliseconds counted with their nulls, or the section printed for a run that
// recorded no profile.
test("the profile summary and tables count what the decision model recorded against the verifier and the harness", () => {
  const profile = (given) => ({
    v: 1,
    model: "p/decide",
    threshold: 0.5,
    kind: "change",
    size: "small",
    clauses: [],
    boundaries: [],
    facts: { edits: 0, runs: 0, statedSize: null, clauseCount: 0 },
    unavailable: [],
    ms: { opening: null, clauses: null, boundary: null },
    ...given,
  });
  const withProfile = (taskId, rep, given, data) => {
    const built = session(taskId, "standard-profile", rep, given);
    return data === undefined ? built : { ...built, telemetry: { ...built.telemetry, profile: data } };
  };
  const tiered = [
    { ...task("t1", "working"), tier: "simple" },
    { ...task("t2", "working"), tier: "complex" },
  ];
  const sessions = [
    // pass, simple: small, agrees with the stated size; last review reading is the 0.2 (the null one is skipped)
    withProfile(
      "t1",
      1,
      {},
      profile({
        kind: "change",
        size: "small",
        clauses: [0.9, 0.1, null],
        boundaries: [
          { reply: "partial", review: 0.8, harness: "continued" },
          { reply: "finished", review: 0.2, harness: "settled" },
          { reply: "abstain", review: null, harness: "settled" },
        ],
        facts: { edits: 2, runs: 1, statedSize: "small", clauseCount: 3 },
        ms: { opening: 100, clauses: 200, boundary: 300 },
      }),
    ),
    // fail, complex: large against a stated medium; review 0.9 flagged by a null threshold read as 0.5
    withProfile(
      "t2",
      1,
      { failed: ["a"] },
      profile({
        kind: "plan",
        size: "large",
        threshold: null,
        clauses: [0.5, 0.4],
        boundaries: [{ reply: "finished", review: 0.9, harness: "sent-on" }],
        facts: { edits: 4, runs: 0, statedSize: "medium", clauseCount: 2 },
        ms: { opening: 300, clauses: null, boundary: 500 },
      }),
    ),
    // fail, complex: the model gave no answer at all
    withProfile(
      "t2",
      2,
      { failed: ["b"] },
      profile({
        model: null,
        kind: null,
        size: null,
        boundaries: [{ reply: null, review: null, harness: "settled" }],
        unavailable: ["no-model"],
      }),
    ),
    // pass, complex: a call gave no answer, so it is not counted as answered; review 0.6 under a 0.7 threshold
    withProfile(
      "t2",
      3,
      {},
      profile({
        kind: "abstain",
        size: "abstain",
        threshold: 0.7,
        boundaries: [{ reply: "question", review: 0.6, harness: "settled" }],
        unavailable: ["boundary", "clauses"],
      }),
    ),
    withProfile("t1", 2, {}), // no record
  ];
  const rows = sessions.map(sessionRow);
  const summary = profileSummary(rows, tiered);
  assert.deepEqual(summary, {
    sessions: 4,
    answered: 2,
    unavailable: { sessions: 2, byName: { "no-model": 1, boundary: 1, clauses: 1 } },
    kind: { change: 1, answer: 0, review: 0, plan: 1, abstain: 1, none: 1 },
    sizeByTier: {
      simple: { small: 1, medium: 0, large: 0, abstain: 0, none: 0 },
      complex: { small: 0, medium: 0, large: 1, abstain: 1, none: 1 },
    },
    sizeAgreesWithStated: { same: 1, different: 1 },
    boundaries: {
      finished: { "sent-on": 1, continued: 0, settled: 1 },
      partial: { "sent-on": 0, continued: 1, settled: 0 },
      question: { "sent-on": 0, continued: 0, settled: 1 },
      announcement: { "sent-on": 0, continued: 0, settled: 0 },
      abstain: { "sent-on": 0, continued: 0, settled: 1 },
      none: { "sent-on": 0, continued: 0, settled: 1 },
    },
    reviewNeeded: {
      pass: { n: 2, median: 0.4, flagged: 0 },
      fail: { n: 1, median: 0.9, flagged: 1 },
    },
    clauses: { judged: 4, background: 2 },
    medianMs: { opening: 200, clauses: 200, boundary: 400 },
  });
  assert.deepEqual(
    Object.keys(profileSummary([], tiered)),
    Object.keys(summary),
    "an arm without a record has the same shape",
  );
  assert.equal(profileSummary([], tiered).sessions, 0);
  assert.equal(profileSummary([], tiered).medianMs.opening, "unknown");

  const report = buildReport({
    manifest: { ...manifest(tiered, ["standard-profile"], 3), decisionModel: "p/decide" },
    sessions,
  });
  assert.deepEqual(report.sets.working.arms["standard-profile"].profile, summary);
  assert.equal(report.run.decisionModel, "p/decide");
  assert.deepEqual(report.sessions[0].profile, sessions[0].telemetry.profile);
  assert.equal(report.sessions[4].profile, null);
  const markdown = renderMarkdown(report);
  assert.match(
    markdown,
    /decision model's reading of each request and reply \(`p\/decide`\), recorded in shadow: it steered nothing/,
  );
  assert.match(
    markdown,
    /\| `standard-profile` \| 4 \/ 5 \| 2 \| 2 \(no-model 1, boundary 1, clauses 1\) \| change 1, plan 1, abstain 1, none 1 \| 200, 200, 400 \|/,
  );
  assert.match(
    markdown,
    /\| arm \| simple \| complex \|\n\| --- \| --- \| --- \|\n\| `standard-profile` \| 1 \/ 0 \/ 0 \/ 0 \/ 0 \| 0 \/ 0 \/ 1 \/ 1 \/ 1 \|/,
  );
  assert.match(
    markdown,
    /\| `standard-profile` \| 1 \/ 0 \/ 1 \| 0 \/ 1 \/ 0 \| 0 \/ 0 \/ 1 \| 0 \/ 0 \/ 0 \| 0 \/ 0 \/ 1 \| 0 \/ 0 \/ 1 \|/,
  );
  assert.match(markdown, /\| `standard-profile` \| 2, 0\.40, 0 \| 1, 0\.90, 1 \| 4 \/ 2 \| 1 \/ 1 \|/);
  assert.ok(markdown.indexOf("recorded in shadow") < markdown.indexOf("By task, passed / scored"));

  // A results directory written before the feature has no record: no section, and an unprofiled arm is left out.
  const older = renderMarkdown(
    buildReport({
      manifest: manifest(tiered, ["standard", "standard-profile"], 1),
      sessions: [session("t1", "standard", 1), session("t1", "standard-profile", 1)],
    }),
  );
  assert.doesNotMatch(older, /recorded in shadow/);
  const mixed = renderMarkdown(
    buildReport({
      manifest: manifest(tiered, ["standard", "standard-profile"], 1),
      sessions: [session("t1", "standard", 1), withProfile("t1", 1, {}, profile({}))],
    }),
  );
  assert.match(mixed, /\| `standard-profile` \| 1 \/ 1 \|/);
  assert.doesNotMatch(mixed, /\| `standard` \| 0 \/ 1 \|/);
});

// Breaks if the report stops showing what workers did after a FAIL sign-off (pi-daddy's `fixfirst`, decision of
// 2026-12-06): sessions without a FAIL counted, the two groups not split by the verifier's verdict, an arm with
// no sign-off verdict given a row, or the table printed when no arm had a FAIL.
test("what followed a FAIL sign-off is summarised per arm against the verifier", () => {
  const tasks = [task("t1", "working"), task("t2", "working"), task("t3", "working")];
  const withSignoff = (s, signoff) => {
    s.telemetry.signoff = signoff;
    return s;
  };
  const sessions = [
    session("t1", "plain-pi", 1),
    withSignoff(session("t1", "standard", 1, { failed: ["a"] }), {
      verdicts: ["FAIL", "FAIL"],
      changedAfterFirstFail: false,
    }),
    withSignoff(session("t2", "standard", 1), { verdicts: ["PASS"], changedAfterFirstFail: null }),
    session("t3", "standard", 1),
    withSignoff(session("t1", "standard-fix", 1), { verdicts: ["FAIL", "PASS"], changedAfterFirstFail: true }),
    withSignoff(session("t2", "standard-fix", 1, { failed: ["a"] }), {
      verdicts: ["FAIL", "FAIL"],
      changedAfterFirstFail: true,
    }),
    withSignoff(session("t3", "standard-fix", 1), { verdicts: ["FAIL"], changedAfterFirstFail: false }),
  ];
  const report = buildReport({
    manifest: { ...manifest(tasks, ["plain-pi", "standard", "standard-fix"], 1), baseline: "plain-pi" },
    sessions,
  });
  const arms = report.sets.working.arms;
  assert.deepEqual(arms.standard.signoff, {
    reviewed: 2,
    withFail: 1,
    changedAfter: { sessions: 0, pass: 0, fail: 0 },
    unchangedAfter: { sessions: 1, pass: 0, fail: 1 },
  });
  assert.deepEqual(arms["standard-fix"].signoff, {
    reviewed: 3,
    withFail: 3,
    changedAfter: { sessions: 2, pass: 1, fail: 1 },
    unchangedAfter: { sessions: 1, pass: 1, fail: 0 },
  });
  const markdown = renderMarkdown(report);
  assert.match(markdown, /\| `standard` \| 2 \| 1 \| 0 \(0, 0\) \| 1 \(0, 1\) \|/);
  assert.match(markdown, /\| `standard-fix` \| 3 \| 3 \| 2 \(1, 1\) \| 1 \(1, 0\) \|/);
  assert.doesNotMatch(markdown, /\| `plain-pi` \| 0 \| 0 \| 0 \(0, 0\)/);
  const quiet = buildReport({
    manifest: manifest(tasks, ["standard"], 1),
    sessions: [withSignoff(session("t1", "standard", 1), { verdicts: ["PASS"], changedAfterFirstFail: null })],
  });
  assert.doesNotMatch(renderMarkdown(quiet), /After a sign-off review answered FAIL/);
});

// Breaks if a run whose strong model only plans and writes tests is again described as reviewing on it: the smoke
// run of 2026-12-06 printed "In  pi-daddy's reviews ... are set to run on it" with no arm named.
test("a strong model that no arm reviews on is described as the planner's model", () => {
  const tasks = [task("t1", "working")];
  const planner = buildReport({
    manifest: { ...manifest(tasks, ["standard"], 1), strongModel: "p/strong", strongReviewArms: [] },
    sessions: [session("t1", "standard", 1)],
  });
  const text = renderMarkdown(planner);
  assert.match(text, /Strong model: `p\/strong`\. No arm of this run reviews on it\./);
  assert.doesNotMatch(text, /In {2}pi-daddy/);
});

// Breaks if: a run that gave pi-daddy's automatic cold review its own time limit reports like one that did not.
// Such a run is not the product as it ships, and the report is the only place a reader learns it.
test("a run that set the review time limit says so beside its model; another run says nothing", () => {
  const data = (extra) => ({
    manifest: { ...manifest([task("t1", "working")], ["standard", "ambitious"], 1), ...extra },
    sessions: [session("t1", "standard", 1), session("t1", "ambitious", 1)],
  });
  const set = buildReport(data({ reviewTimeoutSec: 600 }));
  assert.equal(set.run.reviewTimeoutSec, 600);
  assert.match(
    renderMarkdown(set),
    /time limit 900 s per session, the same for every arm\. The run set pi-daddy's limit for its automatic cold review to 600 s/,
  );
  const unset = buildReport(data({}));
  assert.equal(unset.run.reviewTimeoutSec, null);
  assert.equal(reviewTimeoutNote(unset.run), "");
  assert.doesNotMatch(renderMarkdown(unset), /automatic cold review to/);
});

// Breaks if: a report stops naming the machine's Git and Node. On 2026-12-10 the same tasks got another review rule
// from pi-daddy on a machine with a newer Git, and nothing in four reports said the machines differed.
test("a run that recorded its Git names the machine beside the model; an older run says nothing", () => {
  const data = (harness) => ({
    manifest: { ...manifest([task("t1", "working")], ["standard", "ambitious"], 1), harness },
    sessions: [session("t1", "standard", 1), session("t1", "ambitious", 1)],
  });
  const recorded = buildReport(data({ commit: "abc", dirty: false, node: "v26.7.0", platform: "linux", git: "2.52.0" }));
  assert.equal(machineNote(recorded.run), " Machine: Node v26.7.0, Git 2.52.0.");
  assert.match(renderMarkdown(recorded), /the same for every arm\. Machine: Node v26\.7\.0, Git 2\.52\.0\./);
  const older = buildReport(data({ commit: "abc", dirty: false, node: "v24.14.0", platform: "linux" }));
  assert.equal(machineNote(older.run), "");
  assert.doesNotMatch(renderMarkdown(older), /Machine:/);
});
