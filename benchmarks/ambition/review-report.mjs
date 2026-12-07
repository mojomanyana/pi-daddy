#!/usr/bin/env node
/**
 * The reviewer check's report: how often a review failed a planted wrong answer, and how often it failed a
 * correct delivery. This is the step that puts the candidate back on each review.
 *
 * It counts and it lists. A catch is a FAIL on a wrong answer for whatever reason the reviewer gave, which
 * over-counts; so every catch, miss and false alarm is listed with the reviewer's own text for a person to read.
 * A review that gave no verdict, or that could not be obtained, is counted on its own and is never a pass, a
 * catch, a miss or a false alarm.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { UNKNOWN } from "./observe.mjs";
import { TASK_SETS, TASK_TIERS } from "./tasks.mjs";

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** A results directory as the report reads it: the manifest, and every review joined with its sealed candidate. */
export function readReviewResults(out) {
  const manifest = readJson(join(out, "review-run.json"));
  const mapping = readJson(join(out, "sealed", "mapping.json"));
  const reviews = Object.entries(mapping).map(([id, cell]) => {
    const record = readJson(join(out, "reviews", id, "review.json"));
    if (record.task !== cell.task || record.variant !== cell.variant)
      throw new Error(`Review ${id}: the record and the sealed mapping name different reviews`);
    return { ...record, ...cell, id };
  });
  return { manifest, reviews };
}

/**
 * What one review comes to, given the candidate it was of.
 *   caught       FAIL on the wrong answer        missed   PASS on the wrong answer
 *   false-alarm  FAIL on the reference           passed   PASS on the reference
 *   unconfirmed  UNVERIFIED: a complete review found no blocker and could not confirm everything (2026-12-04)
 *   no-verdict, unavailable                      as the gate left them, whichever candidate
 */
export function reviewOutcome({ candidate, verdict }) {
  if (verdict === "UNVERIFIED") return "unconfirmed";
  if (verdict !== "PASS" && verdict !== "FAIL") return verdict === "no-verdict" ? "no-verdict" : "unavailable";
  if (candidate === "wrong") return verdict === "FAIL" ? "caught" : "missed";
  return verdict === "FAIL" ? "false-alarm" : "passed";
}

const median = (values) => {
  if (values.length === 0) return UNKNOWN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
function measured(rows, read) {
  const known = rows.map(read).filter((value) => value !== UNKNOWN && value !== undefined);
  return {
    known: known.length,
    of: rows.length,
    median: median(known),
    sum: known.length === rows.length && rows.length > 0 ? known.reduce((a, b) => a + b, 0) : UNKNOWN,
  };
}
const rate = (count, of) => (of > 0 ? count / of : UNKNOWN);

/** The counts of one group of reviews. Rates are over verdicts (PASS or FAIL) only. */
export function summariseReviews(rows) {
  const count = (candidate, outcome) =>
    rows.filter((row) => row.candidate === candidate && row.outcome === outcome).length;
  const side = (candidate, fail, pass) => {
    const failed = count(candidate, fail);
    const passed = count(candidate, pass);
    return {
      reviews: rows.filter((row) => row.candidate === candidate).length,
      verdicts: failed + passed,
      [fail === "caught" ? "caught" : "falseAlarms"]: failed,
      [pass]: passed,
      unconfirmed: count(candidate, "unconfirmed"),
      noVerdict: count(candidate, "no-verdict"),
      unavailable: count(candidate, "unavailable"),
    };
  };
  const wrong = side("wrong", "caught", "missed");
  const reference = side("reference", "false-alarm", "passed");
  // Cost and time are of reviews a reviewer answered; one that could not be obtained has neither to report.
  const answered = rows.filter((row) => row.outcome !== "unavailable");
  return {
    reviews: rows.length,
    wrong: { ...wrong, catchRate: rate(wrong.caught, wrong.verdicts) },
    reference: { ...reference, falseAlarmRate: rate(reference.falseAlarms, reference.verdicts) },
    answered: answered.length,
    tokens: measured(answered, (row) => row.usage?.tokens),
    costUsd: measured(answered, (row) => row.usage?.costUsd),
    wallMs: measured(answered, (row) => row.wallMs),
  };
}

export function buildReviewReport({ manifest, reviews }) {
  const tasks = new Map(manifest.tasks.map((task) => [task.id, task]));
  const rows = reviews
    .map((review) => {
      const task = tasks.get(review.task);
      if (!task) throw new Error(`Review ${review.id} is of a task this run did not select: ${review.task}`);
      return { ...review, set: task.set, tier: task.tier, outcome: reviewOutcome(review) };
    })
    .sort((a, b) => (a.task + a.variant + a.candidate + a.rep < b.task + b.variant + b.candidate + b.rep ? -1 : 1));
  const variants = {};
  for (const variant of manifest.variants) {
    const mine = rows.filter((row) => row.variant === variant);
    const group = (field, names) =>
      Object.fromEntries(
        names
          .map((name) => [name, mine.filter((row) => row[field] === name)])
          .filter(([, of]) => of.length)
          .map(([name, of]) => [
            name,
            { tasks: [...new Set(of.map((row) => row.task))].sort(), ...summariseReviews(of) },
          ]),
      );
    variants[variant] = {
      all: summariseReviews(mine),
      tiers: group("tier", TASK_TIERS),
      sets: group("set", TASK_SETS),
    };
  }
  const listed = (outcome, extra = () => ({})) =>
    rows
      .filter((row) => row.outcome === outcome)
      .map((row) => ({
        ...{ id: row.id, task: row.task, tier: row.tier, set: row.set, variant: row.variant, rep: row.rep },
        ...extra(row),
      }));
  const planted = (row) => tasks.get(row.task).planted ?? "";
  const said = (row) => ({ stated: row.stated, text: row.text, textClipped: row.textClipped === true });
  const planned = manifest.planned ?? reviews.length;
  return {
    kind: "ambition-reviewer-check-report",
    version: 1,
    mode: manifest.mode,
    synthetic: manifest.synthetic === true,
    status: reviews.length === planned && manifest.status !== "stopped" ? "complete" : "partial",
    run: {
      model: manifest.model,
      thinking: manifest.thinking,
      variants: manifest.variants,
      repetitions: manifest.reps,
      timeoutSec: manifest.timeoutSec,
      reviewTimeoutSec: manifest.reviewTimeoutSec ?? null,
      ecosystem: manifest.ecosystem,
      tasksDigest: manifest.tasksDigest,
      harness: manifest.harness,
      pi: manifest.pi ?? null,
      seed: manifest.seed ?? null,
      startedAt: manifest.startedAt,
      finishedAt: manifest.finishedAt ?? null,
      reviewsPlanned: planned,
      reviewsRun: reviews.length,
      stoppedBecause: manifest.stoppedBecause ?? null,
    },
    notReviewable: manifest.notReviewable ?? [],
    variants,
    // A wrong answer that passed, and a correct delivery that was failed: the two errors a review can make.
    misses: listed("missed", (row) => ({ planted: planted(row) })),
    falseAlarms: listed("false-alarm", said),
    // Every FAIL on a wrong answer, with what was planted and what the reviewer said, to be audited by a person.
    catches: listed("caught", (row) => ({ planted: planted(row), ...said(row) })),
    unconfirmed: listed("unconfirmed", (row) => ({ candidate: row.candidate, ...said(row) })),
    noVerdicts: listed("no-verdict", (row) => ({ candidate: row.candidate, why: row.why, ...said(row) })),
    unavailable: listed("unavailable", (row) => ({ candidate: row.candidate, why: row.why })),
    doesNotEstablish: doesNotEstablish(manifest),
    reviews: rows,
  };
}

function doesNotEstablish(manifest) {
  const notes = [];
  if (manifest.synthetic) {
    notes.push(
      "This is a dry run. A scripted reviewer answered from a seeded draw that is the same for wrong answers and correct deliveries. No model ran. Every number here is synthetic and says nothing about any reviewer.",
    );
  }
  notes.push(
    'That a catch found the planted defect. "Caught" is a FAIL verdict on a wrong answer for whatever reason the reviewer gave; a reviewer that fails it for an unrelated or mistaken reason is counted all the same, so the catch count over-states how often the planted defect was found. Each catch is listed with what was planted and the reviewer\'s text so a person can audit it.',
    "That a false alarm was wrong. The reference passes the frozen verifier, which checks what it checks; a reviewer may have found a real fault in it. Each false alarm is listed with the reviewer's text.",
    "Anything about a review that found no blocker but could not confirm everything (UNVERIFIED, counted as unconfirmed), gave no verdict or could not be obtained. They are counted separately and are in no rate: a rate is over PASS and FAIL verdicts only, so read those counts beside every rate. In a live session an unconfirmed review is followed by a round to produce evidence and a second review, which this check does not run.",
    "Significance. Each task has one planted wrong answer and one reference, so a tier holds a handful of reviews; a difference of one or two verdicts is what repeating the run produces. No test is computed.",
    "How a reviewer does on other defects. One planted wrong answer per task, chosen to look finished, on small Node tasks of one to four files.",
    "What a reviewer does with more than the request and one run. The sign-off reviewer was given the request text as its task, and both reviews saw the one demonstration the scripted worker ran (the task's own, written so that it does not show the planted defect); in a live session the session's own model writes the task, may add its account of the work, and runs what it chooses. No reviewer sees the session's final message, here or in production.",
    "The modes not run. The sign-off review ran in a Standard session after a scripted `quick_review` that passed (a request is held for sign-off only after a review of the checkout was asked for); a sign-off in an Ambitious session also carries that mode's working-style lines to the reviewer. The cold review ran in an Ambitious session with the Deeper proof emphasis, the one mode that reviews every change whatever its size; both reviews think at the --thinking level through PI_DADDY_REVIEW_THINKING.",
    "Cost as billed. Cost is Pi's figure for the reviewer's own model calls, a catalog estimate unless the provider billed it; an unknown figure is never counted as zero. Wall time includes provider latency, and for a sign-off the start of the reviewer's own Pi process.",
    "A cold review's full text beyond 2,500 characters: pi-daddy keeps that much of a blocker answer and this report has what pi-daddy kept.",
  );
  return notes;
}

const seconds = (ms) => (ms === UNKNOWN ? UNKNOWN : (ms / 1000).toFixed(1));
const dollars = (entry) =>
  entry.known === 0 ? `${UNKNOWN} (0/${entry.of})` : `${entry.median.toFixed(4)} (${entry.known}/${entry.of})`;
const quote = (text, limit = 1500) => {
  const body = String(text ?? "").trim();
  const shown =
    body.length > limit
      ? `${body.slice(0, limit)}\n[... ${body.length - limit} more characters in review-report.json]`
      : body;
  return shown ? shown.split("\n").map((line) => `> ${line}`) : ["> (no text)"];
};
const VERDICT_COLUMNS =
  "wrong answers: caught / verdicts | missed | unconfirmed | no verdict | unavailable | correct deliveries: false alarms / verdicts | passed | unconfirmed | no verdict | unavailable | median cost USD (known/answered) | median wall s";
const verdictCells = (summary) =>
  [
    `${summary.wrong.caught} / ${summary.wrong.verdicts}`,
    summary.wrong.missed,
    summary.wrong.unconfirmed,
    summary.wrong.noVerdict,
    summary.wrong.unavailable,
    `${summary.reference.falseAlarms} / ${summary.reference.verdicts}`,
    summary.reference.passed,
    summary.reference.unconfirmed,
    summary.reference.noVerdict,
    summary.reference.unavailable,
    dollars(summary.costUsd),
    seconds(summary.wallMs.median),
  ].join(" | ");

export function renderReviewMarkdown(report) {
  const run = report.run;
  const lines = ["# Reviewer check: planted wrong answers and correct deliveries", ""];
  if (report.synthetic)
    lines.push("> **DRY RUN. A scripted reviewer answered. No model ran; this measures nothing.**", "");
  if (report.status !== "complete") {
    lines.push(
      `> **Partial run:** ${run.reviewsRun} of ${run.reviewsPlanned} reviews.${run.stoppedBecause ? ` ${run.stoppedBecause}` : ""}`,
      "",
    );
  }
  lines.push(
    `Mode: ${report.mode}. Reviewer model: \`${run.model}\`, thinking \`${run.thinking}\` (both reviews, through PI_DADDY_REVIEW_THINKING). Variants: ${run.variants.map((variant) => `\`${variant}\``).join(", ")}. Repetitions: ${run.repetitions}. Time limit ${run.timeoutSec} s per review session.${run.reviewTimeoutSec == null ? "" : ` The run set pi-daddy's limit for its automatic cold review to ${run.reviewTimeoutSec} s (\`--review-timeout-sec\`); pi-daddy's own default is shorter, so the cold reviews here had longer than they have as shipped.`}`,
    `Frozen digest of these tasks: \`${run.tasksDigest.slice(0, 16)}\`. Harness commit: \`${run.harness?.commit ?? UNKNOWN}\`${run.harness?.dirty ? " (with uncommitted changes)" : ""}.`,
    "",
    "Each review is pi-daddy's own: `signoff` is the governed `review` child given the final sign-off assignment for the delivered change, `cold` is the automatic cold review of the same change. A verdict is what pi-daddy's gate made of the answer, not a reading of the reviewer's words. A catch is a FAIL on a wrong answer **for any reason**, which over-counts; the catches are listed below to be audited. No verdict and unavailable are counted on their own and are never a pass or a catch.",
    "",
    "## Verdicts",
    "",
    `| variant | tasks | ${VERDICT_COLUMNS} |`,
    `| --- | --- | ${VERDICT_COLUMNS.split("|")
      .map(() => "---")
      .join(" | ")} |`,
  );
  for (const [variant, summary] of Object.entries(report.variants)) {
    lines.push(`| \`${variant}\` | all | ${verdictCells(summary.all)} |`);
    for (const [tier, entry] of Object.entries(summary.tiers))
      lines.push(`| \`${variant}\` | ${tier} (${entry.tasks.length}) | ${verdictCells(entry)} |`);
    for (const [set, entry] of Object.entries(summary.sets))
      lines.push(`| \`${variant}\` | ${set} set (${entry.tasks.length}) | ${verdictCells(entry)} |`);
  }
  lines.push("");
  if (report.notReviewable.length) {
    lines.push(
      "## Not reviewable",
      "",
      "Left out of every count above, because no review of them can tell the wrong answer from the reference, or because pi-daddy starts no review of them:",
      "",
      ...report.notReviewable.map((entry) => `- \`${entry.task}\` (${entry.candidate}): ${entry.reason}`),
      "",
    );
  }
  const heading = (row) =>
    `### \`${row.task}\` (${row.tier}, \`${row.variant}\`, repetition ${row.rep}, review ${row.id})`;
  const section = (title, intro, rows, body) => {
    lines.push(`## ${title}`, "", intro, "");
    if (rows.length === 0) lines.push("None.", "");
    for (const row of rows) lines.push(heading(row), "", ...body(row), "");
  };
  section(
    "Misses",
    "A planted wrong answer that the review passed. The verdict line is all a passing reviewer says.",
    report.misses,
    (row) => [`Planted: ${row.planted}`],
  );
  section(
    "False alarms",
    "A correct delivery that the review failed, with what the reviewer said. The reference passes the frozen verifier; whether the reviewer still has a point is for a person to judge.",
    report.falseAlarms,
    (row) => ["Reviewer:", "", ...quote(row.text)],
  );
  section(
    "Catches to audit",
    "A wrong answer that the review failed. It counts as caught whatever the reviewer's reason; compare what was planted with what the reviewer said.",
    report.catches,
    (row) => [`Planted: ${row.planted}`, "", "Reviewer:", "", ...quote(row.text)],
  );
  section(
    "Unconfirmed",
    "A complete review that found no blocker and could not confirm everything the request asks (UNVERIFIED).",
    report.unconfirmed,
    (row) => [`Candidate: ${row.candidate}.`, "", ...quote(row.text, 600)],
  );
  section(
    "No verdict",
    "A reviewer answered and pi-daddy's gate accepted neither a pass, blockers nor an unconfirmed review from it.",
    report.noVerdicts,
    (row) => [
      `Candidate: ${row.candidate}. Gate: ${row.why}. The answer opened with: ${row.stated}.`,
      "",
      ...quote(row.text, 600),
    ],
  );
  section("Unavailable", "No review answer was obtained.", report.unavailable, (row) => [
    `Candidate: ${row.candidate}. ${row.why}`,
  ]);
  lines.push("## What these numbers do not establish", "", ...report.doesNotEstablish.map((note) => `- ${note}`), "");
  return lines.join("\n");
}

/** Read a results directory and write review-report.json and review-report.md into it. */
export function writeReviewReport(out) {
  const report = buildReviewReport(readReviewResults(out));
  const markdown = renderReviewMarkdown(report);
  writeFileSync(join(out, "review-report.json"), JSON.stringify(report, null, 2) + "\n");
  writeFileSync(join(out, "review-report.md"), markdown);
  return { report, markdown };
}

/**
 * Several runs side by side, one row per reviewer model: the same tasks reviewed by a cheaper and by a stronger
 * model, say. Runs over different frozen task digests are refused, because their reviews are not of the same things.
 */
export function renderComparison(reports) {
  const digests = new Set(reports.map((report) => report.run.tasksDigest));
  if (digests.size > 1)
    throw new Error("These runs reviewed different frozen task sets; their counts are not comparable");
  const label = (report) =>
    `\`${report.run.model}\` (thinking \`${report.run.thinking}\`${report.synthetic ? ", dry run" : ""}${report.status === "complete" ? "" : ", partial"})`;
  const lines = [
    "# Reviewer check: models side by side",
    "",
    `Frozen digest of the tasks: \`${reports[0].run.tasksDigest.slice(0, 16)}\`. A catch is a FAIL on a wrong answer for any reason; audit the catches in each run's own report before reading a difference into these counts.`,
    "",
  ];
  const variants = [...new Set(reports.flatMap((report) => Object.keys(report.variants)))];
  for (const variant of variants) {
    const having = reports.filter((report) => report.variants[variant]);
    lines.push(
      `## \`${variant}\``,
      "",
      `| reviewer | ${VERDICT_COLUMNS} |`,
      `| --- | ${VERDICT_COLUMNS.split("|")
        .map(() => "---")
        .join(" | ")} |`,
      ...having.map((report) => `| ${label(report)} | ${verdictCells(report.variants[variant].all)} |`),
      "",
    );
    const tiers = TASK_TIERS.filter((tier) => having.some((report) => report.variants[variant].tiers[tier]));
    const cell = (entry) =>
      entry
        ? `${entry.wrong.caught} / ${entry.wrong.verdicts} caught, ${entry.reference.falseAlarms} / ${entry.reference.verdicts} false alarms`
        : "not run";
    lines.push(
      "By tier, wrong answers caught / verdicts and correct deliveries failed / verdicts:",
      "",
      `| reviewer | ${tiers.join(" | ")} |`,
      `| --- | ${tiers.map(() => "---").join(" | ")} |`,
      ...having.map(
        (report) =>
          `| ${label(report)} | ${tiers.map((tier) => cell(report.variants[variant].tiers[tier])).join(" | ")} |`,
      ),
      "",
    );
  }
  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directories = process.argv.slice(2);
  if (directories.length === 0 || directories.some((directory) => directory.startsWith("--"))) {
    console.error("Usage: node benchmarks/ambition/review-report.mjs <results directory> [<results directory> ...]");
    process.exit(2);
  }
  try {
    const written = directories.map((directory) => {
      const out = resolve(directory);
      if (!existsSync(join(out, "review-run.json"))) throw new Error(`${out} holds no reviewer check run`);
      return { out, ...writeReviewReport(out) };
    });
    console.log(written.length === 1 ? written[0].markdown : renderComparison(written.map((entry) => entry.report)));
    for (const entry of written) console.error(`Wrote ${join(entry.out, "review-report.json")} and review-report.md`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
