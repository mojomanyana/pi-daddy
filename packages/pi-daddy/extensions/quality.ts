/**
 * The quality features, wired into Pi's events (AGENTS.md decisions of 2026-12-06, 2026-12-07 and 2026-12-11). Each
 * is on when named (extensions/features.ts); the first three are on by default:
 *
 *   editcheck   a syntax check after `edit` or `write`, its error appended to the tool result (edit-check.ts)
 *   brief       the workspace's files, scripts and git state, once as a session's first request begins
 *   answer      a standard final answer, as a system prompt section in either work mode
 *
 * Only the owning parent's requests are touched, apart from the edit check, which follows the environment. The
 * planning call, the tests written first and the numbered request sentences were removed on 2026-12-11: none
 * earned its place in a measured run.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { FINAL_ANSWER_GUIDANCE } from "../src/kernel/final-answer.ts";
import { editCheckResult } from "./edit-check.ts";
import { featureOn } from "./features.ts";
import type { GrantsSession } from "./session.ts";
import { workspaceBrief } from "./workspace-brief.ts";

/** Hidden message as a session's first request begins: the workspace brief. */
export const REQUEST_BRIEF_MESSAGE = "pi-daddy-request-brief";

export function registerQuality(pi: ExtensionAPI, session: GrantsSession): void {
  const owning = () => session.depth === 0 && !session.ownExecutionId;
  let briefedFor: string | undefined;

  // The hook's result type wants Pi's own content parts; the check only appends one text part to those it was given.
  pi.on("tool_result", (async (event: unknown, ctx: { cwd?: string } | undefined) =>
    featureOn("editcheck") ? editCheckResult(event, ctx?.cwd) : undefined) as never);

  pi.on("before_agent_start", async (event, ctx) => {
    if (!owning()) return;
    if (featureOn("answer")) {
      const options = (event as any).systemPromptOptions;
      if (options?.forceSystemPrompt !== undefined) options.forceSystemPrompt += `\n\n${FINAL_ANSWER_GUIDANCE}`;
      else if (options)
        options.sections = { ...(options.sections ?? {}), "pi-daddy-final-answer": FINAL_ANSWER_GUIDANCE };
    }
    const cwd = (ctx as { cwd?: string } | undefined)?.cwd;
    const sessionId = (ctx as any)?.sessionManager?.getSessionId?.() ?? "session";
    if (!featureOn("brief") || !cwd || briefedFor === sessionId) return;
    const brief = workspaceBrief(cwd);
    if (!brief) return;
    briefedFor = sessionId;
    return { message: { customType: REQUEST_BRIEF_MESSAGE, content: brief, display: false } };
  });
}
