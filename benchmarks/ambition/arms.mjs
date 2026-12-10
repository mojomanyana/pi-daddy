/**
 * The arms. An arm is three things and nothing else: which packages the disposable Pi profile installs, the work
 * mode the session file is seeded with, and the environment. Model, thinking level, starting files, request text
 * and time limit are the same for every arm and are not set here.
 */
import { randomUUID } from "node:crypto";

const ambitious = (id, label, emphases) => ({ id, label, ecosystem: true, selection: { mode: "ambitious", emphases } });

export const ARMS = [
  { id: "plain-pi", label: "Plain Pi, no ecosystem packages", ecosystem: false, selection: null },
  { id: "standard", label: "Ecosystem, Standard", ecosystem: true, selection: { mode: "standard", emphases: [] } },
  ambitious("ambitious", "Ecosystem, Ambitious balanced (no emphasis)", []),
  ambitious("ambitious-speed", "Ecosystem, Ambitious: Faster delivery", ["speed"]),
  ambitious("ambitious-altitude", "Ecosystem, Ambitious: Better outcome", ["altitude"]),
  ambitious("ambitious-depth", "Ecosystem, Ambitious: Deeper proof", ["depth"]),
  ambitious("ambitious-range", "Ecosystem, Ambitious: Broader approaches", ["range"]),
];
/** Standard and the Ambitious arms differ only in the seeded mode, so Standard is the default comparison. */
export const DEFAULT_BASELINE = "standard";

/**
 * The mixed arms: the session and everything it starts stay on the run's `--model`, and pi-daddy's independent
 * checks run on the run's `--strong-model`. Each is its base arm (same packages, same seeded mode, same
 * environment) with two more settings in `ecosystem.json`; see `ecosystemSettings`. They exist only in a run that
 * names a strong model, so `ARMS` stays the list every run can use.
 */
const STRONG_REVIEW_SUFFIX = "-strong-review";
const strongReview = (baseId) => {
  const base = ARMS.find((arm) => arm.id === baseId);
  return {
    ...base,
    id: `${base.id}${STRONG_REVIEW_SUFFIX}`,
    label: `${base.label}; reviews on the strong model`,
    strongReview: true,
    sameModelArm: base.id,
  };
};
export const STRONG_REVIEW_ARMS = [strongReview("standard"), strongReview("ambitious")];

/**
 * Switch arms: a base arm with one pi-daddy switch set in its environment, to measure that switch against the base
 * arm in the same run (paired by task and repetition in the report). They run only when named in --arms.
 *   ambitious-contract  PI_DADDY_CONTRACT=ask: the worker is asked for a `Done when:` list that both reviews judge.
 *                       Off by default since the 2026-12-05 run (pi-daddy's AGENTS.md); this arm measures it again.
 *   standard-fix           PI_DADDY_FEATURES=fixfirst: the sign-off hold says to fix the blockers a review
 *                          reported before the review is called again (pi-daddy's decision of 2026-12-06, after
 *                          the smoke run in which no Standard session changed anything after a FAIL sign-off).
 *                          The quality arms below all include it and are measured against this arm, so each
 *                          shows what its own features add. `ambitious-fix` is the same in balanced Ambitious.
 *   standard-checks        the same and `editcheck,brief,answer`: a syntax check after each edit, the
 *                          workspace brief, and the standard final answer (pi-daddy's decision of 2026-12-06).
 *   standard-ledger        the same and `ledger`: the request's own sentences, checked once before the request
 *                          ends and judged line by line by the reviews.
 *   standard-tests         the same and `oracle,acceptance`: one planning call and tests written before the
 *                          implementation, both on the session's model.
 *   standard-tests-strong  the same, with the planning call and the tests on the run's `--strong-model`
 *                          (PI_DADDY_PLANNER_MODEL); the session and the reviews stay on `--model`.
 *   ambitious-ledger       `standard-ledger`'s features in balanced Ambitious.
 *   standard-guards        `standard-checks` without any review: `editcheck,brief,answer,nosignoff` and
 *                          PI_DADDY_AUTO_REVIEW=0, so Standard asks for no sign-off and starts no automatic
 *                          review. What is left is what pi-daddy does without a reviewer: the command time
 *                          limit, the edit check, the brief and the answer shape. Measured against
 *                          `standard-checks`, it shows what the review adds. Added 2026-12-08: on a local model
 *                          no complete review asked for a change in 27 Standard sessions, and two of the three
 *                          tasks Standard won over plain Pi were won by the command limit.
 *   standard-probes        `standard-checks` and `probes`: the reviews confirm behaviour only by a run, write a
 *                          probe for each behaviour no run shows (the worker runs it as written before the next
 *                          review), and count a blocker only on an input the request covers. Measured against
 *                          `standard-checks`. Added 2026-12-10: in that day's gpt-6-luna run the review changed no
 *                          verifier outcome in 17 sessions and signed off all 4 wrong deliveries.
 *   standard-profile       PI_DADDY_FEATURES=profile: a decision model (the run's `--decision-model`,
 *                          PI_DADDY_PROFILE_MODEL) reads each request and each reply, and its reading is recorded
 *                          beside what the harness did. It steers nothing.
 */
const switched = (baseId, suffix, label, env, against = baseId) => {
  const base = ARMS.find((arm) => arm.id === baseId);
  return { ...base, id: `${base.id}-${suffix}`, label: `${base.label}; ${label}`, env, against };
};
const FIX = "fixfirst";
const FIX_LABEL = "the sign-off hold says to fix reported blockers first";
const CHECKS = `${FIX},editcheck,brief,answer`;
const GUARDS = "editcheck,brief,answer,nosignoff";
const PROBES = `${CHECKS},probes`;
const LEDGER = `${CHECKS},ledger`;
const TESTS = `${LEDGER},oracle,acceptance`;
export const SWITCH_ARMS = [
  switched("ambitious", "contract", "the worker asked for a Done when list", { PI_DADDY_CONTRACT: "ask" }),
  switched("standard", "fix", FIX_LABEL, { PI_DADDY_FEATURES: FIX }),
  switched(
    "standard",
    "checks",
    "fix first, edit check, workspace brief, standard final answer",
    { PI_DADDY_FEATURES: CHECKS },
    "standard-fix",
  ),
  switched(
    "standard",
    "guards",
    "edit check, workspace brief, standard final answer; no sign-off and no automatic review",
    { PI_DADDY_FEATURES: GUARDS, PI_DADDY_AUTO_REVIEW: "0" },
    "standard-checks",
  ),
  switched(
    "standard",
    "probes",
    "the checks; reviews that have each behaviour run before they pass it",
    { PI_DADDY_FEATURES: PROBES },
    "standard-checks",
  ),
  switched(
    "standard",
    "ledger",
    "the checks and the requirements check",
    { PI_DADDY_FEATURES: LEDGER },
    "standard-fix",
  ),
  switched(
    "standard",
    "tests",
    "the ledger, a planning call and acceptance tests",
    { PI_DADDY_FEATURES: TESTS },
    "standard-fix",
  ),
  {
    ...switched(
      "standard",
      "tests-strong",
      "the same, planned and tested by the strong model",
      { PI_DADDY_FEATURES: TESTS },
      "standard-fix",
    ),
    strongPlanner: true,
  },
  switched("ambitious", "fix", FIX_LABEL, { PI_DADDY_FEATURES: FIX }),
  switched(
    "ambitious",
    "ledger",
    "the checks and the requirements check",
    { PI_DADDY_FEATURES: LEDGER },
    "ambitious-fix",
  ),
  {
    ...switched("standard", "profile", "a decision model's reading of each request and reply, recorded only", {
      PI_DADDY_FEATURES: "profile",
    }),
    decisionModel: true,
  },
];
/**
 * Features an arm names that the pi-daddy under test does not define, as `arm: feature` lines. pi-daddy ignores a
 * name it does not know, so such an arm would run as another arm and say nothing: `standard-guards` on a pi-daddy
 * older than 1.8.4 is Standard with its sign-off. `source` is that copy's own `extensions/features.ts`, which
 * ships as source; without a feature list in it, every named feature is unknown.
 */
export function unknownArmFeatures(arms, source) {
  const list = /export const FEATURES = \[([\s\S]*?)\]/.exec(String(source ?? ""));
  const known = new Set([...(list?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((match) => match[1]));
  known.add("all");
  return arms.flatMap((arm) =>
    String(arm.env?.PI_DADDY_FEATURES ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name && !known.has(name))
      .map((name) => `${arm.id}: ${name}`),
  );
}

/** Whether an arm needs the run's `--strong-model`: for its reviews, or for its planning call and tests. */
export const usesStrongModel = (arm) => Boolean(arm.strongReview || arm.strongPlanner);
/** Whether an arm needs the run's `--decision-model`: the model its request profile asks. */
export const usesDecisionModel = (arm) => Boolean(arm.decisionModel);
/** Every arm a run could name, with or without a strong model. */
export const ALL_ARMS = [...ARMS, ...STRONG_REVIEW_ARMS, ...SWITCH_ARMS];

/** The session entry pi-daddy restores a root session's work mode from (extensions/work-mode.ts, WORK_MODE_ENTRY). */
export const WORK_MODE_ENTRY = "pi-daddy:work-mode:v1";

/**
 * The session file a headless root starts from. pi-daddy honours the work-mode environment variable only in
 * children, so a root is put in a mode by an entry in its own session file.
 *
 * Copied from createModeSessionFile in packages/pi-daddy/scripts/benchmark-live-comparison.mjs, with the emphases
 * that helper always leaves empty. The header's cwd matters: Pi takes a reopened session's working directory from it.
 */
export function sessionSeed(arm, cwd, now = new Date()) {
  const timestamp = now.toISOString();
  const lines = [{ type: "session", version: 3, id: randomUUID(), timestamp, cwd }];
  if (arm.selection) {
    lines.push({
      type: "custom",
      id: randomUUID().slice(0, 8),
      parentId: null,
      timestamp,
      customType: WORK_MODE_ENTRY,
      data: { version: 1, selection: { mode: arm.selection.mode, emphases: [...arm.selection.emphases] } },
    });
  }
  return lines.map((line) => JSON.stringify(line) + "\n").join("");
}

/**
 * Hermetic ecosystem settings for a headless run: no dashboard, no harvest, no Bookie workspace memory, no model
 * tiers (so children, reviews and research follow the session's own model).
 * Copied from `ecoBase` in packages/pi-daddy/scripts/benchmark-live-comparison.mjs.
 */
export const ECOSYSTEM_SETTINGS = {
  autoOnStartup: true,
  models: {},
  dashboard: { autoStart: false, autoSplit: false },
  escalation: { auto: false },
  harvest: { mode: "off" },
  scout: { model: "session", thinking: "auto", directUrls: true },
  bookie: { workspaceMemory: false, autoRecall: false, autoDistill: false, autoSyncReviews: false },
};

/**
 * The tier a strong-review arm fills and the role it moves onto it. Read by pi-daddy as follows (line numbers at
 * the commit that added these arms):
 *   models.strong                     `resolveEcosystemModelCandidates("strong")` (src/kernel/ecosystem-config.ts)
 *                                     is what the automatic cold review asks for its model
 *                                     (extensions/work-mode.ts, assessBeforeSettle).
 *   delegation.roleTiers.review       `resolveEcosystemRoleModel` (extensions/specialist-helpers.ts) gives a
 *                                     governed `review` child the tier's model when the call names none
 *                                     (extensions/run-delegation.ts); the final sign-off is such a child.
 * The strong tier has other readers that move with it: an escalation review, `quick_review` in its review and
 * architect roles and a tournament's judge. Nothing else follows it: no `work` or `fast` tier is set, and no
 * other role is given a tier. pi-session.test.mjs asks pi-daddy's own functions what a written profile routes.
 */
export const STRONG_REVIEW_ROLE = "review";

/**
 * pi-daddy's bounds for `delegation.reviewTimeoutSec` (src/kernel/ecosystem-config.ts): how long it waits for a
 * review model call it makes itself, which is the automatic cold review. A value outside them makes pi-daddy
 * refuse the whole settings file, so the option is refused here first.
 */
export const REVIEW_TIMEOUT_BOUNDS = { min: 30, max: 1800 };

/** The value of `--review-timeout-sec`: a whole number of seconds inside pi-daddy's bounds. */
export function reviewTimeoutOption(value) {
  const { min, max } = REVIEW_TIMEOUT_BOUNDS;
  const seconds = /^[1-9][0-9]*$/.test(value) ? Number(value) : NaN;
  if (!(seconds >= min && seconds <= max))
    throw new Error(`--review-timeout-sec needs a whole number from ${min} to ${max}, got "${value}"`);
  return seconds;
}

/**
 * Settings with the run's own limit for pi-daddy's review model calls, when the run names one. Without it the
 * settings are returned as they are and pi-daddy's default applies, which is what ships. The option exists for a
 * model too slow to answer a cold review inside that default: on a local model (2026-12-07) every cold review hit
 * it, so the arm that starts one was measured without it. A run that sets the limit says so in its report.
 */
export function withReviewTimeout(settings, reviewTimeoutSec) {
  if (!settings || reviewTimeoutSec == null) return settings;
  return { ...settings, delegation: { ...settings.delegation, reviewTimeoutSec } };
}

/** The `ecosystem.json` of one arm's profile. Only a strong-review arm differs from `ECOSYSTEM_SETTINGS`. */
export function ecosystemSettings(arm, { strongModel, reviewTimeoutSec } = {}) {
  if (!arm.ecosystem) return undefined;
  if (!arm.strongReview) return withReviewTimeout(ECOSYSTEM_SETTINGS, reviewTimeoutSec);
  if (!strongModel) throw new Error(`Arm ${arm.id} needs --strong-model provider/id`);
  return withReviewTimeout(
    {
      ...ECOSYSTEM_SETTINGS,
      models: { strong: strongModel },
      delegation: { roleTiers: { [STRONG_REVIEW_ROLE]: "strong" } },
    },
    reviewTimeoutSec,
  );
}

/**
 * What an arm adds to the environment. Ecosystem arms run with Daddy Auto on, as a trusted interactive session
 * does by default, because a headless session has nobody to approve a specialist; and they write the governance
 * ledger outside the workspace so child usage can be read afterwards.
 */
export function armEnvironment(arm, { ledgerPath }) {
  // PI_DADDY_FEATURES is always set, empty for an arm that names none: pi-daddy then takes its features from the
  // environment alone, so a base arm stays a base arm whatever pi-daddy's defaults or saved settings become.
  return arm.ecosystem
    ? { PI_DADDY_AUTO_MODE: "1", PI_DADDY_LEDGER: ledgerPath, PI_DADDY_FEATURES: "", ...(arm.env ?? {}) }
    : {};
}

/**
 * The arms of one run. Without `--arms` that is every arm the run can use: the strong-review arms join only when
 * a strong model was named. Naming one without a strong model, or naming a strong model that no selected arm
 * would use, is refused: either would run something other than what was asked for.
 */
export function selectArms(ids, { strongModel = null, decisionModel = null, withoutBase = false } = {}) {
  const available = (strongModel ? ALL_ARMS : ARMS).filter((arm) => !usesDecisionModel(arm) || decisionModel);
  if (!ids) return [...available];
  const unknown = ids.filter((id) => !ALL_ARMS.some((arm) => arm.id === id));
  if (unknown.length)
    throw new Error(`Unknown arm: ${unknown.join(", ")}. Arms: ${ALL_ARMS.map((arm) => arm.id).join(", ")}`);
  const selected = ALL_ARMS.filter((arm) => ids.includes(arm.id));
  const needsStrong = selected.filter(usesStrongModel);
  if (needsStrong.length && !strongModel) {
    throw new Error(
      `${needsStrong.map((arm) => arm.id).join(", ")} run${needsStrong.length === 1 ? "s" : ""} pi-daddy's reviews on a second model: name it with --strong-model provider/id`,
    );
  }
  const needsDecision = selected.filter(usesDecisionModel);
  if (needsDecision.length && !decisionModel) {
    throw new Error(
      `${needsDecision.map((arm) => arm.id).join(", ")} record${needsDecision.length === 1 ? "s" : ""} a decision model's reading of each request: name the model with --decision-model provider/id`,
    );
  }
  // A switch arm is read against its base arm; without that arm in the run its comparison would be silently absent.
  // --without-base says the run leaves that comparison out on purpose (each arm is still set against --baseline):
  // on a slow model the chain of base arms can double a run that asks about one arm.
  const alone = selected.filter((arm) => arm.against && !ids.includes(arm.against));
  if (alone.length && !withoutBase) {
    throw new Error(
      alone.map((arm) => `${arm.id} is measured against ${arm.against}`).join("; ") +
        `: add ${[...new Set(alone.map((arm) => arm.against))].join(", ")} to --arms, or give --without-base to run without that comparison`,
    );
  }
  if (strongModel && !needsStrong.length) {
    const users = [...STRONG_REVIEW_ARMS, ...SWITCH_ARMS.filter(usesStrongModel)].map((arm) => arm.id);
    throw new Error(
      `--strong-model is given but none of the selected arms uses it. Add ${users.join(" or ")} to --arms, or drop --strong-model.`,
    );
  }
  return selected;
}
