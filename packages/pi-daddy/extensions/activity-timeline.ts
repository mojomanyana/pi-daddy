/** Pi hook wiring for local activity observation. It neither decides grants nor adds child authority. */
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { registerWorkerContext } from "./worker-context.ts";
import { quietStart } from "./director-here.ts";
import { resolve } from "node:path";
import { observedPurpose } from "../src/products/activity-summary.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ENV_EPISODE_ID } from "../src/kernel/env-names.ts";
import { privateFolder } from "../src/kernel/private-session.ts";
import { Type } from "typebox";
import {
  ActivityTimelineRecorder,
  ENV_ACTIVITY_TASK,
  type ActivityIdentity,
  type ActivitySkill,
  type ActivityTrigger,
} from "../src/products/activity-timeline.ts";

export interface ActivitySessionState {
  /** How deep this session is: 0 is the main window. */
  depth?: number;
  ownExecutionId?: string;
  ownerBound?: boolean;
  activityRootId?: string;
  episodeId?: string;
  activity?: ActivityIdentity & { taskId?: string };
}
interface HookContext {
  cwd: string;
  model?: { id?: string };
  thinkingLevel?: string;
  sessionManager?: {
    getBranch(): Array<{
      id: string;
      type: string;
      message?: { role?: string; content?: unknown; stopReason?: string };
    }>;
  };
  ui: { notify(message: string, level?: "info" | "warning" | "error"): void };
}
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * Register observation hooks. `lifecycleTool` is false in a leaf observer injected with `-e`: that
 * extension has no tools at all, so a child without tool:delegate receives no widened surface.
 */
export function registerActivityTimeline(pi: ExtensionAPI, session?: ActivitySessionState, lifecycleTool = true): void {
  let recorder: ActivityTimelineRecorder | undefined,
    pendingFinal: string | undefined,
    pendingStopReason: string | undefined,
    observedUser: string | undefined,
    pendingStart: { event: unknown; prompt: string; trigger: ActivityTrigger; priorIds: Set<string> } | undefined;
  let turnPriorIds = new Set<string>();
  let activeRoot = false;
  let paths = new Map<string, string>(),
    available = new Map<string, ActivitySkill>();
  let reported = false;
  const report = (ctx: HookContext | undefined, error: unknown) => {
    if (!reported && ctx) {
      reported = true;
      ctx.ui.notify(
        `pi-daddy activity: observation unavailable (${error instanceof Error ? error.message : String(error)}); governance is unchanged.`,
        "warning",
      );
    }
  };
  const current = (ctx: HookContext): ActivityTimelineRecorder => {
    const env = {
      ...process.env,
      ...(session?.activityRootId && !process.env.PI_DADDY_ACTIVITY_ROOT
        ? { PI_DADDY_ACTIVITY_ROOT: session.activityRootId }
        : {}),
      ...(session?.episodeId ? { [ENV_EPISODE_ID]: session.episodeId } : {}),
    };
    // session_start binds reload ownership after this hook registration; re-create before the first turn
    // if that binding recovered a prior root identity rather than the factory's provisional UUID.
    if (
      !recorder ||
      (!process.env.PI_DADDY_ACTIVITY_ROOT && session?.activityRootId && recorder.rootId !== session.activityRootId) ||
      (session?.episodeId !== undefined && recorder.episodeId !== session.episodeId)
    )
      recorder = new ActivityTimelineRecorder(ctx.cwd, env);
    return recorder;
  };
  const skills = async (event: unknown, target: ActivityTimelineRecorder) => {
    available = new Map();
    const entries =
      (event as { systemPromptOptions?: { skills?: Array<{ name?: string; filePath?: string }> } }).systemPromptOptions
        ?.skills ?? [];
    try {
      for (const item of entries) {
        if (!item.name || !item.filePath) continue;
        const source = await readFile(item.filePath, "utf8");
        available.set(resolve(item.filePath), {
          name: item.name,
          source: item.filePath,
          digest: digest(source),
        });
      }
    } finally {
      await target.skillsAvailable([...available.values()]);
    }
  };
  const messageText = (content: unknown): string =>
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .filter((part) => part?.type === "text")
            .map((part) => part.text ?? "")
            .join("")
        : "";
  // Pi emits before_agent_start before user message_end. Read the finalized branch only after
  // every message transformer has run; never carry a prior turn's user into the next task.
  const startPending = async (ctx: HookContext) => {
    const pending = pendingStart;
    if (!pending) return;
    const user =
      pending.trigger.type === "user"
        ? ctx.sessionManager
            ?.getBranch()
            .find(
              (entry) => !pending.priorIds.has(entry.id) && entry.type === "message" && entry.message?.role === "user",
            )
        : undefined;
    const target = current(ctx);
    const taskId = await target.start(
      pending.trigger.type === "custom"
        ? pending.prompt
        : user
          ? messageText(user.message?.content)
          : (observedUser ?? pending.prompt),
      ctx.model?.id,
      ctx.thinkingLevel,
      undefined,
      pending.trigger,
    );
    pendingStart = undefined;
    observedUser = undefined;
    if (session) session.activity = { rootId: target.rootId, path: target.path, ...(taskId ? { taskId } : {}) };
    await skills(pending.event, target);
  };
  const resetTurn = () => {
    activeRoot = false;
    pendingStart = undefined;
    observedUser = undefined;
    pendingFinal = undefined;
    pendingStopReason = undefined;
    turnPriorIds = new Set();
    paths.clear();
    available.clear();
  };
  if (lifecycleTool)
    pi.registerTool({
      name: "activity_lifecycle",
      label: "Activity lifecycle",
      exposure: "deferred" as const,
      defaultActive: false,
      description:
        "Declare a runtime skill active, finished, or superseded for the local activity timeline. This is not compliance evidence.",
      parameters: Type.Object({
        state: Type.Union([Type.Literal("active"), Type.Literal("finished"), Type.Literal("superseded")]),
        name: Type.String({ minLength: 1, maxLength: 128 }),
        source: Type.String({ minLength: 1, maxLength: 1024 }),
        digest: Type.String({ pattern: "^[a-f0-9]{64}$" }),
      }),
      async execute(_id, params) {
        const kind =
          params.state === "active"
            ? "skill_active"
            : params.state === "finished"
              ? "skill_finished"
              : "skill_superseded";
        await recorder?.skill(kind, { name: params.name, source: params.source, digest: params.digest });
        return { content: [{ type: "text", text: `Activity recorded: ${params.name} ${params.state}.` }], details: {} };
      },
    });
  pi.on("session_start", async (_event, ctx: HookContext) => {
    resetTurn();
    recorder = undefined;
    try {
      recorder = current(ctx);
      // Install a stable exclusion before the host can take its first product snapshot.
      await recorder.prepareStorage();
      // A leaf observer attaches to the parent-owned child event; a root gets a stable session identity.
      if (process.env[ENV_ACTIVITY_TASK]) recorder.attach(process.env[ENV_ACTIVITY_TASK]!);
      const identity: ActivityIdentity = {
        rootId: recorder.rootId,
        path: recorder.path,
        ...(recorder.task ? { taskId: recorder.task } : {}),
      };
      if (session) session.activity = identity;
      if (quietStart(pi, session)) return undefined;
      const kept = privateFolder()
        ? "metadata only, deleted when this private window closes"
        : recorder.contentEnabled
          ? "private prompt/final content"
          : "metadata only";
      ctx.ui.notify(
        recorder.enabled
          ? `pi-daddy activity: local observation on (${kept}); governance is unchanged.`
          : "pi-daddy activity: observation off; governance is unchanged.",
        "info",
      );
    } catch (error) {
      report(ctx, error);
    }
    return undefined;
  });
  pi.on("session_shutdown", () => {
    resetTurn();
    recorder = undefined;
  });
  pi.on("before_agent_start", async (event, ctx: HookContext) => {
    try {
      resetTurn();
      const target = current(ctx);
      // Leaves attach to the parent-owned execution. Roots bind the current finalized user at
      // the first context boundary, or at settlement if cancelled before the first model call.
      if (!process.env[ENV_ACTIVITY_TASK]) {
        target.attach();
        if (session) session.activity = { rootId: target.rootId, path: target.path };
        turnPriorIds = new Set(ctx.sessionManager?.getBranch().map((entry) => entry.id) ?? []);
        const start = event as {
          messageType?: string;
          prompt?: string;
          message?: { customType?: string; content?: unknown };
        };
        if (start.messageType !== undefined && start.messageType !== "user" && start.messageType !== "custom")
          throw Error("unsupported activity trigger");
        // Custom turns carry their own starting message, not a user prompt. Do not select a queued
        // user/custom message from the branch or retain extension details/image payloads as text.
        const trigger: ActivityTrigger =
          start.messageType === "custom"
            ? { type: "custom", customType: start.message?.customType ?? "" }
            : { type: "user" };
        pendingStart = {
          event,
          prompt: trigger.type === "custom" ? messageText(start.message?.content) : (start.prompt ?? ""),
          trigger,
          priorIds: turnPriorIds,
        };
        activeRoot = true;
      } else await skills(event, target);
    } catch (error) {
      report(ctx, error);
    }
    return undefined;
  });
  pi.on("context", async (_event, ctx: HookContext) => {
    try {
      await startPending(ctx);
    } catch (error) {
      report(ctx, error);
    }
    return undefined;
  });
  pi.on("message_end", (event) => {
    const message = (event as { message?: { role?: string; content?: unknown; stopReason?: string } }).message;
    // This fallback is scoped to this pending start. Steering within an active turn cannot
    // overwrite its initial prompt or seed the next root task.
    if (message?.role === "user" && pendingStart?.trigger.type === "user" && observedUser === undefined)
      observedUser = messageText(message.content);
    if (message?.role === "assistant") {
      pendingFinal = messageText(message.content);
      pendingStopReason = message.stopReason;
    }
    return undefined;
  });
  pi.on("tool_execution_start", async (event, ctx: HookContext) => {
    const value = event as { toolCallId?: string; toolName?: string; args?: { path?: unknown } };
    if (value.toolCallId && typeof value.args?.path === "string") paths.set(value.toolCallId, value.args.path);
    try {
      if (value.toolName && recorder)
        await recorder.append("tool_started", {
          tool: value.toolName,
          cwd: ctx.cwd,
          dashboardSummary: observedPurpose(value.toolName, value.args, recorder.contentEnabled),
        });
    } catch {
      /* observation cannot affect tool execution */
    }
    return undefined;
  });
  // Pi preflights every sibling before running any of them. Waiting here for a sibling's
  // tool_execution_end deadlocks the entire batch. Leave native tools and their origins intact.
  let mutationOwner: string | undefined;
  // The main window writes the depth of its sub-agents into its own environment, where it still is when /new or /reload
  // loads this code again. So the depth of the session counts, which session_start has put right by the first call.
  const isSubAgent = () => (session?.depth ?? Number(process.env.PI_DADDY_DEPTH ?? 0)) > 0;
  const mutations = new Set(["edit", "edit-diff", "write", "bash", "powershell"]);
  pi.on("turn_start", () => {
    mutationOwner = undefined;
  });
  pi.on("tool_call", (event) => {
    if (!mutations.has(event.toolName) || !isSubAgent()) return;
    if (mutationOwner !== undefined)
      return {
        block: true,
        reason:
          `This ${event.toolName} call did not run. A sibling shell or edit call was admitted first. ` +
          "Inspect its result, then reissue only this call in a new turn if it is still needed.",
      };
    mutationOwner = event.toolCallId;
  });

  pi.on("tool_execution_end", async (event) => {
    try {
      const value = event as { isError?: boolean; toolName?: string; toolCallId?: string };
      if (value.toolCallId === mutationOwner) mutationOwner = undefined;
      const path = value.toolCallId ? paths.get(value.toolCallId) : undefined;
      if (value.toolCallId) paths.delete(value.toolCallId);
      if (value.toolName)
        await recorder?.append("tool_finished", {
          tool: value.toolName,
          outcome: value.isError ? "failed" : "completed",
        });
      const skill = path ? available.get(resolve(path)) : undefined;
      if (!value.isError && value.toolName === "read" && skill) await recorder?.skill("skill_read", skill);
    } catch {
      /* observation cannot affect tool execution */
    }
    return undefined;
  });
  pi.on("agent_settled", async (event, ctx: HookContext) => {
    if (!activeRoot) return undefined;
    try {
      await startPending(ctx);
      const final = ctx.sessionManager
        ?.getBranch()
        .findLast(
          (entry) => !turnPriorIds.has(entry.id) && entry.type === "message" && entry.message?.role === "assistant",
        );
      const stopReason = final?.message?.stopReason ?? pendingStopReason;
      if (recorder && !process.env[ENV_ACTIVITY_TASK])
        await recorder.finish(
          final ? messageText(final.message?.content) : pendingFinal,
          (event as { aborted?: boolean }).aborted || stopReason === "aborted"
            ? "cancelled"
            : stopReason === "error"
              ? "failed"
              : "completed",
        );
    } catch (error) {
      report(ctx, error);
    } finally {
      resetTurn();
    }
    return undefined;
  });
}

/** A no-tool observer used for governed leaves that intentionally do not load grants.ts. */
import { inspectionReader } from "./inspection.ts";
export default function activityObserver(pi: ExtensionAPI): void {
  inspectionReader(pi);
  registerActivityTimeline(pi, undefined, false);
  registerWorkerContext(pi);
}
