#!/usr/bin/env node
/**
 * Matched benchmark for the optional Ambitious work mode: the same tasks, model, thinking level, starting files
 * and time limit in every arm; frozen verifiers; verdicts written under random identifiers.
 *
 * The default is a dry run with a scripted stand-in for Pi. `--live` runs real sessions. See README.md.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ecosystemSettings,
  selectArms,
  sessionSeed,
  unknownArmFeatures,
  usesDecisionModel,
  usesStrongModel,
} from "./arms.mjs";
import { FAKE_SUBJECT, defaultBehaviour, fakeScript } from "./dry-run.mjs";
import { classifyClaim, judge } from "./judge.mjs";
import {
  UNSCORED_OUTCOMES,
  createEventReader,
  readLedger,
  readSession,
  sessionOutcome,
  sessionUsage,
} from "./observe.mjs";
import {
  ecosystemPackages,
  launchPlan,
  packageVersions,
  profileSettings,
  operatorAccess,
  readOperatorAuth,
  readOperatorModels,
  resolvePiCli,
  runProcess,
  sessionEnvironment,
  splitModel,
  writeProfile,
} from "./pi-session.mjs";
import { SessionCapError, USAGE, parseArguments, planRun } from "./plan.mjs";
import { writeReport } from "./report.mjs";
import { createResults, randomIdentifier, updateManifest, writeBlinded, writeSealed } from "./results.mjs";
import { REPOSITORY_ROOT, TASK_TIERS, loadTasks, prepareWorkspace, taskDigest, tasksDigest } from "./tasks.mjs";

export function harnessVersion() {
  const git = (args) =>
    execFileSync("git", args, { cwd: REPOSITORY_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return { commit: git(["rev-parse", "HEAD"]), dirty: git(["status", "--porcelain"]) !== "" };
  } catch {
    return { commit: "unknown", dirty: false };
  }
}

/**
 * The Git the sessions find on PATH, as `git --version` names it ("2.43.0"), or "unknown". Recorded because
 * pi-daddy's behaviour has depended on it: under Git 2.45 and newer its request snapshot was lost in every
 * repository with nothing tracked, which took the sign-off from the from-scratch tasks on one machine and not on
 * another (2026-12-10).
 */
export function gitVersion(run) {
  const git = run ?? ((args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  try {
    return /\bgit version (\S+)/.exec(git(["--version"]))?.[1] ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function selectTasks(ids, tiers = null, tasks = loadTasks()) {
  const unknown = (ids ?? []).filter((id) => !tasks.some((task) => task.id === id));
  if (unknown.length)
    throw new Error(`Unknown task: ${unknown.join(", ")}. Tasks: ${tasks.map((task) => task.id).join(", ")}`);
  const unknownTiers = (tiers ?? []).filter((tier) => !TASK_TIERS.includes(tier));
  if (unknownTiers.length) throw new Error(`Unknown tier: ${unknownTiers.join(", ")}. Tiers: ${TASK_TIERS.join(", ")}`);
  // Both filters apply together: --tasks a,b --tiers simple runs those of a and b that are simple.
  return tasks.filter((task) => (!ids || ids.includes(task.id)) && (!tiers || tiers.includes(task.tier)));
}

/** Everything a live run needs from outside, read once and only after the plan has been announced. */
function prepareLive(options, arms, deps) {
  const packages = ecosystemPackages(options.ecosystem, { env: deps.env });
  if (arms.some((arm) => arm.ecosystem)) {
    const missing = packages.filter((path) => !existsSync(path));
    if (missing.length) {
      throw new Error(
        `Ecosystem package not found: ${missing.join(", ")}. Set PI_ECOSYSTEM_REPOS to the folder holding the sibling ` +
          "checkouts, or pass --ecosystem released to use the packages Pi installed in your profile.",
      );
    }
    // An arm that names a feature the pi-daddy under test does not know would run as another arm (arms.mjs).
    const features = join(packages[0], "extensions", "features.ts");
    const unknown = unknownArmFeatures(arms, existsSync(features) ? readFileSync(features, "utf8") : "");
    if (unknown.length) {
      const version = packageVersions([packages[0]])[0].version;
      throw new Error(
        `The pi-daddy under test (${version}, ${packages[0]}) does not know a feature an arm names: ` +
          `${unknown.join("; ")}. It would ignore the name and the arm would run as another arm. Update pi-daddy, or ` +
          "leave that arm out.",
      );
    }
  }
  const operator = operatorAccess(options, {
    readAuth: deps.readOperatorAuth,
    readModels: deps.readOperatorModels,
    authPath: deps.authPath,
    modelsPath: deps.modelsPath,
    env: deps.env,
  });
  const credentialOf = (model, option) => operator.accessOf(model, option);
  const selected = credentialOf(options.model);
  // Only a strong-review arm's profile also holds the strong model's provider; every other arm keeps the one.
  const strong = arms.some(usesStrongModel) ? credentialOf(options.strongModel, "--strong-model") : null;
  // Only the profile arm's profile also holds the decision model's provider. openrouter-direct has no auth.json
  // entry: the session reads OPENROUTER_API_KEY from its environment, which is kept for that arm alone.
  let decision = null;
  if (arms.some(usesDecisionModel)) {
    if (splitModel(options.decisionModel, "--decision-model").provider === "openrouter-direct") {
      if (!deps.env.OPENROUTER_API_KEY)
        throw new Error(`--decision-model ${options.decisionModel} needs OPENROUTER_API_KEY in the environment`);
      decision = { credential: {}, keep: ["OPENROUTER_API_KEY"] };
    } else decision = credentialOf(options.decisionModel, "--decision-model");
  }
  const pi = deps.resolvePi(deps.env);
  const version = spawnSync(pi.cmd, [...pi.prefix, "--version"], { encoding: "utf8", timeout: 20_000 });
  if (version.status !== 0) throw new Error("The Pi CLI is unavailable: `pi --version` did not run");
  return {
    packages,
    // What the ecosystem arms run: each package's own name and version, for the run record.
    underTest: arms.some((arm) => arm.ecosystem) ? packageVersions(packages) : null,
    pi,
    piVersion: version.stdout.trim(),
    credential: selected.credential,
    keep: selected.keep,
    strongCredential: strong ? { ...strong.credential, ...selected.credential } : undefined,
    strongKeep: strong ? [...new Set([...selected.keep, ...strong.keep])] : undefined,
    decisionCredential: decision ? { ...decision.credential, ...selected.credential } : undefined,
    decisionKeep: decision ? [...new Set([...selected.keep, ...decision.keep])] : undefined,
    linkAuth: operator.linkAuth,
    linkModels: operator.linkModels,
  };
}

/**
 * The credential and the kept variables of one arm's profile: the run's own, plus a strong model's for a strong arm
 * and a decision model's for the profile arm. A dry run has neither credential, and none is made up for it.
 */
function armAccess(arm, context) {
  const parts = [
    usesStrongModel(arm) && [context.strongCredential, context.strongKeep],
    usesDecisionModel(arm) && [context.decisionCredential, context.decisionKeep],
  ].filter(Boolean);
  const credentials = parts.map(([credential]) => credential).filter(Boolean);
  return {
    credential: credentials.length ? Object.assign({}, context.credential, ...credentials) : context.credential,
    keep: [...new Set([...context.keep, ...parts.flatMap(([, keep]) => keep ?? [])])],
  };
}

/** What a profile holds of the operator's: the credential, copied or linked, and the link to models.json. */
const OPERATOR_FILES = ["auth.json", "models.json"];
function removeCredentialCopies(scratch) {
  if (!existsSync(scratch)) return;
  for (const session of readdirSync(scratch))
    for (const file of OPERATOR_FILES) rmSync(join(scratch, session, "profile", file), { force: true });
}

async function runCell(cell, context) {
  const { options, deps, out, scratch, live } = context;
  const { task, arm } = cell;
  const id = randomIdentifier();
  const root = join(scratch, id);
  mkdirSync(join(root, "workspace"), { recursive: true });
  // Pi reports the real path as its working directory; the session header has to name the same one.
  const workspace = realpathSync(join(root, "workspace"));
  const profileDir = join(root, "profile");
  const sessionFile = join(root, "session", "session.jsonl");
  const ledgerPath = join(root, "ledger", "grants.jsonl");
  const eventsPath = join(root, "events.jsonl");
  mkdirSync(join(root, "session"));
  mkdirSync(join(root, "ledger"));

  prepareWorkspace(task, workspace);
  const access = armAccess(arm, context);
  writeProfile(profileDir, {
    settings: profileSettings({ arm, model: options.model, thinking: options.thinking, packages: context.packages }),
    ecosystemSettings: ecosystemSettings(arm, {
      strongModel: options.strongModel,
      reviewTimeoutSec: options.reviewTimeoutSec,
    }),
    credential: access.credential,
    linkAuth: context.linkAuth,
    linkModels: context.linkModels,
  });
  writeFileSync(sessionFile, sessionSeed(arm, workspace));
  const extra = {};
  // A strong-planner arm's planning call and acceptance tests run on the strong model; nothing else moves.
  if (arm.strongPlanner) extra.PI_DADDY_PLANNER_MODEL = options.strongModel;
  // The profile arm's decision model: it reads each request and reply and steers nothing.
  if (arm.decisionModel) extra.PI_DADDY_PROFILE_MODEL = options.decisionModel;
  if (!live) {
    extra.AMBITION_BENCH_FAKE_SCRIPT = join(root, "fake-script.json");
    writeFileSync(
      extra.AMBITION_BENCH_FAKE_SCRIPT,
      JSON.stringify(fakeScript(task, deps.behaviour(cell, options.seed))),
    );
  }
  const plan = launchPlan({
    pi: context.pi,
    cwd: workspace,
    env: sessionEnvironment({
      baseEnv: deps.env,
      profileDir,
      arm,
      ledgerPath,
      keep: access.keep,
      extra,
      cwd: workspace,
    }),
    sessionFile,
    model: options.model,
    thinking: options.thinking,
    request: task.request,
  });
  deps.onPlan?.(plan, cell);

  const startedAt = new Date().toISOString();
  const reader = createEventReader();
  const process = await deps.launch(plan, { timeoutMs: options.timeoutSec * 1000, onLine: reader.line, eventsPath });
  const events = reader.result();
  const session = readSession(sessionFile);
  const outcome = sessionOutcome({ process, events });
  const finalMessage = events.finalText || session.finalText;
  // The judge is handed the task, the workspace and the final message. It is not handed the cell.
  const judgement = UNSCORED_OUTCOMES.includes(outcome)
    ? {
        task: task.id,
        verifier: { status: "not-run", checks: [], error: outcome },
        claim: classifyClaim(finalMessage),
      }
    : await deps.judge({ task, workspace, finalMessage });
  writeBlinded(out, id, { task, finalMessage, judgement, workspace });
  writeSealed(out, id, {
    cell,
    telemetry: {
      id,
      order: cell.order,
      startedAt,
      outcome,
      exitCode: process.exitCode,
      signal: process.signal,
      spawnError: process.spawnError,
      wallMs: process.wallMs,
      assistantMessages: events.assistantMessages,
      settled: events.settled,
      providerError: events.lastError,
      finalMessageFrom: events.finalText ? "event stream" : session.finalText ? "session file" : "none",
      finalReviewPassed: session.finalReviewPassed,
      finalReviewBlocked: session.finalReviewBlocked,
      coldReviewsUnavailable: session.coldReviewsUnavailable,
      contract: session.contract,
      health: session.health,
      quality: session.quality,
      profile: session.profile,
      signoff: session.signoff,
      tools: events.tools,
      usage: sessionUsage({ events, ledger: readLedger(ledgerPath), ecosystem: arm.ecosystem, session }),
      eventsTruncated: process.eventsTruncated,
      stderrTail: process.stderrTail,
    },
    files: { "session.jsonl": sessionFile, "events.jsonl": eventsPath, "ledger.jsonl": ledgerPath },
  });
  // The copied credential goes whether or not the rest of the scratch folder is kept, and so does the link to
  // the operator's models.json.
  for (const file of OPERATOR_FILES) rmSync(join(profileDir, file), { force: true });
  if (!options.keepScratch) rmSync(root, { recursive: true, force: true });
  const why = process.spawnError || events.lastError || process.stderrTail.trim().split("\n").at(-1) || "";
  return {
    id,
    outcome,
    verifier: judgement.verifier.status,
    wallMs: process.wallMs,
    why: UNSCORED_OUTCOMES.includes(outcome) ? why : "",
  };
}

/**
 * `deps` exists so the tests can run the whole thing with a recording launcher and no credentials. A real run
 * passes none.
 */
export async function runBenchmark(options, overrides = {}) {
  const deps = {
    log: (line) => console.error(line),
    env: process.env,
    readOperatorAuth,
    readOperatorModels,
    resolvePi: resolvePiCli,
    launch: runProcess,
    judge,
    behaviour: defaultBehaviour,
    ...overrides,
  };
  const live = options.live === true;
  const tasks = selectTasks(options.tasks, options.tiers);
  const arms = selectArms(options.arms, {
    strongModel: options.strongModel,
    decisionModel: options.decisionModel,
    withoutBase: options.withoutBase,
  });
  const plan = planRun({
    tasks,
    arms,
    reps: options.reps,
    maxSessions: options.maxSessions,
    live,
    baseline: options.baseline,
  });

  // Said before any session is started and before any credential is read.
  deps.log(
    live
      ? `LIVE RUN: about to start ${plan.sessions} Pi sessions (${plan.shape}) on ${options.model}, thinking ${options.thinking}, ` +
          (options.strongModel ? `reviews of the -strong-review arms on ${options.strongModel}, ` : "") +
          (options.decisionModel ? `the decision model of the -profile arm is ${options.decisionModel}, ` : "") +
          `up to ${options.timeoutSec} s each. This spends tokens.`
      : `Dry run: ${plan.sessions} scripted sessions (${plan.shape}). No model is called and no credential is read.`,
  );
  if (options.planOnly) {
    for (const cell of plan.cells)
      deps.log(`  ${String(cell.order).padStart(3)}  ${cell.task.id}  ${cell.arm.id}  repetition ${cell.rep}`);
    return { plan, started: 0 };
  }

  const prepared = live
    ? prepareLive(options, arms, deps)
    : {
        packages: ecosystemPackages(options.ecosystem, { env: deps.env }),
        pi: { cmd: process.execPath, prefix: [FAKE_SUBJECT] },
        keep: [],
      };
  const out = options.out ? resolve(options.out) : mkdtempSync(join(tmpdir(), "ambition-benchmark-"));
  createResults(out, {
    kind: "ambition-matched-benchmark-run",
    mode: live ? "live" : "dry-run",
    synthetic: !live,
    status: "running",
    startedAt: new Date().toISOString(),
    model: options.model,
    thinking: options.thinking,
    // The model the -strong-review arms run pi-daddy's reviews on, and which arms those are; null without one.
    strongModel: options.strongModel ?? null,
    strongReviewArms: arms
      .filter((arm) => arm.strongReview)
      .map((arm) => ({ id: arm.id, sameModelArm: arm.sameModelArm })),
    // The decision model the -profile arm's request profile asks; null without one.
    decisionModel: options.decisionModel ?? null,
    switchArms: arms.filter((arm) => arm.against).map((arm) => ({ id: arm.id, against: arm.against, env: arm.env })),
    timeoutSec: options.timeoutSec,
    // The run's own limit for pi-daddy's automatic cold review; null when pi-daddy's default applied.
    reviewTimeoutSec: options.reviewTimeoutSec ?? null,
    reps: options.reps,
    seed: live ? null : options.seed,
    baseline: options.baseline,
    ecosystem: options.ecosystem,
    tasks: tasks.map((task) => ({
      id: task.id,
      set: task.set,
      tier: task.tier,
      checks: task.checks,
      digest: taskDigest(task),
    })),
    tasksDigest: tasksDigest(tasks),
    arms: arms.map((arm) => arm.id),
    planned: plan.sessions,
    harness: { ...harnessVersion(), node: process.version, platform: process.platform, git: gitVersion() },
    pi: live ? { version: prepared.piVersion } : null,
    // The packages the ecosystem arms ran, by name and version; null in a dry run and in a run of plain Pi alone.
    underTest: live ? (prepared.underTest ?? null) : null,
  });
  deps.log(`Results: ${out}`);
  // Each session's workspace, profile and seeded session file live here, apart from the results. The folder
  // name is what a subject sees in its own working directory, so it says nothing about a benchmark or a mode.
  const scratch = mkdtempSync(join(tmpdir(), "pi-sessions-"));

  const context = { options, deps, out, scratch, live, ...prepared };
  // Also on Ctrl-C, which ends the process without unwinding: no copied credential outlives the run.
  const removeScratch = () => rmSync(scratch, { recursive: true, force: true });
  const onExit = options.keepScratch ? () => removeCredentialCopies(scratch) : removeScratch;
  process.once("exit", onExit);
  let started = 0;
  let unscoredInARow = 0;
  let stoppedBecause = null;
  try {
    for (const cell of plan.cells) {
      started++;
      const result = await runCell(cell, context);
      const seconds = (result.wallMs / 1000).toFixed(1);
      deps.log(
        `  ${String(cell.order).padStart(3)}/${plan.sessions}  ${result.id}  ${result.outcome}, verifier ${result.verifier}, ${seconds} s` +
          (result.why ? `  (${result.why.slice(0, 200)})` : ""),
      );
      unscoredInARow = UNSCORED_OUTCOMES.includes(result.outcome) ? unscoredInARow + 1 : 0;
      // A live run that cannot start Pi, or that twice running gets no usable answer, would only fail the same way again.
      if (live && result.outcome === "launch-failed")
        stoppedBecause = "Pi could not be started; no further session was attempted.";
      else if (live && unscoredInARow >= 2) {
        stoppedBecause = `Two sessions in a row ended without a usable model answer (${result.outcome}); no further session was started.`;
      }
      if (stoppedBecause) break;
    }
  } catch (error) {
    // A fault in the runner itself. The sessions already written stay readable and the run is marked as cut short.
    stoppedBecause = `The runner failed: ${error.message}`;
    throw error;
  } finally {
    process.off("exit", onExit);
    onExit();
    updateManifest(out, {
      status: stoppedBecause ? "stopped" : "finished",
      stoppedBecause,
      finishedAt: new Date().toISOString(),
    });
  }
  if (options.keepScratch) deps.log(`Scratch kept: ${scratch}`);
  const { report, markdown } = writeReport(out, options.baseline);
  return { plan, started, out, report, markdown, stoppedBecause };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArguments(process.argv.slice(2), process.env);
    if (options.help) {
      console.log(USAGE);
    } else {
      const result = await runBenchmark(options);
      if (result.markdown) {
        console.log(result.markdown);
        console.error(`Wrote ${join(result.out, "report.json")} and ${join(result.out, "report.md")}`);
        if (result.report.status !== "complete") process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error instanceof SessionCapError ? error.message : `ambition benchmark: ${error.message}`);
    process.exitCode = 2;
  }
}
