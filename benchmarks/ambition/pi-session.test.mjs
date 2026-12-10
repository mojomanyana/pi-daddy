import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ALL_ARMS,
  ARMS,
  ECOSYSTEM_SETTINGS,
  REVIEW_TIMEOUT_BOUNDS,
  STRONG_REVIEW_ARMS,
  SWITCH_ARMS,
  WORK_MODE_ENTRY,
  armEnvironment,
  usesDecisionModel,
  ecosystemSettings,
  reviewTimeoutOption,
  selectArms,
  sessionSeed,
  unknownArmFeatures,
} from "./arms.mjs";
import {
  cleanChildEnv,
  ecosystemPackages,
  packageVersions,
  launchPlan,
  piArguments,
  profileSettings,
  resolvePiCli,
  addedProvider,
  modelAccess,
  operatorAccess,
  selectProviderCredential,
  sessionEnvironment,
  writeProfile,
} from "./pi-session.mjs";
import { REPOSITORY_ROOT, loadTasks } from "./tasks.mjs";
import { USAGE, parseArguments } from "./plan.mjs";
import { parseWorkMode, WORK_MODE_EMPHASES } from "../../packages/pi-daddy/src/kernel/work-mode.ts";

const LIVE_BENCHMARK = join(REPOSITORY_ROOT, "packages/pi-daddy/scripts/benchmark-live-comparison.mjs");
const PI_PACKAGE = dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));

function scratch(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Breaks if the product adds, removes or renames an emphasis, or changes what a stored selection may contain:
// the arm table would then test emphases that no longer exist, or miss one that does.
test("the arms are plain Pi, Standard, balanced Ambitious and one arm for each emphasis the product has", () => {
  assert.deepEqual(
    ARMS.map((arm) => arm.id),
    ["plain-pi", "standard", "ambitious", ...WORK_MODE_EMPHASES.map((emphasis) => `ambitious-${emphasis}`)],
  );
  assert.deepEqual(
    ARMS.filter((arm) => arm.selection?.emphases.length).map((arm) => arm.selection.emphases),
    WORK_MODE_EMPHASES.map((emphasis) => [emphasis]),
  );
  for (const arm of ARMS.filter((candidate) => candidate.ecosystem))
    assert.deepEqual(parseWorkMode(arm.selection), arm.selection, arm.id);
  assert.deepEqual(
    ARMS.filter((arm) => !arm.ecosystem),
    [{ id: "plain-pi", label: "Plain Pi, no ecosystem packages", ecosystem: false, selection: null }],
  );
});

// Breaks if the session file this benchmark seeds stops putting a headless root session in the arm's mode: a
// change to Pi's session file format or to how it reopens a file, to the entry type pi-daddy restores from, or to
// what a stored selection may hold. It uses the installed Pi's own SessionManager and pi-daddy's own restore
// function, with the reason Pi gives a process start. It does not start Pi, so it shows the seed is restored by
// that code, not that a live print-mode session then follows the mode.
test("Pi reopens every seeded session file and pi-daddy restores the arm's work mode from it", async (t) => {
  const dir = scratch(t, "ambition-seed-");
  const profile = join(dir, "profile");
  mkdirSync(profile);
  const saved = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = profile;
  t.after(() =>
    saved === undefined ? delete process.env.PI_CODING_AGENT_DIR : (process.env.PI_CODING_AGENT_DIR = saved),
  );
  const { SessionManager } = await import("@earendil-works/pi-coding-agent");
  const workMode = await import("../../packages/pi-daddy/extensions/work-mode.ts");
  assert.equal(WORK_MODE_ENTRY, workMode.WORK_MODE_ENTRY);

  const workspace = join(dir, "workspace");
  mkdirSync(workspace);
  for (const arm of ARMS) {
    const file = join(dir, `${arm.id}.jsonl`);
    writeFileSync(file, sessionSeed(arm, workspace));
    const manager = SessionManager.open(file);
    assert.equal(manager.getCwd(), workspace, "Pi takes the session's working directory from the seeded header");
    assert.equal(manager.getBranch().length, arm.selection ? 1 : 0);
    const session = { episodeId: "seed-check", ownerBound: true, depth: 0, reloadLifecycle: { root: {} } };
    workMode.initializeWorkMode({ appendEntry() {} }, session, { sessionManager: manager, ui: {} }, "startup", {});
    const restored = session.reloadLifecycle.workMode;
    assert.deepEqual(restored.selection, arm.selection ?? { mode: "standard", emphases: [] }, arm.id);
    assert.equal(restored.note, undefined, `${arm.id}: restored without a "could not be read" notice`);
    assert.equal(restored.inherited, false);
  }
  // The control: a seed pi-daddy cannot read is reported and falls back to Standard, so the loop above can fail.
  const broken = join(dir, "broken.jsonl");
  writeFileSync(broken, sessionSeed(ARMS[3], workspace).replace('"emphases":["speed"]', '"emphases":["haste"]'));
  const session = { episodeId: "seed-check", ownerBound: true, depth: 0, reloadLifecycle: { root: {} } };
  workMode.initializeWorkMode(
    { appendEntry() {} },
    session,
    { sessionManager: SessionManager.open(broken), ui: {} },
    "startup",
    {},
  );
  assert.deepEqual(session.reloadLifecycle.workMode.selection, { mode: "standard", emphases: [] });
  assert.match(session.reloadLifecycle.workMode.note, /could not be read/);
  assert.deepEqual(readdirSync(profile), [], "reading session files created nothing in the profile");
});

// Breaks if the installed Pi renames or drops an option the launcher passes, or if a request's own text could be
// taken for an option or a file argument. Pi's own argument parser is asked; Pi itself is not started.
test("the installed Pi's argument parser accepts the launch arguments for every task", async () => {
  const { parseArgs } = await import(join(PI_PACKAGE, "cli", "args.js"));
  for (const task of loadTasks()) {
    const parsed = parseArgs(
      piArguments({
        sessionFile: "/scratch/session/session.jsonl",
        model: "provider/model-id",
        thinking: "low",
        request: task.request,
      }),
    );
    assert.equal(parsed.unknownFlags.size, 0, task.id);
    assert.deepEqual(parsed.diagnostics, [], task.id);
    assert.deepEqual(parsed.fileArgs, [], task.id);
    assert.deepEqual(parsed.messages, [task.request], task.id);
    assert.deepEqual(
      {
        print: parsed.print,
        mode: parsed.mode,
        session: parsed.session,
        trust: parsed.projectTrustOverride,
        model: parsed.model,
        thinking: parsed.thinking,
      },
      {
        print: true,
        mode: "json",
        session: "/scratch/session/session.jsonl",
        trust: true,
        model: "provider/model-id",
        thinking: "low",
      },
    );
  }
  const plan = launchPlan({
    pi: { cmd: "node", prefix: ["/x/cli.js"] },
    cwd: "/w",
    env: {},
    sessionFile: "/s.jsonl",
    model: "p/m",
    thinking: "low",
    request: "do it",
  });
  assert.deepEqual(plan, {
    command: "node",
    args: [
      "/x/cli.js",
      "-p",
      "--mode",
      "json",
      "--session",
      "/s.jsonl",
      "--approve",
      "--model",
      "p/m",
      "--thinking",
      "low",
      "do it",
    ],
    cwd: "/w",
    env: {},
  });
});

// Breaks when benchmark-live-comparison.mjs changes one of the helpers this benchmark copied. That script is the
// only evidence the copies are right, because it is known to run live and this benchmark has never been run
// live. When this fails, read the change there, bring arms.mjs and pi-session.mjs into line, and re-pin.
test("the helpers copied from the working live benchmark have not changed at their source", () => {
  const source = readFileSync(LIVE_BENCHMARK, "utf8").replaceAll("\r\n", "\n");
  const block = (start) => {
    const from = source.indexOf(start);
    assert.notEqual(from, -1, `benchmark-live-comparison.mjs no longer has: ${start}`);
    const end = /\n(?:}|];|};)\n/.exec(source.slice(from));
    return source.slice(from, from + end.index + end[0].length);
  };
  const copied = [
    "function resolvePiCli() {",
    "function createModeSessionFile(cwd, mode) {",
    "function createSingleProviderProfile(packages, ecosystemJson) {",
    "function cleanChildEnv(profileDir, extra = {}) {",
    "const releasedPackages = [",
    "const candidatePackages = [",
    "const ecoBase = {",
  ].map(block);
  const launch = /const args = \[\n[\s\S]*?\n {4}\];\n/.exec(source);
  assert.ok(launch, "runPiJson no longer builds its argument list the way it did");
  const digest = createHash("sha256")
    .update([...copied, launch[0]].join("\n"))
    .digest("hex");
  assert.equal(digest, "e732a7fd1c22bb92b79412c3328073c1680417be0f2f5a7794f0308d290cbf08");
});

// Breaks if the copied environment rule stops matching its source (drop PI_DADDY_ and the four provider
// families, select the profile, switch the timeline off), if the wider credential rule added here is removed, or
// if a variable the stored credential names is stripped along with the rest.
test("a session's environment carries the profile and the arm, and no credential-shaped variable", () => {
  const base = {
    PATH: "/bin",
    HOME: "/home/someone",
    PI_DADDY_FANOUT: "99",
    PI_DADDY_LEDGER: "/somewhere/else.jsonl",
    OPENAI_API_KEY: "k",
    ANTHROPIC_BASE_URL: "u",
    COPILOT_HOME: "c",
    FIREWORKS_ACCOUNT: "f",
    GEMINI_API_KEY: "k",
    GROQ_API_KEY: "k",
    OPENROUTER_API_KEY: "k",
    GITHUB_TOKEN: "t",
    NPM_TOKEN: "t",
    AWS_REGION: "r",
    DB_PASSWORD: "p",
    MAX_THINKING_TOKENS: "8000",
    AMBITION_BENCH_FAKE_SCRIPT: "/planted.json",
    PI_BENCH_MODEL: "other/model",
    EDITOR: "vi",
  };
  assert.deepEqual(cleanChildEnv(base, "/profile", { EXTRA: "1" }), {
    PATH: "/bin",
    HOME: "/home/someone",
    GEMINI_API_KEY: "k",
    GROQ_API_KEY: "k",
    OPENROUTER_API_KEY: "k",
    GITHUB_TOKEN: "t",
    NPM_TOKEN: "t",
    AWS_REGION: "r",
    DB_PASSWORD: "p",
    MAX_THINKING_TOKENS: "8000",
    AMBITION_BENCH_FAKE_SCRIPT: "/planted.json",
    PI_BENCH_MODEL: "other/model",
    EDITOR: "vi",
    PI_CODING_AGENT_DIR: "/profile",
    PI_DADDY_ACTIVITY_TIMELINE: "off",
    EXTRA: "1",
  });
  const [plain, standard] = [ARMS[0], ARMS[1]];
  const common = {
    PATH: "/bin",
    HOME: "/home/someone",
    MAX_THINKING_TOKENS: "8000",
    EDITOR: "vi",
    PI_CODING_AGENT_DIR: "/profile",
    PI_DADDY_ACTIVITY_TIMELINE: "off",
    PWD: "/w",
  };
  const given = { baseEnv: base, profileDir: "/profile", ledgerPath: "/scratch/ledger/grants.jsonl", cwd: "/w" };
  assert.deepEqual(sessionEnvironment({ ...given, arm: plain }), common);
  // An ecosystem arm always names its features, an empty list for a base arm: pi-daddy's defaults and the
  // operator's saved settings then cannot turn a base arm into something else.
  assert.deepEqual(sessionEnvironment({ ...given, arm: standard }), {
    ...common,
    PI_DADDY_AUTO_MODE: "1",
    PI_DADDY_LEDGER: "/scratch/ledger/grants.jsonl",
    PI_DADDY_FEATURES: "",
  });
  assert.deepEqual(sessionEnvironment({ ...given, arm: plain, keep: ["GEMINI_API_KEY"] }), {
    ...common,
    GEMINI_API_KEY: "k",
  });
  for (const arm of ARMS)
    assert.deepEqual(
      armEnvironment(arm, { ledgerPath: "/l" }),
      arm.ecosystem ? { PI_DADDY_AUTO_MODE: "1", PI_DADDY_LEDGER: "/l", PI_DADDY_FEATURES: "" } : {},
    );
});

// Breaks if a profile is built with more than the selected provider's credential, if an OAuth login is copied
// without being asked for, or if a dry-run profile is given a credential file at all.
test("a profile gets one provider's credential, an OAuth login only on request, and a dry run none", (t) => {
  const stored = {
    google: { type: "api_key", key: "not-a-real-key" },
    byName: { type: "api_key", key: "GEMINI_API_KEY" },
    codex: { type: "oauth", access: "a", refresh: "r", expires: 1 },
  };
  assert.deepEqual(selectProviderCredential(stored, "google"), { credential: { google: stored.google }, keep: [] });
  assert.deepEqual(
    selectProviderCredential(stored, "byName").keep,
    ["GEMINI_API_KEY"],
    "a key that names a variable keeps that variable",
  );
  assert.throws(() => selectProviderCredential(stored, "groq"), /Provider "groq" not configured in auth\.json/);
  assert.throws(
    () => selectProviderCredential(stored, "codex"),
    /OAuth login.*spent refresh token.*--allow-oauth-copy/s,
  );
  assert.deepEqual(selectProviderCredential(stored, "codex", { allowOauthCopy: true }).credential, {
    codex: stored.codex,
  });
  assert.throws(() => selectProviderCredential(null, "google"), /not configured/);

  const dir = scratch(t, "ambition-profile-");
  const packages = ["/a/pi-daddy", "/a/principal-pi-skills"];
  const settings = (arm) => profileSettings({ arm, model: "google/gemini-flash-latest", thinking: "low", packages });
  assert.deepEqual(settings(ARMS[1]), {
    defaultProvider: "google",
    defaultModel: "gemini-flash-latest",
    defaultThinkingLevel: "low",
    packages,
  });
  assert.deepEqual(settings(ARMS[0]).packages, [], "plain Pi installs no package");
  assert.deepEqual(
    profileSettings({ arm: ARMS[0], model: "openrouter/vendor/model", thinking: "off", packages }).defaultModel,
    "vendor/model",
  );
  writeProfile(join(dir, "ecosystem"), { settings: settings(ARMS[1]), ecosystemSettings: ECOSYSTEM_SETTINGS });
  writeProfile(join(dir, "plain"), { settings: settings(ARMS[0]) });
  assert.deepEqual(readdirSync(join(dir, "ecosystem")).sort(), ["ecosystem.json", "settings.json"]);
  assert.deepEqual(readdirSync(join(dir, "plain")), ["settings.json"]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "ecosystem", "ecosystem.json"), "utf8")), ECOSYSTEM_SETTINGS);
  assert.deepEqual(
    ECOSYSTEM_SETTINGS.models,
    {},
    "no model tiers: children and reviews follow the session's own model",
  );
});

// Breaks if the package list of an ecosystem arm stops being the five ecosystem packages, or stops following
// PI_ECOSYSTEM_REPOS and the released location the way the source script does.
test("ecosystem arms install the five packages from the sibling checkouts or from the released copies", () => {
  const checkout = ecosystemPackages("checkout", {
    env: { PI_ECOSYSTEM_REPOS: "/repos" },
    repository: "/repos/pi-daddy",
  });
  assert.deepEqual(checkout, [
    join("/repos/pi-daddy", "packages", "pi-daddy"),
    join("/repos", "principal-pi-skills"),
    join("/repos", "pi-scout-research"),
    join("/repos", "bookie-pi-skills", "packages", "pi-extension"),
    join("/repos", "skill-harness", "packages", "skill-harness"),
  ]);
  assert.equal(
    ecosystemPackages("checkout", { env: {}, repository: "/somewhere/pi-daddy" })[1],
    join("/somewhere", "principal-pi-skills"),
  );
  const released = ecosystemPackages("released", { home: "/home/someone" });
  assert.deepEqual(
    released.map((path) => path.slice(join("/home/someone", ".pi", "agent", "npm", "node_modules").length + 1)),
    ["pi-daddy", "principal-pi-skills", "pi-scout-research", "pi-bookie", "skill-harness"],
  );
  assert.throws(() => ecosystemPackages("nightly"), /--ecosystem must be checkout or released/);
});

// Breaks if the copied Pi lookup stops finding the script behind an npm `pi.cmd` shim on Windows, or stops
// falling back to `pi` on the PATH everywhere else.
test("Pi is `pi` on the PATH, or the script behind pi.cmd on Windows", (t) => {
  assert.deepEqual(resolvePiCli({ PATH: "/usr/bin" }, "linux"), { cmd: "pi", prefix: [] });
  const dir = scratch(t, "ambition-shim-");
  const cli = join(dir, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "cli.js");
  mkdirSync(dirname(cli), { recursive: true });
  writeFileSync(cli, "");
  writeFileSync(
    join(dir, "pi.cmd"),
    '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\@earendil-works\\pi-coding-agent\\dist\\cli.js" %*\r\n',
  );
  assert.deepEqual(resolvePiCli({ PATH: dir }, "win32"), { cmd: process.execPath, prefix: [cli] });
  assert.deepEqual(resolvePiCli({ PATH: scratch(t, "ambition-empty-") }, "win32"), { cmd: "pi", prefix: [] });
});

test("--link-oauth links each profile's auth.json to the operator's file instead of copying it", (t) => {
  // Breaks when: writeProfile copies the credential although linkAuth is given (a refresh would then spend the
  // operator's refresh token in a copy), selectProviderCredential refuses an OAuth login under linkOauth, or the
  // flag stops parsing.
  const stored = { codex: { type: "oauth", access: "a", refresh: "r", expires: 1 } };
  assert.deepEqual(selectProviderCredential(stored, "codex", { linkOauth: true }).credential, { codex: stored.codex });
  assert.throws(() => selectProviderCredential(stored, "codex"), /--link-oauth/);
  const dir = scratch(t, "ambition-link-");
  const real = join(dir, "real-auth.json");
  writeFileSync(real, JSON.stringify(stored));
  const profile = join(dir, "profile");
  writeProfile(profile, { settings: {}, credential: { codex: stored.codex }, linkAuth: real });
  const link = join(profile, "auth.json");
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.equal(readlinkSync(link), real);
  writeFileSync(link, JSON.stringify({ codex: { ...stored.codex, refresh: "rotated" } }));
  assert.equal(JSON.parse(readFileSync(real, "utf8")).codex.refresh, "rotated", "a refresh lands in the real file");
  rmSync(link, { force: true });
  assert.equal(readFileSync(real, "utf8").includes("rotated"), true, "removing the link keeps the real file");
  assert.equal(parseArguments(["--live", "--link-oauth"], {}).linkOauth, true);
});

// Breaks if a strong-review arm stops being its same-model arm in everything but `ecosystem.json` (another seeded
// mode, package list, environment or Pi settings would be a second difference between the two arms), if one can be
// run without a strong model (it would silently be its same-model arm), or if a strong model that no selected arm
// uses, the session's own model as the strong one, or a malformed one is accepted.
test("a strong-review arm is its same-model arm plus the strong-model settings, and needs --strong-model", () => {
  assert.deepEqual(
    STRONG_REVIEW_ARMS.map((arm) => [arm.id, arm.sameModelArm]),
    [
      ["standard-strong-review", "standard"],
      ["ambitious-strong-review", "ambitious"],
    ],
  );
  const packages = ["/a/pi-daddy", "/a/principal-pi-skills"];
  const strongModel = "strong/big";
  for (const arm of STRONG_REVIEW_ARMS) {
    const base = ARMS.find((candidate) => candidate.id === arm.sameModelArm);
    assert.deepEqual([arm.ecosystem, arm.selection], [true, base.selection], arm.id);
    const seedOf = (which) => sessionSeed(which, "/w", new Date(0)).replace(/"id":"[^"]+"/g, '"id":"x"');
    assert.equal(seedOf(arm), seedOf(base), `${arm.id}: the same seeded session`);
    assert.deepEqual(armEnvironment(arm, { ledgerPath: "/l" }), armEnvironment(base, { ledgerPath: "/l" }));
    const settings = (which) => profileSettings({ arm: which, model: "cheap/small", thinking: "low", packages });
    assert.deepEqual(settings(arm), settings(base), `${arm.id}: the same Pi settings, the session model included`);
    const { models, delegation, ...rest } = ecosystemSettings(arm, { strongModel });
    const { models: baseModels, ...baseRest } = ecosystemSettings(base, { strongModel });
    assert.deepEqual(rest, baseRest, `${arm.id}: nothing else in ecosystem.json differs`);
    assert.deepEqual(
      [baseModels, models, delegation],
      [{}, { strong: strongModel }, { roleTiers: { review: "strong" } }],
    );
    assert.throws(() => ecosystemSettings(arm, {}), /needs --strong-model/);
  }
  assert.equal(ecosystemSettings(ARMS[0], { strongModel }), undefined, "plain Pi has no ecosystem settings");
  for (const arm of ARMS.filter((candidate) => candidate.ecosystem))
    assert.equal(
      ecosystemSettings(arm, { strongModel }),
      ECOSYSTEM_SETTINGS,
      `${arm.id}: no tier with a strong model in the run`,
    );

  assert.deepEqual(selectArms(null), ARMS, "without a strong model the default is the arms every run has");
  assert.deepEqual(
    selectArms(null, { strongModel }),
    ALL_ARMS.filter((arm) => !usesDecisionModel(arm)),
    "the profile arm joins only with a decision model",
  );
  assert.deepEqual(selectArms(null, { strongModel, decisionModel: "d/model" }), ALL_ARMS);
  assert.deepEqual(
    selectArms(["standard-strong-review", "standard"], { strongModel }).map((arm) => arm.id),
    ["standard", "standard-strong-review"],
  );
  assert.throws(
    () => selectArms(["standard", "ambitious-strong-review"]),
    /ambitious-strong-review runs .* --strong-model provider\/id/,
  );
  assert.throws(() => selectArms(["standard", "ambitious"], { strongModel }), /none of the selected arms uses it/);
  assert.throws(() => selectArms(["standard-strong"], { strongModel }), /Unknown arm: standard-strong\./);

  assert.equal(parseArguments(["--strong-model", "strong/big"], {}).strongModel, "strong/big");
  assert.equal(parseArguments([], { PI_BENCH_MODEL: "cheap/small" }).strongModel, null);
  assert.throws(() => parseArguments(["--strong-model", "big"], {}), /--strong-model must be provider\/id, got big/);
  assert.throws(
    () => parseArguments(["--model", "cheap/small", "--strong-model", "cheap/small"], {}),
    /--strong-model must name a different model than --model/,
  );
});

// What this asks is pi-daddy's own code, given the profile exactly as the runner writes it. It breaks if
// `ecosystemSettings` stops writing `models.strong` or `delegation.roleTiers.review`, writes something pi-daddy's
// reader refuses (it then ignores the whole file and every review silently stays on the session's model), or
// starts routing another tier or role; and it breaks when pi-daddy changes what reads them: the automatic cold
// review no longer taking `resolveEcosystemModelCandidates("strong")` (extensions/work-mode.ts), a governed child
// no longer taking its role's tier through `resolveEcosystemRoleModel` (extensions/specialist-helpers.ts, called
// from extensions/run-delegation.ts), an unavailable strong model no longer falling back to the session's model,
// or a new reader of the strong tier appearing, which would move with these arms without being named here.
test("a strong-review arm's written profile routes the cold review and the review role to the strong model, and nothing else", async (t) => {
  const config = await import("../../packages/pi-daddy/src/kernel/ecosystem-config.ts");
  const { resolveEcosystemRoleModel } = await import("../../packages/pi-daddy/extensions/specialist-helpers.ts");
  const { resolveTierModel } = await import("../../packages/pi-daddy/src/executors/inprocess-readonly.ts");
  const dir = scratch(t, "ambition-strong-profile-");
  const strongModel = "strong/big";
  const sessionModel = { provider: "cheap", id: "small" };
  const registry = { find: (provider, id) => ({ provider, id }), hasConfiguredAuth: () => true };
  // A registry in which the strong model cannot be used: Pi does not know it, or holds no credential for it.
  const without = {
    find: (provider, id) => (provider === "strong" ? undefined : { provider, id }),
    hasConfiguredAuth: () => true,
  };
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  for (const key of Object.keys(process.env)) if (key.startsWith("PI_ECO_")) delete process.env[key];
  const roles = [
    ...["architect", "bootstrap", "build", "debug", "git-ops", "investigate", "orchestrator", "plan", "qa"],
    ...["red-team", "refactor", "review-perf", "review-security", "test-engineer", "some-other-role"],
  ];

  /** What pi-daddy resolves from the profile in `profile`, asked the way its own call sites ask. */
  const routed = (profile, models = registry) => {
    process.env.PI_CODING_AGENT_DIR = profile;
    const env = { PI_CODING_AGENT_DIR: profile };
    return {
      // extensions/work-mode.ts, assessBeforeSettle: the model the automatic cold review is sent to.
      coldReview: config.selectRegistryModel(
        models,
        config.resolveEcosystemModelCandidates("strong", env),
        sessionModel,
      ).label,
      // extensions/run-delegation.ts: the model a `delegate` to this role gets when the call names none.
      review: resolveEcosystemRoleModel("review", models, sessionModel),
      otherRoles: roles.filter((role) => resolveEcosystemRoleModel(role, models, sessionModel) !== undefined),
      otherTiers: [
        ...config.resolveEcosystemModelCandidates("work", env),
        ...config.resolveEcosystemModelCandidates("fast", env),
      ],
      // The strong tier's other readers: quick_review in its review and architect roles, and a tournament's judge.
      quickReview: ["review", "architect", "investigate"].map(
        (role) => resolveTierModel(models, role, sessionModel, undefined, env).label,
      ),
    };
  };

  for (const arm of STRONG_REVIEW_ARMS) {
    const profile = join(dir, arm.id);
    const written = ecosystemSettings(arm, { strongModel });
    writeProfile(profile, {
      settings: profileSettings({ arm, model: "cheap/small", thinking: "low", packages: [] }),
      ecosystemSettings: written,
    });
    assert.deepEqual(
      config.readEcosystemConfig({ PI_CODING_AGENT_DIR: profile }),
      written,
      "pi-daddy's reader accepts the file",
    );
    assert.deepEqual(routed(profile), {
      coldReview: strongModel,
      review: strongModel,
      otherRoles: [],
      otherTiers: [],
      quickReview: [strongModel, strongModel, "cheap/small"],
    });
    // Nothing fails closed here: a strong model Pi cannot use leaves both reviews on the session's model.
    assert.deepEqual(routed(profile, without), {
      coldReview: "cheap/small",
      review: "cheap/small",
      otherRoles: [],
      otherTiers: [],
      quickReview: ["cheap/small", "cheap/small", "cheap/small"],
    });
  }
  const same = join(dir, "standard");
  writeProfile(same, {
    settings: profileSettings({ arm: ARMS[1], model: "cheap/small", thinking: "low", packages: [] }),
    ecosystemSettings: ecosystemSettings(ARMS[1], { strongModel }),
  });
  assert.deepEqual(routed(same), {
    coldReview: "cheap/small",
    review: undefined,
    otherRoles: [],
    otherTiers: [],
    quickReview: ["cheap/small", "cheap/small", "cheap/small"],
  });

  // Every place in pi-daddy that reads the strong tier or a role's tier. A new one moves with these arms.
  const packageRoot = join(REPOSITORY_ROOT, "packages", "pi-daddy");
  const sources = ["extensions", "src"].flatMap((folder) =>
    readdirSync(join(packageRoot, folder), { recursive: true })
      .filter((file) => file.endsWith(".ts"))
      .map((file) => `${folder}/${file.split("\\").join("/")}`),
  );
  const filesWith = (text) =>
    sources.filter((file) => readFileSync(join(packageRoot, file), "utf8").includes(text)).sort();
  // quality.ts reads the tier for the planning call and the acceptance tests, which run only where
  // PI_DADDY_FEATURES names them: no strong-review arm does.
  assert.deepEqual(filesWith('resolveEcosystemModelCandidates("strong"'), [
    "extensions/quality.ts",
    "extensions/work-mode.ts",
  ]);
  assert.equal(
    readFileSync(join(packageRoot, "extensions/work-mode.ts"), "utf8").split('resolveEcosystemModelCandidates("strong"')
      .length - 1,
    2,
    "the automatic cold review and the escalation review",
  );
  assert.deepEqual(filesWith("resolveTierModel("), ["extensions/tournament.ts", "src/executors/inprocess-readonly.ts"]);
  assert.deepEqual(filesWith("resolveEcosystemRoleModel("), [
    "extensions/run-delegation.ts",
    "extensions/specialist-helpers.ts",
  ]);
  assert.deepEqual(filesWith("roleTiers"), ["extensions/specialist-helpers.ts", "src/kernel/ecosystem-config.ts"]);
});

// Breaks if a model tier or escalation switch left in the operator's shell reaches a session: pi-daddy lets
// `PI_ECO_MODEL_STRONG` win over ecosystem.json (resolveEcosystemModelCandidates), so every ecosystem arm would
// review on that model whatever its profile says, and a same-model arm would no longer be one.
test("model tiers set in the operator's environment do not reach a session", async () => {
  const { resolveEcosystemModelCandidates } = await import("../../packages/pi-daddy/src/kernel/ecosystem-config.ts");
  const base = {
    PATH: "/bin",
    PI_ECO_MODEL_STRONG: "other/strong",
    PI_ECO_MODEL_FAST: "other/fast",
    PI_ECO_AUTO_ESCALATE: "1",
  };
  assert.deepEqual(resolveEcosystemModelCandidates("strong", { ...base, PI_CODING_AGENT_DIR: "/nowhere" }), [
    "other/strong",
  ]);
  for (const arm of ALL_ARMS) {
    const env = sessionEnvironment({ baseEnv: base, profileDir: "/nowhere", arm, ledgerPath: "/l", cwd: "/w" });
    assert.deepEqual(
      Object.keys(env).filter((key) => key.startsWith("PI_ECO_")),
      [],
      arm.id,
    );
    assert.deepEqual(resolveEcosystemModelCandidates("strong", env), [], arm.id);
  }
});

// Breaks if a switch arm stops being its base arm plus one environment setting, joins a run nobody named it in,
// or loses the setting on its way to the session's environment.
test("a switch arm is its base arm plus one pi-daddy setting, and runs only when named", () => {
  const [arm] = SWITCH_ARMS;
  const base = ARMS.find((candidate) => candidate.id === arm.against);
  assert.equal(arm.id, "ambitious-contract");
  assert.deepEqual(arm.selection, base.selection);
  assert.equal(arm.ecosystem, base.ecosystem);
  assert.deepEqual(armEnvironment(arm, { ledgerPath: "/l" }), {
    ...armEnvironment(base, { ledgerPath: "/l" }),
    PI_DADDY_CONTRACT: "ask",
  });
  assert.ok(!selectArms(null).some((candidate) => candidate.id === arm.id));
  assert.deepEqual(
    selectArms(["ambitious", "ambitious-contract"]).map((candidate) => candidate.id),
    ["ambitious", "ambitious-contract"],
  );
});

// Breaks if a quality arm stops being its base arm plus PI_DADDY_FEATURES, the cumulative order of the feature sets
// changes without the arms being renamed, a quality arm is no longer read against the fix-first arm (so the gain
// of fixing a reported blocker would be credited to its own features), a switch arm can run without the arm it
// is measured against, or the strong-planner arm can run without a strong model to plan on.
test("the quality arms add features to the fix-first arm step by step, and each needs the arm it is measured against", () => {
  const arm = (id) => SWITCH_ARMS.find((candidate) => candidate.id === id);
  const env = (id) => arm(id).env.PI_DADDY_FEATURES;
  assert.equal(env("standard-fix"), "fixfirst");
  assert.equal(env("standard-checks"), "fixfirst,editcheck,brief,answer");
  assert.equal(env("standard-ledger"), "fixfirst,editcheck,brief,answer,ledger");
  assert.equal(env("standard-tests"), "fixfirst,editcheck,brief,answer,ledger,oracle,acceptance");
  assert.equal(env("standard-tests-strong"), env("standard-tests"));
  assert.equal(env("ambitious-fix"), env("standard-fix"));
  assert.equal(env("ambitious-ledger"), env("standard-ledger"));
  assert.deepEqual(
    ["standard-fix", "standard-checks", "standard-ledger", "standard-tests", "standard-tests-strong"].map(
      (id) => arm(id).against,
    ),
    ["standard", "standard-fix", "standard-fix", "standard-fix", "standard-fix"],
  );
  assert.deepEqual([arm("ambitious-fix").against, arm("ambitious-ledger").against], ["ambitious", "ambitious-fix"]);
  assert.equal(arm("standard-ledger").selection.mode, "standard");
  assert.equal(arm("ambitious-ledger").selection.mode, "ambitious");
  assert.throws(
    () => selectArms(["standard", "standard-ledger", "standard-tests"]),
    /standard-ledger is measured against standard-fix; standard-tests is measured against standard-fix: add standard-fix to --arms/,
  );
  assert.throws(
    () => selectArms(["standard-fix", "standard-ledger"]),
    /standard-fix is measured against standard: add standard/,
  );
  const quality = ["standard", "standard-fix", "standard-tests-strong"];
  assert.throws(() => selectArms(quality), /name it with --strong-model provider\/id/);
  assert.deepEqual(
    selectArms(quality, { strongModel: "p/strong" }).map((candidate) => candidate.id),
    quality,
  );
  assert.throws(
    () => selectArms(["standard", "standard-fix", "standard-ledger"], { strongModel: "p/strong" }),
    /none of the selected/,
  );
});

// Through pi-daddy. Breaks if: the guards arm stops switching the sign-off off or starts to leave fix-first on (it
// would then not be "Standard as it ships, without its reviews"), names a feature pi-daddy does not know (pi-daddy
// ignores unknown names, so the arm would quietly be another arm), keeps the automatic review, or can be run
// without its base only by naming the whole chain of base arms. On a slow model that chain is 18 sessions of 45.
test("the guards arm is Standard's shipped features without any review, and can run without its chain of base arms", async () => {
  const features = await import("../../packages/pi-daddy/extensions/features.ts");
  const arm = SWITCH_ARMS.find((candidate) => candidate.id === "standard-guards");
  const checks = SWITCH_ARMS.find((candidate) => candidate.id === "standard-checks");
  assert.equal(arm.against, "standard-checks");
  assert.equal(arm.selection.mode, "standard");
  assert.deepEqual(arm.env, { PI_DADDY_FEATURES: "editcheck,brief,answer,nosignoff", PI_DADDY_AUTO_REVIEW: "0" });
  const named = arm.env.PI_DADDY_FEATURES.split(",");
  for (const name of named) assert.ok(features.FEATURES.includes(name), `${name} is a feature pi-daddy knows`);
  // What pi-daddy reads from each arm's environment: the same guards, with and without the sign-off.
  const on = (candidate) => {
    const env = armEnvironment(candidate, { ledgerPath: "/tmp/ledger.jsonl" });
    return features.FEATURES.filter((name) => features.featureOn(name, env));
  };
  assert.deepEqual(on(arm), ["editcheck", "brief", "answer", "nosignoff"]);
  assert.deepEqual(on(checks), ["editcheck", "brief", "answer", "fixfirst"]);
  assert.deepEqual(
    on(checks),
    [...features.DEFAULT_FEATURES].sort((a, b) => features.FEATURES.indexOf(a) - features.FEATURES.indexOf(b)),
    "the base is what ships",
  );
  assert.equal(armEnvironment(arm, { ledgerPath: "/tmp/l" }).PI_DADDY_AUTO_REVIEW, "0");
  assert.equal(armEnvironment(checks, { ledgerPath: "/tmp/l" }).PI_DADDY_AUTO_REVIEW, undefined);

  const three = ["plain-pi", "standard-checks", "standard-guards"];
  assert.throws(
    () => selectArms(three),
    /standard-checks is measured against standard-fix: add standard-fix to --arms, or give --without-base/,
  );
  assert.deepEqual(
    selectArms(three, { withoutBase: true }).map((candidate) => candidate.id),
    three,
  );
  assert.equal(parseArguments(["--without-base"], {}).withoutBase, true);
  assert.equal(parseArguments([], {}).withoutBase, false);
  // An unknown arm is still refused, and the arms that need a second model still need it.
  assert.throws(() => selectArms(["plain-pi", "standard-guard"], { withoutBase: true }), /Unknown arm/);
  assert.throws(() => selectArms(["standard-tests-strong"], { withoutBase: true }), /--strong-model/);
});

// Through pi-daddy. Breaks if: the probes arm stops being Standard as it ships plus `probes` (it would then measure
// more than the probes), or a pi-daddy without `probes` could run it as Standard as it ships (decision 2026-12-10).
test("the probes arm is Standard as it ships plus the probes, measured against it", async () => {
  const features = await import("../../packages/pi-daddy/extensions/features.ts");
  const arm = SWITCH_ARMS.find((candidate) => candidate.id === "standard-probes");
  assert.equal(arm.against, "standard-checks");
  assert.equal(arm.selection.mode, "standard");
  assert.deepEqual(arm.env, { PI_DADDY_FEATURES: "fixfirst,editcheck,brief,answer,probes" });
  const env = armEnvironment(arm, { ledgerPath: "/tmp/ledger.jsonl" });
  assert.deepEqual(
    features.FEATURES.filter((name) => features.featureOn(name, env)),
    ["editcheck", "brief", "answer", "fixfirst", "probes"],
  );
  assert.equal(env.PI_DADDY_AUTO_REVIEW, undefined, "the reviews stay");
  const source = readFileSync(join(REPOSITORY_ROOT, "packages", "pi-daddy", "extensions", "features.ts"), "utf8");
  assert.deepEqual(unknownArmFeatures([arm], source.replace(/\n  "probes",/, "")), ["standard-probes: probes"]);
  assert.deepEqual(
    selectArms(["plain-pi", "standard-checks", "standard-probes"], { withoutBase: true }).map((c) => c.id),
    ["plain-pi", "standard-checks", "standard-probes"],
  );
});

// Breaks if: a run can start an arm whose features the pi-daddy under test does not know. That pi-daddy ignores the
// name, the arm runs as another arm, and the report compares an arm with itself: `standard-guards` on a pi-daddy
// older than 1.8.4 is Standard with its sign-off.
test("an arm's features are checked against the feature list of the pi-daddy under test", () => {
  const source = readFileSync(join(REPOSITORY_ROOT, "packages", "pi-daddy", "extensions", "features.ts"), "utf8");
  assert.deepEqual(unknownArmFeatures(ALL_ARMS, source), [], "every arm names features this pi-daddy defines");
  const older = source.replace(/\n  "nosignoff",/, "");
  assert.notEqual(older, source);
  assert.deepEqual(unknownArmFeatures(ALL_ARMS, older), ["standard-guards: nosignoff"]);
  // A pi-daddy with no feature list knows none; an arm that names none is never refused.
  const named = ALL_ARMS.filter((arm) => arm.env?.PI_DADDY_FEATURES).length;
  assert.ok(unknownArmFeatures(ALL_ARMS, "").length >= named);
  assert.deepEqual(unknownArmFeatures(ARMS, ""), []);
  assert.deepEqual(unknownArmFeatures([{ id: "x", env: { PI_DADDY_FEATURES: "all, editcheck" } }], source), []);
  assert.deepEqual(packageVersions([join(REPOSITORY_ROOT, "packages", "pi-daddy"), "/nowhere/pi-thing"])[1], {
    name: "pi-thing",
    version: "unknown",
  });
});

// Breaks if the profile arm stops being Standard plus PI_DADDY_FEATURES=profile, is no longer paired against
// Standard, can run without a decision model to ask (it would record nothing and look like a working arm), or
// joins a run that did not name it.
test("standard-profile is Standard plus the profile feature, paired with Standard, and needs --decision-model", () => {
  const arm = SWITCH_ARMS.find((candidate) => candidate.id === "standard-profile");
  const base = ARMS.find((candidate) => candidate.id === "standard");
  assert.equal(arm.against, "standard");
  assert.equal(arm.selection, base.selection);
  assert.equal(arm.env.PI_DADDY_FEATURES, "profile");
  assert.deepEqual(armEnvironment(arm, { ledgerPath: "/l" }), {
    ...armEnvironment(base, { ledgerPath: "/l" }),
    PI_DADDY_FEATURES: "profile",
  });
  assert.deepEqual(SWITCH_ARMS.filter(usesDecisionModel), [arm]);
  assert.equal(usesDecisionModel(base), false);
  assert.throws(
    () => selectArms(["standard", "standard-profile"]),
    /name the model with --decision-model provider\/id/,
  );
  assert.throws(
    () => selectArms(["standard-profile"], { strongModel: "p/strong" }),
    /standard-profile records .* --decision-model provider\/id/,
  );
  assert.deepEqual(
    selectArms(["standard", "standard-profile"], { decisionModel: "p/decide" }).map((candidate) => candidate.id),
    ["standard", "standard-profile"],
  );
  assert.ok(!selectArms(null, { decisionModel: "p/decide" }).some((candidate) => candidate.id === arm.id));
});

// Breaks if --decision-model stops being parsed, defaults to something, or accepts a value that is not
// provider/id (it would reach the session as a model name nobody can resolve).
test("--decision-model is parsed and must be provider/id", () => {
  assert.equal(parseArguments([], {}).decisionModel, null);
  assert.equal(
    parseArguments(["--decision-model", "openrouter-direct/typesafe/jev-1.14"], {}).decisionModel,
    "openrouter-direct/typesafe/jev-1.14",
  );
  assert.equal(parseArguments(["--model", "p/m", "--decision-model", "p/other"], {}).decisionModel, "p/other");
  assert.throws(
    () => parseArguments(["--decision-model", "jev"], {}),
    /--decision-model must be provider\/id, got jev/,
  );
  assert.throws(() => parseArguments(["--decision-model"], {}), /--decision-model needs a value/);
  assert.match(USAGE, /--decision-model PROVIDER\/ID/);
});

test("a local model's provider comes from the operator's models.json, or from llama.cpp's own variables", (t) => {
  // Breaks when: a provider added in models.json is refused for having no auth.json entry (a local model has none),
  // a key it names by variable is stripped from the session, the operator's models.json is copied instead of
  // linked, a run that needs no hosted provider still demands an auth.json, or a hosted provider's rules change.
  const models = {
    providers: {
      ollama: {
        baseUrl: "http://localhost:11434/v1",
        api: "openai-completions",
        apiKey: "ollama",
        models: [{ id: "qwen" }],
      },
      gateway: {
        baseUrl: "https://gateway.example/v1",
        apiKey: "$GATEWAY_KEY",
        headers: { "x-team": "${TEAM_TOKEN}", plain: "value" },
        models: [{ id: "m", headers: { "x-model": "$MODEL_SECRET" } }],
      },
      anthropic: { modelOverrides: { "claude-x": { name: "renamed" } } },
    },
  };
  assert.deepEqual(addedProvider(models, "ollama"), { keep: [] });
  assert.deepEqual(addedProvider(models, "gateway"), { keep: ["GATEWAY_KEY", "TEAM_TOKEN", "MODEL_SECRET"] });
  assert.equal(addedProvider(models, "anthropic"), null, "an entry without a base URL adds no provider");
  assert.equal(addedProvider(models, "absent"), null);
  assert.equal(addedProvider(null, "ollama"), null);

  const stored = {
    google: { type: "api_key", key: "GOOGLE_KEY" },
    codex: { type: "oauth", access: "a", refresh: "r" },
  };
  assert.deepEqual(modelAccess("ollama/qwen", { auth: stored, models }), { credential: {}, keep: [], models: true });
  assert.deepEqual(modelAccess("gateway/m", { auth: null, models }).keep, [
    "GATEWAY_KEY",
    "TEAM_TOKEN",
    "MODEL_SECRET",
  ]);
  // A hosted provider is read from auth.json exactly as before, with or without the operator's models.json.
  assert.deepEqual(modelAccess("google/g", { auth: stored, models }), {
    credential: { google: stored.google },
    keep: ["GOOGLE_KEY"],
    models: false,
  });
  assert.throws(() => modelAccess("codex/c", { auth: stored }), /--link-oauth/);
  assert.equal(modelAccess("codex/c", { auth: stored, linkOauth: true }).models, false);
  // Without --link-models the refusal says how a local model is named.
  assert.throws(
    () => modelAccess("ollama/qwen", { auth: stored }),
    /Provider "ollama" not configured in auth\.json\. If it is a local or compatible endpoint.*--link-models/,
  );
  assert.throws(
    () => modelAccess("absent/x", { auth: stored, models }),
    /Provider "absent" not configured in auth\.json/,
  );
  assert.throws(
    () => modelAccess("ollama", { auth: stored, models, option: "--strong-model" }),
    /--strong-model must be provider\/id/,
  );
  // Pi's built-in llama.cpp provider needs only its server's address.
  assert.deepEqual(modelAccess("llama.cpp/qwen-q8", { auth: null, env: { LLAMA_BASE_URL: "http://127.0.0.1:9931" } }), {
    credential: {},
    keep: ["LLAMA_BASE_URL", "LLAMA_API_KEY"],
    models: false,
  });
  assert.throws(() => modelAccess("llama.cpp/qwen-q8", { auth: null, env: {} }), /not configured in auth\.json/);
  const login = { "llama.cpp": { type: "api_key", key: "local", env: { LLAMA_BASE_URL: "http://127.0.0.1:9931" } } };
  assert.deepEqual(
    modelAccess("llama.cpp/qwen-q8", { auth: login }).credential,
    login,
    "a stored login is used as it is",
  );

  const dir = scratch(t, "ambition-models-");
  const real = join(dir, "models.json");
  writeFileSync(real, JSON.stringify(models));
  const noAuth = () => {
    throw new Error("No auth.json found at /nowhere/auth.json");
  };
  const local = operatorAccess({ linkModels: true, linkOauth: true }, { readAuth: noAuth, modelsPath: real });
  assert.deepEqual(local.accessOf("ollama/qwen"), { credential: {}, keep: [], models: true });
  assert.deepEqual(
    [local.linkAuth, local.linkModels],
    [undefined, real],
    "no auth.json: nothing to link but models.json",
  );
  assert.throws(() => local.accessOf("google/g"), /No auth\.json found/);
  assert.throws(
    () => operatorAccess({ linkModels: true }, { readAuth: () => stored, modelsPath: join(dir, "missing.json") }),
    /--link-models: no models\.json at .*missing\.json/,
  );
  const hosted = operatorAccess(
    { linkOauth: true },
    { readAuth: () => stored, authPath: "/home/op/auth.json", modelsPath: real },
  );
  assert.deepEqual(
    [hosted.linkAuth, hosted.linkModels],
    ["/home/op/auth.json", undefined],
    "models.json is linked only when asked",
  );
  assert.throws(() => hosted.accessOf("ollama/qwen"), /pass --link-models/);
  writeFileSync(join(dir, "broken.json"), "{ not json");
  assert.throws(
    () => operatorAccess({ linkModels: true }, { readAuth: () => stored, modelsPath: join(dir, "broken.json") }),
    /models\.json at .*broken\.json does not parse/,
  );

  // --models-file: a models.json of the run's own, read and linked in place of the operator's.
  const own = operatorAccess({ modelsFile: real }, { readAuth: noAuth, modelsPath: join(dir, "missing.json") });
  assert.deepEqual([own.linkModels, own.accessOf("ollama/qwen").models], [real, true]);
  assert.throws(
    () => operatorAccess({ modelsFile: join(dir, "missing.json") }, { readAuth: noAuth }),
    /--models-file: no models\.json at .*missing\.json/,
  );
  assert.equal(parseArguments(["--live", "--models-file", "/tmp/m.json"], {}).modelsFile, "/tmp/m.json");
  assert.throws(() => parseArguments(["--live", "--models-file"], {}), /--models-file needs a value/);

  const profile = join(dir, "profile");
  writeProfile(profile, { settings: {}, credential: {}, linkModels: real });
  assert.equal(readlinkSync(join(profile, "models.json")), real);
  assert.deepEqual(JSON.parse(readFileSync(join(profile, "auth.json"), "utf8")), {});
  assert.equal(parseArguments(["--live", "--link-models"], {}).linkModels, true);
  assert.equal(parseArguments(["--live"], {}).linkModels, false);
});

// Through pi-daddy. Breaks if: --review-timeout-sec stops reaching pi-daddy's reader of the limit; the benchmark
// accepts a value that reader refuses (pi-daddy then ignores the whole settings file, and the arm runs with none of
// its settings and says nothing); or the limit is written when the run names none, so the arms would no longer be
// the product as it ships. On 2026-12-07 every cold review on a local model hit pi-daddy's default limit and the
// benchmark had no way to give it longer.
test("a run's review time limit reaches pi-daddy's reader, inside the bounds that reader accepts", async (t) => {
  const { readEcosystemConfig } = await import("../../packages/pi-daddy/src/kernel/ecosystem-config.ts");
  const deadline = await import("../../packages/pi-daddy/extensions/review-deadline.ts");
  const profile = scratch(t, "ambition-review-limit-");
  const env = { PI_CODING_AGENT_DIR: profile };
  const write = (settings) => writeFileSync(join(profile, "ecosystem.json"), JSON.stringify(settings));
  const standard = ARMS.find((arm) => arm.id === "standard");

  assert.equal(ecosystemSettings(standard), ECOSYSTEM_SETTINGS, "no limit named: the settings as they were");
  write(ecosystemSettings(standard));
  assert.equal(deadline.reviewTimeoutSec(env), deadline.REVIEW_TIMEOUT_SEC);
  for (const seconds of [REVIEW_TIMEOUT_BOUNDS.min, 600, REVIEW_TIMEOUT_BOUNDS.max]) {
    write(ecosystemSettings(standard, { reviewTimeoutSec: seconds }));
    assert.equal(readEcosystemConfig(env).delegation.reviewTimeoutSec, seconds);
    assert.equal(deadline.reviewTimeoutSec(env), seconds);
  }
  // A value outside the bounds is what pi-daddy refuses, so the option refuses it first.
  for (const seconds of [REVIEW_TIMEOUT_BOUNDS.min - 1, REVIEW_TIMEOUT_BOUNDS.max + 1]) {
    write({ ...ECOSYSTEM_SETTINGS, delegation: { reviewTimeoutSec: seconds } });
    assert.throws(() => readEcosystemConfig(env), /reviewTimeoutSec/);
    assert.throws(() => reviewTimeoutOption(String(seconds)), /whole number from 30 to 1800/);
  }
  assert.throws(() => reviewTimeoutOption("ten"), /whole number from 30 to 1800/);
  assert.equal(reviewTimeoutOption("600"), 600);

  // A strong-review arm keeps its routing beside the limit; plain Pi has no settings to put it in.
  assert.deepEqual(
    ecosystemSettings(STRONG_REVIEW_ARMS[0], { strongModel: "s/big", reviewTimeoutSec: 600 }).delegation,
    { roleTiers: { review: "strong" }, reviewTimeoutSec: 600 },
  );
  assert.equal(ecosystemSettings(ARMS[0], { reviewTimeoutSec: 600 }), undefined);
  assert.equal(ECOSYSTEM_SETTINGS.delegation, undefined, "the shared settings were not changed in place");

  assert.equal(parseArguments(["--review-timeout-sec", "600"], {}).reviewTimeoutSec, 600);
  assert.equal(parseArguments([], {}).reviewTimeoutSec, null);
  assert.throws(() => parseArguments(["--review-timeout-sec", "10"], {}), /from 30 to 1800/);
});
