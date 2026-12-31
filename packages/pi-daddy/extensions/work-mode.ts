import {
  beginReviewedRequest,
  forgetReviewedRequest,
  onlyReads,
  readRequestStart,
  settleReviewedRequest,
  settleTaskReview,
  signoffReviewsRun,
  type VerifyRule,
} from "./final-review.ts";
import { featureOn } from "./features.ts";
import { silenceContinuation } from "./model-silence.ts";
import { recordRequestHealth, requestHealth, scoutCounters, type ScoutCounters } from "./request-health.ts";
import { beginWorkers, clearWorkers, currentWorkers } from "./worker-usage.ts";
import { beginEfficiency, clearEfficiency, READ_GUIDANCE } from "./context-efficiency.ts";
import { beginContract, contractSummary, forgetContract } from "./request-contract.ts";
/** Session-owned optional guidance. Selection is operator input, never a model tool or memory inference. */
import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "./session.ts";
import { offerDelegateForReview } from "./delegation-activation.ts";
import { directorHere } from "./director-here.ts";
import { directorOperation } from "../src/kernel/dispatch-operation.ts";
import { createReviewBudget } from "./review-budget.ts";
import {
  announcedPlanOnly,
  delegationUnits,
  ENV_WORK_MODE,
  parseWorkMode,
  reviewWish,
  standardWorkMode,
  type WorkModeSelection,
  type WorkModeSnapshot,
} from "../src/kernel/work-mode.ts";
import { STANDARD_FANOUT_BUDGET } from "../src/kernel/fanout.ts";
import { ENV_FANOUT } from "../src/kernel/env-names.ts";
import { registerWorkModeCommand } from "./work-mode-command.ts";
import { collectReviewDiff, formatReviewScopeBanner, resolveReviewScope, type ReviewScope } from "./review-scope.ts";
import { createSkillHarnessGate } from "./skill-harness-gate.ts";
import { beginReviewEvidence, forgetReviewEvidence, noteToolEnd, noteToolStart } from "./review-evidence.ts";
import { forgetRequestSnapshot, snapshotFailedInRepository } from "./request-snapshot.ts";
import {
  FINAL_REVIEW_BLOCKED_MESSAGE,
  FINAL_REVIEW_REQUIRED_MESSAGE,
  FINAL_REVIEW_UNCONFIRMED_MESSAGE,
  SIGNOFF_REASONS,
} from "./review-records.ts";

export { collectReviewDiff, formatReviewScopeBanner, resolveReviewScope, type ReviewScope };

export const WORK_MODE_ENTRY = "pi-daddy:work-mode:v1";
interface PendingMode {
  id: string;
  selection: WorkModeSelection;
}
interface StoredMode {
  version: 1;
  selection: WorkModeSelection;
  pending?: PendingMode;
  consumed?: string;
}
export interface WorkModeLifecycle {
  nativeSessionId: string;
  selection: WorkModeSelection;
  pending?: PendingMode;
  active?: WorkModeSelection;
  inherited: boolean;
  note?: string;
  isIdle?: () => boolean;
  write: (value: StoredMode) => void;
}
type ModeContext = Pick<ExtensionContext, "sessionManager" | "ui"> & Partial<Pick<ExtensionContext, "isIdle">>;
const clone = (value: WorkModeSelection) => parseWorkMode(value)!;
const validId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);

function storedMode(value: unknown): StoredMode | undefined {
  if (!value || typeof value !== "object") return;
  const input = value as Record<string, unknown>;
  if (input.version !== 1) return;
  const selection = parseWorkMode(input.selection);
  if (!selection) return;
  const pending = input.pending as Partial<PendingMode> | undefined;
  if (pending && (!validId(pending.id) || !parseWorkMode(pending.selection))) return;
  if (input.consumed !== undefined && !validId(input.consumed)) return;
  return {
    version: 1,
    selection,
    ...(pending ? { pending: { id: pending.id!, selection: clone(pending.selection!) } } : {}),
    ...(typeof input.consumed === "string" ? { consumed: input.consumed } : {}),
  };
}
function modeEntry(entry: unknown): StoredMode | undefined {
  if (!entry || typeof entry !== "object") return;
  const item = entry as { type?: string; customType?: string; data?: unknown };
  return item.type === "custom" && item.customType === WORK_MODE_ENTRY ? storedMode(item.data) : undefined;
}
function current(session: GrantsSession): WorkModeLifecycle | undefined {
  const state = session.reloadLifecycle?.workMode;
  const owner = session.reloadLifecycle?.autoMode;
  return session.ownerBound &&
    state &&
    owner?.nativeSessionId === state.nativeSessionId &&
    session.autoMode === owner.reader
    ? state
    : undefined;
}

/** Called after the normal owner binding, before startup publishes child environment. */
export function initializeWorkMode(
  pi: Pick<ExtensionAPI, "appendEntry">,
  session: GrantsSession,
  ctx: ModeContext,
  reason: string,
  environment: NodeJS.ProcessEnv = process.env,
): void {
  const id = ctx.sessionManager?.getSessionId?.() ?? session.episodeId;
  const existing = session.reloadLifecycle.workMode;
  const write = (value: StoredMode) => {
    if (typeof pi.appendEntry !== "function") throw new Error("Work-mode session recording is unavailable");
    pi.appendEntry(WORK_MODE_ENTRY, value);
  };
  if (reason === "reload" && existing?.nativeSessionId === id) {
    existing.write = write;
    existing.isIdle = ctx.isIdle ? () => ctx.isIdle!() : undefined;
    return;
  }
  const state: WorkModeLifecycle = {
    nativeSessionId: id,
    selection: standardWorkMode(),
    inherited: false,
    write,
    ...(ctx.isIdle ? { isIdle: () => ctx.isIdle!() } : {}),
  };
  session.reloadLifecycle.workMode = state;
  if (session.depth > 0 || session.ownExecutionId) {
    state.inherited = true;
    const raw = environment[ENV_WORK_MODE];
    if (raw !== undefined) {
      try {
        const parsed = raw.length <= 512 ? parseWorkMode(JSON.parse(raw)) : undefined;
        if (!parsed) throw Error();
        state.selection = parsed;
      } catch {
        state.note =
          "Inherited work-mode guidance is unavailable; Standard applies. Execution permissions are unchanged.";
      }
    }
    return;
  }
  if (reason === "new") return;
  try {
    const entries = ctx.sessionManager?.getEntries?.() ?? [];
    const consumed = new Set(entries.map(modeEntry).flatMap((item) => (item?.consumed ? [item.consumed] : [])));
    const branch = ctx.sessionManager?.getBranch?.() ?? [];
    for (let index = branch.length - 1; index >= 0; index--) {
      const entry = branch[index];
      if (entry.type !== "custom" || entry.customType !== WORK_MODE_ENTRY) continue;
      const record = modeEntry(entry);
      if (!record) {
        state.note = "Saved work-mode settings could not be read; Standard applies. Select a mode again if wanted.";
        break;
      }
      state.selection = record.selection;
      // A fork is a new conversation; a historical one-shot request must never become its next request.
      if (reason !== "fork" && record.pending && !consumed.has(record.pending.id)) state.pending = record.pending;
      break;
    }
  } catch {
    state.note = "Saved work-mode settings are unavailable; Standard applies.";
  }
}

export function workModeSnapshot(session: GrantsSession): WorkModeSnapshot {
  const state = current(session);
  return state
    ? {
        available: true,
        selection: clone(state.selection),
        inherited: state.inherited,
        ...(state.pending ? { nextRequest: clone(state.pending.selection) } : {}),
        // Preparation can fail without agent_settled. Display the owner's live idle state rather
        // than treating a captured prompt as proof that a run is still active.
        ...(state.active && !state.isIdle?.() ? { active: clone(state.active) } : {}),
        ...(state.note ? { note: state.note } : {}),
      }
    : { available: false, selection: standardWorkMode(), inherited: false };
}

/**
 * Keeps the session-wide active descendant fanout at Standard's budget unless PI_DADDY_FANOUT is pinned. Until 2.0.0
 * Ambitious raised it to 24; both modes now delegate alike (decision 2026-12-11).
 */
export function syncModeFanout(session: GrantsSession, _selection?: WorkModeSelection): void {
  if (session.depth !== 0 || session.ownExecutionId) return;
  if (session.fanoutFromEnvironment || process.env[ENV_FANOUT] !== undefined) return;
  const target = STANDARD_FANOUT_BUDGET;
  if (typeof session.capacity?.setTotal === "function" && session.capacity.total !== target) {
    session.capacity.setTotal(target);
    session.fanoutBudget = target;
  }
}

/** Explicit operator edit. A session edit clears a queued one-shot override but keeps active work frozen. */
export function setWorkMode(session: GrantsSession, value: unknown, scope: unknown): void {
  const state = current(session);
  if (!state || state.inherited || !session.reloadLifecycle.autoMode?.authority)
    throw new Error("Work mode can only be changed in the connected owning parent");
  const selection = parseWorkMode(value);
  if (!selection || (scope !== "session" && scope !== "next-request"))
    throw new Error("Choose Standard or Ambitious and a session or next-request scope");
  const next: StoredMode =
    scope === "session"
      ? { version: 1, selection }
      : { version: 1, selection: state.selection, pending: { id: randomUUID(), selection } };
  try {
    state.write(next);
  } catch {
    throw new Error("Work-mode selection was not saved; the previous setting still applies");
  }
  state.selection = clone(next.selection);
  state.pending = next.pending;
  delete state.note;
  if (scope === "session") syncModeFanout(session, state.selection);
}

/** Capture before any asynchronous discovery/gating; one override belongs to one complete Pi run. */
export function beginWorkModeRequest(session: GrantsSession, freshRequest = false): WorkModeSelection | undefined {
  const state = current(session);
  if (!state) return;
  if (state.active && !freshRequest) return clone(state.active);
  let selection = state.pending?.selection ?? state.selection;
  if (state.pending) {
    try {
      state.write({ version: 1, selection: state.selection, consumed: state.pending.id });
      delete state.pending;
    } catch {
      // Do not run an override whose consumption cannot be recorded; ordinary delivery remains available.
      state.note = "Next-request mode could not be recorded and was not used; the session mode applies.";
      selection = state.selection;
    }
  }
  state.active = clone(selection);
  syncModeFanout(session, state.active);
  return clone(selection);
}
export function finishWorkModeRequest(session: GrantsSession): void {
  const state = current(session);
  if (state) {
    delete state.active;
    syncModeFanout(session, state.selection);
  }
}
/** Child dispatch uses only the active capture, never a later UI selection. */
export function capturedWorkMode(session: GrantsSession): WorkModeSelection | undefined {
  const state = current(session);
  const selected = state?.active ?? (state?.inherited ? state.selection : undefined);
  return selected?.mode === "ambitious" ? clone(selected) : undefined;
}

/** Custom message: the request's only reply stated a size and a plan and nothing ran; it is sent on once. */
export const PLAN_NOT_STARTED_MESSAGE = "pi-daddy-plan-not-started";
export const PLAN_NOT_STARTED_CONTENT =
  "You stated the size and what you will do, but nothing has run yet in this request. Do it now, and finish only " +
  "when the work is done or you need something from the user.";

export function registerWorkMode(pi: ExtensionAPI, session: GrantsSession) {
  let lastPrompt = "";
  let typed: string | undefined;
  // A request whose only reply states the size and a plan, with no tool run, is sent on once (decision 2026-12-04).
  let toolRanForRequest = false;
  let lastReply = "";
  let sentOnForRequest = false;
  // Where and when the owning parent's request began, for its health line (request-health.ts, 2026-12-05).
  let efficiency: ReturnType<typeof beginEfficiency>;
  type Capture = ReturnType<NonNullable<GrantsSession["taskDispatch"]>["captureUsage"]>;
  let requestStart:
    { usage?: Capture | null; index: number; at: number; research: Map<string, ScoutCounters> } | undefined;
  // Per-request review budget, by the size the model or prompt stated (review-budget.ts).
  const budget = createReviewBudget(session);
  pi.events?.on?.("pi-daddy:review-availability-v1", (request: unknown) => {
    const req = request as {
      version?: number;
      sessionId?: string;
      cwd?: string;
      reply?: (x: { used: number; remaining: number }) => void;
    };
    if (
      !requestStart ||
      current(session)?.inherited ||
      session.depth !== 0 ||
      session.ownExecutionId ||
      !session.ownerBound ||
      !req?.sessionId ||
      req.sessionId !== session.reloadLifecycle?.autoMode?.nativeSessionId ||
      req.version !== 1 ||
      req.cwd !== session.cwd ||
      typeof req.reply !== "function"
    )
      return;
    req.reply(budget.availability());
  });
  const skillHarnessGate = createSkillHarnessGate();

  pi.events?.on?.("skill-harness:eval-result:v1", (payload: unknown) => {
    skillHarnessGate.recordResult(payload);
  });

  const resetLifecycle = () => {
    clearWorkers(session);
    requestStart = undefined;
    efficiency = undefined;
    clearEfficiency(session);
    forgetReviewedRequest(session);
    forgetRequestSnapshot(session);
    lastPrompt = "";
    toolRanForRequest = false;
    lastReply = "";
    sentOnForRequest = false;
    forgetReviewEvidence(session);
    budget.reset();
    skillHarnessGate.resetSession();
  };

  for (const ev of ["session_start", "session_switch", "session_fork", "session_shutdown"]) {
    (pi as any).on(ev, resetLifecycle);
  }

  // What the user typed, before Pi expands a `/skill:name` command or a prompt template into the request.
  pi.on("input", (event) => {
    if (!event.streamingBehavior) typed = event.text;
  });

  pi.on("before_agent_start", (event, ctx) => {
    // The run Daddy starts after stopping a silent model call continues the request it stopped (model-silence.ts,
    // decision 2026-12-10): the delivery, the review it owes, the budget and the health line carry across.
    const continuing = silenceContinuation(session) === "resuming";
    skillHarnessGate.resetTurn();
    const selected = beginWorkModeRequest(session, !continuing);
    const state = current(session);
    const owning = session.depth === 0 && !session.ownExecutionId;
    if (!continuing) {
      efficiency = owning ? beginEfficiency(session) : undefined;
      if (efficiency) beginWorkers(session);
      else clearWorkers(session);
    }
    if (efficiency?.auto && event?.systemPromptOptions && event.systemPromptOptions.forceSystemPrompt === undefined) {
      const opts = event.systemPromptOptions;
      opts.sections = { ...opts.sections, "pi-daddy-reads": READ_GUIDANCE };
    }
    if (continuing) {
      typed = undefined;
      return;
    }
    toolRanForRequest = false;
    lastReply = "";
    sentOnForRequest = false;
    lastPrompt = typeof (event as any).prompt === "string" ? (event as any).prompt : "";
    const asked = lastPrompt ? (typed ?? lastPrompt) : "";
    // The verify review (decision 2026-12-11) of the owning parent's request, when it can call `delegate`, the tool
    // the review hold asks for: on any delivered change when the user's own words ask for a review, on a change of
    // REVIEW_MIN_FILES files or REVIEW_MIN_LINES lines in Ambitious or with `verify` switched on, otherwise none.
    const wish = reviewWish(asked);
    const sized = wish !== "refused" && (selected?.mode === "ambitious" || featureOn("verify"));
    // None at all when Director leads: it decides itself when work is checked, and who does it.
    const rule: VerifyRule = directorHere(pi, session) ? "off" : wish === "asked" ? "any" : sized ? "size" : "off";
    if (rule !== "off") offerDelegateForReview(pi, session);
    const active = (pi as any).getActiveTools;
    const callable = typeof active !== "function" || active().includes("delegate");
    const verify: VerifyRule = state && !state.inherited && callable ? rule : "off";
    if (ctx?.cwd) beginReviewedRequest(session, ctx.cwd, "unread", verify, lastPrompt);
    // What this request runs, for the review; only the owning parent keeps a record (decision 2026-12-04).
    beginReviewEvidence(session);
    requestStart = owning
      ? { index: ctx?.sessionManager?.getBranch?.()?.length ?? 0, at: Date.now(), research: new Map() }
      : undefined;
    // Only a new prompt starts a request; Pi's settle continuations never re-emit before_agent_start.
    budget.begin(lastPrompt, lastPrompt ? typed : undefined);
    // The request's `Done when:` lines, when the user wrote some (request-contract.ts).
    beginContract(pi, session, lastPrompt);
    typed = undefined;
  });

  // The owning parent's review budget (extensions/review-budget.ts). Inherited child sessions are untouched. The model
  // may restate the size.
  // Project after ordinary context filters, leaving interleaved system updates in place.
  pi.on("context_with_system", (event, ctx) => {
    if (!efficiency || !Array.isArray(event?.messages)) return;
    const messages = efficiency.project(event.messages, ctx?.model?.contextWindow ?? 0);
    if (messages) return { messages };
  });
  pi.on("message_end", (event, ctx) => {
    if (event?.message?.role === "assistant" && event.message.usage)
      efficiency?.usage(event.message.usage, ctx?.model?.contextWindow ?? 0);
    const message = (event as { message?: { role?: string; content?: unknown } }).message;
    if (message?.role !== "assistant" || !Array.isArray(message.content)) return;
    const text = message.content
      .filter((part: any) => part?.type === "text" && typeof part.text === "string")
      .map((part: any) => part.text)
      .join("\n");
    budget.noteText(text);
    if (text.trim()) lastReply = text;
  });
  // Ahead of the review limits below, which depend on whether the start of the request could be read. A tool that was
  // switched off costs no review round either.
  pi.on("tool_call", async (event) => {
    if (session.reloadLifecycle?.toolsOff?.has(event.toolName))
      return {
        block: true,
        reason: `${event.toolName} was switched off by the user for this session. Go on without it.`,
      };
    if (!onlyReads(event.toolName)) await readRequestStart(session);
  });
  pi.on("tool_call", (event, ctx) => {
    const call = event as { toolName: string; input?: unknown; toolCallId?: string };
    toolRanForRequest = true;
    const state = current(session);
    if (!state || state.inherited || delegationUnits(call.toolName, call.input) === undefined) return;
    // The limits are for the reviews that the model starts, not for the jobs of a Director that leads.
    const id = call.toolName === "delegate" && (call.input as { operation_id?: unknown } | undefined)?.operation_id;
    if (directorOperation(id) && directorHere(pi, session)) return;
    const cwd = (ctx as { cwd?: string } | undefined)?.cwd;
    let scopeRefused = false;
    const ask = call.input as { role?: unknown; files?: unknown } | undefined;
    if (
      call.toolName === "quick_review" &&
      ask?.role === "review" &&
      call.toolCallId &&
      cwd &&
      Array.isArray(ask.files) &&
      ask.files.length
    ) {
      try {
        pi.events?.emit?.("principal:check-review-scope-v1", {
          version: 1,
          ctx,
          files: ask.files,
          toolCallId: call.toolCallId,
          refuse: () => {
            scopeRefused = true;
          },
        });
      } catch {
        /* Existing permission checks still run. */
      }
    }
    const refusal = scopeRefused
      ? {
          block: true as const,
          reason:
            "Review did not run. Name only local text files, each once and none through a link, and check the recorded scope first. No review round was spent.",
        }
      : budget.toolCall(call.toolName, call.input, cwd, call.toolCallId);
    if (
      refusal?.block &&
      call.toolCallId &&
      cwd &&
      (call.toolName === "delegate" || call.toolName === "quick_review")
    ) {
      try {
        pi.events?.emit?.("pi-daddy:review-refused-v1", {
          version: 1,
          cwd,
          sessionId: ctx.sessionManager.getSessionId(),
          toolCallId: call.toolCallId,
          toolName: call.toolName,
        });
      } catch {
        /* A missing observer cannot waive a refusal. */
      }
    }
    return refusal;
  });
  // A sign-off review call that ended before a review child was launched gives its claim back (2026-12-03).
  pi.on("tool_execution_end", (event) => {
    if (event.toolName === "scout_research" && requestStart)
      requestStart.research.set(event.toolCallId, scoutCounters(event.result));
    budget.toolEnded(event.toolCallId, event.result, event.isError === true);
    noteToolEnd(session, event.toolCallId, event.result, event.isError === true);
  });
  // The owning parent's shell runs and file edits, recorded for both reviews (review-evidence.ts, 2026-12-04).
  pi.on("tool_execution_start", (event) => {
    efficiency?.started(event.toolCallId, event.toolName);
    noteToolStart(session, event.toolCallId, event.toolName, event.args);
  });

  // Skill Harness failure gate (tracked by skill + scenario; bounded automatic retries, then an explicit unresolved
  // operator decision). The automatic cold diff review that followed it was removed on 2026-12-11.
  const assessBeforeSettle = async (event: any, ctx: ExtensionContext) => {
    const harnessDecision = skillHarnessGate.onBeforeSettle();
    if (harnessDecision.action === "hold") {
      return {
        entries: [
          ...(Array.isArray(event?.entries) ? event.entries : []),
          {
            type: "custom_message",
            customType: harnessDecision.customType,
            content: harnessDecision.content,
            display: false,
          },
        ],
        continue: true,
      };
    }
    if (harnessDecision.action === "unresolved-decision") {
      const list = harnessDecision.remaining.map((f) => `${f.skill}:${f.scenarioId}`).join(", ");
      if (ctx.hasUI) {
        ctx.ui?.notify?.(
          `Skill Harness: unresolved failing evaluation(s) after ${harnessDecision.maxRetries} retries (${list}) — operator decision required.`,
          "warning",
        );
      }
      pi.events?.emit?.("pi-daddy:ecosystem-activity:v1", {
        producer: "skill-harness",
        kind: "eval-unresolved-decision",
        remaining: harnessDecision.remaining,
        detail: `Skill Harness · unresolved failure after ${harnessDecision.maxRetries} retries (${list}) — operator decision required`,
      });
      const entries = [
        ...(Array.isArray(event?.entries) ? event.entries : []),
        {
          type: "custom_message",
          customType: harnessDecision.customType,
          content: harnessDecision.content,
          display: true,
        },
      ];
      return (
        settleReviewedRequest(
          session,
          { ...event, entries, continue: false },
          `Skill Harness evaluations remain unresolved (${list})`,
        ) ?? { entries, continue: false }
      );
    }
    return undefined;
  };

  // The owning parent stated the size and what it will do, then stopped before running anything: send it on once.
  const sendOnUnstartedPlan = (event: any) => {
    if (sentOnForRequest || toolRanForRequest || !lastPrompt || current(session)?.inherited) return;
    if (!announcedPlanOnly(lastReply)) return;
    sentOnForRequest = true;
    return {
      entries: [
        ...(Array.isArray(event?.entries) ? event.entries : []),
        {
          type: "custom_message",
          customType: PLAN_NOT_STARTED_MESSAGE,
          content: PLAN_NOT_STARTED_CONTENT,
          display: false,
        },
      ],
      continue: true,
    };
  };

  pi.on("agent_before_settle", async (event, ctx) => {
    const decision =
      sendOnUnstartedPlan(event) ?? (await assessBeforeSettle(event, ctx)) ?? (await settleTaskReview(session, event));
    const entry = decision?.entries?.at(-1);
    // A verify review that reported blockers is a signal for session harvesting (web-dashboard.ts).
    const details = entry?.type === "custom_message" ? (entry.details as { reason?: unknown } | undefined) : undefined;
    if (entry?.customType === FINAL_REVIEW_REQUIRED_MESSAGE && details?.reason === SIGNOFF_REASONS.blockers)
      pi.events?.emit?.("pi-daddy:review-blocker:v1", {});
    // Pi plain print emits only the last assistant message. Its CLI preserves a nonzero application exit status.
    if (
      ctx?.mode === "print" &&
      entry?.type === "custom_message" &&
      entry.customType === FINAL_REVIEW_BLOCKED_MESSAGE
    ) {
      process.stderr.write(String(entry.content) + "\n");
      if (!Number(process.exitCode)) process.exitCode = 1;
    }
    // Reviewed and unconfirmed is no failure: said where print mode shows it, with the exit status left alone.
    if (
      ctx?.mode === "print" &&
      entry?.type === "custom_message" &&
      entry.customType === FINAL_REVIEW_UNCONFIRMED_MESSAGE
    )
      process.stderr.write(String(entry.content) + "\n");
    return decision;
  });

  // All before_agent_start hooks, including Bookie's task selection, have completed here.
  pi.on("agent_start", (_event, ctx) => {
    if (!requestStart || requestStart.usage !== undefined) return;
    requestStart.usage = null;
    try {
      if (ctx?.mode === "tui" && ctx.hasUI && ctx.isProjectTrusted?.())
        requestStart.usage = session.taskDispatch?.captureUsage?.() ?? null;
    } catch {
      /* A missing observer cannot change the task or permissions. */
    }
  });

  pi.on("agent_settled", (event, ctx) => {
    // A run Daddy stopped for a silent model call is not the end of the request: a continuation follows.
    if (event?.aborted && silenceContinuation(session)) return;
    let observation: Promise<void> | undefined;
    // Recorded once the request is over, whichever extension's settle hook spoke last (decision 2026-12-05).
    if (requestStart) {
      const entries = ctx?.sessionManager?.getBranch?.()?.slice(requestStart.index) ?? [];
      const health = requestHealth(
        entries,
        Date.now() - requestStart.at,
        signoffReviewsRun(session),
        contractSummary(session),
        snapshotFailedInRepository(session),
        requestStart.research,
      );
      if (efficiency) health.contextStats = { ...efficiency.stats };
      const workers = currentWorkers(session);
      if (workers) health.workers = workers;
      if (requestStart.usage && ctx?.mode === "tui" && ctx.hasUI && ctx.isProjectTrusted?.()) {
        observation = requestStart
          .usage({ ...health, ...(event?.aborted ? { aborted: true as const } : {}) })
          .catch(() => {
            console.warn("pi-daddy: the selected task could not confirm request usage.");
          });
      }
      recordRequestHealth(pi, health, {
        print: ctx?.mode === "print",
        aborted: Boolean(event?.aborted),
        quiet: directorHere(pi, session),
      });
      clearWorkers(session);
    }
    efficiency = undefined;
    clearEfficiency(session);
    requestStart = undefined;
    forgetContract(session);
    forgetReviewedRequest(session);
    forgetRequestSnapshot(session);
    forgetReviewEvidence(session);
    finishWorkModeRequest(session);
    return observation;
  });
  pi.on("session_tree", (_event, ctx) => {
    if (requestStart) requestStart.usage = null;
    efficiency = undefined;
    clearEfficiency(session);
    clearWorkers(session);
    return initializeWorkMode(pi, session, ctx, "tree");
  });
  registerWorkModeCommand(pi, session);
  return (ctx: ModeContext, reason: string, environment: NodeJS.ProcessEnv) => {
    initializeWorkMode(pi, session, ctx, reason, environment);
    const state = current(session);
    if (state) syncModeFanout(session, state.selection);
  };
}
