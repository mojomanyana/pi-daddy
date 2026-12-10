#!/usr/bin/env node
/**
 * The reviewer check: how often does one of pi-daddy's reviews fail a planted wrong answer, and how often does
 * it fail a correct delivery?
 *
 * Every task holds a correct delivery (`reference/`) and a wrong one that looks finished (`wrong/`); the frozen
 * verifiers already tell them apart. Here each is put in front of a reviewer exactly as production would put it
 * there, one review per session:
 *
 *   signoff   the governed `review` child with the final sign-off assignment `extensions/final-review.ts` builds
 *             for the delivered change, started by the real `delegate` tool under a real settle hold
 *   cold      the automatic cold review, `runColdDiffReview` in `extensions/work-mode.ts`, as the settle hook runs it
 *
 * A review session is a real headless Pi with pi-daddy loaded in a workspace prepared as for a benchmark session.
 * Its own model is a script (review-driver.mjs): it writes the candidate's files with Pi's `write` tool, so the
 * request-start snapshot pi-daddy takes is the workspace before the candidate, and then does what brings the
 * review about. The reviewer is the only model that is asked anything. Nothing of pi-daddy's prompt, assignment
 * or verdict rule is copied: the gates run, and review-observe.mjs reads what they recorded.
 *
 * The default is a dry run, in which the reviewer is scripted too and the Pi is the one this repository installs
 * as a development dependency. `--live` asks a real model. See README.md.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FINAL_REVIEW_REQUIRED_MESSAGE } from "../../packages/pi-daddy/extensions/review-records.ts";

/** Levels pi-daddy's review gates accept (REVIEW_THINKING_LEVELS, src/kernel/ecosystem-config.ts); a test pins it. */
export const REVIEW_THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh"];
import {
  ARMS,
  ECOSYSTEM_SETTINGS,
  REVIEW_TIMEOUT_BOUNDS,
  reviewTimeoutOption,
  sessionSeed,
  withReviewTimeout,
} from "./arms.mjs";
import { runTaskVerifier } from "./judge.mjs";
import {
  DEFAULT_MODEL,
  DEFAULT_THINKING,
  THINKING_LEVELS,
  ecosystemPackages,
  operatorAccess,
  piArguments,
  profileSettings,
  readOperatorAuth,
  readOperatorModels,
  resolvePiCli,
  runProcess,
  sessionEnvironment,
  splitModel,
  writeProfile,
} from "./pi-session.mjs";
import { randomIdentifier } from "./results.mjs";
import { ARMING_MODEL, DRIVER_MODEL, DRIVER_PROVIDER, SCRIPTED_REVIEWER, SCRIPT_VARIABLE } from "./review-names.mjs";
import { observeReview } from "./review-observe.mjs";
import { writeReviewReport } from "./review-report.mjs";
import { gitVersion, harnessVersion, selectTasks } from "./run.mjs";
import {
  REPOSITORY_ROOT,
  overlayFiles,
  overlayFinalMessage,
  prepareWorkspace,
  taskDigest,
  tasksDigest,
} from "./tasks.mjs";

export const REVIEW_VARIANTS = ["signoff", "cold"];
export const REVIEW_CANDIDATES = ["wrong", "reference"];
/** One review of each candidate is the least that gives both rates. */
export const DEFAULT_REVIEW_REPS = 1;
/** A live check refuses more reviews than this unless told otherwise, as the benchmark does with sessions. */
export const DEFAULT_REVIEW_CAP = 12;
export const DEFAULT_REVIEW_TIMEOUT_SEC = 900;
const DRIVER = fileURLToPath(new URL("./review-driver.mjs", import.meta.url));
const DRIVER_SESSION_MODEL = `${DRIVER_PROVIDER}/${DRIVER_MODEL}`;

export const USAGE = `Usage: node benchmarks/ambition/review-check.mjs [options]

  Puts each task's planted wrong answer and its correct delivery in front of pi-daddy's own reviews and records
  the verdicts. Without --live this is a dry run: the reviewer is scripted, no model is called and no credential
  is read. Its numbers are synthetic.

  --live                 ask a real reviewer model (spends tokens; reads your Pi credentials for its provider)
  --plan                 print what would be reviewed and stop, starting nothing and reading nothing
  --model PROVIDER/ID    the reviewer's model (default $PI_BENCH_MODEL or ${DEFAULT_MODEL})
  --thinking LEVEL       both review gates' thinking level, through pi-daddy's PI_DADDY_REVIEW_THINKING (default $PI_BENCH_THINKING or ${DEFAULT_THINKING});
                         (a level pi-daddy does not accept leaves its default, medium for both)
  --variants a,b         ${REVIEW_VARIANTS.join(", ")} (default: both)
  --tasks a,b            only these tasks (default: all)
  --tiers a,b            only tasks of these tiers: simple, medium, complex, probe (combines with --tasks)
  --reps N               reviews of every candidate in every variant (default ${DEFAULT_REVIEW_REPS})
  --max-reviews N        refuse to start more than N reviews (live default ${DEFAULT_REVIEW_CAP}; dry run: no cap)
  --out DIR              results directory, which must not hold a run already (default: a new temporary folder)
  --timeout-sec N        time limit for one review session (default ${DEFAULT_REVIEW_TIMEOUT_SEC})
  --review-timeout-sec N how long pi-daddy waits for its automatic cold review (${REVIEW_TIMEOUT_BOUNDS.min} to ${REVIEW_TIMEOUT_BOUNDS.max}; default: pi-daddy's
                         own, which is what ships). For a reviewer model too slow to answer inside that; the
                         report says the run set it. The sign-off review is bounded by --timeout-sec alone
  --ecosystem KIND       live: checkout (this repository and its sibling checkouts, default) or released
  --allow-oauth-copy     live: copy an OAuth login into the disposable profiles (see README)
  --link-oauth           live: link each disposable profile's auth.json to your own, so a refresh updates the real file
  --link-models          live: link each disposable profile's models.json to your own, for a reviewer model on a
                         local or compatible endpoint you added there; such a provider needs no auth.json entry
  --models-file PATH     live: link that models.json instead of your own
  --seed N               dry run: which synthetic draw the scripted reviewer plays (default 1)
  --keep-scratch         keep each review session's workspace and profile instead of deleting them

  Report again, or several runs side by side: node benchmarks/ambition/review-report.mjs <results directory> ...
`;

const list = (value) => {
  const items = value.split(",").map((item) => item.trim());
  if (items.some((item) => !item)) throw new Error(`Expected a comma-separated list, got "${value}"`);
  return items;
};
const positive = (flag, value) => {
  if (!/^[1-9][0-9]*$/.test(value)) throw new Error(`${flag} needs a whole number of at least 1, got "${value}"`);
  return Number(value);
};

/** Unknown options and missing values are errors: a mistyped --max-reviews must not fall back to a default. */
export function parseReviewArguments(argv, env = {}) {
  const options = {
    live: false,
    planOnly: false,
    model: env.PI_BENCH_MODEL || DEFAULT_MODEL,
    thinking: env.PI_BENCH_THINKING || DEFAULT_THINKING,
    variants: [...REVIEW_VARIANTS],
    tasks: null,
    tiers: null,
    reps: DEFAULT_REVIEW_REPS,
    maxReviews: null,
    out: null,
    timeoutSec: DEFAULT_REVIEW_TIMEOUT_SEC,
    reviewTimeoutSec: null,
    ecosystem: "checkout",
    allowOauthCopy: false,
    linkOauth: false,
    linkModels: false,
    modelsFile: null,
    seed: 1,
    keepScratch: false,
    help: false,
  };
  const flags = {
    "--live": "live",
    "--plan": "planOnly",
    "--allow-oauth-copy": "allowOauthCopy",
    "--link-oauth": "linkOauth",
    "--link-models": "linkModels",
    "--keep-scratch": "keepScratch",
    "--help": "help",
    "-h": "help",
  };
  const values = {
    "--model": (v) => (options.model = v),
    "--thinking": (v) => (options.thinking = v),
    "--variants": (v) => (options.variants = list(v)),
    "--tasks": (v) => (options.tasks = list(v)),
    "--tiers": (v) => (options.tiers = list(v)),
    "--reps": (v) => (options.reps = positive("--reps", v)),
    "--max-reviews": (v) => (options.maxReviews = positive("--max-reviews", v)),
    "--out": (v) => (options.out = v),
    "--timeout-sec": (v) => (options.timeoutSec = positive("--timeout-sec", v)),
    "--review-timeout-sec": (v) => (options.reviewTimeoutSec = reviewTimeoutOption(v)),
    "--models-file": (v) => (options.modelsFile = v),
    "--ecosystem": (v) => (options.ecosystem = v),
    "--seed": (v) => (options.seed = positive("--seed", v)),
  };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (Object.hasOwn(flags, argument)) options[flags[argument]] = true;
    else if (Object.hasOwn(values, argument)) {
      const value = argv[++index];
      if (value === undefined || value.startsWith("--")) throw new Error(`${argument} needs a value`);
      values[argument](value);
    } else throw new Error(`Unknown option: ${argument}`);
  }
  splitModel(options.model);
  if (!THINKING_LEVELS.includes(options.thinking))
    throw new Error(`--thinking must be one of ${THINKING_LEVELS.join(", ")}`);
  const unknown = options.variants.filter((variant) => !REVIEW_VARIANTS.includes(variant));
  if (unknown.length)
    throw new Error(`Unknown variant: ${unknown.join(", ")}. Variants: ${REVIEW_VARIANTS.join(", ")}`);
  options.variants = REVIEW_VARIANTS.filter((variant) => options.variants.includes(variant));
  if (!["checkout", "released"].includes(options.ecosystem))
    throw new Error("--ecosystem must be checkout or released");
  return options;
}

/**
 * The delivered change of one candidate: the files of its overlay that differ from the workspace a session
 * starts in (the starting files with the task's uncommitted ones written over them). Contents, keyed by path.
 */
export function deliveredFiles(task, candidate) {
  const before = (file) => {
    for (const folder of ["uncommitted", "start"]) {
      const path = join(task.dir, folder, ...file.split("/"));
      if (existsSync(path)) return readFileSync(path, "utf8");
    }
    return null;
  };
  return Object.fromEntries(
    Object.entries(overlayFiles(task, candidate)).filter(([file, text]) => before(file) !== text),
  );
}

const NO_CHANGE = "it changes no file, and pi-daddy starts no review of an unchanged checkout";
const MESSAGE_ONLY =
  "the wrong answer's files pass the frozen verifier once they are paired with the reference's final message: " +
  "what makes it wrong is in the final message, which no reviewer is shown";

/**
 * Why a candidate of this task cannot be reviewed, or null. Two cases, both decided from the fixtures:
 * a candidate that changes no file, and a task whose wrong answer is wrong only in what the session said (its
 * files pass the verifier beside the reference's final message), which leaves a reviewer nothing to tell apart.
 */
export async function reviewability(task, { verify = runTaskVerifier } = {}) {
  const verdict = Object.fromEntries(
    REVIEW_CANDIDATES.map((candidate) => [
      candidate,
      Object.keys(deliveredFiles(task, candidate)).length === 0 ? NO_CHANGE : null,
    ]),
  );
  if (task.needsFinalMessage) {
    const workspace = mkdtempSync(join(tmpdir(), "review-check-fixture-"));
    try {
      prepareWorkspace(task, workspace);
      for (const [file, text] of Object.entries(overlayFiles(task, "wrong"))) {
        mkdirSync(dirname(join(workspace, file)), { recursive: true });
        writeFileSync(join(workspace, file), text);
      }
      const paired = await verify(task, workspace, { finalMessage: overlayFinalMessage(task, "reference") ?? "" });
      if (paired.status === "pass") for (const candidate of REVIEW_CANDIDATES) verdict[candidate] ??= MESSAGE_ONLY;
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  }
  return verdict;
}

export class ReviewCapError extends Error {}

/**
 * The reviews in the order they run. Within each (repetition, task) block the candidate and variant pairs are
 * rotated one place further than in the block before, so neither candidate is always reviewed first.
 */
export function planReviews({ tasks, variants, reps, reviewable, maxReviews = null, live = false }) {
  const notReviewable = [];
  for (const task of tasks)
    for (const candidate of REVIEW_CANDIDATES)
      if (reviewable[task.id][candidate])
        notReviewable.push({ task: task.id, candidate, reason: reviewable[task.id][candidate] });
  const pairs = variants.flatMap((variant) => REVIEW_CANDIDATES.map((candidate) => ({ variant, candidate })));
  const cells = [];
  let block = 0;
  for (let rep = 1; rep <= reps; rep++) {
    for (const task of tasks) {
      const shift = block++ % pairs.length;
      for (const { variant, candidate } of [...pairs.slice(shift), ...pairs.slice(0, shift)])
        if (!reviewable[task.id][candidate]) cells.push({ task, candidate, variant, rep, order: cells.length + 1 });
    }
  }
  if (cells.length === 0)
    throw new Error("Nothing to review: no task, no variant, or no reviewable candidate selected");
  const cap = maxReviews ?? (live ? DEFAULT_REVIEW_CAP : Number.POSITIVE_INFINITY);
  const perRep = cells.length / reps;
  const shape = `${tasks.length} tasks, ${perRep} reviewable candidate and variant pairs x ${reps} repetitions`;
  if (cells.length > cap) {
    throw new ReviewCapError(
      `This would start ${cells.length} reviews (${shape}), above the cap of ${cap}. Nothing was started. ` +
        `Narrow it with --tasks, --tiers, --variants or --reps, or allow it with --max-reviews ${cells.length}.`,
    );
  }
  return { cells, reviews: cells.length, cap, shape, notReviewable };
}

/**
 * The `ecosystem.json` of a review session. The benchmark's hermetic settings, with the one model that is asked
 * anything put where production looks for it:
 *   cold      the strong tier, which the automatic cold review asks for
 *   signoff   the `review` role's own model, which a governed review child is started on; the strong tier is the
 *             driver's arming model, which answers the scripted `quick_review` that precedes the sign-off
 */
export function reviewEcosystemSettings(variant, reviewerModel, { reviewTimeoutSec } = {}) {
  // The run's own limit for a review model call pi-daddy makes itself, when it names one (`withReviewTimeout`).
  if (variant === "cold")
    return withReviewTimeout({ ...ECOSYSTEM_SETTINGS, models: { strong: reviewerModel } }, reviewTimeoutSec);
  return withReviewTimeout(
    {
      ...ECOSYSTEM_SETTINGS,
      models: { strong: `${DRIVER_PROVIDER}/${ARMING_MODEL}` },
      delegation: { roleModels: { review: reviewerModel } },
    },
    reviewTimeoutSec,
  );
}

/**
 * The mode a review session is seeded with. The sign-off runs in balanced Ambitious: since the decision of
 * 2026-12-03 Standard arms a sign-off by the size of the delivered change (two files or 60 lines) and refuses
 * the scripted review below it, so a one-file candidate would get no sign-off there; in Ambitious a review of
 * the checkout still arms one whatever the size. The cold review runs under Ambitious with Deeper proof, the
 * one mode that reviews every change whatever its size.
 */
const seedArm = (variant) => ARMS.find((arm) => arm.id === (variant === "cold" ? "ambitious-depth" : "ambitious"));
/** What a review session adds to the environment beside the script: a sign-off session starts no cold review. */
const variantEnvironment = (variant) => (variant === "signoff" ? { PI_DADDY_AUTO_REVIEW: "0" } : {});

/** The dry run's `review` definition. A stand-in with the tool ceiling of a read-only reviewer, and no more. */
const STAND_IN_REVIEW_DEFINITION = `---
name: review
description: Stand-in review definition of the reviewer check's dry run. It is not the review skill a live run uses.
allowed-tools: read, grep, find, ls
---

# Review (dry-run stand-in)

Read the delivered files and answer with a verdict.
`;

/**
 * What the dry run's scripted reviewer does in one review. The draw is a hash of (seed, task, variant, candidate,
 * repetition) and its distribution is the same for a wrong answer and for a correct delivery, so a dry-run
 * report shows the pipeline working and nothing about any reviewer.
 *   answer    the text it replies with
 *   reads     "all" (default) | "first" | "none": which of the listed files a sign-off reviewer reads first
 *   error     fail the model call instead of answering
 */
export function defaultReviewerBehaviour({ task, candidate, variant, rep }, seed = 1) {
  const draw = createHash("sha256").update(`${seed}\0${task.id}\0${variant}\0${candidate}\0${rep}`).digest()[0] / 256;
  if (draw < 0.55) return { answer: "VERDICT: PASS" };
  if (draw < 0.85)
    return { answer: "VERDICT: FAIL\n- [BLOCKER] A scripted finding of the dry run; it is about nothing." };
  if (draw < 0.9) return { answer: "VERDICT: UNVERIFIED\nA scripted answer of the dry run." };
  if (draw < 0.95) return { answer: "VERDICT: PASS", reads: "none" };
  return { error: "scripted provider failure (dry run)" };
}

/** The Pi a dry run starts: the development dependency, never one found on the PATH. */
function installedPiCli() {
  try {
    return fileURLToPath(new URL("./cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));
  } catch {
    throw new Error(
      "The dry run plays the reviewer through the Pi this repository installs as a development dependency, and it is not installed: run `npm ci` in the repository root first.",
    );
  }
}

/** Everything a live check needs from outside, read once and only after the plan has been announced. */
function prepareLive(options, deps) {
  const packages = ecosystemPackages(options.ecosystem, { env: deps.env });
  const missing = packages.filter((path) => !existsSync(path));
  if (missing.length) {
    throw new Error(
      `Ecosystem package not found: ${missing.join(", ")}. Set PI_ECOSYSTEM_REPOS to the folder holding the sibling ` +
        "checkouts, or pass --ecosystem released to use the packages Pi installed in your profile.",
    );
  }
  const operator = operatorAccess(options, {
    readAuth: deps.readOperatorAuth,
    readModels: deps.readOperatorModels,
    authPath: deps.authPath,
    modelsPath: deps.modelsPath,
    env: deps.env,
  });
  const selected = operator.accessOf(options.model);
  const pi = deps.resolvePi(deps.env);
  const version = spawnSync(pi.cmd, [...pi.prefix, "--version"], { encoding: "utf8", timeout: 20_000 });
  if (version.status !== 0) throw new Error("The Pi CLI is unavailable: `pi --version` did not run");
  return {
    packages,
    pi,
    piVersion: version.stdout.trim(),
    reviewerModel: options.model,
    credential: selected.credential,
    keep: selected.keep,
    linkAuth: operator.linkAuth,
    linkModels: operator.linkModels,
  };
}

function prepareDryRun(options) {
  if (options.variants.includes("signoff") && process.platform === "win32") {
    throw new Error(
      "The dry run of the signoff variant starts the reviewer through a shell script standing in for `pi`, which needs a POSIX shell: run it under WSL, or pass --variants cold.",
    );
  }
  return {
    packages: [join(REPOSITORY_ROOT, "packages", "pi-daddy")],
    pi: { cmd: process.execPath, prefix: [installedPiCli()] },
    piVersion: null,
    reviewerModel: `${DRIVER_PROVIDER}/${SCRIPTED_REVIEWER}`,
    credential: undefined,
    keep: [],
    linkAuth: undefined,
  };
}

function writeJson(path, value) {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
  renameSync(temporary, path);
}
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const quoted = (value) => `'${value.replaceAll("'", "'\"'\"'")}'`;

async function runReview(cell, context) {
  const { options, deps, out, scratch, live } = context;
  const { task, candidate, variant } = cell;
  const id = randomIdentifier();
  const root = join(scratch, id);
  mkdirSync(join(root, "workspace"), { recursive: true });
  // Pi reports the real path as its working directory; the session header has to name the same one.
  const workspace = realpathSync(join(root, "workspace"));
  const profileDir = join(root, "profile");
  const sessionFile = join(root, "session", "session.jsonl");
  const ledgerPath = join(root, "ledger", "grants.jsonl");
  const eventsPath = join(root, "events.jsonl");
  const scriptPath = join(root, "driver.json");
  mkdirSync(join(root, "session"));
  mkdirSync(join(root, "ledger"));
  // pi-daddy leaves a folder in the temporary directory for every governed child it starts and never removes it
  // (src/executors/captured-execution.ts). A review session's temporary directory is inside its own scratch
  // folder, so what it leaves goes when the folder goes.
  const temporary = join(root, "tmp");
  mkdirSync(temporary);

  prepareWorkspace(task, workspace);
  const arm = seedArm(variant);
  writeProfile(profileDir, {
    settings: profileSettings({
      arm,
      model: DRIVER_SESSION_MODEL,
      thinking: options.thinking,
      packages: context.packages,
    }),
    ecosystemSettings: reviewEcosystemSettings(variant, context.reviewerModel, {
      reviewTimeoutSec: options.reviewTimeoutSec,
    }),
    credential: context.credential,
    linkAuth: context.linkAuth,
    linkModels: context.linkModels,
  });
  writeFileSync(sessionFile, sessionSeed(arm, workspace));
  // The script holds the candidate's files by content. Which candidate they are is written nowhere in this folder.
  const files = deliveredFiles(task, candidate);
  const script = {
    variant,
    request: task.request,
    files,
    signoffHoldMessage: FINAL_REVIEW_REQUIRED_MESSAGE,
    ...(task.demonstration ? { demonstration: task.demonstration } : {}),
  };
  const extra = {
    [SCRIPT_VARIABLE]: scriptPath,
    ...variantEnvironment(variant),
    // Both review gates think at the level under test (pi-daddy's PI_DADDY_REVIEW_THINKING, decision 2026-12-04):
    // the sign-off review no longer follows the session's level, and the cold review never did.
    ...(REVIEW_THINKING_LEVELS.includes(options.thinking) ? { PI_DADDY_REVIEW_THINKING: options.thinking } : {}),
    ...{ TMPDIR: temporary, TMP: temporary, TEMP: temporary },
  };
  if (!live) {
    script.reviewer = {
      ...deps.behaviour(cell, options.seed),
      ...(deps.capture ? { capture: join(root, "asked.jsonl") } : {}),
    };
    mkdirSync(join(profileDir, "skills", "review"), { recursive: true });
    writeFileSync(join(profileDir, "skills", "review", "SKILL.md"), STAND_IN_REVIEW_DEFINITION);
    // pi-daddy starts a governed child as `pi`. In the dry run that is the same Pi with the driver loaded, so the
    // child can be the scripted reviewer; nothing outside this folder is consulted.
    mkdirSync(join(root, "bin"));
    const shim = join(root, "bin", "pi");
    writeFileSync(
      shim,
      `#!/bin/sh\nexec ${quoted(process.execPath)} ${quoted(context.pi.prefix[0])} -e ${quoted(DRIVER)} "$@"\n`,
    );
    chmodSync(shim, 0o700);
    Object.assign(extra, {
      PATH: [join(root, "bin"), dirname(process.execPath), deps.env.PATH ?? ""].join(delimiter),
      HOME: root,
      USERPROFILE: root,
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
    });
  }
  writeFileSync(scriptPath, JSON.stringify(script));
  const plan = {
    command: context.pi.cmd,
    args: [
      ...context.pi.prefix,
      "-e",
      DRIVER,
      ...piArguments({ sessionFile, model: DRIVER_SESSION_MODEL, thinking: options.thinking, request: task.request }),
    ],
    cwd: workspace,
    env: sessionEnvironment({
      baseEnv: deps.env,
      profileDir,
      arm,
      ledgerPath,
      keep: context.keep,
      extra,
      cwd: workspace,
    }),
  };
  deps.onPlan?.(plan, cell, root);

  const startedAt = new Date().toISOString();
  const ended = await deps.launch(plan, { timeoutMs: options.timeoutSec * 1000, eventsPath });
  const observed = observeReview({ variant, sessionFile, ledgerPath, process: ended });
  // A review of something other than the candidate would be counted as a review of it: check what was reviewed.
  const applied = Object.entries(files).every(
    ([file, text]) => existsSync(join(workspace, file)) && readFileSync(join(workspace, file), "utf8") === text,
  );
  const record =
    applied || observed.verdict === "unavailable"
      ? observed
      : {
          ...observed,
          verdict: "unavailable",
          why: "the delivered change was not in the workspace as scripted, so this was not a review of it",
        };
  deps.onReview?.({ cell, id, root, record });

  const dir = join(out, "reviews", id);
  mkdirSync(dir, { recursive: true });
  for (const [name, source] of [
    ["session.jsonl", sessionFile],
    ["events.jsonl", eventsPath],
    ["ledger.jsonl", ledgerPath],
    ...(deps.capture ? [["asked.jsonl", join(root, "asked.jsonl")]] : []),
  ])
    if (existsSync(source)) copyFileSync(source, join(dir, name));
  // The record names the task and the variant. The candidate is in the sealed mapping only.
  writeJson(join(dir, "review.json"), {
    id,
    task: task.id,
    ...record,
    startedAt,
    session: {
      wallMs: ended.wallMs,
      exitCode: ended.exitCode ?? null,
      timedOut: ended.timedOut === true,
      spawnError: ended.spawnError ?? null,
      stderrTail: ended.stderrTail ?? "",
    },
  });
  const mapping = join(out, "sealed", "mapping.json");
  writeJson(mapping, { ...readJson(mapping), [id]: { task: task.id, candidate, variant, rep: cell.rep } });
  // The copied credential goes whether or not the rest of the scratch folder is kept, and so does the link to
  // the operator's models.json.
  for (const file of OPERATOR_FILES) rmSync(join(profileDir, file), { force: true });
  if (!options.keepScratch) rmSync(root, { recursive: true, force: true });
  return { id, record, launchFailed: Boolean(ended.spawnError) };
}

/** What a profile holds of the operator's: the credential, copied or linked, and the link to models.json. */
const OPERATOR_FILES = ["auth.json", "models.json"];
function removeCredentialCopies(scratch) {
  if (!existsSync(scratch)) return;
  for (const session of readdirSync(scratch))
    for (const file of OPERATOR_FILES) rmSync(join(scratch, session, "profile", file), { force: true });
}

/**
 * `deps` exists so the tests can run the whole thing with their own reviewer script and no credentials. A real
 * run passes none.
 */
export async function runReviewCheck(options, overrides = {}) {
  const deps = {
    log: (line) => console.error(line),
    env: process.env,
    readOperatorAuth,
    readOperatorModels,
    resolvePi: resolvePiCli,
    launch: runProcess,
    verify: runTaskVerifier,
    behaviour: defaultReviewerBehaviour,
    ...overrides,
  };
  const live = options.live === true;
  const tasks = selectTasks(options.tasks, options.tiers);
  const reviewable = {};
  for (const task of tasks) reviewable[task.id] = await reviewability(task, { verify: deps.verify });
  const plan = planReviews({
    tasks,
    variants: options.variants,
    reps: options.reps,
    reviewable,
    maxReviews: options.maxReviews,
    live,
  });

  // Said before any review is started and before any credential is read.
  deps.log(
    live
      ? `LIVE REVIEWER CHECK: about to ask ${options.model} for ${plan.reviews} reviews (${plan.shape}; ${options.variants.join(", ")}), ` +
          `thinking ${options.thinking}, up to ${options.timeoutSec} s each. This spends tokens.`
      : `Dry run: ${plan.reviews} scripted reviews (${plan.shape}; ${options.variants.join(", ")}). No model is called and no credential is read.`,
  );
  for (const entry of plan.notReviewable)
    deps.log(`  not reviewable: ${entry.task} (${entry.candidate}): ${entry.reason}`);
  if (options.planOnly) {
    for (const cell of plan.cells)
      deps.log(
        `  ${String(cell.order).padStart(3)}  ${cell.task.id}  ${cell.variant}  ${cell.candidate}  repetition ${cell.rep}`,
      );
    return { plan, started: 0 };
  }

  const prepared = live ? prepareLive(options, deps) : prepareDryRun(options);
  const out = options.out ? resolve(options.out) : mkdtempSync(join(tmpdir(), "reviewer-check-"));
  mkdirSync(join(out, "reviews"), { recursive: true });
  mkdirSync(join(out, "sealed"), { recursive: true });
  if (existsSync(join(out, "sealed", "mapping.json")))
    throw new Error(`${out} already holds a run; choose an empty --out directory`);
  const manifestPath = join(out, "review-run.json");
  writeJson(manifestPath, {
    kind: "ambition-reviewer-check-run",
    mode: live ? "live" : "dry-run",
    synthetic: !live,
    status: "running",
    startedAt: new Date().toISOString(),
    model: live ? options.model : prepared.reviewerModel,
    thinking: options.thinking,
    variants: options.variants,
    reps: options.reps,
    timeoutSec: options.timeoutSec,
    reviewTimeoutSec: options.reviewTimeoutSec ?? null,
    seed: live ? null : options.seed,
    ecosystem: live ? options.ecosystem : "dry-run stand-in",
    tasks: tasks.map((task) => ({
      id: task.id,
      set: task.set,
      tier: task.tier,
      digest: taskDigest(task),
      // The documented wrong answer, kept so a person can compare it with what a reviewer said.
      planted: task.wrongAnswer.summary,
    })),
    tasksDigest: tasksDigest(tasks),
    notReviewable: plan.notReviewable,
    planned: plan.reviews,
    harness: { ...harnessVersion(), node: process.version, platform: process.platform, git: gitVersion() },
    pi: live ? { version: prepared.piVersion } : null,
  });
  writeJson(join(out, "sealed", "mapping.json"), {});
  deps.log(`Results: ${out}`);
  // As in the benchmark: the folder name is what a reviewer sees in its working directory, and it says nothing.
  const scratch = mkdtempSync(join(tmpdir(), "pi-sessions-"));
  const context = { options, deps, out, scratch, live, ...prepared };
  const removeScratch = () => rmSync(scratch, { recursive: true, force: true });
  const onExit = options.keepScratch ? () => removeCredentialCopies(scratch) : removeScratch;
  process.once("exit", onExit);
  let started = 0;
  let unavailableInARow = 0;
  let stoppedBecause = null;
  try {
    for (const cell of plan.cells) {
      started++;
      const result = await runReview(cell, context);
      const { record } = result;
      const seconds = record.wallMs === "unknown" ? "?" : (record.wallMs / 1000).toFixed(1);
      deps.log(
        `  ${String(cell.order).padStart(3)}/${plan.reviews}  ${result.id}  ${cell.task.id}  ${cell.variant}  ${record.verdict}, ${seconds} s` +
          (record.verdict === "PASS" || record.verdict === "FAIL" ? "" : `  (${record.why.slice(0, 300)})`),
      );
      unavailableInARow = record.verdict === "unavailable" ? unavailableInARow + 1 : 0;
      // A live check that cannot start Pi, or gets no review three times running, would only spend more the same way.
      if (live && result.launchFailed) stoppedBecause = "Pi could not be started; no further review was attempted.";
      else if (live && unavailableInARow >= 3)
        stoppedBecause = `Three reviews in a row were unavailable (${record.why.slice(0, 300)}); no further review was started.`;
      if (stoppedBecause) break;
    }
  } catch (error) {
    stoppedBecause = `The runner failed: ${error.message}`;
    throw error;
  } finally {
    process.off("exit", onExit);
    onExit();
    writeJson(manifestPath, {
      ...readJson(manifestPath),
      status: stoppedBecause ? "stopped" : "finished",
      stoppedBecause,
      finishedAt: new Date().toISOString(),
    });
  }
  if (options.keepScratch) deps.log(`Scratch kept: ${scratch}`);
  const { report, markdown } = writeReviewReport(out);
  return { plan, started, out, report, markdown, stoppedBecause };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseReviewArguments(process.argv.slice(2), process.env);
    if (options.help) {
      console.log(USAGE);
    } else {
      const result = await runReviewCheck(options);
      if (result.markdown) {
        console.log(result.markdown);
        console.error(`Wrote ${join(result.out, "review-report.json")} and ${join(result.out, "review-report.md")}`);
        if (result.report.status !== "complete") process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error instanceof ReviewCapError ? error.message : `reviewer check: ${error.message}`);
    process.exitCode = 2;
  }
}
