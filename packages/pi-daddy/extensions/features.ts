/**
 * Switchable features (AGENTS.md decisions of 2026-12-06 and 2026-12-07). A feature is on when it is named: by
 * PI_DADDY_FEATURES, so a benchmark arm can turn one on against the same arm without it, or in the saved settings,
 * which the dashboard's Quality features edit; with neither, DEFAULT_FEATURES applies. A feature becomes a shipped
 * default only after its pass marks, fixed beforehand, hold on a live run. That rule is why the worker-written
 * contract and the ledger are not defaults.
 *
 *   editcheck   a syntax check after each `edit` or `write`, its errors appended to the tool result
 *   brief       a short description of the workspace as the session's first request begins
 *   answer      a standard final answer: what changed, the evidence for each requirement, conflicts, what is open
 *   ledger      the request's own requirement clauses, quoted, checked once before the request settles and by reviews
 *   oracle      one planning call to the strong model: conflicts between clauses and what to watch in each
 *   acceptance  tests written from the clauses without the implementation, run when the request settles
 *   profile     a decision model's reading of each request and reply, recorded and never acted on (request-profile.ts)
 *   fixfirst    the sign-off hold says to fix the blockers a review reported before the review is called again
 *   nosignoff   Standard asks for no sign-off review of the delivered change; everything else stays (final-review.ts)
 *   probes      reviews confirm behaviour only by a run, write a probe for each behaviour no run shows, and count a
 *               blocker only on an input the request covers (review-rules.ts, final-review.ts)
 */
import { statSync } from "node:fs";
import { ecosystemConfigPath, readEcosystemConfig, saveEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { ENV_FEATURES } from "../src/kernel/env-names.ts";

export const FEATURES = [
  "editcheck",
  "brief",
  "answer",
  "ledger",
  "oracle",
  "acceptance",
  "profile",
  "fixfirst",
  "nosignoff",
  "probes",
] as const;
export type Feature = (typeof FEATURES)[number];

/**
 * Features that `all` does not name, so each is on only when named itself: `profile` sends the request to another
 * provider, and `nosignoff` takes a check away where every other feature adds one.
 */
const NAMED_ONLY: readonly Feature[] = ["profile", "nosignoff"];

/**
 * What is on when neither the environment nor the saved settings say anything: the features whose pass marks held
 * on the holdout run of 2026-12-06 (AGENTS.md, 2026-12-07). `ledger` missed one mark and `oracle` and `acceptance`
 * were dropped, so they stay off; `profile` never belongs here, since it sends the request to another provider.
 */
export const DEFAULT_FEATURES: readonly Feature[] = ["editcheck", "brief", "answer", "fixfirst"];

/** One line each for the dashboard's settings: what turning it on does, and what it costs. */
export const FEATURE_NOTES: Record<Feature, string> = {
  editcheck: "Check the syntax of a file after each edit",
  brief: "Describe the workspace as a session begins",
  answer: "One shape for the final answer",
  ledger: "Number the request's sentences and check each before finishing (one more turn)",
  oracle: "One planning call on the strong tier before work starts (extra cost)",
  acceptance: "Tests written first on the strong tier, run before finishing (extra cost)",
  profile: "A decision model reads each request in shadow (sends it to that model's provider)",
  fixfirst: "After a FAIL sign-off, fix the blockers before the review is called again",
  nosignoff: "Standard asks for no sign-off review of a delivered change (faster; nothing independent checks the work)",
  probes: "Reviews have each requirement run with a concrete input before they pass it (usually one more round)",
};

export type FeatureSource = "environment" | "settings" | "default";

let saved: { file: string; stamp: string; names: string[] | undefined } | undefined;
/** The `features` list of ecosystem.json, re-read only when the file has changed; undefined when it names none. */
function savedFeatures(env: NodeJS.ProcessEnv): string[] | undefined {
  const file = ecosystemConfigPath(env);
  let stamp: string;
  try {
    const stat = statSync(file);
    stamp = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
  } catch {
    return undefined;
  }
  if (saved?.file === file && saved.stamp === stamp) return saved.names;
  let names: string[] | undefined;
  try {
    const list = readEcosystemConfig(env)?.features;
    names = Array.isArray(list) ? list.map(String) : undefined;
  } catch {
    // Settings that cannot be read name nothing; the dashboard says what is wrong with the file when it is opened.
    names = undefined;
  }
  saved = { file, stamp, names };
  return names;
}

/**
 * The features named for this session and who named them. PI_DADDY_FEATURES decides alone when it is set, even
 * empty, so a benchmark arm or a wrapper script is exactly what it says; otherwise the saved settings (the
 * dashboard's Quality features), and with neither, DEFAULT_FEATURES.
 */
export function namedFeatures(env: NodeJS.ProcessEnv = process.env): { names: string[]; source: FeatureSource } {
  const clean = (list: readonly string[]) => list.map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (env[ENV_FEATURES] !== undefined) return { names: clean(env[ENV_FEATURES]!.split(",")), source: "environment" };
  const settings = savedFeatures(env);
  return settings
    ? { names: clean(settings), source: "settings" }
    : { names: [...DEFAULT_FEATURES], source: "default" };
}

/**
 * Whether the feature is on. Unknown names are ignored. `oracle` and `acceptance` work from the numbered sentences,
 * so naming either one turns `ledger` on with it. `all` names every feature except those that are on only when
 * named themselves: `profile`, which sends the request to the decision model's provider, and `nosignoff`, which
 * takes a check away.
 */
export function featureOn(feature: Feature, env: NodeJS.ProcessEnv = process.env): boolean {
  const { names } = namedFeatures(env);
  if (names.includes(feature) || (names.includes("all") && !NAMED_ONLY.includes(feature))) return true;
  return feature === "ledger" && (names.includes("oracle") || names.includes("acceptance"));
}

/** Every feature with its state, for the dashboard. */
export function featureStates(env: NodeJS.ProcessEnv = process.env): {
  source: FeatureSource;
  items: { name: Feature; on: boolean; note: string }[];
} {
  return {
    source: namedFeatures(env).source,
    items: FEATURES.map((name) => ({ name, on: featureOn(name, env), note: FEATURE_NOTES[name] })),
  };
}

/**
 * Turns one feature on or off in the saved settings and returns a line for the activity record. `all` stands for
 * every feature except `profile` and `nosignoff`, as it does in the environment, and turning `all` off clears the
 * list. Refused
 * while the environment decides, and for `ledger` while a feature that needs it is on. It applies from the next
 * request.
 */
export function setFeature(name: string, enabled: boolean, env: NodeJS.ProcessEnv = process.env): string {
  if (name !== "all" && !(FEATURES as readonly string[]).includes(name)) throw new Error("Unknown feature");
  if (env[ENV_FEATURES] !== undefined)
    throw new Error(
      `${ENV_FEATURES} is set in this session's environment and decides the features. Unset it to use Settings.`,
    );
  const { names } = namedFeatures(env);
  const everything = FEATURES.filter((feature) => !NAMED_ONLY.includes(feature));
  const on = new Set<string>(FEATURES.filter((feature) => names.includes(feature)));
  if (names.includes("all")) for (const feature of everything) on.add(feature);
  if (!enabled && name === "ledger" && (on.has("oracle") || on.has("acceptance")))
    throw new Error("ledger is needed by oracle and acceptance. Turn those off first.");
  if (name === "all") {
    const kept = NAMED_ONLY.filter((feature) => on.has(feature));
    on.clear();
    if (enabled) for (const feature of [...everything, ...kept]) on.add(feature);
  } else if (enabled) on.add(name);
  else on.delete(name);
  saveEcosystemConfig(
    { ...(readEcosystemConfig(env) ?? {}), features: FEATURES.filter((feature) => on.has(feature)) },
    env,
  );
  saved = undefined;
  return `feature ${name}=${enabled ? "on" : "off"}`;
}
