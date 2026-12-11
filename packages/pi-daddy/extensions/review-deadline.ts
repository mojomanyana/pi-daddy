/**
 * How long pi-daddy waits for a model call it makes itself, and the thinking level of the verify review (AGENTS.md
 * decisions of 2026-12-02 and 2026-12-04). The automatic cold review and the escalation review, which this file also
 * timed and recorded, were removed in 2.0.0 (decision 2026-12-11); the tournament judge is the one caller left.
 */
import { loadEcosystemConfig, REVIEW_THINKING_LEVELS } from "../src/kernel/ecosystem-config.ts";
import { ENV_REVIEW_THINKING } from "../src/kernel/env-names.ts";

/**
 * The tournament judge: a short JSON verdict between passing candidates, with a deterministic fallback (the smallest
 * passing diff) when it gives none, so waiting longer buys less than it does for the review. Four times the 15 s it
 * finished within in the 2026-12-02 run.
 */
export const JUDGE_TIMEOUT_SEC = 60;

/**
 * Thinking level of the verify review (decision 2026-12-04): `PI_DADDY_REVIEW_THINKING`, else
 * `delegation.reviewThinking`, else medium. Medium was chosen by the reviewer check at medium and high (gpt-6-luna,
 * 2026-12-04): high caught one more wrong answer but failed more correct work and took nearly twice as long.
 * `configured` says whether the operator set one, so a review's own runtime settings still win over the default but
 * not over the operator's choice.
 */
export const DEFAULT_REVIEW_THINKING = "medium";
export function reviewThinking(env: NodeJS.ProcessEnv = process.env): { level: string; configured: boolean } {
  const chosen = env[ENV_REVIEW_THINKING];
  if (chosen && (REVIEW_THINKING_LEVELS as readonly string[]).includes(chosen))
    return { level: chosen, configured: true };
  const set = loadEcosystemConfig(env).delegation?.reviewThinking;
  if (set && (REVIEW_THINKING_LEVELS as readonly string[]).includes(set)) return { level: set, configured: true };
  return { level: DEFAULT_REVIEW_THINKING, configured: false };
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
