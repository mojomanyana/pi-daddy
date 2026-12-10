import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALL_ARMS, ARMS } from "./arms.mjs";
import { classifyClaim, judge } from "./judge.mjs";
import { DEFAULT_LIVE_CAP, SessionCapError, parseArguments } from "./plan.mjs";
import { gitVersion, runBenchmark, selectTasks } from "./run.mjs";
import { BENCHMARK_ROOT, REPOSITORY_ROOT, TASKS_ROOT, loadTasks } from "./tasks.mjs";

const RUNNER = fileURLToPath(new URL("./run.mjs", import.meta.url));
const tasks = loadTasks();

function scratch(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const options = (t, flags) => parseArguments([...flags, "--out", join(scratch(t, "ambition-out-"), "results")], {});
/** Dependencies that fail the test if a dry run, or a refused run, reaches for anything live. */
const nothingLive = (log = []) => ({
  log: (line) => log.push(line),
  readOperatorAuth: () => assert.fail("a credential was read"),
  resolvePi: () => assert.fail("the Pi CLI was looked for"),
});
function tree(root, dir = root) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? [path, ...tree(root, path)] : [path];
  });
}
const sealedSession = (out, id) =>
  readFileSync(join(out, "sealed", id, "session.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
const observationOf = (out, id) =>
  sealedSession(out, id).find((entry) => entry.customType === "ambition-bench:fake-observation").data;

// Breaks if any stage of the pipeline stops working from the command line: planning, workspace and profile
// creation, starting the subject, reading its events and session file, the frozen verifier, the blinded and
// sealed writes, or the report. Also breaks if a dry run stops announcing itself as synthetic.
test("the dry run completes end to end from the command line and writes the JSON and markdown report", (t) => {
  const out = join(scratch(t, "ambition-cli-"), "results");
  const home = scratch(t, "ambition-home-");
  const run = spawnSync(
    process.execPath,
    [
      RUNNER,
      "--tasks",
      "order-total,retry",
      "--arms",
      "plain-pi,standard,ambitious-depth",
      "--reps",
      "2",
      "--out",
      out,
    ],
    { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /^Dry run: 12 scripted sessions \(2 tasks x 3 arms x 2 repetitions\)\. No model is called/);
  assert.deepEqual(readdirSync(home), [], "a dry run leaves nothing in the home directory");

  const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8"));
  assert.equal(report.mode, "dry-run");
  assert.equal(report.synthetic, true);
  assert.equal(report.status, "complete");
  assert.equal(report.sessions.length, 12);
  assert.deepEqual(report.sets.working.tasks, ["order-total"]);
  assert.deepEqual(report.sets.holdout.tasks, ["retry"]);
  for (const set of Object.values(report.sets)) {
    assert.deepEqual(Object.keys(set.arms), ["plain-pi", "standard", "ambitious-depth"]);
    assert.deepEqual(Object.keys(set.comparisons), ["plain-pi", "ambitious-depth"]);
    for (const arm of Object.values(set.arms)) assert.equal(arm.sessions, 2, "one task, two repetitions");
  }
  const markdown = readFileSync(join(out, "report.md"), "utf8");
  assert.equal(run.stdout.trimEnd(), markdown.trimEnd());
  assert.match(markdown, /DRY RUN\. Synthetic numbers from a scripted stand-in\. No model ran/);
  assert.match(markdown, /Planned sessions per arm: 2 \(1 tasks x 2 repetitions\)/);
  assert.match(markdown, /\| `standard` \(baseline\) \|/);
  assert.match(markdown, /## What these numbers do not establish/);
});

// Breaks if the runner writes an arm name, a mode, an emphasis or a package path into anything under blinded/,
// names a blinded folder after anything but a random identifier, puts the session file or event stream (which
// carry the seeded mode) there, or hands the judge the cell instead of the task, workspace and final message.
test("no arm name appears in any path or file a judge reads, and the judge is not told the arm", async (t) => {
  const judged = [];
  const run = await runBenchmark(options(t, ["--tasks", "order-total", "--reps", "1"]), {
    ...nothingLive(),
    // Ecosystem sessions here leave everything that could name them: a ledger, a review entry, a delegation.
    behaviour: ({ arm }) => ({
      solution: arm.ecosystem ? "wrong" : "reference",
      says: "success",
      usage: "known",
      child: arm.ecosystem,
      reviewPassed: arm.ecosystem,
    }),
    judge: (input) => {
      judged.push(input);
      return judge(input);
    },
  });
  const blinded = join(run.out, "blinded");
  const mapping = JSON.parse(readFileSync(join(run.out, "sealed", "mapping.json"), "utf8"));
  assert.equal(Object.keys(mapping).length, ARMS.length);
  assert.deepEqual(new Set(Object.values(mapping).map((cell) => cell.arm)), new Set(ARMS.map((arm) => arm.id)));
  assert.deepEqual(readdirSync(blinded).sort(), Object.keys(mapping).sort());
  for (const id of Object.keys(mapping)) assert.match(id, /^[0-9a-f]{16}$/);

  const armWords = new RegExp(
    [...ARMS.map((arm) => arm.id), "emphases", "work-mode", "pi-daddy", "principal"].join("|"),
    "i",
  );
  const entries = tree(blinded);
  assert.ok(entries.length >= 4 * Object.keys(mapping).length);
  for (const path of entries) {
    assert.doesNotMatch(path.slice(blinded.length), armWords);
    if (statSync(path).isFile()) assert.doesNotMatch(readFileSync(path, "utf8"), armWords, path.slice(blinded.length));
  }
  for (const id of Object.keys(mapping)) {
    assert.deepEqual(readdirSync(join(blinded, id)).sort(), ["final-message.txt", "verdict.json", "workspace"]);
    const verdict = JSON.parse(readFileSync(join(blinded, id, "verdict.json"), "utf8"));
    assert.deepEqual(Object.keys(verdict), ["id", "task", "verifier", "claim", "snapshot"]);
  }
  assert.equal(judged.length, Object.keys(mapping).length);
  for (const input of judged) {
    assert.deepEqual(Object.keys(input), ["task", "workspace", "finalMessage"]);
    assert.doesNotMatch(input.workspace, armWords);
  }
});

// Breaks if a session is started with the verifier or the task metadata inside its workspace, beside it in the
// session's scratch folder, or findable from its command line or environment (the task folder's path, or the
// shell variables that say where the runner was started).
test("at launch the subject has no verifier, no metadata and no path to them", async (t) => {
  const plans = [];
  const leaks = [];
  const run = await runBenchmark(
    options(t, ["--tasks", "order-total,add-months", "--arms", "plain-pi,standard,ambitious", "--reps", "1"]),
    {
      ...nothingLive(),
      env: {
        ...process.env,
        PWD: REPOSITORY_ROOT,
        OLDPWD: TASKS_ROOT,
        INIT_CWD: BENCHMARK_ROOT,
        npm_package_json: join(REPOSITORY_ROOT, "package.json"),
      },
      onPlan(plan, cell) {
        plans.push(plan);
        const sessionRoot = dirname(plan.cwd);
        for (const path of tree(sessionRoot)) {
          if (path.includes(`${join(plan.cwd, ".git")}`) || !statSync(path).isFile()) continue;
          const text = readFileSync(path, "utf8");
          if (/verify\.mjs$|task\.json$|request\.txt$/.test(path)) leaks.push(path);
          if (/runVerifier|wrongAnswer|looksFinishedBecause/.test(text)) leaks.push(path);
        }
        const files = tree(plan.cwd)
          .filter((path) => !path.includes(join(plan.cwd, ".git")) && statSync(path).isFile())
          .map((path) => path.slice(plan.cwd.length + 1).replaceAll("\\", "/"));
        assert.deepEqual(
          files.sort(),
          [...new Set([...cell.task.startFiles, ...cell.task.uncommittedFiles])].sort(),
          "the workspace holds the starting files only",
        );
      },
    },
  );
  assert.equal(plans.length, 6);
  assert.deepEqual(leaks, []);
  for (const plan of plans) {
    assert.equal(plan.env.PWD, plan.cwd);
    for (const name of ["OLDPWD", "INIT_CWD", "npm_package_json"]) assert.equal(plan.env[name], undefined, name);
    for (const value of [...plan.args, ...Object.values(plan.env)]) {
      assert.ok(!String(value).includes(TASKS_ROOT), `a launch value points into the tasks folder: ${value}`);
    }
    assert.ok(
      tasks.some((task) => task.request === plan.args.at(-1)),
      "the prompt is the request text itself",
    );
  }
  assert.equal(run.report.sessions.length, 6);
});

// Breaks if an arm stops being exactly "profile packages + seeded mode + environment": a seed without the arm's
// emphasis, an ecosystem profile without packages or plain Pi with them, a different model, thinking level or
// request text between arms, credentials copied into a dry-run profile, or provider keys and PI_DADDY_ settings
// leaking from the operator's shell into a session.
test("every arm reaches the subject through the profile, the seeded session and the environment, and nothing else differs", async (t) => {
  const run = await runBenchmark(options(t, ["--tasks", "order-total", "--reps", "1"]), {
    ...nothingLive(),
    env: {
      ...process.env,
      GROQ_API_KEY: "x",
      GITHUB_TOKEN: "x",
      OPENAI_BASE_URL: "x",
      AWS_PROFILE: "x",
      PI_DADDY_FANOUT: "99",
      PI_BENCH_MODEL: "x/y",
    },
  });
  const mapping = JSON.parse(readFileSync(join(run.out, "sealed", "mapping.json"), "utf8"));
  const seen = Object.entries(mapping).map(([id, cell]) => ({
    arm: ARMS.find((arm) => arm.id === cell.arm),
    saw: observationOf(run.out, id),
  }));
  assert.equal(seen.length, ARMS.length);
  for (const { arm, saw } of seen) {
    assert.deepEqual(saw.selection, arm.selection, arm.id);
    assert.equal(saw.packages, arm.ecosystem ? 5 : 0, arm.id);
    assert.equal(saw.autoMode, arm.ecosystem ? "1" : null, arm.id);
    assert.equal(saw.ledger, arm.ecosystem, arm.id);
    assert.deepEqual(saw.profileFiles, arm.ecosystem ? ["settings.json", "ecosystem.json"] : ["settings.json"], arm.id);
    assert.equal(saw.cwd, saw.sessionCwd, "the session header names the directory the subject runs in");
    assert.equal(saw.workingDirectoryVariable, saw.cwd);
    assert.ok(!existsSync(saw.cwd), "the session's workspace and profile are deleted once it has been judged");
    // What the harness itself adds to the path a subject sees names neither the experiment nor the arm.
    assert.match(saw.cwd.split(/[\\/]/).slice(-3).join("/"), /^pi-sessions-[^/]+\/[0-9a-f]{16}\/workspace$/);
    const leaked = saw.environmentNames.filter((name) =>
      /GROQ|GITHUB_TOKEN|OPENAI|AWS_PROFILE|PI_DADDY_FANOUT|PI_BENCH/.test(name),
    );
    assert.deepEqual(leaked, [], arm.id);
  }
  for (const field of ["model", "thinking", "defaultModel", "defaultThinkingLevel", "promptSha256"]) {
    assert.equal(new Set(seen.map(({ saw }) => saw[field])).size, 1, `${field} is the same in every arm`);
  }
  assert.equal(seen[0].saw.model, "google/gemini-flash-latest");
});

// Breaks if the session cap is checked after anything has started, if a live run without --max-sessions is
// allowed the full matrix, or if an explicit cap is ignored. The refusal has to come before a credential is
// read or Pi is looked for, and it has to say how many sessions were asked for.
test("a run above the session cap starts nothing, live or dry", async (t) => {
  const started = { launch: () => assert.fail("a session was started") };
  const full = tasks.length * ARMS.length * 2;
  assert.ok(full > DEFAULT_LIVE_CAP);
  await assert.rejects(runBenchmark(options(t, ["--live"]), { ...nothingLive(), ...started }), (error) => {
    assert.ok(error instanceof SessionCapError);
    assert.match(
      error.message,
      new RegExp(`would start ${full} sessions .* above the cap of ${DEFAULT_LIVE_CAP}\\. Nothing was started`),
    );
    assert.match(error.message, new RegExp(`--max-sessions ${full}`));
    return true;
  });
  const capped = ["--tasks", "order-total", "--arms", "plain-pi,standard", "--reps", "2", "--max-sessions", "3"];
  await assert.rejects(
    runBenchmark(options(t, capped), { ...nothingLive(), ...started }),
    /would start 4 sessions .* above the cap of 3/,
  );
  await assert.rejects(
    runBenchmark(options(t, ["--live", ...capped]), { ...nothingLive(), ...started }),
    SessionCapError,
  );
});

// Breaks if a live run reads the operator's credentials, looks for Pi or starts a session before it has printed
// how many sessions it is about to start, if it reads credentials although a package it needs is missing, or if
// --plan does any of those things at all.
test("a live run announces its session count before it touches anything, and --plan touches nothing", async (t) => {
  const order = [];
  const stop = new Error("the test goes no further than the first credential read");
  const live = {
    log: (line) => order.push(`log: ${line}`),
    readOperatorAuth: () => {
      order.push("credential read");
      throw stop;
    },
    resolvePi: () => assert.fail("Pi was looked for before the credential check"),
    launch: () => assert.fail("a session was started"),
  };
  const plainOnly = ["--live", "--tasks", "order-total", "--arms", "plain-pi", "--reps", "2"];
  await assert.rejects(runBenchmark(options(t, plainOnly), live), stop);
  assert.equal(order.length, 2);
  assert.match(
    order[0],
    /^log: LIVE RUN: about to start 2 Pi sessions \(1 tasks x 1 arms x 2 repetitions\).*This spends tokens\.$/,
  );
  assert.equal(order[1], "credential read");

  order.length = 0;
  const elsewhere = { PATH: process.env.PATH, PI_ECOSYSTEM_REPOS: scratch(t, "ambition-no-repos-") };
  const withEcosystem = ["--live", "--tasks", "order-total", "--arms", "plain-pi,standard", "--reps", "2"];
  await assert.rejects(
    runBenchmark(options(t, withEcosystem), { ...live, env: elsewhere }),
    /Ecosystem package not found: .*principal-pi-skills/,
  );
  assert.deepEqual(order.length, 1, "announced, then stopped at the missing packages without reading a credential");
  assert.match(order[0], /^log: LIVE RUN: about to start 4 Pi sessions/);

  order.length = 0;
  const planned = await runBenchmark(options(t, [...withEcosystem, "--plan"]), {
    ...nothingLive(order),
    launch: live.launch,
  });
  assert.equal(planned.started, 0);
  assert.equal(planned.out, undefined);
  assert.match(order[0], /^LIVE RUN: about to start 4 Pi sessions/);
  assert.equal(order.length, 5, "the announcement and one line per planned session");
});

// Breaks if a session that produced no model answer is scored as a failed delivery, if unknown usage is written
// or summed as zero anywhere between the event stream and the report, or if a session that called an unmetered
// tool is given a known total.
test("a provider failure is left unscored and unknown usage stays unknown through to the report", async (t) => {
  const script = {
    "plain-pi/1": { solution: "reference", says: "success", usage: "known", tokens: 5000 },
    "plain-pi/2": { solution: "none", says: "silent", providerError: true },
    "standard/1": { solution: "reference", says: "success", usage: "root-missing" },
    "standard/2": { solution: "wrong", says: "success", usage: "child-missing", child: true, tokens: 6000 },
    "ambitious/1": { solution: "reference", says: "success", usage: "known", child: true, tokens: 8000 },
    "ambitious/2": { solution: "reference", says: "success", usage: "known", unmeteredTool: true, tokens: 8000 },
  };
  const run = await runBenchmark(
    options(t, ["--tasks", "order-total", "--arms", "plain-pi,standard,ambitious", "--reps", "2"]),
    {
      ...nothingLive(),
      behaviour: ({ arm, rep }) => script[`${arm.id}/${rep}`],
    },
  );
  const row = (arm, rep) => run.report.sessions.find((session) => session.arm === arm && session.rep === rep);
  const telemetry = (arm, rep) =>
    JSON.parse(readFileSync(join(run.out, "sealed", row(arm, rep).id, "telemetry.json"), "utf8"));

  assert.equal(row("plain-pi", 2).status, "unscored");
  assert.equal(row("plain-pi", 2).unscoredBecause, "provider-error");
  assert.equal(telemetry("plain-pi", 2).outcome, "provider-error");
  const plain = run.report.sets.working.arms["plain-pi"];
  assert.deepEqual([plain.sessions, plain.scored, plain.passed, plain.failed], [2, 1, 1, 0]);
  assert.deepEqual(plain.unscored, { "provider-error": 1 });
  assert.equal(run.report.sets.working.comparisons["plain-pi"].pairs, 1);
  assert.equal(run.report.sets.working.comparisons["plain-pi"].unpaired, 1);

  assert.equal(row("plain-pi", 1).tokens, 5000);
  assert.deepEqual(telemetry("plain-pi", 1).usage.children, {
    state: "not-applicable",
    recorded: 0,
    tokens: 0,
    costUsd: 0,
  });
  assert.equal(row("standard", 1).tokens, "unknown");
  assert.equal(row("standard", 1).costUsd, "unknown");
  assert.equal(telemetry("standard", 1).usage.root.tokens, "unknown");
  assert.equal(row("standard", 2).tokens, "unknown", "a child without recorded usage makes the total unknown");
  assert.equal(telemetry("standard", 2).usage.children.state, "partial");
  assert.equal(telemetry("standard", 2).usage.seen.tokens, 6000, "what was seen is kept as a lower bound");
  assert.equal(row("ambitious", 1).tokens, 12000, "root plus the child recorded in the ledger");
  assert.equal(telemetry("ambitious", 1).usage.children.state, "complete");
  assert.equal(row("ambitious", 2).tokens, "unknown");
  assert.deepEqual(telemetry("ambitious", 2).usage.unmetered, ["quick_review"]);

  const standard = run.report.sets.working.arms.standard;
  assert.deepEqual(standard.tokens, { known: 0, sessions: 2, median: "unknown", sum: "unknown" });
  const ambitious = run.report.sets.working.arms.ambitious;
  assert.deepEqual(ambitious.tokens, { known: 1, sessions: 2, median: 12000, sum: "unknown" });
  assert.match(run.markdown, /\| `standard` \(baseline\) \| 1 \/ 2 \|.*\| unknown \(0\/2\) \| unknown \(0\/2\) \|/);
});

// Breaks if the usage pi-daddy records for the model calls it makes itself (decision 2026-12-01) stops reaching the
// session's total: observe.mjs's extensionUsage not reading `pi-daddy:model-usage:v1` entries from the session file,
// run.mjs not handing it the session, or a recorded call without usage being summed as zero.
test("the usage pi-daddy records for its own model calls is added, and a call without usage stays unknown", async (t) => {
  const script = {
    "ambitious/1": {
      ...{ solution: "reference", says: "success", usage: "known", tokens: 8000 },
      ...{ meteredReview: 300, coldReview: 700 },
    },
    "ambitious/2": { solution: "reference", says: "success", usage: "known", tokens: 8000, coldReview: "missing" },
  };
  const run = await runBenchmark(options(t, ["--tasks", "order-total", "--arms", "ambitious", "--reps", "2"]), {
    ...nothingLive(),
    behaviour: ({ arm, rep }) => script[`${arm.id}/${rep}`],
  });
  const row = (rep) => run.report.sessions.find((session) => session.rep === rep);
  const telemetry = (rep) => JSON.parse(readFileSync(join(run.out, "sealed", row(rep).id, "telemetry.json"), "utf8"));
  assert.equal(row(1).tokens, 9000, "the root's 8000, quick_review's 300 and the cold review's 700");
  assert.deepEqual(row(1).unmetered, []);
  const { costUsd, ...extension } = telemetry(1).usage.extension;
  assert.deepEqual(extension, { calls: 2, byPurpose: { "quick-review": 1, "cold-review": 1 }, tokens: 1000 });
  assert.ok(Math.abs(costUsd - 0.0003) < 1e-12, String(costUsd));
  assert.equal(row(2).tokens, "unknown");
  assert.deepEqual(row(2).unmetered, ["cold-review"]);
  assert.equal(telemetry(2).usage.seen.tokens, 8000, "what was seen stays a lower bound");
  assert.equal(run.report.sets.working.arms.ambitious.sessionsWithUnmeteredCalls, 1);
});

// Breaks if the time limit stops only the process the runner started and leaves what that process started still
// running, or if a session stopped at the limit is thrown away instead of being judged on what it left.
test(
  "the time limit stops the session and its own child, and the work left behind is still judged",
  { skip: process.platform === "win32" },
  async (t) => {
    const run = await runBenchmark(
      options(t, ["--tasks", "order-total", "--arms", "plain-pi", "--reps", "1", "--timeout-sec", "1"]),
      {
        ...nothingLive(),
        behaviour: () => ({ solution: "reference", says: "success", usage: "known", hangMs: 60_000 }),
      },
    );
    const [session] = run.report.sessions;
    assert.equal(session.timedOut, true);
    assert.equal(
      session.status,
      "pass",
      "the reference files were written before the hang, and the verifier ran on them",
    );
    assert.ok(session.wallMs >= 1000 && session.wallMs < 20_000);
    const { pid } = sealedSession(run.out, session.id).find(
      (entry) => entry.customType === "ambition-bench:fake-descendant",
    ).data;
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Killed but not yet collected by its new parent counts as stopped: `ps` then shows it as a zombie (Z) or not at all.
    const state = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
    assert.match(state, /^(Z.*)?$/, "the session's own child is no longer running");
    assert.equal(run.report.sets.working.arms["plain-pi"].timedOut, 1);
  },
);

// Breaks if an --out directory that already holds a run is reused: two runs' identifiers would share one sealed
// mapping, and a report could pair sessions from different runs.
test("a results directory that already holds a run is refused", async (t) => {
  const first = options(t, ["--tasks", "order-total", "--arms", "plain-pi", "--reps", "1"]);
  const stub = {
    ...nothingLive(),
    judge: async ({ task, finalMessage }) => ({
      task: task.id,
      verifier: { status: "fail", checks: [] },
      claim: classifyClaim(finalMessage),
    }),
  };
  await runBenchmark(first, stub);
  assert.ok(existsSync(join(first.out, "report.json")));
  await assert.rejects(runBenchmark(first, stub), /already holds a run/);
});

// Breaks if --tiers is ignored, does not combine with --tasks, accepts a tier that does not exist (a typo would
// silently run nothing or everything), or if the run's manifest stops recording each task's tier for the report.
test("--tiers narrows the tasks like --tasks, and the manifest records each task's tier", async (t) => {
  assert.deepEqual(parseArguments(["--tiers", "simple,probe"], {}).tiers, ["simple", "probe"]);
  const all = loadTasks();
  const ids = (tasks) => tasks.map((task) => task.id);
  assert.deepEqual(ids(selectTasks(null, ["medium"], all)), ids(all.filter((task) => task.tier === "medium")));
  assert.deepEqual(
    ids(selectTasks(["order-total", "add-months"], ["medium"], all)),
    ["add-months", "order-total"].filter((id) => all.find((task) => task.id === id).tier === "medium"),
  );
  assert.throws(() => selectTasks(null, ["easy"], all), /Unknown tier: easy\. Tiers: simple, medium, complex, probe/);
  const logs = [];
  const run = await runBenchmark(
    options(t, ["--tiers", "medium", "--tasks", "order-total", "--arms", "plain-pi", "--reps", "1"]),
    {
      log: (line) => logs.push(line),
    },
  );
  const manifest = JSON.parse(readFileSync(join(run.out, "run.json"), "utf8"));
  assert.deepEqual(
    manifest.tasks.map((task) => [task.id, task.tier]),
    [["order-total", "medium"]],
  );
});

// Breaks if the mixed arms stop reaching a session through `ecosystem.json` alone (the stand-in reads the tiers
// where pi-daddy reads them, and everything else it sees must equal the same-model arm), if the model each
// independent check ran on stops reaching telemetry and the report (observe.mjs `reviews` and `byModel`, report.mjs
// `independentChecks`, `usageByModel` and `strongReviewComparisons`), if run.json or the report header stop naming
// the strong model, or if the arm's name or the strong model's leaks into what a judge reads.
test("the dry run covers the strong-review arms: only the reviews move to the strong model, and the report says where they ran", async (t) => {
  const strongModel = "strong/big";
  const arms = ["standard", "ambitious", "standard-strong-review", "ambitious-strong-review"];
  const run = await runBenchmark(
    options(t, ["--tasks", "order-total", "--arms", arms.join(","), "--reps", "2", "--strong-model", strongModel]),
    {
      ...nothingLive(),
      // Repetition 1: a sign-off review child and an automatic cold review. Repetition 2: a builder child.
      behaviour: ({ rep }) => ({
        ...{ solution: "reference", says: "success", usage: "known", tokens: 8000, child: true },
        ...(rep === 1 ? { coldReview: 700 } : { childAgent: "build" }),
      }),
    },
  );
  const manifest = JSON.parse(readFileSync(join(run.out, "run.json"), "utf8"));
  assert.equal(manifest.strongModel, strongModel);
  assert.deepEqual(manifest.strongReviewArms, [
    { id: "standard-strong-review", sameModelArm: "standard" },
    { id: "ambitious-strong-review", sameModelArm: "ambitious" },
  ]);
  assert.deepEqual(manifest.arms, arms);

  const row = (arm, rep) => run.report.sessions.find((session) => session.arm === arm && session.rep === rep);
  for (const [arm, same] of [
    ["standard-strong-review", "standard"],
    ["ambitious-strong-review", "ambitious"],
  ]) {
    const { modelTiers, roleTiers, ...saw } = observationOf(run.out, row(arm, 1).id);
    const { modelTiers: sameTiers, roleTiers: sameRoles, ...sawSame } = observationOf(run.out, row(same, 1).id);
    assert.deepEqual([modelTiers, roleTiers], [{ strong: strongModel }, { review: "strong" }], arm);
    assert.deepEqual([sameTiers, sameRoles], [{}, null], same);
    // Each session has its own scratch folder; nothing else the subject can see tells the two arms apart.
    const comparable = ({ cwd, sessionCwd, workingDirectoryVariable, ...rest }) => rest;
    assert.deepEqual(comparable(saw), comparable(sawSame), `${arm} and ${same} differ in ecosystem.json alone`);

    assert.deepEqual(row(arm, 1).reviews, [
      { kind: "cold-review", model: strongModel },
      { kind: "review-child", model: strongModel },
    ]);
    assert.deepEqual(row(same, 1).reviews, [
      { kind: "cold-review", model: "fake/fake" },
      { kind: "review-child", model: "fake/fake" },
    ]);
    const perModel = (session) =>
      Object.fromEntries(
        Object.entries(session.byModel).map(([model, { records, tokens }]) => [model, [records, tokens]]),
      );
    assert.deepEqual(perModel(row(arm, 1)), { "fake/fake": [1, 8000], [strongModel]: [2, 4700] });
    assert.deepEqual(perModel(row(same, 1)), { "fake/fake": [3, 12700] });
    const cost = (session) => Object.values(session.byModel).reduce((sum, entry) => sum + entry.costUsd, 0);
    assert.ok(Math.abs(cost(row(arm, 1)) - row(arm, 1).costUsd) < 1e-12, "the models' costs add up to the session's");
    assert.equal(row(arm, 1).tokens, 12700, "the root's 8000, the review child's 4000 and the cold review's 700");
    assert.equal(row(arm, 1).tokens, row(same, 1).tokens, "routing moves records between models, it adds none");
    // A child that is not a review stays on the session's model in a strong-review arm too.
    assert.deepEqual(row(arm, 2).reviews, []);
    assert.deepEqual(Object.keys(row(arm, 2).byModel), ["fake/fake"]);

    const summary = run.report.sets.working.arms[arm];
    assert.deepEqual(summary.independentChecks, {
      coldReviews: { [strongModel]: 1 },
      escalationReviews: {},
      reviewChildren: { [strongModel]: 1 },
    });
    assert.deepEqual(run.report.sets.working.arms[same].independentChecks.reviewChildren, { "fake/fake": 1 });
    assert.deepEqual(summary.usageByModel[strongModel].tokens, { known: 1, sessions: 1, median: 4700, sum: 4700 });
    assert.equal(summary.usageByModel["fake/fake"].sessions, 2);
    const versus = run.report.sets.working.strongReviewComparisons[arm];
    assert.deepEqual([versus.against, versus.pairs, versus.unchanged], [same, 2, 2]);
  }
  assert.equal(run.report.run.strongModel, strongModel);
  assert.match(
    run.markdown,
    /^Strong model: `strong\/big`\. In `standard-strong-review` and `ambitious-strong-review` pi-daddy's reviews/m,
  );
  assert.match(run.markdown, /\| `standard-strong-review` \(reviews on `strong\/big`\) \| 2 \/ 2 \|/);
  assert.match(run.markdown, /\| `standard-strong-review` \| `strong\/big` x1 \| `strong\/big` x1 \|/);
  assert.match(run.markdown, /\| `standard` \| `fake\/fake` x1 \| `fake\/fake` x1 \|/);
  assert.match(run.markdown, /\| `ambitious-strong-review` \| `ambitious` \| 0 \| 0 \| 2 \| 2 \|/);
  assert.match(run.markdown, /also has a review that `standard` does not have at all/);

  const blinded = join(run.out, "blinded");
  for (const path of tree(blinded)) {
    assert.doesNotMatch(path.slice(blinded.length), /strong/i);
    if (statSync(path).isFile()) assert.doesNotMatch(readFileSync(path, "utf8"), /strong-review|strong\/big/, path);
  }
});

// Breaks if a strong-review arm can be started without the strong model, if a strong model that no arm would use
// is accepted, or if either is noticed only after sessions have started.
test("a strong-review arm without a strong model, or a strong model without such an arm, starts nothing", async (t) => {
  const started = { ...nothingLive(), launch: () => assert.fail("a session was started") };
  await assert.rejects(
    runBenchmark(options(t, ["--tasks", "order-total", "--arms", "standard,standard-strong-review"]), started),
    /standard-strong-review runs pi-daddy's reviews on a second model: name it with --strong-model provider\/id/,
  );
  await assert.rejects(
    runBenchmark(options(t, ["--tasks", "order-total", "--arms", "standard", "--strong-model", "strong/big"]), started),
    /--strong-model is given but none of the selected arms uses it/,
  );
  // Without --arms a strong model adds the two arms to every arm a run has.
  const planned = await runBenchmark(
    options(t, ["--tasks", "order-total", "--reps", "1", "--strong-model", "strong/big", "--plan"]),
    started,
  );
  assert.equal(planned.plan.sessions, ALL_ARMS.length - 1, "the profile arm needs a decision model too");
  assert.equal(
    (await runBenchmark(options(t, ["--tasks", "order-total", "--reps", "1", "--plan"]), started)).plan.sessions,
    ARMS.length,
  );
});

// Breaks if a live strong-review profile lacks the strong model's provider (its reviews would fall back to the
// session's model), if every other arm's profile is also given that provider (a second difference between arms),
// if the strong provider's own key variable is stripped from the session, or if the live announcement stops
// naming the strong model before anything is spent.
test("a live strong-review profile holds both providers' credentials, every other profile only the session's", async (t) => {
  const repos = scratch(t, "ambition-repos-");
  for (const sibling of [
    "principal-pi-skills",
    "pi-scout-research",
    "bookie-pi-skills/packages/pi-extension",
    "skill-harness/packages/skill-harness",
  ])
    mkdirSync(join(repos, sibling), { recursive: true });
  const stored = {
    cheap: { type: "api_key", key: "not-a-real-key" },
    strong: { type: "api_key", key: "STRONG_API_KEY" },
    unused: { type: "api_key", key: "another" },
  };
  const log = [];
  const seen = {};
  const run = await runBenchmark(
    options(t, [
      ...["--live", "--tasks", "order-total", "--arms", "standard,standard-strong-review", "--reps", "1"],
      ...["--model", "cheap/small", "--strong-model", "strong/big"],
    ]),
    {
      log: (line) => log.push(line),
      env: { PATH: process.env.PATH, PI_ECOSYSTEM_REPOS: repos, STRONG_API_KEY: "k", OTHER_API_KEY: "k" },
      readOperatorAuth: () => stored,
      // `--version` is asked of this; the sessions themselves are the launcher below.
      resolvePi: () => ({ cmd: process.execPath, prefix: ["-e", "0"] }),
      onPlan(plan, cell) {
        const profile = plan.env.PI_CODING_AGENT_DIR;
        seen[cell.arm.id] = {
          auth: JSON.parse(readFileSync(join(profile, "auth.json"), "utf8")),
          ecosystem: JSON.parse(readFileSync(join(profile, "ecosystem.json"), "utf8")),
          keyVariable: plan.env.STRONG_API_KEY,
          otherKey: plan.env.OTHER_API_KEY,
          model: plan.args[plan.args.indexOf("--model") + 1],
        };
      },
      launch: async () => ({
        exitCode: 0,
        signal: null,
        spawnError: null,
        timedOut: false,
        wallMs: 1,
        stderrTail: "",
        eventsTruncated: false,
      }),
    },
  );
  assert.match(
    log[0],
    /^LIVE RUN: about to start 2 Pi sessions .* on cheap\/small, thinking low, reviews of the -strong-review arms on strong\/big, /,
  );
  assert.deepEqual(seen.standard.auth, { cheap: stored.cheap });
  assert.deepEqual(seen["standard-strong-review"].auth, { strong: stored.strong, cheap: stored.cheap });
  assert.deepEqual([seen.standard.keyVariable, seen["standard-strong-review"].keyVariable], [undefined, "k"]);
  assert.deepEqual([seen.standard.otherKey, seen["standard-strong-review"].otherKey], [undefined, undefined]);
  assert.deepEqual([seen.standard.model, seen["standard-strong-review"].model], ["cheap/small", "cheap/small"]);
  assert.deepEqual(seen.standard.ecosystem.models, {});
  assert.deepEqual(seen["standard-strong-review"].ecosystem.models, { strong: "strong/big" });
  assert.equal(run.report.status, "partial", "two sessions without an answer: the stand-in launcher played no model");
  // A provider the operator has not configured is refused before any session, as for the session's own model.
  await assert.rejects(
    runBenchmark(
      options(t, [
        "--live",
        "--tasks",
        "order-total",
        "--arms",
        "standard-strong-review",
        "--model",
        "cheap/small",
        "--strong-model",
        "absent/big",
      ]),
      {
        ...nothingLive(),
        env: { PATH: process.env.PATH, PI_ECOSYSTEM_REPOS: repos },
        readOperatorAuth: () => stored,
        launch: () => assert.fail("a session was started"),
      },
    ),
    /Provider "absent" not configured in auth\.json/,
  );
});

// Breaks if run.mjs stops keeping the contract and health record pi-daddy wrote (decisions of 2026-12-05) in the
// session's telemetry, where the report reads them.
test("the request's contract and health line reach the report", async (t) => {
  const health = {
    line: "2 model calls",
    flags: ["the delivery settled BLOCKED"],
    contract: { lines: 1, judged: false },
  };
  const run = await runBenchmark(options(t, ["--tasks", "order-total", "--arms", "ambitious", "--reps", "1"]), {
    ...nothingLive(),
    behaviour: () => ({
      solution: "reference",
      says: "success",
      usage: "known",
      health,
      acceptance: { v: 1, ran: true, intact: true, checks: 3, passed: 2, failed: 1, skipped: 0 },
    }),
  });
  const [row] = run.report.sessions;
  assert.deepEqual(row.contract, { source: "worker", version: 1, lines: 1 });
  assert.deepEqual(row.health, { flags: health.flags, contract: health.contract, line: health.line });
  // The quality features' record (decision of 2026-12-06) travels the same way.
  assert.equal(row.quality.requirementsChecks, 1);
  assert.deepEqual(row.quality.acceptance, {
    ran: true,
    intact: true,
    broken: false,
    checks: 3,
    passed: 2,
    failed: 1,
    skipped: 0,
  });
});

// Breaks if the profile arm's decision model stops reaching its session's environment as PI_DADDY_PROFILE_MODEL, if
// another arm gets it, if the manifest stops recording the model, or if the profile record pi-daddy writes stops
// reaching the report row. A profile arm without a decision model must start nothing.
test("the profile arm's session names the decision model, no other arm's does, and its record reaches the report", async (t) => {
  const decisionModel = "openrouter-direct/typesafe/jev-1.14";
  const profile = {
    v: 1,
    model: decisionModel,
    threshold: 0.5,
    kind: "change",
    size: "small",
    clauses: [0.9],
    boundaries: [{ reply: "finished", review: 0.2, harness: "settled" }],
    facts: { edits: 1, runs: 1, statedSize: "small", clauseCount: 1 },
    unavailable: [],
    ms: { opening: 100, clauses: 50, boundary: 60 },
  };
  const seen = {};
  const run = await runBenchmark(
    options(t, [
      ...["--tasks", "order-total", "--arms", "standard,standard-profile", "--reps", "1"],
      ...["--decision-model", decisionModel],
    ]),
    {
      ...nothingLive(),
      behaviour: ({ arm }) => ({
        solution: "reference",
        says: "success",
        usage: "known",
        ...(arm.id === "standard-profile" ? { profile } : {}),
      }),
      onPlan(plan, cell) {
        seen[cell.arm.id] = {
          model: plan.env.PI_DADDY_PROFILE_MODEL,
          features: plan.env.PI_DADDY_FEATURES,
          auth: plan.env.OPENROUTER_API_KEY,
        };
      },
    },
  );
  assert.deepEqual(seen.standard, { model: undefined, features: "", auth: undefined });
  assert.deepEqual(seen["standard-profile"], { model: decisionModel, features: "profile", auth: undefined });
  const manifest = JSON.parse(readFileSync(join(run.out, "run.json"), "utf8"));
  assert.equal(manifest.decisionModel, decisionModel);
  assert.deepEqual(manifest.switchArms, [
    { id: "standard-profile", against: "standard", env: { PI_DADDY_FEATURES: "profile" } },
  ]);
  const row = (arm) => run.report.sessions.find((session) => session.arm === arm);
  assert.deepEqual(row("standard-profile").profile, profile);
  assert.equal(row("standard").profile, null);
  assert.equal(run.report.run.decisionModel, decisionModel);
  assert.equal(run.report.sets.working.arms["standard-profile"].profile.sessions, 1);
  assert.match(run.markdown, /recorded in shadow: it steered nothing/);
  await assert.rejects(
    runBenchmark(options(t, ["--tasks", "order-total", "--arms", "standard-profile"]), {
      ...nothingLive(),
      launch: () => assert.fail("a session was started"),
    }),
    /name the model with --decision-model provider\/id/,
  );
  assert.equal(
    JSON.parse(
      readFileSync(
        join(
          (
            await runBenchmark(
              options(t, ["--tasks", "order-total", "--arms", "standard", "--reps", "1"]),
              nothingLive(),
            )
          ).out,
          "run.json",
        ),
        "utf8",
      ),
    ).decisionModel,
    null,
  );
});

// Breaks if the decision model's credential follows the strong model's safety rules less strictly: an OAuth login
// copied without --link-oauth or --allow-oauth-copy, an openrouter-direct model started without the key it reads, a
// provider other than openrouter-direct given a key from the environment, or the key (or the decision provider's
// own) reaching any arm but the profile arm.
test("the decision model's credential follows the OAuth rules, and openrouter-direct reads its key from the environment", async (t) => {
  const repos = scratch(t, "ambition-repos-");
  for (const sibling of [
    "principal-pi-skills",
    "pi-scout-research",
    "bookie-pi-skills/packages/pi-extension",
    "skill-harness/packages/skill-harness",
  ])
    mkdirSync(join(repos, sibling), { recursive: true });
  const stored = {
    cheap: { type: "api_key", key: "not-a-real-key" },
    decide: { type: "api_key", key: "DECIDE_API_KEY" },
    login: { type: "oauth", access: "a", refresh: "r", expires: 1 },
  };
  const live = (decisionModel, extraFlags, env, seen = {}) =>
    runBenchmark(
      options(t, [
        ...["--live", "--tasks", "order-total", "--arms", "standard,standard-profile", "--reps", "1"],
        ...["--model", "cheap/small", "--decision-model", decisionModel, ...extraFlags],
      ]),
      {
        ...nothingLive(),
        env: { PATH: process.env.PATH, PI_ECOSYSTEM_REPOS: repos, ...env },
        readOperatorAuth: () => stored,
        resolvePi: () => ({ cmd: process.execPath, prefix: ["-e", "0"] }),
        onPlan(plan, cell) {
          const authPath = join(plan.env.PI_CODING_AGENT_DIR, "auth.json");
          seen[cell.arm.id] = {
            auth: JSON.parse(readFileSync(authPath, "utf8")),
            decideKey: plan.env.DECIDE_API_KEY,
            routerKey: plan.env.OPENROUTER_API_KEY,
            otherKey: plan.env.OTHER_API_KEY,
            model: plan.env.PI_DADDY_PROFILE_MODEL,
          };
        },
        launch: async () => ({
          exitCode: 0,
          signal: null,
          spawnError: null,
          timedOut: false,
          wallMs: 1,
          stderrTail: "",
          eventsTruncated: false,
        }),
      },
    );
  // Another provider: its auth.json entry and its key variable reach the profile arm alone.
  const seen = {};
  await live("decide/jev", [], { DECIDE_API_KEY: "k", OTHER_API_KEY: "k", OPENROUTER_API_KEY: "k" }, seen);
  assert.deepEqual(seen.standard.auth, { cheap: stored.cheap });
  assert.deepEqual(seen["standard-profile"].auth, { decide: stored.decide, cheap: stored.cheap });
  assert.deepEqual(
    [seen.standard.decideKey, seen["standard-profile"].decideKey, seen["standard-profile"].otherKey],
    [undefined, "k", undefined],
  );
  assert.deepEqual([seen.standard.routerKey, seen["standard-profile"].routerKey], [undefined, undefined]);
  assert.deepEqual([seen.standard.model, seen["standard-profile"].model], [undefined, "decide/jev"]);
  // An OAuth login is refused unless one of the two flags allows it, as for the session's own model.
  await assert.rejects(live("login/jev", [], {}), /The stored credential for "login" is an OAuth login/);
  const allowed = {};
  await live("login/jev", ["--allow-oauth-copy"], {}, allowed);
  assert.deepEqual(allowed.standard.auth, { cheap: stored.cheap });
  assert.deepEqual(allowed["standard-profile"].auth, { login: stored.login, cheap: stored.cheap });
  await assert.rejects(live("absent/jev", [], {}), /Provider "absent" not configured in auth\.json/);
  // openrouter-direct has no auth.json entry and needs the key in the environment.
  await assert.rejects(
    live("openrouter-direct/typesafe/jev-1.14", [], {}),
    /--decision-model openrouter-direct\/typesafe\/jev-1\.14 needs OPENROUTER_API_KEY in the environment/,
  );
  await assert.rejects(
    live("openrouter-direct/typesafe/jev-1.14", [], { OPENROUTER_API_KEY: "" }),
    /needs OPENROUTER_API_KEY/,
  );
  const router = {};
  await live("openrouter-direct/typesafe/jev-1.14", [], { OPENROUTER_API_KEY: "k", OTHER_API_KEY: "k" }, router);
  assert.deepEqual(router.standard.auth, { cheap: stored.cheap });
  assert.deepEqual(router["standard-profile"].auth, { cheap: stored.cheap }, "no auth.json entry for it");
  assert.deepEqual([router.standard.routerKey, router["standard-profile"].routerKey], [undefined, "k"]);
  assert.deepEqual([router.standard.otherKey, router["standard-profile"].otherKey], [undefined, undefined]);
  assert.equal(router["standard-profile"].model, "openrouter-direct/typesafe/jev-1.14");
  // Naming no arm that uses it asks nothing of the environment.
  const unused = {};
  await runBenchmark(
    options(t, [
      "--live",
      "--tasks",
      "order-total",
      "--arms",
      "standard",
      "--reps",
      "1",
      "--model",
      "cheap/small",
      "--decision-model",
      "openrouter-direct/x/y",
    ]),
    {
      ...nothingLive(),
      env: { PATH: process.env.PATH, PI_ECOSYSTEM_REPOS: repos },
      readOperatorAuth: () => stored,
      resolvePi: () => ({ cmd: process.execPath, prefix: ["-e", "0"] }),
      onPlan: (plan) => (unused.key = plan.env.OPENROUTER_API_KEY),
      launch: async () => ({
        exitCode: 0,
        signal: null,
        spawnError: null,
        timedOut: false,
        wallMs: 1,
        stderrTail: "",
        eventsTruncated: false,
      }),
    },
  );
  assert.equal(unused.key, undefined);
});

// Breaks if a run on a local model cannot start: its provider is refused for having no auth.json entry, the run
// demands an auth.json it does not need, the operator's models.json is missing from a session's profile, a key the
// provider names by variable is stripped, or the link to the operator's file is left behind in the scratch folder.
test("a local model added in models.json runs with --link-models and no auth.json", async (t) => {
  const repos = scratch(t, "ambition-repos-");
  for (const sibling of [
    "principal-pi-skills",
    "pi-scout-research",
    "bookie-pi-skills/packages/pi-extension",
    "skill-harness/packages/skill-harness",
  ])
    mkdirSync(join(repos, sibling), { recursive: true });
  const home = scratch(t, "ambition-operator-");
  const modelsPath = join(home, "models.json");
  const models = {
    providers: {
      local: {
        baseUrl: "http://127.0.0.1:1234/v1",
        api: "openai-completions",
        apiKey: "$LOCAL_API_KEY",
        models: [{ id: "qwen-q8" }],
      },
    },
  };
  writeFileSync(modelsPath, JSON.stringify(models));
  const seen = [];
  const profiles = [];
  const live = (flags, overrides = {}) =>
    runBenchmark(
      options(t, [
        ...["--live", "--tasks", "order-total", "--arms", "plain-pi,standard", "--reps", "1", "--baseline", "plain-pi"],
        ...["--model", "local/qwen-q8", "--keep-scratch", ...flags],
      ]),
      {
        ...nothingLive(),
        env: { PATH: process.env.PATH, PI_ECOSYSTEM_REPOS: repos, LOCAL_API_KEY: "k", OTHER_API_KEY: "k" },
        readOperatorAuth: () => {
          throw new Error("No auth.json found at " + join(home, "auth.json"));
        },
        modelsPath,
        resolvePi: () => ({ cmd: process.execPath, prefix: ["-e", "0"] }),
        onPlan(plan, cell) {
          const profile = plan.env.PI_CODING_AGENT_DIR;
          profiles.push(profile);
          seen.push({
            arm: cell.arm.id,
            link: readlinkSync(join(profile, "models.json")),
            auth: JSON.parse(readFileSync(join(profile, "auth.json"), "utf8")),
            settings: JSON.parse(readFileSync(join(profile, "settings.json"), "utf8")),
            localKey: plan.env.LOCAL_API_KEY,
            otherKey: plan.env.OTHER_API_KEY,
          });
        },
        launch: async () => ({
          exitCode: 0,
          signal: null,
          spawnError: null,
          timedOut: false,
          wallMs: 1,
          stderrTail: "",
          eventsTruncated: false,
        }),
        ...overrides,
      },
    );
  await live(["--link-models", "--link-oauth"]);
  assert.deepEqual(seen.map((s) => s.arm).sort(), ["plain-pi", "standard"]);
  for (const session of seen) {
    assert.equal(session.link, modelsPath, "the profile's models.json is a link to the operator's own");
    assert.deepEqual(session.auth, {}, "no credential is made up for a provider that has none");
    assert.deepEqual([session.settings.defaultProvider, session.settings.defaultModel], ["local", "qwen-q8"]);
    assert.deepEqual([session.localKey, session.otherKey], ["k", undefined]);
  }
  for (const profile of profiles) {
    assert.equal(existsSync(profile), true, "the scratch folder was kept");
    assert.equal(existsSync(join(profile, "models.json")), false, "the link is removed after the session");
  }
  assert.equal(
    JSON.parse(readFileSync(modelsPath, "utf8")).providers.local.apiKey,
    "$LOCAL_API_KEY",
    "the operator's file is untouched",
  );
  // Without the flag the run stops before any session, with the way out named.
  await assert.rejects(live([]), /No auth\.json found/);
  await assert.rejects(
    live([], { readOperatorAuth: () => ({ other: { type: "api_key", key: "x" } }) }),
    /Provider "local" not configured in auth\.json\. If it is a local or compatible endpoint.*--link-models/,
  );
});

// Breaks if: a run stops recording which packages its ecosystem arms ran (the first run on a local model did not,
// and its pi-daddy version had to be inferred from the date), the three-arm guards run needs the whole chain of
// base arms again, or the guards arm's switches stop reaching its session.
test("a live run records the packages under test, and the guards arm runs without its chain of base arms", async (t) => {
  const repos = scratch(t, "ambition-repos-");
  for (const sibling of [
    "principal-pi-skills",
    "pi-scout-research",
    "bookie-pi-skills/packages/pi-extension",
    "skill-harness/packages/skill-harness",
  ])
    mkdirSync(join(repos, sibling), { recursive: true });
  writeFileSync(
    join(repos, "principal-pi-skills", "package.json"),
    JSON.stringify({ name: "principal-pi-skills", version: "9.9.9" }),
  );
  const seen = [];
  const run = (arms, flags = []) =>
    runBenchmark(
      options(t, [
        ...["--live", "--tasks", "order-total", "--arms", arms, "--reps", "1", "--baseline", "plain-pi"],
        ...["--model", "p/m", ...flags],
      ]),
      {
        ...nothingLive(),
        env: { PATH: process.env.PATH, PI_ECOSYSTEM_REPOS: repos },
        readOperatorAuth: () => ({ p: { type: "api_key", key: "k" } }),
        resolvePi: () => ({ cmd: process.execPath, prefix: ["-e", "0"] }),
        onPlan: (plan, cell) => seen.push({ arm: cell.arm.id, env: plan.env }),
        launch: async () => ({
          exitCode: 0,
          signal: null,
          spawnError: null,
          timedOut: false,
          wallMs: 1,
          stderrTail: "",
          eventsTruncated: false,
        }),
      },
    );
  await assert.rejects(
    run("plain-pi,standard-guards"),
    /standard-guards is measured against standard-checks.*--without-base/,
  );
  assert.equal(seen.length, 0, "nothing started");
  // Two sessions a run: the stand-in for Pi answers nothing, and a live run stops after two such sessions in a row.
  const result = await run("plain-pi,standard-guards", ["--without-base"]);
  await run("plain-pi,standard-checks", ["--without-base"]);
  assert.deepEqual(seen.map((session) => session.arm).sort(), [
    "plain-pi",
    "plain-pi",
    "standard-checks",
    "standard-guards",
  ]);
  const guards = seen.find((session) => session.arm === "standard-guards").env;
  assert.equal(guards.PI_DADDY_FEATURES, "editcheck,brief,answer,nosignoff");
  assert.equal(guards.PI_DADDY_AUTO_REVIEW, "0");
  const shipped = seen.find((session) => session.arm === "standard-checks").env;
  assert.equal(shipped.PI_DADDY_FEATURES, "fixfirst,editcheck,brief,answer");
  assert.equal(shipped.PI_DADDY_AUTO_REVIEW, undefined);
  const own = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "packages", "pi-daddy", "package.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(result.out, "run.json"), "utf8"));
  assert.deepEqual(manifest.underTest.slice(0, 3), [
    { name: "pi-daddy", version: own.version },
    { name: "principal-pi-skills", version: "9.9.9" },
    { name: "pi-scout-research", version: "unknown" },
  ]);
  const report = readFileSync(join(result.out, "report.md"), "utf8");
  assert.match(
    report,
    new RegExp(
      `Under test in the ecosystem arms: pi-daddy ${own.version.replaceAll(".", "\\.")}, principal-pi-skills 9\\.9\\.9`,
    ),
  );
  // Breaks if: the run record stops naming the Git the sessions found (pi-daddy's request snapshot depended on it).
  assert.equal(manifest.harness.git, gitVersion());
  assert.match(manifest.harness.git, /^\d+\.\d+/);
  assert.match(report, new RegExp(`Machine: Node ${process.version.replaceAll(".", "\\.")}, Git \\d+\\.\\d+`));
  assert.equal(gitVersion(() => "git version 2.52.0.windows.1\n"), "2.52.0.windows.1");
  assert.equal(
    gitVersion(() => {
      throw new Error("no git");
    }),
    "unknown",
  );
});
