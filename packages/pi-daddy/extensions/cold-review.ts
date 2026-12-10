/**
 * The automatic cold review and the escalation review: one model call over the request's diff (AGENTS.md decisions
 * of 2026-11-30, 2026-12-02 and 2026-12-04). Moved out of extensions/work-mode.ts unchanged in behaviour, so the
 * settle hook stays under the module size ceiling.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { collectReviewDiff, formatReviewScopeBanner, resolveReviewScope, type ReviewScope } from "./review-scope.ts";
import { usageMeter } from "./model-usage.ts";
import {
  deadline,
  recordReviewUnavailable,
  reviewThinking,
  reviewTimeoutSec,
  type Deadline,
  type ReviewUnavailableReason,
} from "./review-deadline.ts";
import { preexistingWorkNotice, type RequestSnapshot } from "./request-snapshot.ts";
import { featureOn } from "./features.ts";
import {
  blockerStandard,
  COLD_REVIEW_ANSWER_FORMAT,
  reviewRemarks,
  reviewSection,
  reviewVerdict,
} from "./review-rules.ts";

/**
 * `reviewed` when a model gave a verdict; `unavailable` when a review started and gave none. `remarks` are a passing
 * review's notes and request conflict, for the user (decision 2026-12-04).
 */
export type ColdReviewVerdict = {
  pass: boolean;
  feedback?: string;
  remarks?: string;
  scope: ReviewScope;
  reviewed?: true;
  unavailable?: ReviewUnavailableReason;
};

export async function runColdDiffReview(
  ctx: ExtensionContext,
  originalPrompt: string,
  model: unknown,
  signal?: AbortSignal,
  pi?: ExtensionAPI,
  onAttempt?: (scope: ReviewScope) => void,
  explicitRoots?: readonly string[],
  since?: RequestSnapshot,
  purpose: "cold-review" | "escalation-review" = "cold-review",
  record?: { evidence?: string; history?: string; contract?: string },
): Promise<ColdReviewVerdict> {
  const scope = resolveReviewScope(ctx.cwd, originalPrompt, explicitRoots);
  const timeoutSec = reviewTimeoutSec();
  let limit: Deadline | undefined;
  // No verdict: recorded where print/JSON mode and the benchmark see it, and not a review round (decision 2026-12-02).
  const unavailable = (reason: ReviewUnavailableReason, detail?: string): ColdReviewVerdict => {
    recordReviewUnavailable(pi, ctx as Parameters<typeof recordReviewUnavailable>[1], {
      purpose,
      reason,
      scope: scope.label,
      timeoutSec,
      ...(detail ? { detail } : {}),
    });
    return { pass: false, scope, unavailable: reason };
  };
  try {
    const banner = formatReviewScopeBanner(scope);
    if (ctx.hasUI) ctx.ui?.notify?.(banner, "info");
    const trimmed = await collectReviewDiff(ctx.cwd, scope, since);
    if (!trimmed) return { pass: true, scope };
    onAttempt?.(scope);
    pi?.events?.emit?.("pi-daddy:ecosystem-activity:v1", {
      producer: "principal",
      kind: "review-started",
      roots: scope.roots,
      detail: `Principal · cold review started (${scope.label})`,
    });
    const found = (ctx as any).modelRegistry;
    if (!model || typeof found?.streamSimple !== "function") return unavailable("no-model");
    // Recorded in the session file, the one place a call made outside any tool can be seen (decision 2026-12-01).
    const registry = usageMeter(pi).registry(found, purpose);
    const clippedDiff = trimmed.length > 24_000 ? `${trimmed.slice(0, 24_000)}\n...[truncated]` : trimmed;
    // One definition of a blocker for both review gates, and the worker's runs as Daddy recorded them (2026-12-04).
    const reviewPrompt = [
      "You are an independent, cold senior engineer reviewing ONLY this git diff against the user's original",
      "request.",
      blockerStandard(featureOn("probes")),
      COLD_REVIEW_ANSWER_FORMAT,
      "",
      "=== ORIGINAL REQUEST ===",
      originalPrompt.slice(0, 4000),
      "",
      ...(record?.contract ? [record.contract, ""] : []),
      since ? "=== CHANGES MADE SINCE THIS REQUEST BEGAN ===" : "=== GIT DIFF & NEW FILES ===",
      clippedDiff,
      ...(since ? ["", preexistingWorkNotice(since)] : []),
      ...(record?.evidence ? ["", record.evidence] : []),
      ...(record?.history ? ["", record.history] : []),
    ].join("\n");
    limit = deadline(timeoutSec, signal);
    const stream = registry.streamSimple(
      model,
      {
        messages: [{ role: "user", content: [{ type: "text", text: reviewPrompt }], timestamp: Date.now() }],
      },
      { signal: limit.signal, reasoning: reviewThinking("cold").level as "medium" },
    );
    const message = await stream.result();
    const text = (message?.content ?? [])
      .filter((c: any) => c?.type === "text" && typeof c.text === "string")
      .map((c: any) => c.text)
      .join("\n")
      .trim();
    // A provider stopped by the signal answers `stopReason: "aborted"` instead of throwing (the 2026-12-02 run).
    if (limit.timedOut) return unavailable("timeout");
    if (signal?.aborted) return unavailable("stopped");
    if (message?.stopReason === "error" || message?.stopReason === "aborted")
      return unavailable("provider-error", String(message?.errorMessage ?? message.stopReason));
    if (!text) return unavailable("no-answer");
    // A pass opens with exactly VERDICT: PASS, as `reviewVerdict` reads it, and lists no blocker; anything else is
    // read as blockers.
    if (reviewVerdict(text) === "PASS" && reviewSection(text, "BLOCKERS").length === 0) {
      pi?.events?.emit?.("pi-daddy:ecosystem-activity:v1", {
        producer: "principal",
        kind: "review-completed",
        detail: `Principal · review passed (${scope.label})`,
      });
      const remarks = reviewRemarks(text);
      return { pass: true, scope, reviewed: true, ...(remarks ? { remarks } : {}) };
    }
    pi?.events?.emit?.("pi-daddy:ecosystem-activity:v1", {
      producer: "principal",
      kind: "review-failed",
      detail: `Principal · review found blocker(s) (${scope.label})`,
    });
    return { pass: false, feedback: text.slice(0, 2500), scope, reviewed: true };
  } catch (error) {
    const reason = limit?.timedOut ? "timeout" : signal?.aborted ? "stopped" : "failed";
    return unavailable(reason, error instanceof Error ? error.message : String(error));
  } finally {
    limit?.clear();
  }
}
