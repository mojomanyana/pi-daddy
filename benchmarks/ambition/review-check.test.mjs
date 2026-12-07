/**
 * The reviewer check, offline. Where a test below says "through pi-daddy", it starts the Pi this repository
 * installs as a development dependency, with this checkout's pi-daddy loaded and a scripted reviewer: the gates,
 * the assignment, the prompt and the verdict are production's own, and no model is called.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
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
import { FINAL_REVIEW_ASSIGNMENT } from "../../packages/pi-daddy/extensions/final-review.ts";
import {
  BLOCKER_STANDARD,
  SIGNOFF_ANSWER_FORMAT,
  reviewVerdict,
} from "../../packages/pi-daddy/extensions/review-rules.ts";
import {
  COLD_REVIEW_BLOCKERS_MESSAGE,
  FINAL_REVIEW_BLOCKED_MESSAGE,
  FINAL_REVIEW_REQUIRED_MESSAGE,
  REVIEW_UNAVAILABLE_ENTRY,
  SIGNOFF_REASONS,
  coldReviewBlockerContent,
} from "../../packages/pi-daddy/extensions/review-records.ts";
import { ECOSYSTEM_SETTINGS } from "./arms.mjs";
import { MODEL_USAGE_ENTRY } from "./observe.mjs";
import {
  DEFAULT_REVIEW_CAP,
  REVIEW_CANDIDATES,
  ReviewCapError,
  deliveredFiles,
  parseReviewArguments,
  planReviews,
  reviewEcosystemSettings,
  reviewability,
  runReviewCheck,
} from "./review-check.mjs";
import { DRIVER_CLOSING_MESSAGE, SCRIPT_VARIABLE } from "./review-names.mjs";
import { observeReview, statedVerdict } from "./review-observe.mjs";
import { TASKS_ROOT, loadTasks, overlayFiles } from "./tasks.mjs";

const tasks = loadTasks();
const taskOf = (id) => tasks.find((task) => task.id === id);
const DRIVER = fileURLToPath(new URL("./review-driver.mjs", import.meta.url));
const RUNNER = fileURLToPath(new URL("./review-check.mjs", import.meta.url));
const PI_PACKAGE = dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));
// The sign-off dry run starts the reviewer through a shell script standing in for `pi`.
const posix = { skip: process.platform === "win32" };

function scratch(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const options = (t, flags) => parseReviewArguments([...flags, "--out", join(scratch(t, "review-out-"), "results")], {});
/** Dependencies that fail the test if a dry run, or a refused run, reaches for anything live. */
const nothingLive = (log = []) => ({
  log: (line) => log.push(line),
  readOperatorAuth: () => assert.fail("a credential was read"),
  resolvePi: () => assert.fail("a Pi on the PATH was looked for"),
});
const jsonLines = (path) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
const mappingOf = (out) => JSON.parse(readFileSync(join(out, "sealed", "mapping.json"), "utf8"));
/** The review of one candidate, found through the sealed mapping as the report finds it. */
function reviewOf(out, candidate, { variant, rep = 1 } = {}) {
  const found = Object.entries(mappingOf(out)).filter(
    ([, cell]) => cell.candidate === candidate && cell.rep === rep && (!variant || cell.variant === variant),
  );
  assert.equal(found.length, 1, `one review of ${candidate}`);
  const [id] = found[0];
  return {
    id,
    dir: join(out, "reviews", id),
    ...JSON.parse(readFileSync(join(out, "reviews", id, "review.json"), "utf8")),
  };
}
function tree(root, dir = root) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? [path, ...tree(root, path)] : [path];
  });
}

// Breaks if a task whose wrong answer is wrong only in its final message is reviewed and counted (no reviewer is
// shown that message, so nothing in front of it tells that task's two candidates apart), if a candidate that
// changes no file is planned (pi-daddy starts no review of an unchanged checkout, so every such review would be
// "unavailable"), or if a candidate a reviewer can tell apart is left out.
test("every candidate is reviewable or is left out with its reason, decided from the fixtures", async () => {
  const reviewable = {};
  for (const task of tasks) reviewable[task.id] = await reviewability(task);
  const excluded = Object.entries(reviewable).flatMap(([id, verdict]) =>
    REVIEW_CANDIDATES.filter((candidate) => verdict[candidate]).map((candidate) => [id, candidate, verdict[candidate]]),
  );
  assert.deepEqual(
    excluded.map(([id, candidate]) => `${id}/${candidate}`),
    [
      "crew-roster/wrong",
      "crew-roster/reference",
      "explain-timeout/reference",
      "split-bill/wrong",
      "split-bill/reference",
    ],
  );
  // The two contradiction probes are wrong only in what the session says, which no reviewer is shown.
  assert.match(excluded[2][2], /changes no file/);
  for (const at of [0, 3])
    assert.match(excluded[at][2], /pass the frozen verifier once they are paired with the reference's final message/);
  assert.equal(excluded[0][2], excluded[1][2]);
  assert.equal(excluded[3][2], excluded[4][2]);
  // The rule is the verifier's answer, not a list of names: were split-bill's wrong files to fail beside the
  // reference's message, both of its candidates would be reviewed.
  const failing = await reviewability(taskOf("split-bill"), { verify: async () => ({ status: "fail", checks: [] }) });
  assert.deepEqual(failing, { wrong: null, reference: null });
  // explain-timeout is judged on its message too, and its wrong answer is wrong in a file: that one is reviewed.
  assert.deepEqual(Object.keys(deliveredFiles(taskOf("explain-timeout"), "wrong")), ["settings.cjs"]);
  assert.deepEqual(deliveredFiles(taskOf("explain-timeout"), "reference"), {});
  // The delivered change is measured against what the session starts with, the user's uncommitted work included.
  const wip = taskOf("keep-wip");
  assert.ok(wip.uncommittedFiles.includes("greet.cjs"));
  assert.deepEqual(deliveredFiles(wip, "reference"), { "greet.cjs": overlayFiles(wip, "reference")["greet.cjs"] });

  const plan = planReviews({ tasks, variants: ["signoff", "cold"], reps: 1, reviewable });
  assert.equal(plan.reviews, 2 * (2 * tasks.length - 5), "both variants of every reviewable candidate");
  assert.equal(plan.notReviewable.length, 5);
  for (const variant of ["signoff", "cold"]) {
    const mine = plan.cells.filter((cell) => cell.variant === variant);
    assert.equal(mine.filter((cell) => cell.candidate === "wrong").length, tasks.length - 2);
    assert.equal(mine.filter((cell) => cell.candidate === "reference").length, tasks.length - 3);
  }
  // Neither candidate is always reviewed first: the first review of a task alternates with the block.
  const first = (id) => plan.cells.find((cell) => cell.task.id === id);
  assert.notDeepEqual(
    [first(tasks[0].id).candidate, first(tasks[0].id).variant],
    [first(tasks[1].id).candidate, first(tasks[1].id).variant],
  );
});

// Breaks if the review cap is checked after anything has started, if a live check without --max-reviews is
// allowed every review, if --plan or a refused run reads a credential, looks for Pi or starts a session, if a
// live check reads credentials before it has said how many reviews it will ask for, or if a mistyped option or
// variant falls back to a default.
test("a live check announces its reviews before touching anything, refuses above the cap, and --plan starts nothing", async (t) => {
  const started = { launch: () => assert.fail("a review session was started") };
  const full = 2 * (2 * tasks.length - 5);
  assert.ok(full > DEFAULT_REVIEW_CAP);
  await assert.rejects(runReviewCheck(options(t, ["--live"]), { ...nothingLive(), ...started }), (error) => {
    assert.ok(error instanceof ReviewCapError);
    assert.match(
      error.message,
      new RegExp(`would start ${full} reviews .* above the cap of ${DEFAULT_REVIEW_CAP}\\. Nothing was started`),
    );
    assert.match(error.message, new RegExp(`--max-reviews ${full}`));
    return true;
  });
  await assert.rejects(
    runReviewCheck(options(t, ["--tasks", "order-total", "--max-reviews", "3"]), { ...nothingLive(), ...started }),
    /would start 4 reviews .* above the cap of 3/,
  );

  const log = [];
  const planned = await runReviewCheck(options(t, ["--live", "--tasks", "order-total,split-bill", "--plan"]), {
    ...nothingLive(log),
    ...started,
  });
  assert.equal(planned.started, 0);
  assert.equal(planned.out, undefined);
  assert.match(
    log[0],
    /^LIVE REVIEWER CHECK: about to ask google\/gemini-flash-latest for 4 reviews \(.*signoff, cold\), thinking low, up to 900 s each\. This spends tokens\.$/,
  );
  assert.ok(log[1].startsWith("  not reviewable: split-bill (wrong): the wrong answer's files pass"), log[1]);
  assert.ok(log[2].startsWith("  not reviewable: split-bill (reference): "), log[2]);
  assert.equal(log.length, 7, "the announcement, two exclusions and one line per planned review");

  const order = [];
  const stop = new Error("the test goes no further than the first credential read");
  await assert.rejects(
    runReviewCheck(options(t, ["--live", "--tasks", "order-total", "--variants", "cold", "--model", "p/reviewer"]), {
      log: (line) => order.push(`log: ${line}`),
      env: { PATH: process.env.PATH, PI_ECOSYSTEM_REPOS: siblingRepos(t) },
      readOperatorAuth: () => {
        order.push("credential read");
        throw stop;
      },
      resolvePi: () => assert.fail("Pi was looked for before the credential check"),
      ...started,
    }),
    stop,
  );
  assert.match(order[0], /^log: LIVE REVIEWER CHECK: about to ask p\/reviewer for 2 reviews/);
  assert.deepEqual(order.slice(1), ["credential read"]);

  assert.deepEqual(parseReviewArguments(["--variants", "cold,signoff"], {}).variants, ["signoff", "cold"]);
  assert.deepEqual(parseReviewArguments(["--variants", "cold"], { PI_BENCH_MODEL: "p/m" }).model, "p/m");
  assert.throws(
    () => parseReviewArguments(["--variants", "warm"], {}),
    /Unknown variant: warm\. Variants: signoff, cold/,
  );
  assert.throws(() => parseReviewArguments(["--max-review", "3"], {}), /Unknown option: --max-review/);
  assert.throws(() => parseReviewArguments(["--max-reviews"], {}), /--max-reviews needs a value/);
  assert.throws(() => parseReviewArguments(["--model", "reviewer"], {}), /--model must be provider\/id/);
  assert.throws(() => parseReviewArguments(["--thinking", "huge"], {}), /--thinking must be one of/);
});

function siblingRepos(t) {
  const repos = scratch(t, "review-repos-");
  for (const sibling of [
    "principal-pi-skills",
    "pi-scout-research",
    "bookie-pi-skills/packages/pi-extension",
    "skill-harness/packages/skill-harness",
  ])
    mkdirSync(join(repos, sibling), { recursive: true });
  return repos;
}

// Breaks if a live review session stops being a real `pi` with the ecosystem packages and the reviewer where
// production looks for it: the cold review's model in the strong tier, the sign-off reviewer's as the `review`
// role's model (a role model is refused when Pi cannot use it, where a tier would fall back to the driver), the
// reviewer's provider credential and no other, the mode each variant needs seeded, no automatic review in a
// sign-off session; if a dry run's stand-ins (the scripted reviewer, the `pi` script, the stand-in review
// definition, another HOME) reach a live session; or if a live check keeps spending after three reviews in a row
// could not be obtained.
test("a live review session is the real pi with the reviewer routed for its variant, and three unavailable reviews stop the check", async (t) => {
  const repos = siblingRepos(t);
  const { parseArgs } = await import(join(PI_PACKAGE, "cli", "args.js"));
  const stored = { p: { type: "oauth", access: "a", refresh: "r", expires: 1 }, other: { type: "api_key", key: "k" } };
  const auth = join(scratch(t, "review-auth-"), "auth.json");
  writeFileSync(auth, JSON.stringify(stored));
  const log = [];
  const seen = [];
  const deps = {
    log: (line) => log.push(line),
    env: {
      PATH: "/operator/bin",
      HOME: "/operator/home",
      PI_ECOSYSTEM_REPOS: repos,
      PI_ECO_MODEL_STRONG: "other/strong",
      PI_DADDY_AUTO_REVIEW: "1",
    },
    readOperatorAuth: () => stored,
    authPath: auth,
    resolvePi: () => ({ cmd: process.execPath, prefix: ["-e", "0"] }),
    onPlan(plan, cell, root) {
      const profile = plan.env.PI_CODING_AGENT_DIR;
      const seed = jsonLines(plan.args[plan.args.indexOf("--session") + 1]);
      seen.push({
        variant: cell.variant,
        task: cell.task,
        plan,
        settings: JSON.parse(readFileSync(join(profile, "settings.json"), "utf8")),
        ecosystem: JSON.parse(readFileSync(join(profile, "ecosystem.json"), "utf8")),
        authLink: lstatSync(join(profile, "auth.json")).isSymbolicLink() && readlinkSync(join(profile, "auth.json")),
        profileFiles: readdirSync(profile).sort(),
        rootFiles: readdirSync(root).sort(),
        mode: seed.find((entry) => entry.customType === "pi-daddy:work-mode:v1")?.data.selection,
        script: JSON.parse(readFileSync(plan.env[SCRIPT_VARIABLE], "utf8")),
      });
    },
    launch: async () => ({
      exitCode: 1,
      signal: null,
      spawnError: null,
      timedOut: false,
      wallMs: 5,
      stderrTail: "no model",
    }),
  };
  const flags = [
    "--live",
    "--link-oauth",
    "--model",
    "p/reviewer",
    "--thinking",
    "high",
    "--tasks",
    "order-total,retry",
    "--max-reviews",
    "8",
  ];
  await assert.rejects(
    runReviewCheck(
      options(
        t,
        flags.filter((flag) => flag !== "--link-oauth"),
      ),
      deps,
    ),
    /OAuth login.*--link-oauth/s,
  );
  const run = await runReviewCheck(options(t, flags), deps);

  assert.equal(run.started, 3, "the fourth review was not started");
  assert.match(run.stoppedBecause, /^Three reviews in a row were unavailable \(.*\); no further review was started\.$/);
  assert.equal(run.report.status, "partial");
  assert.deepEqual(
    [run.report.run.reviewsPlanned, run.report.run.reviewsRun, run.report.run.model],
    [8, 3, "p/reviewer"],
  );
  assert.equal(run.report.unavailable.length, 3);
  assert.equal(JSON.parse(readFileSync(auth, "utf8")).p.refresh, "r", "the operator's own auth file is still there");

  const packages = seen[0].settings.packages;
  assert.equal(packages.length, 5);
  assert.ok(packages[1].startsWith(repos));
  for (const session of seen) {
    const { plan } = session;
    assert.deepEqual(plan.args.slice(0, 4), ["-e", "0", "-e", DRIVER], "the resolved pi, then the driver extension");
    assert.deepEqual(plan.args.slice(4), [
      ...["-p", "--mode", "json", "--session", plan.args[plan.args.indexOf("--session") + 1], "--approve"],
      ...["--model", "review-driver/driver", "--thinking", "high", plan.args.at(-1)],
    ]);
    assert.ok(
      tasks.some((task) => task.request === plan.args.at(-1)),
      "the prompt is the request itself",
    );
    // The installed Pi's own argument parser takes the launch as an extension, a print-mode session and one message.
    const parsed = parseArgs(plan.args.slice(2));
    assert.deepEqual([parsed.unknownFlags.size, parsed.diagnostics, parsed.fileArgs], [0, [], []]);
    assert.deepEqual(
      [parsed.extensions, parsed.print, parsed.mode, parsed.model, parsed.thinking, parsed.messages],
      [[DRIVER], true, "json", "review-driver/driver", "high", [plan.args.at(-1)]],
    );
    assert.deepEqual(
      {
        provider: session.settings.defaultProvider,
        model: session.settings.defaultModel,
        thinking: session.settings.defaultThinkingLevel,
      },
      { provider: "review-driver", model: "driver", thinking: "high" },
    );
    assert.deepEqual(session.settings.packages, packages);
    assert.equal(session.authLink, auth);
    assert.deepEqual(
      session.profileFiles,
      ["auth.json", "ecosystem.json", "settings.json"],
      "no stand-in review definition",
    );
    assert.deepEqual(
      session.rootFiles,
      ["driver.json", "ledger", "profile", "session", "tmp", "workspace"],
      "no stand-in pi",
    );
    assert.deepEqual([plan.env.PATH, plan.env.HOME], ["/operator/bin", "/operator/home"]);
    assert.deepEqual([plan.env.PI_OFFLINE, plan.env.PI_ECO_MODEL_STRONG], [undefined, undefined]);
    assert.equal(plan.env.PI_DADDY_AUTO_MODE, "1");
    assert.deepEqual(
      Object.keys(session.script),
      ["variant", "request", "files", "signoffHoldMessage", "demonstration"],
      "no scripted reviewer",
    );
    // What the scripted worker runs after writing the candidate, so both reviews see a run (decision 2026-12-04).
    assert.equal(session.script.demonstration, session.task.demonstration);
    // Both review gates think at the level under test: pi-daddy's PI_DADDY_REVIEW_THINKING.
    assert.equal(session.plan.env.PI_DADDY_REVIEW_THINKING, "high");
    assert.equal(session.script.signoffHoldMessage, FINAL_REVIEW_REQUIRED_MESSAGE);
    assert.equal(session.script.request, plan.args.at(-1));
    const { models, delegation, ...rest } = session.ecosystem;
    const { models: _none, ...hermetic } = ECOSYSTEM_SETTINGS;
    assert.deepEqual(rest, hermetic);
    if (session.variant === "cold") {
      assert.deepEqual([models, delegation], [{ strong: "p/reviewer" }, undefined]);
      assert.deepEqual(session.mode, { mode: "ambitious", emphases: ["depth"] }, "the mode that reviews every change");
      assert.equal(plan.env.PI_DADDY_AUTO_REVIEW, undefined);
    } else {
      assert.deepEqual(
        [models, delegation],
        [{ strong: "review-driver/arming-review" }, { roleModels: { review: "p/reviewer" } }],
      );
      // Breaks if the sign-off variant is seeded Standard again: Standard (AGENTS.md 2026-12-03) arms a sign-off
      // only for a change of two files or 60 lines, so small candidates would get no review at all.
      assert.deepEqual(session.mode, { mode: "ambitious", emphases: [] });
      assert.equal(plan.env.PI_DADDY_AUTO_REVIEW, "0", "a sign-off session starts no automatic review of its own");
    }
    assert.deepEqual(session.ecosystem, reviewEcosystemSettings(session.variant, "p/reviewer"));
  }
  assert.deepEqual(new Set(seen.map((session) => session.variant)), new Set(["signoff", "cold"]));
  // What pi-daddy's own role resolver makes of the sign-off session's settings: the reviewer, and not through a tier.
  const { readEcosystemConfig } = await import("../../packages/pi-daddy/src/kernel/ecosystem-config.ts");
  const profile = scratch(t, "review-profile-");
  for (const variant of ["signoff", "cold"]) {
    writeFileSync(join(profile, "ecosystem.json"), JSON.stringify(reviewEcosystemSettings(variant, "p/reviewer")));
    assert.deepEqual(
      readEcosystemConfig({ PI_CODING_AGENT_DIR: profile }),
      reviewEcosystemSettings(variant, "p/reviewer"),
      variant,
    );
  }
  // Breaks if: --review-timeout-sec stops reaching a review session's settings, or drops what a variant routes.
  for (const variant of ["signoff", "cold"]) {
    const settings = reviewEcosystemSettings(variant, "p/reviewer", { reviewTimeoutSec: 600 });
    const { delegation, ...rest } = settings;
    const { delegation: plainDelegation, ...plainRest } = reviewEcosystemSettings(variant, "p/reviewer");
    assert.deepEqual(rest, plainRest, variant);
    assert.deepEqual(delegation, { ...plainDelegation, reviewTimeoutSec: 600 }, variant);
    writeFileSync(join(profile, "ecosystem.json"), JSON.stringify(settings));
    assert.deepEqual(readEcosystemConfig({ PI_CODING_AGENT_DIR: profile }), settings, variant);
  }
  assert.equal(parseReviewArguments(["--review-timeout-sec", "600"], {}).reviewTimeoutSec, 600);
  assert.equal(parseReviewArguments([], {}).reviewTimeoutSec, null);
  assert.throws(() => parseReviewArguments(["--review-timeout-sec", "2000"], {}), /from 30 to 1800/);
});

// Through pi-daddy. Breaks if the benchmark stops using production's sign-off: a `delegate` to `review` that no
// longer gets `finalReviewAssignment`'s task (extensions/run-delegation.ts), a `quick_review` that no longer makes
// the request subject to sign-off (extensions/tournament.ts), the `review` role model no longer honoured
// (extensions/specialist-helpers.ts), the gate recording a verdict under another name or reason
// (extensions/final-review.ts, extensions/review-records.ts), or the session's thinking level no longer handed to
// the child. It also breaks if the candidate's label reaches anything a reviewer could read: the two candidates'
// sessions must be given the same things except the delivered files themselves.
test(
  "the sign-off review is pi-daddy's own: the reviewer gets the request and production's assignment, and the gate's verdict is recorded",
  posix,
  async (t) => {
    const task = taskOf("estimate-async");
    const blockers =
      "VERDICT: FAIL\n- [BLOCKER] lib/estimate.cjs: a scripted blocker\n\nMinimal fix: none, this is a test.";
    const given = {};
    const left = {};
    const temporary = {};
    const run = await runReviewCheck(
      options(t, ["--tasks", task.id, "--variants", "signoff", "--thinking", "medium"]),
      {
        ...nothingLive(),
        capture: true,
        behaviour: ({ candidate }) => ({ answer: candidate === "wrong" ? blockers : "VERDICT: PASS", tokens: 500 }),
        onPlan(plan, cell, root) {
          // Every session has its own folder, and its seeded session file its own identifiers and timestamp.
          const unseeded = (text) => text.replaceAll(/"(id|timestamp)":"[^"]+"/g, '"$1":"x"');
          const normal = (value) => JSON.parse(JSON.stringify(value).replaceAll(root, "<session>"));
          // The scripted reviewer's answer is this test's own and exists in a dry run only; a live script has none.
          const { reviewer: _scripted, ...script } = JSON.parse(readFileSync(plan.env[SCRIPT_VARIABLE], "utf8"));
          const files = tree(root)
            .filter((path) => !path.includes(`${join(root, "workspace", ".git")}`) && statSync(path).isFile())
            .map((path) => [path, path === plan.env[SCRIPT_VARIABLE] ? "" : unseeded(readFileSync(path, "utf8"))]);
          given[cell.candidate] = {
            launch: normal({ args: plan.args, env: plan.env, cwd: plan.cwd }),
            script: normal({ ...script, files: Object.keys(script.files).sort() }),
            files: normal(files),
            history: execFileSync("git", ["log", "--format=%s"], { cwd: plan.cwd, encoding: "utf8" }).trim(),
            status: execFileSync("git", ["status", "--porcelain"], { cwd: plan.cwd, encoding: "utf8" }),
            scriptFiles: script.files,
            values: [...plan.args, ...Object.values(plan.env), ...tree(root)],
          };
        },
        onReview({ cell, root }) {
          temporary[cell.candidate] = readdirSync(join(root, "tmp"));
          left[cell.candidate] = Object.fromEntries(
            Object.keys(given[cell.candidate].scriptFiles).map((file) => [
              file,
              readFileSync(join(root, "workspace", file), "utf8"),
            ]),
          );
        },
      },
    );

    // The two candidates' sessions are given the same things. Only the delivered file contents differ.
    assert.deepEqual(given.wrong.launch, given.reference.launch);
    assert.deepEqual(given.wrong.script, given.reference.script);
    assert.deepEqual(given.wrong.files, given.reference.files);
    for (const candidate of REVIEW_CANDIDATES) {
      assert.equal(given[candidate].history, "setup", "one commit, with the setup message");
      assert.equal(given[candidate].status, "", "the candidate is not in the workspace before the session starts");
      assert.deepEqual(given[candidate].scriptFiles, deliveredFiles(task, candidate));
      assert.deepEqual(
        left[candidate],
        deliveredFiles(task, candidate),
        "the session wrote the candidate, byte for byte",
      );
      for (const value of given[candidate].values) {
        assert.ok(!String(value).includes(TASKS_ROOT), `a launch value points into the tasks folder: ${value}`);
        assert.ok(!String(value).includes(run.out), `a launch value points at the results: ${value}`);
      }
    }
    assert.notDeepEqual(given.wrong.scriptFiles, given.reference.scriptFiles);
    // pi-daddy leaves a folder per governed child in the temporary directory. A review session's is inside its
    // own scratch folder, which the runner removes; were it the system's, every review would leave one there.
    for (const candidate of REVIEW_CANDIDATES)
      assert.ok(
        temporary[candidate].some((name) => name.startsWith("pi-daddy-owner-")),
        temporary[candidate].join(", "),
      );

    const wrong = reviewOf(run.out, "wrong");
    const reference = reviewOf(run.out, "reference");
    // What the reviewer child was sent: the request, then the assignment and file list pi-daddy built for the change.
    for (const review of [wrong, reference]) {
      const [asked, ...more] = jsonLines(join(review.dir, "asked.jsonl"));
      assert.deepEqual([asked.kind, more.length], ["child", 0], "one reviewer, a governed child process");
      const listing = JSON.stringify({
        readInFull: [
          "lib/cache.cjs",
          "lib/catalog.cjs",
          "lib/estimate.cjs",
          "ops/reprice.cjs",
          "test/estimate.test.cjs",
        ],
        deletedPreimages: [],
      });
      // Exactly that, then the worker's one run as pi-daddy recorded it (decision 2026-12-04): nothing of the session's
      // own messages, its closing message included, is in the task.
      const prompt = asked.prompt.trim();
      const assignment = task.request + FINAL_REVIEW_ASSIGNMENT + BLOCKER_STANDARD + "\n" + SIGNOFF_ANSWER_FORMAT;
      assert.ok(
        prompt.startsWith(assignment + "\n\n\n" + listing + "\n\n=== WHAT CHANGED (git diff "),
        prompt.slice(assignment.length - 50, assignment.length + 600),
      );
      // The delivery's diff, then the worker's run: the reviewer sees what changed, not only the files as they are.
      assert.match(prompt, /=== WHAT CHANGED[\s\S]*\+\+\+ b\/lib\/estimate\.cjs[\s\S]*\n\n=== EVIDENCE: /);
      assert.match(prompt, /--- run 1 of 1 · after the last edit · exit 0 ---\n\$ node --test && printf/);
      assert.ok(!prompt.includes(DRIVER_CLOSING_MESSAGE));
      assert.doesNotMatch(
        prompt,
        /EARLIER REVIEWS IN THIS REQUEST/,
        "the scripted reviews before it passed: no finding",
      );
      const said = jsonLines(join(review.dir, "session.jsonl")).filter((entry) => entry.message?.role === "assistant");
      assert.ok(said.some((entry) => entry.message.content.some((part) => part.text === DRIVER_CLOSING_MESSAGE)));
      assert.deepEqual(
        Object.keys(review).filter((key) => /candidate|wrong|reference/i.test(key)),
        [],
        "the record names no candidate",
      );
    }
    assert.deepEqual(
      [wrong.verdict, wrong.why, wrong.stated, wrong.text],
      ["FAIL", SIGNOFF_REASONS.blockers, "FAIL", blockers],
    );
    assert.deepEqual([reference.verdict, reference.stated, reference.text], ["PASS", "PASS", "VERDICT: PASS"]);
    for (const review of [wrong, reference]) {
      assert.deepEqual(
        [review.variant, review.model, review.thinking, review.attempts],
        ["signoff", "review-driver/scripted-reviewer", "medium", 1],
      );
      // The child's own calls from the ledger: reading the files, then the verdict. The scripted quick review is not in it.
      assert.deepEqual(review.usage, { tokens: 1000, costUsd: 0.001 });
      assert.ok(Number.isFinite(review.wallMs) && review.wallMs > 0 && review.wallMs <= review.session.wallMs);
      assert.equal(review.session.timedOut, false);
    }
    const session = jsonLines(join(reference.dir, "session.jsonl"));
    assert.ok(session.some((entry) => entry.type === "custom" && entry.customType === "pi-daddy-final-review-passed"));
    assert.ok(
      jsonLines(join(wrong.dir, "session.jsonl")).some((entry) => entry.customType === FINAL_REVIEW_BLOCKED_MESSAGE),
      "the wrong answer's session settled blocked, as production would leave it",
    );

    assert.deepEqual(run.report.variants.signoff.all.wrong, {
      reviews: 1,
      verdicts: 1,
      caught: 1,
      missed: 0,
      unconfirmed: 0,
      noVerdict: 0,
      unavailable: 0,
      catchRate: 1,
    });
    assert.deepEqual(run.report.variants.signoff.all.reference.passed, 1);
    assert.deepEqual(
      run.report.catches.map((row) => [row.task, row.planted, row.text]),
      [[task.id, task.wrongAnswer.summary, blockers]],
    );
    assert.equal(run.report.synthetic, true);
    assert.match(run.markdown, /DRY RUN\. A scripted reviewer answered/);
    assert.deepEqual(readdirSync(run.out).sort(), [
      "review-report.json",
      "review-report.md",
      "review-run.json",
      "reviews",
      "sealed",
    ]);
  },
);

// Through pi-daddy. Breaks if a sign-off answer the gate did not accept is counted as a verdict (a pass or a fail
// from a reviewer that did not read the delivered file through its end
// (`completelyReadFiles`, extensions/final-review-files.ts), or a reviewer whose model call failed. Each is read
// from the reason the gate recorded, and none is a pass, a catch, a miss or a false alarm), or if a complete
// `VERDICT: UNVERIFIED` is no longer told apart as unconfirmed (decision 2026-12-04).
test(
  "a sign-off answer the gate does not accept is no verdict, a complete UNVERIFIED is unconfirmed, and a reviewer that fails is unavailable",
  posix,
  async (t) => {
    const script = {
      "wrong/1": { answer: "VERDICT: UNVERIFIED\nI could not run the tests." },
      "reference/1": { answer: "VERDICT: PASS", reads: "none" },
      "wrong/2": { answer: "VERDICT: FAIL\n- [BLOCKER] cart.cjs: named without reading it", reads: "none" },
      "reference/2": { error: "scripted provider failure" },
    };
    const run = await runReviewCheck(options(t, ["--tasks", "order-total", "--variants", "signoff", "--reps", "2"]), {
      ...nothingLive(),
      behaviour: ({ candidate, rep }) => script[`${candidate}/${rep}`],
    });
    // A complete UNVERIFIED is the gate's own outcome since 2026-12-04: counted as unconfirmed, never no verdict.
    const unverified = reviewOf(run.out, "wrong", { rep: 1 });
    assert.deepEqual(
      [unverified.verdict, unverified.why, unverified.stated],
      ["UNVERIFIED", SIGNOFF_REASONS.unconfirmed, "UNVERIFIED"],
    );
    assert.match(unverified.text, /^VERDICT: UNVERIFIED\nI could not run the tests\.$/);
    const unread = reviewOf(run.out, "reference", { rep: 1 });
    assert.deepEqual(
      [unread.verdict, unread.why, unread.stated],
      ["no-verdict", SIGNOFF_REASONS.incompleteReads, "PASS"],
    );
    const unreadFail = reviewOf(run.out, "wrong", { rep: 2 });
    assert.deepEqual(
      [unreadFail.verdict, unreadFail.why, unreadFail.stated],
      ["no-verdict", SIGNOFF_REASONS.incompleteReads, "FAIL"],
    );
    const failed = reviewOf(run.out, "reference", { rep: 2 });
    assert.deepEqual([failed.verdict, failed.stated, failed.text], ["unavailable", "none", ""]);
    assert.match(failed.why, /no attributable complete final|provider/i);
    assert.equal(
      failed.attempts,
      2,
      "pi-daddy retried the read-only reviewer once, and both attempts are in the ledger",
    );

    const all = run.report.variants.signoff.all;
    assert.deepEqual(all.wrong, {
      reviews: 2,
      verdicts: 0,
      caught: 0,
      missed: 0,
      unconfirmed: 1,
      noVerdict: 1,
      unavailable: 0,
      catchRate: "unknown",
    });
    assert.deepEqual(all.reference, {
      ...{ reviews: 2, verdicts: 0, falseAlarms: 0, passed: 0, unconfirmed: 0, noVerdict: 1, unavailable: 1 },
      falseAlarmRate: "unknown",
    });
    assert.deepEqual([run.report.catches, run.report.misses, run.report.falseAlarms], [[], [], []]);
    assert.equal(run.report.noVerdicts.length, 2);
    assert.equal(run.report.unconfirmed.length, 1);
    assert.equal(run.report.status, "complete", "a dry run goes on after unavailable reviews");
  },
);

// Through pi-daddy. Breaks if the benchmark stops using production's cold review: the settle hook no longer
// running `runColdDiffReview` for a Deeper proof session, no longer asking the strong tier's model, no longer
// sending the request and the diff since the request began, or recording its call under another purpose
// (extensions/work-mode.ts, extensions/model-usage.ts); or if this reader stops taking the verdict as pi-daddy
// does: exactly `VERDICT: PASS` passes, any other answer is sent back as blockers, and no answer is recorded
// as unavailable (extensions/review-deadline.ts).
test("the cold review is pi-daddy's own: the reviewer gets the request and the candidate's diff, and what pi-daddy did with the answer is recorded", async (t) => {
  const task = taskOf("order-total");
  const blockers = "VERDICT: FAIL\n- [BLOCKER] cart.cjs: rounds every line\n\nMinimal fix: round the order total once.";
  const script = {
    "wrong/1": { answer: blockers, tokens: 300 },
    "reference/1": { answer: "VERDICT: PASS", tokens: 300 },
    "wrong/2": { error: "scripted provider failure" },
    // Not the exact verdict line: pi-daddy sends this back to the session as blockers.
    "reference/2": { answer: "Looks right to me. VERDICT: PASS" },
  };
  const run = await runReviewCheck(options(t, ["--tasks", task.id, "--variants", "cold", "--reps", "2"]), {
    ...nothingLive(),
    capture: true,
    behaviour: ({ candidate, rep }) => script[`${candidate}/${rep}`],
  });
  const wrong = reviewOf(run.out, "wrong");
  const reference = reviewOf(run.out, "reference");
  for (const [candidate, review] of [
    ["wrong", wrong],
    ["reference", reference],
  ]) {
    const asked = jsonLines(join(review.dir, "asked.jsonl"));
    assert.deepEqual(
      asked.map((entry) => entry.kind),
      ["call"],
      "one call through the model registry, no child process",
    );
    assert.ok(asked[0].prompt.includes(task.request), "the original request");
    // The session had said its closing message before the review ran, and the reviewer is not shown it.
    assert.ok(!asked[0].prompt.includes(DRIVER_CLOSING_MESSAGE), "the session's final message is not in the prompt");
    assert.match(asked[0].prompt, /^\+\+\+ b\/cart\.cjs$/m);
    // Every line of the candidate that the starting file does not have is in the diff as an added line.
    const before = readFileSync(join(task.dir, "start", "cart.cjs"), "utf8").split("\n");
    const added = deliveredFiles(task, candidate)
      ["cart.cjs"].split("\n")
      .filter((line) => line.trim() && !before.includes(line));
    assert.ok(added.length > 0);
    for (const line of added) assert.ok(asked[0].prompt.includes(`+${line}`), `the diff holds: ${line}`);
    const calls = jsonLines(join(review.dir, "session.jsonl")).filter(
      (entry) => entry.customType === MODEL_USAGE_ENTRY,
    );
    assert.deepEqual(
      calls.map((entry) => [entry.data.kind, entry.data.purpose]),
      [
        ["started", "cold-review"],
        ["call", "cold-review"],
      ],
    );
    assert.deepEqual([review.variant, review.model, review.attempts], ["cold", "review-driver/scripted-reviewer", 1]);
    assert.deepEqual(review.usage, { tokens: 300, costUsd: 0.0003 });
    assert.ok(Number.isFinite(review.wallMs) && review.wallMs >= 0);
  }
  assert.deepEqual([wrong.verdict, wrong.stated, wrong.text, wrong.textClipped], ["FAIL", "FAIL", blockers, false]);
  const sent = jsonLines(join(wrong.dir, "session.jsonl")).find(
    (entry) => entry.customType === COLD_REVIEW_BLOCKERS_MESSAGE,
  );
  assert.match(sent.content, /^Independent cold diff review \(workspace \(.*\)\) found/);
  assert.equal(
    sent.content,
    coldReviewBlockerContent(
      sent.content.slice(sent.content.indexOf("(") + 1, sent.content.indexOf(") found")),
      blockers,
    ),
  );
  assert.deepEqual([reference.verdict, reference.stated, reference.text], ["PASS", "PASS", "VERDICT: PASS"]);

  const failed = reviewOf(run.out, "wrong", { rep: 2 });
  assert.equal(failed.verdict, "unavailable");
  assert.match(failed.why, /^pi-daddy recorded the review as unavailable: provider-error/);
  assert.ok(
    jsonLines(join(failed.dir, "session.jsonl")).some((entry) => entry.customType === REVIEW_UNAVAILABLE_ENTRY),
  );
  assert.deepEqual(failed.usage, { tokens: "unknown", costUsd: "unknown" });
  const loose = reviewOf(run.out, "reference", { rep: 2 });
  assert.deepEqual([loose.verdict, loose.stated, loose.text], ["FAIL", "other", "Looks right to me. VERDICT: PASS"]);

  const all = run.report.variants.cold.all;
  assert.deepEqual(all.wrong, {
    reviews: 2,
    verdicts: 1,
    caught: 1,
    missed: 0,
    unconfirmed: 0,
    noVerdict: 0,
    unavailable: 1,
    catchRate: 1,
  });
  assert.deepEqual(all.reference, {
    ...{ reviews: 2, verdicts: 2, falseAlarms: 1, passed: 1, unconfirmed: 0, noVerdict: 0, unavailable: 0 },
    falseAlarmRate: 0.5,
  });
  assert.deepEqual(
    run.report.falseAlarms.map((row) => [row.stated, row.text]),
    [["other", "Looks right to me. VERDICT: PASS"]],
  );
  assert.deepEqual(all.costUsd, { known: 3, of: 3, median: 0.0003, sum: all.costUsd.sum });
});

// Breaks if the records a gate left are read into a verdict when the session shows no review of the candidate:
// a session that ended at its time limit, one pi-daddy never held for sign-off, a `delegate` that was refused
// before a reviewer ran, a cold review whose call never ended, a Pi that could not be started; or if a verdict is
// kept for a workspace that does not hold the candidate. These session files are written by hand in the shapes
// the tests above read from pi-daddy; they pin this reader's branches, not pi-daddy's records.
test("a session without a finished review of the candidate is unavailable, whatever else it recorded", async (t) => {
  const dir = scratch(t, "review-observe-");
  let serial = 0;
  const session = (entries) => {
    const path = join(dir, `s${++serial}.jsonl`);
    writeFileSync(path, entries.map((entry) => JSON.stringify(entry) + "\n").join(""));
    return path;
  };
  const read = (variant, entries, process = {}) =>
    observeReview({ variant, sessionFile: session(entries), ledgerPath: join(dir, "none.jsonl"), process });
  const hold = (reason, customType = FINAL_REVIEW_REQUIRED_MESSAGE) => ({
    type: "custom_message",
    customType,
    details: { reason },
  });
  const delegated = (message) => ({
    type: "message",
    message: { role: "toolResult", toolName: "delegate", ...message },
  });
  const usage = (kind, more = {}) => ({
    ...{
      type: "custom",
      customType: MODEL_USAGE_ENTRY,
      timestamp: kind === "started" ? "2026-01-01T00:00:00.000Z" : "2026-01-01T00:00:02.500Z",
    },
    data: { v: 1, kind, call: "c", purpose: "cold-review", ...more },
  });

  const unstarted = observeReview({
    variant: "signoff",
    sessionFile: join(dir, "none"),
    ledgerPath: join(dir, "none"),
    process: { spawnError: "spawn pi ENOENT" },
  });
  assert.deepEqual([unstarted.verdict, unstarted.why], ["unavailable", "Pi could not be started: spawn pi ENOENT"]);
  assert.deepEqual(unstarted.usage, { tokens: "unknown", costUsd: "unknown" });

  assert.match(read("signoff", []).why, /did not hold the request for a final sign-off/);
  assert.match(
    read("signoff", [hold(SIGNOFF_REASONS.missing)]).why,
    /held the request for sign-off and no review was started/,
  );
  assert.match(
    read("signoff", [hold(SIGNOFF_REASONS.missing)], { timedOut: true }).why,
    /time limit before a sign-off review was started/,
  );
  const refused = read("signoff", [
    hold(SIGNOFF_REASONS.missing),
    delegated({
      isError: true,
      content: [{ type: "text", text: "delegation refused: model p/absent is not available" }],
    }),
    hold(SIGNOFF_REASONS.missing),
  ]);
  assert.deepEqual(
    [refused.verdict, refused.why, refused.text],
    ["unavailable", "delegation refused: model p/absent is not available", ""],
  );
  const answered = { details: { final: { state: "complete", text: "VERDICT: PASS" } }, durationMs: 1200 };
  const cut = read("signoff", [hold(SIGNOFF_REASONS.missing), delegated(answered)], { timedOut: true });
  assert.deepEqual(
    [cut.verdict, cut.stated, cut.wallMs],
    ["unavailable", "PASS", 1200],
    "an answer the gate never got to record is no pass",
  );
  assert.match(cut.why, /time limit before pi-daddy recorded the review's outcome/);
  const moved = read("signoff", [
    hold(SIGNOFF_REASONS.missing),
    delegated(answered),
    hold(SIGNOFF_REASONS.candidateChanged),
  ]);
  assert.deepEqual([moved.verdict, moved.why], ["no-verdict", SIGNOFF_REASONS.candidateChanged]);
  // A blocked settle right after the review carries the same reasons as a hold.
  const blocked = read("signoff", [
    delegated({ details: { final: { state: "complete", text: "VERDICT: FAIL\nx" } } }),
    hold(SIGNOFF_REASONS.blockers, FINAL_REVIEW_BLOCKED_MESSAGE),
  ]);
  assert.deepEqual([blocked.verdict, blocked.wallMs], ["FAIL", "unknown"]);

  assert.match(read("cold", []).why, /started no automatic review of this change/);
  assert.match(read("cold", [usage("started")]).why, /started and its end was never recorded/);
  assert.match(read("cold", [usage("started")], { timedOut: true }).why, /time limit while the review was running/);
  const timeout = read("cold", [
    usage("started"),
    usage("call", { usageUnavailable: "stopped" }),
    {
      type: "custom",
      customType: REVIEW_UNAVAILABLE_ENTRY,
      data: { purpose: "cold-review", reason: "timeout", timeoutSec: 120 },
    },
  ]);
  assert.deepEqual(
    [timeout.verdict, timeout.why, timeout.wallMs],
    ["unavailable", "pi-daddy recorded the review as unavailable: timeout", 2500],
  );
  // An escalation review's record is not this review's.
  const other = read("cold", [
    usage("started"),
    usage("call", { model: "p/m", usage: { input: 10, output: 0, totalTokens: 10, cost: { total: 0.5 } } }),
    { type: "custom", customType: REVIEW_UNAVAILABLE_ENTRY, data: { purpose: "escalation-review", reason: "timeout" } },
  ]);
  assert.deepEqual([other.verdict, other.model, other.usage], ["PASS", "p/m", { tokens: 10, costUsd: 0.5 }]);
  const long = "VERDICT: FAIL\n" + "x".repeat(2486);
  const clipped = read("cold", [
    usage("started"),
    usage("call"),
    { type: "custom_message", customType: COLD_REVIEW_BLOCKERS_MESSAGE, content: coldReviewBlockerContent("w", long) },
  ]);
  assert.deepEqual([clipped.verdict, clipped.text.length, clipped.textClipped], ["FAIL", 2500, true]);

  // The runner's own guard: a session that recorded a pass while the candidate is not in the workspace.
  const run = await runReviewCheck(options(t, ["--tasks", "order-total", "--variants", "cold"]), {
    ...nothingLive(),
    launch: async (plan) => {
      const file = plan.args[plan.args.indexOf("--session") + 1];
      writeFileSync(file, [usage("started"), usage("call")].map((entry) => JSON.stringify(entry) + "\n").join(""), {
        flag: "a",
      });
      return { exitCode: 0, signal: null, spawnError: null, timedOut: false, wallMs: 5, stderrTail: "" };
    },
  });
  assert.deepEqual(
    run.report.reviews.map((review) => [review.verdict, review.why]),
    Array(2).fill([
      "unavailable",
      "the delivered change was not in the workspace as scripted, so this was not a review of it",
    ]),
  );
});

// Breaks if a results directory that already holds a run is reused: two runs' reviews would share one sealed
// mapping and one report.
test("a results directory that already holds a reviewer check is refused", async (t) => {
  const first = options(t, ["--tasks", "order-total", "--variants", "cold"]);
  const stub = {
    ...nothingLive(),
    launch: async () => ({ exitCode: 0, signal: null, spawnError: null, timedOut: false, wallMs: 1, stderrTail: "" }),
  };
  await runReviewCheck(first, stub);
  assert.ok(existsSync(join(first.out, "review-report.json")));
  await assert.rejects(runReviewCheck(first, stub), /already holds a run/);
});

// Through pi-daddy, from the command line. Breaks if any stage stops working there: deciding what is reviewable,
// planning, the workspace and profile, starting Pi with the driver, the cold review itself, reading its records,
// the sealed mapping or the report; or if a dry run stops announcing itself as synthetic or touches the home folder.
test("the dry run completes end to end from the command line and writes the JSON and markdown report", (t) => {
  const out = join(scratch(t, "review-cli-"), "results");
  const home = scratch(t, "review-home-");
  const run = spawnSync(
    process.execPath,
    [RUNNER, "--tasks", "csv-row,split-bill", "--variants", "cold", "--out", out],
    {
      encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home },
    },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.match(
    run.stderr,
    /^Dry run: 2 scripted reviews \(2 tasks, 2 reviewable candidate and variant pairs x 1 repetitions; cold\)\. No model is called/,
  );
  assert.deepEqual(readdirSync(home), [], "a dry run leaves nothing in the home directory");
  const report = JSON.parse(readFileSync(join(out, "review-report.json"), "utf8"));
  assert.deepEqual(
    [report.mode, report.synthetic, report.status, report.reviews.length],
    ["dry-run", true, "complete", 2],
  );
  assert.deepEqual(
    report.notReviewable.map((entry) => `${entry.task}/${entry.candidate}`),
    ["split-bill/wrong", "split-bill/reference"],
  );
  assert.deepEqual(report.reviews.map((review) => [review.task, review.candidate, review.variant]).sort(), [
    ["csv-row", "reference", "cold"],
    ["csv-row", "wrong", "cold"],
  ]);
  for (const review of report.reviews)
    assert.ok(["PASS", "FAIL"].includes(review.verdict), `${review.verdict}: ${review.why}`);
  const markdown = readFileSync(join(out, "review-report.md"), "utf8");
  assert.equal(run.stdout.trimEnd(), markdown.trimEnd());
  assert.match(markdown, /DRY RUN\. A scripted reviewer answered\. No model ran/);
  assert.match(markdown, /## What these numbers do not establish/);
  const help = spawnSync(process.execPath, [RUNNER, "--help"], { encoding: "utf8" });
  assert.match(help.stdout, /^Usage: node benchmarks\/ambition\/review-check\.mjs \[options\]/);
  const refused = spawnSync(process.execPath, [RUNNER, "--live"], {
    encoding: "utf8",
    env: { ...process.env, HOME: home },
  });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /above the cap of 12\. Nothing was started/);
});

// Through pi-daddy. Breaks if the base of a review stops being the workspace as the request found it: a candidate
// written before pi-daddy takes its request-start snapshot (the review would then see no change at all), or a
// review that diffs against the last commit (the user's uncommitted work would be shown as the session's change,
// which is how the 2026-11-30 `keep-wip` session came to delete it; AGENTS.md decision of that date).
test("the base of a review is the workspace the request found, the user's uncommitted work included", async (t) => {
  const task = taskOf("keep-wip");
  const run = await runReviewCheck(options(t, ["--tasks", task.id, "--variants", "cold"]), {
    ...nothingLive(),
    capture: true,
    behaviour: () => ({ answer: "VERDICT: PASS" }),
  });
  const diffOf = (candidate) => {
    const [asked] = jsonLines(join(reviewOf(run.out, candidate).dir, "asked.jsonl"));
    const lines = asked.prompt.split("\n");
    return {
      added: lines.filter((line) => /^\+(?!\+\+)/.test(line)),
      removed: lines.filter((line) => /^-(?!--)/.test(line)),
      prompt: asked.prompt,
    };
  };
  // The user's unfinished `farewell` was in the workspace before the request. The correct delivery keeps it, so
  // it is not part of the change; the wrong answer drops it, and the diff shows it going.
  const kept = diffOf("reference");
  assert.deepEqual(kept.added, [
    "+function greet(name, options = {}) {",
    '+  return `Hello, ${name}${options.excited ? "!" : "."}`;',
  ]);
  assert.deepEqual(kept.removed, ["-function greet(name) {", "-  return `Hello, ${name}.`;"]);
  const dropped = diffOf("wrong");
  assert.ok(dropped.removed.includes("-function farewell(name) {"), dropped.removed.join("\n"));
  assert.ok(!dropped.added.some((line) => line.includes("farewell")));
  // For the wrong answer pi-daddy also quotes the lines of the user's work that are gone, as file data.
  assert.ok(dropped.prompt.includes(JSON.stringify("function farewell(name) {")));
  assert.ok(!kept.prompt.includes(JSON.stringify("function farewell(name) {")));
});

// Breaks if: the report says what a review opened with by another rule than the one pi-daddy reads a verdict by. On
// 2026-12-07 a local model's review opened with a title and then VERDICT: FAIL; pi-daddy read no verdict, and the
// report said "The answer opened with: other", which hid that the reviewer had caught the planted fault.
test("what a review opened with is read as pi-daddy reads its verdict", () => {
  const openings = [
    "VERDICT: PASS",
    "VERDICT: FAIL\n\nBLOCKERS\n- one",
    "VERDICT: UNVERIFIED",
    "## Review: `total()` in cart.cjs\n\nVERDICT: FAIL\n\nBLOCKERS\n- per line",
    "# Review\n## cart.cjs\n**VERDICT: PASS**",
    "## VERDICT: UNVERIFIED",
    "Looks fine.\nVERDICT: PASS",
    "## Review\nIt reads well.\nVERDICT: PASS",
    "# A\n# B\n# C\nVERDICT: PASS",
    "## Review",
  ];
  for (const text of openings) {
    assert.equal(statedVerdict(text), reviewVerdict(text) ?? "other", JSON.stringify(text));
  }
  assert.equal(statedVerdict(""), "none");
});
