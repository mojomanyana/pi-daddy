/**
 * How long pi-daddy waits for a review model call it makes itself, and the record of a review that could not finish
 * (AGENTS.md decision of 2026-12-02, "A cold review that cannot finish is recorded and is not a round").
 *
 * Until 1.5.0 the automatic cold review, the escalation review and the tournament judge each waited 15 s. In the
 * 2026-12-02 live run (gpt-5.6-sol through openai-codex) all five automatic cold reviews hit that limit: the provider
 * answered `stopReason: "aborted"` with zero usage, the review was dropped without a word in print and JSON mode, and
 * the request went on unreviewed. The limits below are what a reasoning model needs for a prompt of this size, still
 * bounded well inside a session.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadEcosystemConfig, REVIEW_THINKING_LEVELS } from "../src/kernel/ecosystem-config.ts";
import { ENV_REVIEW_THINKING } from "../src/kernel/env-names.ts";
import { REVIEW_UNAVAILABLE_ENTRY } from "./review-records.ts";

/**
 * The automatic cold review and an escalation review. Their prompt carries up to 24,000 characters of diff plus the
 * request (about 8,000 input tokens) and the model answers at low reasoning. Fifteen seconds was not enough for any of
 * five such reviews in the 2026-12-02 run; two minutes leaves several times the margin a low-effort answer of a short
 * verdict needs, and stays far inside a session's own limit. `delegation.reviewTimeoutSec` (30..1800) overrides it.
 */
export const REVIEW_TIMEOUT_SEC = 120;
/**
 * The tournament judge: a short JSON verdict between passing candidates, with a deterministic fallback (the smallest
 * passing diff) when it gives none, so waiting longer buys less than it does for the review. Four times the 15 s it
 * finished within in the 2026-12-02 run.
 */
export const JUDGE_TIMEOUT_SEC = 60;

export function reviewTimeoutSec(env: NodeJS.ProcessEnv = process.env): number {
  return loadEcosystemConfig(env).delegation?.reviewTimeoutSec ?? REVIEW_TIMEOUT_SEC;
}

/**
 * Thinking level of a review gate (decision 2026-12-04): `PI_DADDY_REVIEW_THINKING`, else
 * `delegation.reviewThinking`, else medium for both. Until then the cold review always answered at low and the
 * sign-off review thought at whatever level the session did. Medium was chosen by the reviewer check at medium and
 * high (gpt-6-luna, 2026-12-04): high caught one more wrong answer in the sign-off and three more in the cold review,
 * but failed more correct work (cold 6 of 22 against 3, over the 25 percent mark; sign-off 2 failed and 3 unconfirmed
 * against 1 and 1) and took nearly twice as long. `configured` says whether the operator set one, so a sign-off
 * review's own runtime settings still win over the default but not over the operator's choice.
 */
export const DEFAULT_REVIEW_THINKING = { signoff: "medium", cold: "medium" } as const;
export function reviewThinking(
  gate: "signoff" | "cold",
  env: NodeJS.ProcessEnv = process.env,
): { level: string; configured: boolean } {
  const chosen = env[ENV_REVIEW_THINKING];
  if (chosen && (REVIEW_THINKING_LEVELS as readonly string[]).includes(chosen))
    return { level: chosen, configured: true };
  const set = loadEcosystemConfig(env).delegation?.reviewThinking;
  if (set && (REVIEW_THINKING_LEVELS as readonly string[]).includes(set)) return { level: set, configured: true };
  return { level: DEFAULT_REVIEW_THINKING[gate], configured: false };
}

export interface Deadline {
  /** Aborts when the caller's signal aborts or the time is up. */
  readonly signal: AbortSignal;
  /** True only when this deadline, not the caller, stopped the call. */
  readonly timedOut: boolean;
  /** Stops the timer; call once the model call has ended. */
  clear(): void;
}

/** The caller's signal bounded by `seconds`. A plain timer, cleared when the call ends, so nothing outlives it. */
export function deadline(seconds: number, signal?: AbortSignal): Deadline {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException(`no answer within ${seconds} s`, "TimeoutError"));
  }, seconds * 1000);
  (timer as { unref?: () => void }).unref?.();
  const forward = () => controller.abort(signal?.reason);
  if (signal?.aborted) forward();
  else signal?.addEventListener("abort", forward, { once: true });
  return {
    signal: controller.signal,
    get timedOut() {
      return timedOut;
    },
    clear() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forward);
    },
  };
}

/** Custom session entry, never sent to a model: a cold or escalation review that started and gave no verdict. */
export { REVIEW_UNAVAILABLE_ENTRY };

/**
 * Why no verdict: `no-model` (no review model or registry), `timeout` (the deadline above), `stopped` (the request was
 * stopped), `provider-error` (the provider answered with an error, or a stop it did not explain), `no-answer` (an
 * answer without text), `failed` (anything thrown, the diff included).
 */
export type ReviewUnavailableReason = "no-model" | "timeout" | "stopped" | "provider-error" | "no-answer" | "failed";

export interface ReviewUnavailable {
  purpose: "cold-review" | "escalation-review";
  reason: ReviewUnavailableReason;
  scope: string;
  timeoutSec: number;
  detail?: string;
}

/** The entry, the UI warning and, in print mode, a line on stderr: the review did not run, and nothing hides it. */
export function recordReviewUnavailable(
  pi: Partial<Pick<ExtensionAPI, "appendEntry">> | undefined,
  ctx: { hasUI?: boolean; mode?: unknown; ui?: { notify?: (message: string, level: "warning") => void } },
  record: ReviewUnavailable,
): void {
  const detail = record.detail ? record.detail.slice(0, 300) : undefined;
  try {
    pi?.appendEntry?.(REVIEW_UNAVAILABLE_ENTRY, { v: 1, ...record, ...(detail ? { detail } : {}) });
  } catch (error) {
    console.error("pi-daddy: an unfinished review could not be recorded", error);
  }
  if (record.reason === "stopped") return;
  const why = record.reason === "timeout" ? `no answer within ${record.timeoutSec} s` : record.reason;
  if (ctx.mode === "print")
    process.stderr.write(`pi-daddy: the ${record.purpose} did not finish (${why}); this request was not reviewed.\n`);
  if (ctx.hasUI)
    ctx.ui?.notify?.(
      `Independent review could not finish (${why}). Choose a connected STRONG model in /dashboard settings, then use ` +
        "Escalate to retry.",
      "warning",
    );
}
