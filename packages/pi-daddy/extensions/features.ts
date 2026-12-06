/**
 * Quality features under measurement (AGENTS.md decision of 2026-12-06). Each is off unless PI_DADDY_FEATURES names
 * it, so a benchmark arm can turn one on against the same arm without it; a feature becomes a default only after its
 * pass marks, fixed beforehand, hold on a live run. That rule is why the worker-written contract is not a default.
 *
 *   editcheck   a syntax check after each `edit` or `write`, its errors appended to the tool result
 *   brief       a short description of the workspace as the session's first request begins
 *   answer      a standard final answer: what changed, the evidence for each requirement, conflicts, what is open
 *   ledger      the request's own requirement clauses, quoted, checked once before the request settles and by reviews
 *   oracle      one planning call to the strong model: conflicts between clauses and what to watch in each
 *   acceptance  tests written from the clauses without the implementation, run when the request settles
 *   profile     a decision model's reading of each request and reply, recorded and never acted on (request-profile.ts)
 *   fixfirst    the sign-off hold says to fix the blockers a review reported before the review is called again
 */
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
] as const;
export type Feature = (typeof FEATURES)[number];

/**
 * Whether PI_DADDY_FEATURES names the feature. Unknown names are ignored. `oracle` and `acceptance` work from the
 * numbered sentences, so naming either one turns `ledger` on with it. `all` names every feature except `profile`,
 * which sends the request to the decision model's provider and so is on only when named itself.
 */
export function featureOn(feature: Feature, env: NodeJS.ProcessEnv = process.env): boolean {
  const named = (env[ENV_FEATURES] ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (named.includes(feature) || (named.includes("all") && feature !== "profile")) return true;
  return feature === "ledger" && (named.includes("oracle") || named.includes("acceptance"));
}
