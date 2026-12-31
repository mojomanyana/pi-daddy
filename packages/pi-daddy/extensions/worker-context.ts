/**
 * Shared by the governed leaf observer and by children able to delegate. No tool or command is
 * registered here. Limit matching to the worker's turn, even when its session forks from the parent.
 */
import { silenceContinuation } from "./model-silence.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { WORKER_ENTRY, type WorkerCounters } from "../src/executors/worker-metrics.ts";
import { beginEfficiency, clearEfficiency, READ_GUIDANCE } from "./context-efficiency.ts";
import { beginWorkers, clearWorkers, currentWorkers } from "./worker-usage.ts";

export function registerWorkerContext(pi: ExtensionAPI, session: object = {}) {
  let meter: ReturnType<typeof beginEfficiency>;
  let counts: WorkerCounters;
  let userStamp: number | undefined;
  function reset() {
    userStamp = undefined;
    meter = undefined;
    clearWorkers(session);
    clearEfficiency(session);
  }
  for (const event of ["session_start", "session_shutdown", "session_switch", "session_fork"])
    (pi as any).on(event, reset);
  pi.on("session_tree", reset);
  // After /new or /reload Pi loads the main window with its sub-agents' marks in the environment, so it
  // registers this too. By now its own depth is known, and it is no worker.
  const mainWindow = () => (session as any).depth === 0 && !(session as any).ownExecutionId;
  pi.on("before_agent_start", (event) => {
    if (mainWindow()) return;
    if (!meter || silenceContinuation(session) !== "resuming") {
      reset();
      meter = beginEfficiency(session, true);
      if (!meter) return;
      beginWorkers(session);
      counts = {
        calls: 0,
        reads: 0,
        searches: 0,
        repeatReads: 0,
        omittedTokens: 0,
      };
    }
    const options = event?.systemPromptOptions;
    if (meter.auto && options && options.forceSystemPrompt === undefined) {
      options.sections = {
        ...options.sections,
        "pi-daddy-reads": READ_GUIDANCE + " Always complete required file coverage and checks.",
      };
    }
  });
  pi.on("message_end", ({ message }) => {
    if (meter && message?.role === "user") userStamp = message.timestamp;
    if (!meter || message?.role !== "assistant") return;
    counts.calls++;
    const u = message.usage;
    if (counts.calls === 1 && Number.isSafeInteger(u?.input) && Number.isSafeInteger(u?.cacheWrite))
      counts.opening = u.input + u.cacheWrite;
  });
  pi.on("tool_execution_start", ({ toolCallId, toolName }) => {
    if (!meter) return;
    meter.started(toolCallId, toolName);
    if (toolName === "read") counts.reads++;
    if (["grep", "find", "ls"].includes(toolName)) counts.searches++;
  });
  pi.on("context_with_system", ({ messages }, ctx) => {
    if (!meter || !Array.isArray(messages)) return;
    const start = messages.findLastIndex((m) => m.role === "user");
    if (start < 0 || (userStamp !== undefined && messages[start]?.timestamp !== userStamp)) return;
    // Retained turns after a compaction may carry stale pressure from the old window.
    const marker = messages.slice(0, start).findLast((m) => m.role === "compactionSummary");
    const current = messages.slice(start);
    if (marker) current.unshift(marker);
    const projected = meter.project(current, ctx?.model?.contextWindow ?? 0);
    if (projected)
      return {
        messages: messages.slice(0, start).concat(projected.slice(marker ? 1 : 0)),
      };
  });
  pi.on("agent_settled", (event) => {
    if (!meter || (event?.aborted && silenceContinuation(session))) return;
    const { repeatReads, omittedTokens } = meter.stats;
    const children = currentWorkers(session);
    try {
      pi.appendEntry(WORKER_ENTRY, {
        counters: { ...counts, repeatReads, omittedTokens },
        ...(children ? { children } : {}),
      });
    } catch {
      // A missing observation cannot alter the result or replace an independent review.
    } finally {
      reset();
    }
  });
}
