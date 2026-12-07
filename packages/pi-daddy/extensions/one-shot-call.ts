/**
 * One model call that pi-daddy makes on its own behalf, outside any tool: a prompt in, the answer's text out.
 *
 * The planning oracle and the acceptance-test writer (2026-12-06) each ask the strong model one question as a request
 * begins. Both need what extensions/cold-review.ts already does for a review: the call metered in the session file
 * under its purpose (`usageMeter`, decision 2026-12-01), bounded by a deadline that also follows the caller's signal,
 * and a failure told apart by kind instead of thrown, because a provider stopped by the signal answers
 * `stopReason: "aborted"` rather than throwing (the 2026-12-02 run). This module is that sequence once, so the two
 * new callers do not each copy it. The cold review keeps its own copy, which also records an unfinished review.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { usageMeter, type ModelUsagePurpose } from "./model-usage.ts";
import { deadline, type Deadline } from "./review-deadline.ts";

/**
 * Why there is no answer, with the cold review's meanings: `no-model` (no model or no registry that can stream),
 * `timeout` (this call's own deadline), `stopped` (the caller's signal), `provider-error` (an answer with
 * `stopReason: "error"` or `"aborted"` that neither of those explains), `no-answer` (an answer without text),
 * `failed` (anything thrown).
 */
export type OneShotUnavailable = "no-model" | "timeout" | "stopped" | "provider-error" | "no-answer" | "failed";

export type OneShotAnswer = { text: string } | { unavailable: OneShotUnavailable; detail?: string };

export const ONE_SHOT_TIMEOUT_SEC = 120;
const DETAIL_CHARS = 300;

export interface OneShotOptions {
  /** `ctx.modelRegistry`. */
  registry: unknown;
  /** The resolved model object; undefined means `no-model`. */
  model: unknown;
  pi?: Partial<Pick<ExtensionAPI, "appendEntry">>;
  purpose: ModelUsagePurpose;
  prompt: string;
  /** Thinking level; default `medium`. */
  reasoning?: string;
  /** Default 120. */
  timeoutSec?: number;
  signal?: AbortSignal;
}

/** Asks once and never throws. The call is recorded as a `pi-daddy:model-usage:v1` pair under `purpose`. */
export async function askModelOnce(options: OneShotOptions): Promise<OneShotAnswer> {
  const { model, pi, purpose, prompt, signal } = options;
  const found = options.registry as { streamSimple?: unknown } | undefined;
  if (!model || typeof found?.streamSimple !== "function") return { unavailable: "no-model" };
  if (signal?.aborted) return { unavailable: "stopped" };
  const unavailable = (reason: OneShotUnavailable, detail?: string): OneShotAnswer =>
    detail ? { unavailable: reason, detail: detail.slice(0, DETAIL_CHARS) } : { unavailable: reason };
  let limit: Deadline | undefined;
  try {
    const registry = usageMeter(pi).registry(found, purpose) as {
      streamSimple: (model: unknown, context: unknown, options: unknown) => { result: () => Promise<any> };
    };
    limit = deadline(options.timeoutSec ?? ONE_SHOT_TIMEOUT_SEC, signal);
    const stream = registry.streamSimple(
      model,
      { messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() }] },
      { signal: limit.signal, reasoning: options.reasoning ?? "medium" },
    );
    const message = await stream.result();
    const text = (message?.content ?? [])
      .filter((c: any) => c?.type === "text" && typeof c.text === "string")
      .map((c: any) => c.text)
      .join("\n")
      .trim();
    if (limit.timedOut) return unavailable("timeout");
    if (signal?.aborted) return unavailable("stopped");
    if (message?.stopReason === "error" || message?.stopReason === "aborted")
      return unavailable("provider-error", String(message?.errorMessage ?? message.stopReason));
    if (!text) return unavailable("no-answer");
    return { text };
  } catch (error) {
    const reason = limit?.timedOut ? "timeout" : signal?.aborted ? "stopped" : "failed";
    return unavailable(reason, error instanceof Error ? error.message : String(error));
  } finally {
    limit?.clear();
  }
}
