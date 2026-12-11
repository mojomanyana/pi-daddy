/**
 * The arms. An arm is three things and nothing else: which packages the disposable Pi profile installs, the work
 * mode the session file is seeded with, and the environment. Model, thinking level, starting files, request text
 * and time limit are the same for every arm and are not set here.
 */
import { randomUUID } from "node:crypto";

/**
 * What pi-daddy 2.0.0 turns on by default (`DEFAULT_FEATURES`, extensions/features.ts): the edit check, the
 * workspace brief and the final-answer shape. A base arm names them, so it is the product as it ships whatever
 * pi-daddy's defaults or the operator's saved settings say.
 */
export const SHIPPED_FEATURES = "editcheck,brief,answer";

export const ARMS = [
  { id: "plain-pi", label: "Plain Pi, no ecosystem packages", ecosystem: false, selection: null },
  {
    id: "standard",
    label: "Ecosystem, Standard as it ships",
    ecosystem: true,
    selection: { mode: "standard", emphases: [] },
    env: { PI_DADDY_FEATURES: SHIPPED_FEATURES },
  },
  {
    id: "ambitious",
    label: "Ecosystem, Ambitious (Standard with the verify review)",
    ecosystem: true,
    selection: { mode: "ambitious", emphases: [] },
    env: { PI_DADDY_FEATURES: SHIPPED_FEATURES },
  },
];
/** Standard is what ships, so it is the default comparison. */
export const DEFAULT_BASELINE = "standard";

/**
 * The mixed arm: the session and everything it starts stay on the run's `--model`, and the verify review runs on
 * the run's `--strong-model`. It is its base arm (same packages, same seeded mode, same environment) with two more
 * settings in `ecosystem.json`; see `ecosystemSettings`. It exists only in a run that names a strong model, so
 * `ARMS` stays the list every run can use.
 */
const STRONG_REVIEW_SUFFIX = "-strong-review";
const strongReview = (baseId) => {
  const base = ARMS.find((arm) => arm.id === baseId);
  return {
    ...base,
    id: `${base.id}${STRONG_REVIEW_SUFFIX}`,
    label: `${base.label}; the review on the strong model`,
    strongReview: true,
    sameModelArm: base.id,
  };
};
export const STRONG_REVIEW_ARMS = [strongReview("ambitious")];

/**
 * Switch arms: a base arm with one pi-daddy switch set in its environment, to measure that switch against the base
 * arm in the same run (paired by task and repetition in the report). They run only when named in --arms.
 *   standard-verify  Standard as it ships and `verify`: the verify review of every delivered change of two or more
 *                    files or 60 or more lines (pi-daddy's decision of 2026-12-11). Measured against `standard`,
 *                    which asks for no review unless the request does.
 * The switch arms of earlier versions (`standard-fix`, `-checks`, `-guards`, `-probes`, `-ledger`, `-tests`,
 * `-tests-strong`, `-profile`, `ambitious-fix`, `-ledger`, `-contract`) measured switches pi-daddy 2.0.0 removed.
 */
const switched = (baseId, suffix, label, env, against = baseId) => {
  const base = ARMS.find((arm) => arm.id === baseId);
  return { ...base, id: `${base.id}-${suffix}`, label: `${base.label}; ${label}`, env, against };
};
export const SWITCH_ARMS = [
  switched("standard", "verify", "the verify review on every change of size", {
    PI_DADDY_FEATURES: `${SHIPPED_FEATURES},verify`,
  }),
];
/**
 * Features an arm names that the pi-daddy under test does not define, as `arm: feature` lines. pi-daddy ignores a
 * name it does not know, so such an arm would run as another arm and say nothing: `standard-verify` on a pi-daddy
 * older than 2.0.0 is Standard as that version shipped it. `source` is that copy's own `extensions/features.ts`,
 * which ships as source; without a feature list in it, every named feature is unknown.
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

/** Whether an arm needs the run's `--strong-model`: for its review. */
export const usesStrongModel = (arm) => Boolean(arm.strongReview);
/** Every arm a run could name, with or without a strong model. */
export const ALL_ARMS = [...ARMS, ...STRONG_REVIEW_ARMS, ...SWITCH_ARMS];

/** The session entry pi-daddy restores a root session's work mode from (extensions/work-mode.ts, WORK_MODE_ENTRY). */
export const WORK_MODE_ENTRY = "pi-daddy:work-mode:v1";

/**
 * The session file a headless root starts from. pi-daddy honours the work-mode environment variable only in
 * children, so a root is put in a mode by an entry in its own session file.
 *
 * Copied from createModeSessionFile in packages/pi-daddy/scripts/benchmark-live-comparison.mjs, with the emphases
 * that helper always leaves empty (pi-daddy 2.0.0 reads none). The header's cwd matters: Pi takes a reopened
 * session's working directory from it.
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
  harvest: { mode: "off" },
  scout: { model: "session", thinking: "auto", directUrls: true },
  bookie: { workspaceMemory: false, autoRecall: false, autoDistill: false, autoSyncReviews: false },
};

/**
 * The tier a strong-review arm fills and the role it moves onto it. Read by pi-daddy as follows:
 *   delegation.roleTiers.review       `resolveEcosystemRoleModel` (extensions/specialist-helpers.ts) gives a
 *                                     governed `review` child the tier's model when the call names none
 *                                     (extensions/run-delegation.ts); the verify review is such a child.
 *   models.strong                     the tier itself (src/kernel/ecosystem-config.ts).
 * The strong tier has other readers that move with it: `quick_review` in its review and architect roles and a
 * tournament's judge. Nothing else follows it: no `work` or `fast` tier is set, and no other role is given a tier.
 * pi-session.test.mjs asks pi-daddy's own functions what a written profile routes.
 */
export const STRONG_REVIEW_ROLE = "review";

/** The `ecosystem.json` of one arm's profile. Only a strong-review arm differs from `ECOSYSTEM_SETTINGS`. */
export function ecosystemSettings(arm, { strongModel } = {}) {
  if (!arm.ecosystem) return undefined;
  if (!arm.strongReview) return ECOSYSTEM_SETTINGS;
  if (!strongModel) throw new Error(`Arm ${arm.id} needs --strong-model provider/id`);
  return {
    ...ECOSYSTEM_SETTINGS,
    models: { strong: strongModel },
    delegation: { roleTiers: { [STRONG_REVIEW_ROLE]: "strong" } },
  };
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
export function selectArms(ids, { strongModel = null, withoutBase = false } = {}) {
  const available = strongModel ? ALL_ARMS : ARMS;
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
