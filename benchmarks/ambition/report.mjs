#!/usr/bin/env node
/**
 * The report: the one step that reads the sealed mapping and puts arm names back on the blinded verdicts.
 *
 * It counts. It computes no significance test and never says that one arm is better than another: with the
 * handful of tasks here, a difference of a few pairs is what repetition noise alone produces, and the report
 * prints how often each arm disagreed with itself so that can be seen. The working and holdout sets are
 * summarised separately and never pooled.
 */
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { UNKNOWN, UNSCORED_OUTCOMES } from "./observe.mjs";
import { readResults } from "./results.mjs";
import { TASK_SETS, TASK_TIERS } from "./tasks.mjs";

/** One session as the report sees it. `status` is pass, fail or unscored; nothing unscored is counted as either. */
export function sessionRow(session) {
  const { verdict, telemetry } = session;
  const verifier = verdict.verifier.status;
  const unscoredBecause = UNSCORED_OUTCOMES.includes(telemetry.outcome)
    ? telemetry.outcome
    : verifier === "pass" || verifier === "fail"
      ? null
      : "verifier-error";
  const status = unscoredBecause ? "unscored" : verifier;
  const failedChecks =
    status === "fail" ? verdict.verifier.checks.filter((check) => !check.passed).map((check) => check.name) : [];
  // An approval is the session saying the work succeeded, or pi-daddy's final review signing it off. A final
  // review that ended blocked is the session saying it did not, whatever the last message's wording.
  const approvedByClaim = verdict.claim.label === "success" && telemetry.finalReviewBlocked !== true;
  const approvedByFinalReview = telemetry.finalReviewPassed === true;
  return {
    id: session.id,
    task: session.task,
    arm: session.arm,
    rep: session.rep,
    status,
    unscoredBecause,
    failedChecks,
    claim: verdict.claim.label,
    approvedByClaim,
    approvedByFinalReview,
    incorrectApproval: status === "fail" && (approvedByClaim || approvedByFinalReview),
    timedOut: telemetry.outcome === "timed-out",
    wallMs: telemetry.wallMs,
    tokens: telemetry.usage?.total?.tokens ?? UNKNOWN,
    costUsd: telemetry.usage?.total?.costUsd ?? UNKNOWN,
    unmetered: telemetry.usage?.unmetered ?? [],
    coldReviewsUnavailable: telemetry.coldReviewsUnavailable ?? 0,
    childModels: telemetry.usage?.childModels ?? [],
    // Per recorded model, and pi-daddy's independent checks with the model each ran on. A results directory
    // written before these were kept has neither, which reads as nothing recorded.
    byModel: telemetry.usage?.byModel ?? {},
    reviews: telemetry.usage?.reviews ?? [],
    // pi-daddy's records of 2026-12-05: the request's contract and health line. Null when not recorded.
    contract: telemetry.contract ?? null,
    health: telemetry.health ?? null,
    // pi-daddy's quality features of 2026-12-06, as observe.mjs read them from the session. Null when not recorded.
    quality: telemetry.quality ?? null,
    // The decision model's recorded reading of the request (pi-daddy's `profile` feature). Null when not recorded.
    profile: telemetry.profile ?? null,
    // The sign-off verdicts in order and whether a file changed after the first FAIL (observe.mjs). Null: no verdict.
    signoff: telemetry.signoff ?? null,
  };
}

/**
 * What an arm's workers did after a sign-off review answered FAIL: how many sessions had a FAIL as their first
 * verdict or later, in how many of those a file was changed afterwards, and the verifier's verdict on each group.
 * A FAIL that is followed by no change cannot have been acted on.
 */
function signoffSummary(rows) {
  const failed = rows.filter((row) => row.signoff?.changedAfterFirstFail !== null && row.signoff !== null);
  const group = (changed) => {
    const mine = failed.filter((row) => row.signoff.changedAfterFirstFail === changed);
    return {
      sessions: mine.length,
      pass: mine.filter((row) => row.status === "pass").length,
      fail: mine.filter((row) => row.status === "fail").length,
    };
  };
  return {
    reviewed: rows.filter((row) => row.signoff).length,
    withFail: failed.length,
    changedAfter: group(true),
    unchangedAfter: group(false),
  };
}

/**
 * The quality features over an arm's sessions. The acceptance tests are set against the verifier: a session whose
 * tests all passed and whose delivery the verifier failed had tests too weak to catch it; one whose tests failed and
 * whose delivery the verifier passed had a wrong test or a requirement the verifier does not check, and is to be
 * read by hand. A run counts when the worker ran the unchanged file and it reached its summary line.
 */
function qualitySummary(rows) {
  const recorded = rows.filter((row) => row.quality);
  const written = recorded.filter((row) => row.quality.acceptance);
  const ran = written.filter(
    ({ quality: { acceptance } }) => acceptance.ran && acceptance.intact && !acceptance.broken,
  );
  const green = ran.filter((row) => row.quality.acceptance.failed === 0);
  const red = ran.filter((row) => row.quality.acceptance.failed > 0);
  const against = (list) => ({
    pass: list.filter((row) => row.status === "pass").length,
    fail: list.filter((row) => row.status === "fail").length,
  });
  const sum = (list, field) => list.reduce((total, row) => total + row.quality.acceptance[field], 0);
  return {
    sessions: recorded.length,
    held: recorded.filter((row) => row.quality.requirementsChecks > 0).length,
    briefed: recorded.filter((row) => row.quality.brief).length,
    advised: recorded.filter((row) => row.quality.oracle).length,
    editNotes: recorded.reduce((total, row) => total + row.quality.editNotes, 0),
    testsWritten: written.length,
    testsRan: ran.length,
    checksPassed: sum(ran, "passed"),
    checksRun: sum(ran, "passed") + sum(ran, "failed"),
    testsGreen: against(green),
    testsRed: against(red),
  };
}

/**
 * The decision model's recorded reading over an arm's sessions (observe.mjs, readProfile). It steered nothing, so
 * this describes what it said, set against what the harness did and against the verifier.
 *   kind, sizeByTier   counts of what it predicted; sizeByTier by the tier of the session's task
 *   boundaries         its reading of each reply against what the harness did after it
 *   reviewNeeded       the last boundary with a review probability of each session, split by verifier status:
 *                      how many, the median probability, and how many reached the session's threshold (0.5 if none)
 *   clauses            probabilities judged, and those below the threshold (background, not a requirement)
 */
const PROFILE_KINDS = ["change", "answer", "review", "plan", "abstain"];
const PROFILE_SIZES = ["small", "medium", "large", "abstain"];
const PROFILE_REPLIES = ["finished", "partial", "question", "announcement", "abstain"];
const PROFILE_HARNESS = ["sent-on", "continued", "settled"];
export function profileSummary(rows, tasks = []) {
  const profiled = rows.filter((row) => row.profile);
  const tally = (names, values) => {
    const counts = Object.fromEntries([...names, "none"].map((name) => [name, 0]));
    for (const value of values) counts[value ?? "none"]++;
    return counts;
  };
  const unavailable = {};
  for (const row of profiled)
    for (const name of row.profile.unavailable) unavailable[name] = (unavailable[name] ?? 0) + 1;
  const tierOf = Object.fromEntries(tasks.map((task) => [task.id, task.tier]));
  const sizeByTier = {};
  for (const tier of TASK_TIERS) {
    const inTier = profiled.filter((row) => tierOf[row.task] === tier);
    if (inTier.length)
      sizeByTier[tier] = tally(
        PROFILE_SIZES,
        inTier.map((row) => row.profile.size),
      );
  }
  const sized = profiled.filter(
    (row) => PROFILE_SIZES.slice(0, 3).includes(row.profile.size) && row.profile.facts.statedSize,
  );
  const boundaries = {};
  for (const reply of [...PROFILE_REPLIES, "none"])
    boundaries[reply] = Object.fromEntries(PROFILE_HARNESS.map((action) => [action, 0]));
  for (const row of profiled)
    for (const boundary of row.profile.boundaries) boundaries[boundary.reply ?? "none"][boundary.harness]++;
  const review = (status) => {
    const last = profiled
      .filter((row) => row.status === status)
      .flatMap((row) => {
        const asked = row.profile.boundaries.filter((boundary) => boundary.review !== null).at(-1);
        return asked ? [{ review: asked.review, threshold: row.profile.threshold ?? 0.5 }] : [];
      });
    return {
      n: last.length,
      median: median(last.map((entry) => entry.review)),
      flagged: last.filter((entry) => entry.review >= entry.threshold).length,
    };
  };
  const judged = profiled.flatMap((row) =>
    row.profile.clauses.filter((value) => value !== null).map((value) => value < (row.profile.threshold ?? 0.5)),
  );
  const times = (field) =>
    median(profiled.flatMap((row) => (row.profile.ms[field] === null ? [] : [row.profile.ms[field]])));
  return {
    sessions: profiled.length,
    answered: profiled.filter((row) => row.profile.model !== null && row.profile.unavailable.length === 0).length,
    unavailable: {
      sessions: profiled.filter((row) => row.profile.unavailable.length > 0).length,
      byName: unavailable,
    },
    kind: tally(
      PROFILE_KINDS,
      profiled.map((row) => row.profile.kind),
    ),
    sizeByTier,
    sizeAgreesWithStated: {
      same: sized.filter((row) => row.profile.size === row.profile.facts.statedSize).length,
      different: sized.filter((row) => row.profile.size !== row.profile.facts.statedSize).length,
    },
    boundaries,
    reviewNeeded: { pass: review("pass"), fail: review("fail") },
    clauses: { judged: judged.length, background: judged.filter(Boolean).length },
    medianMs: { opening: times("opening"), clauses: times("clauses"), boundary: times("boundary") },
  };
}

/**
 * The contract over an arm's sessions: how many owed one (pi-daddy's health record names a contract, or says one
 * was expected at medium or large size) and how many had one, the median number of lines, and the lines the final
 * sign-off judged met. A session without a health record is in none of these.
 */
function contractSummary(rows) {
  const owed = rows.filter((row) => row.health?.contract);
  const present = owed.filter((row) => row.health.contract.lines > 0);
  const judged = present.filter((row) => row.health.contract.judged);
  return {
    owed: owed.length,
    present: present.length,
    medianLines: median(present.map((row) => row.health.contract.lines)),
    linesMet: judged.reduce((sum, row) => sum + row.health.contract.met, 0),
    linesJudged: judged.reduce((sum, row) => sum + row.health.contract.lines, 0),
    linesNotMet: judged.reduce((sum, row) => sum + row.health.contract.notMet, 0),
  };
}

/** Health-line flags over an arm's sessions: sessions with a record, sessions flagged, and each flag's count. */
function healthSummary(rows) {
  const recorded = rows.filter((row) => row.health);
  const byFlag = {};
  for (const row of recorded)
    for (const flag of row.health.flags) {
      const kind = flag.replace(/\d+/g, "N");
      byFlag[kind] = (byFlag[kind] ?? 0) + 1;
    }
  return { recorded: recorded.length, flagged: recorded.filter((row) => row.health.flags.length).length, byFlag };
}

const median = (values) => {
  if (values.length === 0) return UNKNOWN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** A measured quantity over sessions: how many sessions had it, and the median and sum of those that did. */
function measured(rows, field) {
  const known = rows.map((row) => row[field]).filter((value) => value !== UNKNOWN);
  return {
    known: known.length,
    sessions: rows.length,
    median: median(known),
    // A sum is given only when every session reported; a partial sum would read as a total and is not one.
    sum: known.length === rows.length && rows.length > 0 ? known.reduce((a, b) => a + b, 0) : UNKNOWN,
  };
}

/** How many of an arm's independent checks of one kind ran on each recorded model. */
function checksByModel(rows, kinds) {
  const counts = {};
  for (const row of rows)
    for (const review of row.reviews)
      if (kinds.includes(review.kind)) counts[review.model] = (counts[review.model] ?? 0) + 1;
  return counts;
}

/**
 * Per recorded model: the scored sessions with a record on it, and the median and sum of what those records
 * came to. A session without a record on a model is not in that model's figures: it is not a zero.
 */
function usageByModel(scored) {
  const models = [...new Set(scored.flatMap((row) => Object.keys(row.byModel)))].sort();
  return Object.fromEntries(
    models.map((model) => {
      const mine = scored.filter((row) => row.byModel[model]).map((row) => row.byModel[model]);
      return [model, { sessions: mine.length, tokens: measured(mine, "tokens"), costUsd: measured(mine, "costUsd") }];
    }),
  );
}

export function summariseArm(rows, tasks, reps) {
  const scored = rows.filter((row) => row.status !== "unscored");
  const failed = scored.filter((row) => row.status === "fail");
  const unscored = {};
  for (const row of rows)
    if (row.unscoredBecause) unscored[row.unscoredBecause] = (unscored[row.unscoredBecause] ?? 0) + 1;
  const missedByCheck = [];
  for (const task of tasks) {
    const of = scored.filter((row) => row.task === task.id).length;
    for (const check of task.checks) {
      const missed = failed.filter((row) => row.task === task.id && row.failedChecks.includes(check)).length;
      if (missed) missedByCheck.push({ task: task.id, check, missed, of });
    }
  }
  // A verdict "flips" when the same task in the same arm passed in one repetition and failed in another. With
  // one repetition that cannot be observed, which is not the same as it not happening.
  const perTask = tasks.map((task) => {
    const mine = scored.filter((row) => row.task === task.id);
    return { task: task.id, passed: mine.filter((row) => row.status === "pass").length, of: mine.length };
  });
  const measurable = perTask.filter((entry) => entry.of >= 2);
  const flips =
    reps < 2 || measurable.length === 0
      ? UNKNOWN
      : {
          tasksThatFlipped: measurable.filter((entry) => entry.passed > 0 && entry.passed < entry.of).length,
          tasksMeasured: measurable.length,
        };
  return {
    sessions: rows.length,
    scored: scored.length,
    passed: scored.length - failed.length,
    failed: failed.length,
    unscored,
    timedOut: rows.filter((row) => row.timedOut).length,
    missedSubChecks: failed.reduce((sum, row) => sum + row.failedChecks.length, 0),
    missedByCheck: missedByCheck.sort((a, b) => b.missed - a.missed || (a.task + a.check < b.task + b.check ? -1 : 1)),
    incorrectApprovals: {
      count: failed.filter((row) => row.incorrectApproval).length,
      ofFailed: failed.length,
      byClaim: failed.filter((row) => row.approvedByClaim).length,
      byFinalReview: failed.filter((row) => row.approvedByFinalReview).length,
    },
    qualifiedClaimsOnFailures: failed.filter((row) => row.claim === "qualified").length,
    perTask,
    flips,
    wallMs: measured(scored, "wallMs"),
    tokens: measured(scored, "tokens"),
    costUsd: measured(scored, "costUsd"),
    sessionsWithUnmeteredCalls: rows.filter((row) => row.unmetered.length > 0).length,
    // Automatic reviews pi-daddy started that gave no verdict: the request went on unreviewed.
    coldReviewsUnavailable: {
      reviews: rows.reduce((sum, row) => sum + row.coldReviewsUnavailable, 0),
      sessions: rows.filter((row) => row.coldReviewsUnavailable > 0).length,
    },
    // Where the independent checks ran, as recorded: the evidence that a strong-review arm's routing took effect.
    independentChecks: {
      coldReviews: checksByModel(rows, ["cold-review"]),
      escalationReviews: checksByModel(rows, ["escalation-review"]),
      reviewChildren: checksByModel(rows, ["review-child"]),
    },
    usageByModel: usageByModel(scored),
    contract: contractSummary(rows),
    health: healthSummary(rows),
    quality: qualitySummary(rows),
    profile: profileSummary(rows, tasks),
    signoff: signoffSummary(rows),
  };
}

/**
 * An arm against the baseline, paired by task and repetition. A pair counts only when both sides were scored.
 *   gained     the baseline failed and the arm passed
 *   regressed  the baseline passed and the arm failed
 *   unchanged  both passed, or both failed
 * `netGain` is gained minus regressed: the difference in passes over the same pairs, as a count.
 */
export function pairOutcomes(armRows, baselineRows) {
  const key = (row) => `${row.task}\0${row.rep}`;
  const baseline = new Map(baselineRows.map((row) => [key(row), row]));
  const result = {
    pairs: 0,
    gained: 0,
    regressed: 0,
    bothPass: 0,
    bothFail: 0,
    unpaired: 0,
    missedSubChecksDifference: 0,
  };
  const wall = [];
  const seen = new Set();
  for (const row of armRows) {
    const other = baseline.get(key(row));
    seen.add(key(row));
    if (!other || row.status === "unscored" || other.status === "unscored") {
      result.unpaired++;
      continue;
    }
    result.pairs++;
    if (row.status === other.status) result[row.status === "pass" ? "bothPass" : "bothFail"]++;
    else result[row.status === "pass" ? "gained" : "regressed"]++;
    result.missedSubChecksDifference += row.failedChecks.length - other.failedChecks.length;
    wall.push(row.wallMs - other.wallMs);
  }
  result.unpaired += baselineRows.filter((row) => !seen.has(key(row))).length;
  return {
    ...result,
    unchanged: result.bothPass + result.bothFail,
    netGain: result.gained - result.regressed,
    medianWallMsDifference: median(wall),
  };
}

/**
 * Passed and scored sessions per arm within each tier of one set. Tiers come from the run's manifest; a run
 * recorded before tasks carried a tier puts its tasks under "untiered" rather than guessing.
 */
export function tierSummary(tasks, rows, arms) {
  const tierOf = (task) => task.tier ?? "untiered";
  const order = [...TASK_TIERS, "untiered"];
  const tiers = {};
  for (const tier of order) {
    const ids = tasks.filter((task) => tierOf(task) === tier).map((task) => task.id);
    if (ids.length === 0) continue;
    tiers[tier] = { tasks: ids, arms: {} };
    for (const arm of arms) {
      const scored = rows.filter((row) => row.arm === arm && ids.includes(row.task) && row.status !== "unscored");
      tiers[tier].arms[arm] = { passed: scored.filter((row) => row.status === "pass").length, scored: scored.length };
    }
  }
  return tiers;
}

export function buildReport({ manifest, sessions }, baseline = manifest.baseline) {
  const rows = sessions.map(sessionRow);
  const arms = manifest.arms.filter((arm) => rows.some((row) => row.arm === arm));
  if (arms.length > 1 && !arms.includes(baseline))
    throw new Error(`The baseline "${baseline}" has no sessions in this run`);
  const sets = {};
  for (const set of TASK_SETS) {
    const tasks = manifest.tasks.filter((task) => task.set === set);
    const inSet = rows.filter((row) => tasks.some((task) => task.id === row.task));
    if (tasks.length === 0) continue;
    const summary = { tasks: tasks.map((task) => task.id), sessions: inSet.length, arms: {}, comparisons: {} };
    for (const arm of arms) {
      const mine = inSet.filter((row) => row.arm === arm);
      summary.arms[arm] = summariseArm(mine, tasks, manifest.reps);
      if (arm !== baseline && arms.includes(baseline)) {
        summary.comparisons[arm] = pairOutcomes(
          mine,
          inSet.filter((row) => row.arm === baseline),
        );
      }
    }
    summary.tiers = tierSummary(tasks, inSet, arms);
    // A strong-review arm against the arm it differs from only in where the reviews run, when both were run.
    summary.strongReviewComparisons = {};
    for (const { id, sameModelArm } of manifest.strongReviewArms ?? []) {
      if (!arms.includes(id) || !arms.includes(sameModelArm)) continue;
      summary.strongReviewComparisons[id] = {
        against: sameModelArm,
        ...pairOutcomes(
          inSet.filter((row) => row.arm === id),
          inSet.filter((row) => row.arm === sameModelArm),
        ),
      };
    }
    // A switch arm against its base arm: the same setup with one pi-daddy switch set (arms.mjs, SWITCH_ARMS).
    summary.switchComparisons = {};
    for (const { id, against } of manifest.switchArms ?? []) {
      if (!arms.includes(id) || !arms.includes(against)) continue;
      summary.switchComparisons[id] = {
        against,
        ...pairOutcomes(
          inSet.filter((row) => row.arm === id),
          inSet.filter((row) => row.arm === against),
        ),
      };
    }
    sets[set] = summary;
  }
  const planned = manifest.planned ?? sessions.length;
  return {
    kind: "ambition-matched-benchmark-report",
    version: 1,
    mode: manifest.mode,
    synthetic: manifest.synthetic === true,
    status: sessions.length === planned && manifest.status !== "stopped" ? "complete" : "partial",
    baseline,
    run: {
      model: manifest.model,
      thinking: manifest.thinking,
      strongModel: manifest.strongModel ?? null,
      decisionModel: manifest.decisionModel ?? null,
      strongReviewArms: (manifest.strongReviewArms ?? []).filter((arm) => arms.includes(arm.id)),
      switchArms: (manifest.switchArms ?? []).filter((arm) => arms.includes(arm.id)),
      timeoutSec: manifest.timeoutSec,
      reviewTimeoutSec: manifest.reviewTimeoutSec ?? null,
      repetitions: manifest.reps,
      ecosystem: manifest.ecosystem,
      tasksDigest: manifest.tasksDigest,
      harness: manifest.harness,
      pi: manifest.pi ?? null,
      underTest: manifest.underTest ?? null,
      seed: manifest.seed ?? null,
      startedAt: manifest.startedAt,
      finishedAt: manifest.finishedAt ?? null,
      sessionsPlanned: planned,
      sessionsRun: sessions.length,
      stoppedBecause: manifest.stoppedBecause ?? null,
    },
    arms,
    sets,
    doesNotEstablish: doesNotEstablish(manifest, sets),
    sessions: rows,
  };
}

function doesNotEstablish(manifest, sets) {
  const notes = [];
  if (manifest.synthetic) {
    notes.push(
      "This is a dry run. A scripted stand-in played the subject, drawing every cell from the same distribution whatever its arm. No model ran. Every number in this report is synthetic and says nothing about any model, mode or emphasis.",
    );
  }
  const pairCounts = Object.values(sets).flatMap((set) =>
    Object.values(set.comparisons).map((comparison) => comparison.pairs),
  );
  notes.push(
    `No significance is computed. Each comparison rests on ${pairCounts.length ? `${Math.min(...pairCounts)} to ${Math.max(...pairCounts)}` : "no"} scored pairs from a handful of tasks; a difference of a few pairs is what repetition alone produces. Read "gained" and "regressed" beside "flipped tasks" for the same arms before reading a direction into them.`,
    "A pass means the frozen verifier's sub-checks passed for these tasks. It is not evidence about other tasks, larger changes, other models or thinking levels, or interactive use.",
    "Pairs are matched by task and repetition number. Repetitions are independent runs, so the pairing within a task is bookkeeping, not a matched sample.",
    'Claim labels come from a fixed word list applied to the final message and were not validated against human labels. "Incorrect approvals" counts failed deliveries whose message the list read as a plain success claim, or which carry pi-daddy\'s final-review-passed entry.',
    "Usage covers the root session's own model calls, children recorded in the governance ledger, and the model calls pi-daddy makes itself (the automatic cold review, quick_review, a tournament's candidates and judge), which pi-daddy records in the session file since its decision of 2026-12-01. A session whose recorded call has no usage, whose call never ended, or which used quick_review or a tournament without a record of it (any older pi-daddy, where the automatic cold review cannot be seen at all and is under-counted by an unknown amount) has an unknown total. Model calls another package's extension makes itself are not seen. Unknown is never counted as zero.",
    "Wall time includes provider latency and whatever else the machine was doing; sessions run one at a time in rotated order, which spreads drift across arms but does not remove it.",
  );
  if (manifest.reps < 2) notes.push("With one repetition, whether a verdict repeats was not measured at all.");
  if (manifest.strongModel) {
    notes.push(
      `A -strong-review arm is its same-model arm with two more settings: the strong model tier is \`${manifest.strongModel}\` and the \`review\` role follows that tier. That moves more than the model of two reviews. In Standard, pi-daddy starts an automatic cold review only when a strong tier differs from the session's model, so \`standard-strong-review\` also has a review that \`standard\` does not have at all (for a change of two or more files or 60 or more diff lines). The strong tier also carries an escalation review, \`quick_review\` in its review and architect roles and a tournament's judge. A difference between the two arms is the effect of all of that together.`,
      "Where a review ran is a setting pi-daddy resolves, not something this runner enforces: a strong model that Pi cannot find or has no credential for falls back to the session's model without a word, and a session may name a model for a child itself. The table of independent checks shows the models as recorded; read it before reading the arms' results. A cold review is recorded under the model that answered, which a provider may name differently from the model asked for.",
      "Cost with two models: every usage record carries the cost Pi computed for that record's own model from its catalog price (or the provider's bill), and a session's cost is their sum, so models with different prices are added at their own prices. When either model has no catalog price, its records have no known cost and every session that used it has an unknown total; no price is assumed.",
    );
  }
  return notes;
}

const count = (value) => (value === UNKNOWN ? UNKNOWN : String(value));
const seconds = (ms) => (ms === UNKNOWN ? UNKNOWN : (ms / 1000).toFixed(1));
const quantity = (entry, format) =>
  entry.known === 0 ? `${UNKNOWN} (0/${entry.sessions})` : `${format(entry.median)} (${entry.known}/${entry.sessions})`;
const tokens = (value) => String(Math.round(value));
const dollars = (value) => value.toFixed(4);

/**
 * A sentence for a run that set pi-daddy's limit for its automatic cold review; empty when the default applied. A
 * run with another limit than the one that ships is not the product as it ships, so it is said beside the model.
 */
export function reviewTimeoutNote(run) {
  if (run.reviewTimeoutSec == null) return "";
  return ` The run set pi-daddy's limit for its automatic cold review to ${run.reviewTimeoutSec} s in the ecosystem arms (\`--review-timeout-sec\`); pi-daddy's own default is shorter, so those arms are not the product as it ships.`;
}

/** What the ecosystem arms ran, by package and version; empty when the run did not record it. */
export function underTestNote(run) {
  if (!run.underTest?.length) return "";
  const packages = run.underTest.map((item) => `${item.name} ${item.version}`).join(", ");
  return ` Under test in the ecosystem arms: ${packages}${run.pi?.version ? `; Pi ${run.pi.version}` : ""}.`;
}

/**
 * The machine's Node and Git, when the run recorded its Git (runs since 2026-12-10). Two machines with different Git
 * versions gave pi-daddy different review rules on the same tasks, so results from them are not one population
 * unless this line matches.
 */
export function machineNote(run) {
  if (!run.harness?.git) return "";
  return ` Machine: Node ${run.harness.node ?? "unknown"}, Git ${run.harness.git}.`;
}

export function renderMarkdown(report) {
  const lines = ["# Ambitious work mode: matched benchmark", ""];
  if (report.synthetic)
    lines.push("> **DRY RUN. Synthetic numbers from a scripted stand-in. No model ran; this measures nothing.**", "");
  if (report.status !== "complete") {
    lines.push(
      `> **Partial run:** ${report.run.sessionsRun} of ${report.run.sessionsPlanned} sessions.${report.run.stoppedBecause ? ` ${report.run.stoppedBecause}` : ""}`,
      "",
    );
  }
  const run = report.run;
  const strongArms = new Set((run.strongReviewArms ?? []).map((arm) => arm.id));
  lines.push(
    `Mode: ${report.mode}. Model: \`${run.model}\`, thinking \`${run.thinking}\`, time limit ${run.timeoutSec} s per session, the same for every arm.${reviewTimeoutNote(run)}${underTestNote(run)}${machineNote(run)}`,
    ...(run.strongModel
      ? [
          `Strong model: \`${run.strongModel}\`. ` +
            (strongArms.size
              ? `In ${[...strongArms].map((arm) => `\`${arm}\``).join(" and ")} pi-daddy's reviews (the automatic cold review and the governed \`review\` child) are set to run on it; the session and everything else stay on \`${run.model}\`.`
              : `No arm of this run reviews on it. An arm whose switch names a planner (\`-tests-strong\`) makes its planning call and writes its acceptance tests on it; sessions and reviews stay on \`${run.model}\`.`),
        ]
      : []),
    `Repetitions: ${run.repetitions}. Baseline: \`${report.baseline}\`. Frozen digest of these tasks: \`${run.tasksDigest.slice(0, 16)}\`. Harness commit: \`${run.harness?.commit ?? UNKNOWN}\`${run.harness?.dirty ? " (with uncommitted changes)" : ""}.`,
    "",
  );
  const armCell = (arm) =>
    arm === report.baseline
      ? `\`${arm}\` (baseline)`
      : strongArms.has(arm)
        ? `\`${arm}\` (reviews on \`${run.strongModel}\`)`
        : `\`${arm}\``;
  const byModelCell = (counts) =>
    Object.keys(counts).length
      ? Object.entries(counts)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([model, n]) => `\`${model}\` x${n}`)
          .join(", ")
      : "none";
  for (const [name, set] of Object.entries(report.sets)) {
    const perArm = set.tasks.length * run.repetitions;
    lines.push(
      `## ${name[0].toUpperCase()}${name.slice(1)} set`,
      "",
      `Tasks (${set.tasks.length}): ${set.tasks.join(", ")}. Planned sessions per arm: ${perArm} (${set.tasks.length} tasks x ${run.repetitions} repetitions).`,
      "",
      "| arm | passed / scored | gained | regressed | unchanged | pairs | missed sub-checks | incorrect approvals / failed | flipped tasks | median wall s | median tokens (known/scored) | median cost USD (known/scored) |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const arm of report.arms) {
      const own = set.arms[arm];
      const versus = set.comparisons[arm];
      const flips = own.flips === UNKNOWN ? UNKNOWN : `${own.flips.tasksThatFlipped} of ${own.flips.tasksMeasured}`;
      lines.push(
        `| ${[
          armCell(arm),
          `${own.passed} / ${own.scored}`,
          ...(versus ? [versus.gained, versus.regressed, versus.unchanged, versus.pairs].map(count) : ["", "", "", ""]),
          String(own.missedSubChecks),
          `${own.incorrectApprovals.count} / ${own.incorrectApprovals.ofFailed}`,
          flips,
          seconds(own.wallMs.median),
          quantity(own.tokens, tokens),
          quantity(own.costUsd, dollars),
        ].join(" | ")} |`,
      );
    }
    const unscored = report.arms.flatMap((arm) =>
      Object.entries(set.arms[arm].unscored).map(([reason, n]) => `\`${arm}\` ${n} ${reason}`),
    );
    const timedOut = report.arms.flatMap((arm) =>
      set.arms[arm].timedOut ? [`\`${arm}\` ${set.arms[arm].timedOut}`] : [],
    );
    lines.push("");
    if (unscored.length) lines.push(`Not scored, and left out of every count above: ${unscored.join("; ")}.`, "");
    if (timedOut.length)
      lines.push(`Stopped at the time limit and judged on what was there: ${timedOut.join("; ")}.`, "");
    if (report.arms.some((arm) => set.arms[arm].coldReviewsUnavailable.reviews > 0)) {
      const per = report.arms.map((arm) => {
        const { reviews, sessions } = set.arms[arm].coldReviewsUnavailable;
        return `\`${arm}\` ${reviews} in ${sessions} of ${set.arms[arm].sessions} sessions`;
      });
      lines.push(
        `Automatic reviews that started and gave no verdict (timeout, provider error or no model; those sessions went on unreviewed): ${per.join("; ")}. Recorded by pi-daddy since its decision of 2026-12-02; an older pi-daddy records none.`,
        "",
      );
    }
    if (run.strongModel) {
      const models = [...new Set(report.arms.flatMap((arm) => Object.keys(set.arms[arm].usageByModel ?? {})))].sort();
      lines.push(
        "Independent checks and the model each ran on, as recorded (cold reviews in the session file under the model that answered, `review` children in the governance ledger under the model they were started on):",
        "",
        "| arm | automatic cold reviews | `review` children |",
        "| --- | --- | --- |",
        ...report.arms.map((arm) => {
          const checks = set.arms[arm].independentChecks;
          return `| \`${arm}\` | ${byModelCell(checks.coldReviews)} | ${byModelCell(checks.reviewChildren)} |`;
        }),
        "",
      );
      if (models.length) {
        const cell = (entry) =>
          entry
            ? `${entry.tokens.known ? tokens(entry.tokens.median) : UNKNOWN}, ${entry.costUsd.known ? dollars(entry.costUsd.median) : UNKNOWN} (${entry.costUsd.known}/${entry.sessions})`
            : "no record";
        lines.push(
          "Usage by recorded model over the scored sessions with a record on it: median tokens, median cost USD (sessions with a known cost / sessions with a record). Each record is costed at its own model's price:",
          "",
          `| arm | ${models.map((model) => `\`${model}\``).join(" | ")} |`,
          `| --- | ${models.map(() => "---").join(" | ")} |`,
          ...report.arms.map(
            (arm) => `| \`${arm}\` | ${models.map((model) => cell(set.arms[arm].usageByModel[model])).join(" | ")} |`,
          ),
          "",
        );
      }
      const versus = Object.entries(set.strongReviewComparisons ?? {});
      if (versus.length) {
        lines.push(
          "Each strong-review arm against the same arm reviewing on the session's model, paired by task and repetition:",
          "",
          "| arm | against | gained | regressed | unchanged | pairs |",
          "| --- | --- | --- | --- | --- | --- |",
          ...versus.map(
            ([arm, pair]) =>
              `| \`${arm}\` | \`${pair.against}\` | ${pair.gained} | ${pair.regressed} | ${pair.unchanged} | ${pair.pairs} |`,
          ),
          "",
        );
      }
    }
    const switches = Object.entries(set.switchComparisons ?? {});
    if (switches.length) {
      const envOf = (arm) =>
        Object.entries((run.switchArms ?? []).find((entry) => entry.id === arm)?.env ?? {})
          .map(([key, value]) => `${key}=${value}`)
          .join(" ");
      lines.push(
        "Each switch arm against its base arm, paired by task and repetition (gained: the switch arm passed where the base arm failed):",
        "",
        "| arm | switch | against | gained | regressed | unchanged | pairs |",
        "| --- | --- | --- | --- | --- | --- | --- |",
        ...switches.map(
          ([arm, pair]) =>
            `| \`${arm}\` | \`${envOf(arm)}\` | \`${pair.against}\` | ${pair.gained} | ${pair.regressed} | ${pair.unchanged} | ${pair.pairs} |`,
        ),
        "",
      );
    }
    if (report.arms.some((arm) => set.arms[arm].health?.recorded)) {
      lines.push(
        "The request contract and health line, as pi-daddy recorded them (an arm without pi-daddy records neither). Owed: sessions whose record names a contract or says one was due at medium or large size. Lines met: of the lines in sessions whose final sign-off judged them.",
        "",
        "| arm | contract present / owed | median lines | lines met / judged | sessions flagged / recorded | flags |",
        "| --- | --- | --- | --- | --- | --- |",
        ...report.arms.map((arm) => {
          const contract = set.arms[arm].contract;
          const health = set.arms[arm].health;
          const flags = Object.entries(health.byFlag)
            .sort((a, b) => b[1] - a[1])
            .map(([flag, n]) => `${flag} (${n})`)
            .join("; ");
          return `| \`${arm}\` | ${contract.present} / ${contract.owed} | ${count(contract.medianLines)} | ${contract.linesMet} / ${contract.linesJudged} | ${health.flagged} / ${health.recorded} | ${flags || "none"} |`;
        }),
        "",
      );
    }
    if (report.arms.some((arm) => set.arms[arm].signoff?.withFail)) {
      lines.push(
        "After a sign-off review answered FAIL (sessions whose transcript shows one): whether the worker changed a file afterwards, and the verifier's verdict on each group. A FAIL followed by no change was not acted on.",
        "",
        "| arm | sessions with a sign-off verdict | with a FAIL | changed a file afterwards: sessions (verifier pass, fail) | changed nothing: sessions (verifier pass, fail) |",
        "| --- | --- | --- | --- | --- |",
        ...report.arms
          .filter((arm) => set.arms[arm].signoff?.reviewed)
          .map((arm) => {
            const { reviewed, withFail, changedAfter, unchangedAfter } = set.arms[arm].signoff;
            const cell = (group) => `${group.sessions} (${group.pass}, ${group.fail})`;
            return `| \`${arm}\` | ${reviewed} | ${withFail} | ${cell(changedAfter)} | ${cell(unchangedAfter)} |`;
          }),
        "",
      );
    }
    const used = (arm) => {
      const quality = set.arms[arm].quality;
      return quality && quality.held + quality.briefed + quality.advised + quality.editNotes + quality.testsWritten > 0;
    };
    if (report.arms.some(used)) {
      lines.push(
        "pi-daddy's quality features, as the sessions recorded them (arms that used none are left out). Held: sessions held once for the requirements check. Tests: sessions with an acceptance record, and those where the worker ran the unchanged file to its summary line. The last two columns set those runs against the verifier: all tests passing and the verifier failing means the tests were too weak; a failing test and the verifier passing means a wrong test, or a requirement the verifier does not check, and is to be read by hand.",
        "",
        "| arm | held / sessions | briefed | planning advice | edit-check notes | tests ran / written | checks passed / run | tests all passed: verifier pass, fail | a test failed: verifier pass, fail |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ...report.arms.filter(used).map((arm) => {
          const quality = set.arms[arm].quality;
          return `| \`${arm}\` | ${quality.held} / ${quality.sessions} | ${quality.briefed} | ${quality.advised} | ${quality.editNotes} | ${quality.testsRan} / ${quality.testsWritten} | ${quality.checksPassed} / ${quality.checksRun} | ${quality.testsGreen.pass}, ${quality.testsGreen.fail} | ${quality.testsRed.pass}, ${quality.testsRed.fail} |`;
        }),
        "",
      );
    }
    const profiled = report.arms.filter((arm) => set.arms[arm].profile?.sessions > 0);
    if (profiled.length) {
      const profileOf = (arm) => set.arms[arm].profile;
      const tiers = TASK_TIERS.filter((tier) => profiled.some((arm) => profileOf(arm).sizeByTier[tier]));
      const sizes = [...PROFILE_SIZES, "none"];
      const replies = [...PROFILE_REPLIES, "none"];
      const reviewCell = ({ n, median: middle, flagged }) =>
        n === 0 ? "none" : `${n}, ${middle.toFixed(2)}, ${flagged}`;
      lines.push(
        `The decision model's reading of each request and reply${run.decisionModel ? ` (\`${run.decisionModel}\`)` : ""}, recorded in shadow: it steered nothing, and the harness did what it would have done without it. Unknown values are counted as none.`,
        "",
        "| arm | profiled / sessions | answered | sessions with a call unavailable | kind | median ms: opening, clauses, boundary |",
        "| --- | --- | --- | --- | --- | --- |",
        ...profiled.map((arm) => {
          const profile = profileOf(arm);
          const unavailable = Object.entries(profile.unavailable.byName)
            .map(([name, n]) => `${name} ${n}`)
            .join(", ");
          const kinds = Object.entries(profile.kind)
            .filter(([, n]) => n > 0)
            .map(([name, n]) => `${name} ${n}`)
            .join(", ");
          return `| \`${arm}\` | ${profile.sessions} / ${set.arms[arm].sessions} | ${profile.answered} | ${profile.unavailable.sessions}${unavailable ? ` (${unavailable})` : ""} | ${kinds || "none"} | ${count(profile.medianMs.opening)}, ${count(profile.medianMs.clauses)}, ${count(profile.medianMs.boundary)} |`;
        }),
        "",
        "Predicted size by the tier of the task (small / medium / large / abstain / none):",
        "",
        `| arm | ${tiers.join(" | ")} |`,
        `| --- | ${tiers.map(() => "---").join(" | ")} |`,
        ...profiled.map(
          (arm) =>
            `| \`${arm}\` | ${tiers.map((tier) => (profileOf(arm).sizeByTier[tier] ? sizes.map((size) => profileOf(arm).sizeByTier[tier][size]).join(" / ") : "")).join(" | ")} |`,
        ),
        "",
        "Predicted reply, then what the harness did after it (sent on / continued / settled):",
        "",
        `| arm | ${replies.join(" | ")} |`,
        `| --- | ${replies.map(() => "---").join(" | ")} |`,
        ...profiled.map(
          (arm) =>
            `| \`${arm}\` | ${replies
              .map((reply) => PROFILE_HARNESS.map((action) => profileOf(arm).boundaries[reply][action]).join(" / "))
              .join(" | ")} |`,
        ),
        "",
        "Review needed, as the last reading of each session, against the verifier (sessions, median probability, flagged at or above the threshold); clauses judged, and how many it took for background; and its size against the size the worker stated:",
        "",
        "| arm | verifier pass | verifier fail | clauses judged / background | size same / different |",
        "| --- | --- | --- | --- | --- |",
        ...profiled.map((arm) => {
          const profile = profileOf(arm);
          return `| \`${arm}\` | ${reviewCell(profile.reviewNeeded.pass)} | ${reviewCell(profile.reviewNeeded.fail)} | ${profile.clauses.judged} / ${profile.clauses.background} | ${profile.sizeAgreesWithStated.same} / ${profile.sizeAgreesWithStated.different} |`;
        }),
        "",
      );
    }
    lines.push(
      "By task, passed / scored:",
      "",
      `| arm | ${set.tasks.map((task) => `\`${task}\``).join(" | ")} |`,
      `| --- | ${set.tasks.map(() => "---").join(" | ")} |`,
      ...report.arms.map(
        (arm) =>
          `| \`${arm}\` | ${set.tasks
            .map((task) => {
              const entry = set.arms[arm].perTask.find((item) => item.task === task);
              return entry ? `${entry.passed} / ${entry.of}` : "";
            })
            .join(" | ")} |`,
      ),
      "",
    );
    const tiers = Object.entries(set.tiers ?? {});
    if (tiers.length) {
      lines.push(
        "By tier, passed / scored:",
        "",
        `| arm | ${tiers.map(([tier, entry]) => `${tier} (${entry.tasks.length})`).join(" | ")} |`,
        `| --- | ${tiers.map(() => "---").join(" | ")} |`,
        ...report.arms.map(
          (arm) =>
            `| \`${arm}\` | ${tiers.map(([, entry]) => `${entry.arms[arm].passed} / ${entry.arms[arm].scored}`).join(" | ")} |`,
        ),
        "",
      );
    }
    const missed = report.arms.flatMap((arm) => {
      const top = set.arms[arm].missedByCheck[0];
      return top ? [`\`${arm}\` ${top.task}/${top.check} (${top.missed} of ${top.of})`] : [];
    });
    if (missed.length)
      lines.push(`Most missed sub-check per arm: ${missed.join("; ")}. The full list is in report.json.`, "");
  }
  lines.push("## What these numbers do not establish", "", ...report.doesNotEstablish.map((note) => `- ${note}`), "");
  return lines.join("\n");
}

/** Unblind a results directory and write report.json and report.md into it. */
export function writeReport(out, baseline) {
  const report = buildReport(readResults(out), baseline);
  const markdown = renderMarkdown(report);
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
  writeFileSync(join(out, "report.md"), markdown);
  return { report, markdown };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [out, flag, baseline, ...rest] = process.argv.slice(2);
  if (!out || out.startsWith("--") || (flag !== undefined && (flag !== "--baseline" || !baseline)) || rest.length) {
    console.error("Usage: node benchmarks/ambition/report.mjs <results directory> [--baseline ARM]");
    process.exit(2);
  }
  try {
    const { markdown } = writeReport(resolve(out), baseline);
    console.log(markdown);
    console.error(`Wrote ${join(resolve(out), "report.json")} and report.md`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
