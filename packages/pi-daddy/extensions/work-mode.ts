import {
  beginReviewedRequest,
  forgetReviewedRequest,
  noteReviewRequest,
  recordColdReviewBlocker,
  settleReviewedRequest,
  signoffReviewsRun,
} from "./final-review.ts";
import { silenceContinuation } from "./model-silence.ts";
import { recordRequestHealth, requestHealth } from "./request-health.ts";
import { qualityGate } from "./quality.ts";
import {
  beginContract,
  contractAsked,
  contractReviewText,
  contractSummary,
  forgetContract,
  noteContractText,
} from "./request-contract.ts";
/** Session-owned optional guidance. Selection is operator input, never a model tool or memory inference. */
import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "./session.ts";
import { createReviewBudget } from "./review-budget.ts";
import { runColdDiffReview } from "./cold-review.ts";
import {
  announcedPlanOnly,
  delegationUnits,
  ENV_WORK_MODE,
  parseWorkMode,
  REVIEW_MIN_FILES,
  REVIEW_MIN_LINES,
  injectWorkModeGuidance,
  standardWorkMode,
  workModeGuidance,
  type WorkModeSelection,
  type WorkModeSnapshot,
} from "../src/kernel/work-mode.ts";
import { AMBITIOUS_FANOUT_BUDGET, STANDARD_FANOUT_BUDGET } from "../src/kernel/fanout.ts";
import { ENV_FANOUT } from "../src/kernel/env-names.ts";
import {
  loadEcosystemConfig,
  resolveEcosystemModelCandidates,
  selectRegistryModel,
} from "../src/kernel/ecosystem-config.ts";
import { registerWorkModeCommand } from "./work-mode-command.ts";
import { collectReviewDiff, formatReviewScopeBanner, resolveReviewScope, type ReviewScope } from "./review-scope.ts";
import { createSkillHarnessGate } from "./skill-harness-gate.ts";
import {
  beginReviewEvidence,
  forgetReviewEvidence,
  noteReviewFinding,
  noteToolEnd,
  noteToolStart,
  reviewEvidence,
  reviewHistory,
} from "./review-evidence.ts";
import {
  beginRequestSnapshot,
  forgetRequestSnapshot,
  requestSnapshot,
  snapshotFailedInRepository,
} from "./request-snapshot.ts";
import {
  COLD_REVIEW_BLOCKERS_MESSAGE,
  COLD_REVIEW_NOTES_MESSAGE,
  FINAL_REVIEW_BLOCKED_MESSAGE,
  FINAL_REVIEW_UNCONFIRMED_MESSAGE,
  coldReviewBlockerContent,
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

/** Sync session-wide active descendant fanout across Standard (8) and Ambitious (24) unless PI_DADDY_FANOUT is explicitly pinned. */
export function syncModeFanout(session: GrantsSession, selection: WorkModeSelection | undefined): void {
  if (session.depth !== 0 || session.ownExecutionId) return;
  if (session.fanoutFromEnvironment || process.env[ENV_FANOUT] !== undefined) return;
  const target = selection?.mode === "ambitious" ? AMBITIOUS_FANOUT_BUDGET : STANDARD_FANOUT_BUDGET;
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
    throw new Error("Choose Standard or Ambitious, valid emphases, and a session or next-request scope");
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
  let savedThinking: string | undefined;
  let savedTools: string[] | undefined;
  let lastPrompt = "";
  let lastCtx: ExtensionContext | undefined;
  let coldReviewRanForTurn = false;
  let escalatedForTurn = false;
  let typed: string | undefined;
  // A request whose only reply states the size and a plan, with no tool run, is sent on once (decision 2026-12-04).
  let toolRanForRequest = false;
  let lastReply = "";
  let sentOnForRequest = false;
  // A passing cold review's notes and request conflict, shown when the request settles (decision 2026-12-04).
  let pendingRemarks: string | undefined;
  // Where and when the owning parent's request began, for its health line (request-health.ts, 2026-12-05).
  let requestStart: { index: number; at: number } | undefined;
  // Per-request review budget (either mode) and Ambitious child bound, by the size the model or prompt stated.
  const budget = createReviewBudget(session);
  const skillHarnessGate = createSkillHarnessGate();

  pi.events?.on?.("skill-harness:eval-result:v1", (payload: unknown) => {
    skillHarnessGate.recordResult(payload);
  });

  const noteColdReview = (scope: ReviewScope) => {
    if (scope.roots.length === 1) noteReviewRequest(session, "review", scope.roots[0]);
  };
  const runRescueEscalation = async (reason: string) => {
    if (escalatedForTurn || !lastCtx) return;
    const { model, label: strongSpec } = selectRegistryModel(
      lastCtx.modelRegistry,
      resolveEcosystemModelCandidates("strong"),
      lastCtx.model,
    );
    if (!model) {
      if (lastCtx.hasUI)
        lastCtx.ui.notify("Select a connected model with /model and request escalation again.", "warning");
      return;
    }
    escalatedForTurn = true;
    const verdict = await runColdDiffReview(
      lastCtx,
      `${lastPrompt}\n\n[Escalation trigger: ${reason}. Identify the exact root cause and concrete fix.]`,
      model,
      (lastCtx as any)?.signal,
      pi,
      noteColdReview,
      undefined,
      requestSnapshot(session, lastCtx.cwd),
      "escalation-review",
      {
        evidence: reviewEvidence(session),
        history: reviewHistory(session),
        contract: contractReviewText(session, false),
      },
    );
    const send = (pi as any).sendUserMessage;
    if (!verdict.pass && verdict.feedback && typeof send === "function") {
      recordColdReviewBlocker(session);
      pi.events?.emit?.("pi-daddy:review-blocker:v1", { feedback: verdict.feedback.slice(0, 400) });
      send(
        `[Strong-model escalation (${strongSpec}) — ${reason}]:\n\n${verdict.feedback}\n\nApply this fix directly and re-verify.`,
        { deliverAs: "steer", expandPromptTemplates: false },
      );
    }
  };

  pi.events?.on?.("principal:thrash-detected:v1", (payload: any) => {
    const cfg = loadEcosystemConfig();
    if (process.env.PI_ECO_AUTO_ESCALATE === "0" || cfg.escalation?.auto === false) return;
    const detail = `repeated failing check (${payload?.command ?? "test"}): ${payload?.signature ?? "thrash"}`;
    void runRescueEscalation(detail).catch(() => {});
  });
  pi.events?.on?.("pi-daddy:escalate-request:v1", (payload: any) => {
    void runRescueEscalation(String(payload?.reason ?? "operator panel")).catch(() => {});
  });

  const restoreThinking = () => {
    if (savedThinking !== undefined && typeof (pi as any).setThinkingLevel === "function") {
      try {
        (pi as any).setThinkingLevel(savedThinking);
      } catch {
        /* best-effort */
      }
    }
    savedThinking = undefined;
  };

  const restoreTools = () => {
    if (savedTools !== undefined && typeof (pi as any).setActiveTools === "function") {
      try {
        (pi as any).setActiveTools(savedTools);
      } catch {
        /* best-effort */
      }
    }
    savedTools = undefined;
  };

  const resetLifecycle = () => {
    forgetReviewedRequest(session);
    forgetRequestSnapshot(session);
    restoreThinking();
    restoreTools();
    lastPrompt = "";
    coldReviewRanForTurn = false;
    escalatedForTurn = false;
    toolRanForRequest = false;
    lastReply = "";
    sentOnForRequest = false;
    pendingRemarks = undefined;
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
    lastCtx = ctx;
    // The run Daddy starts after stopping a silent model call continues the request it stopped (model-silence.ts,
    // decision 2026-12-10): the delivery, the sign-off it owes, the budget and the health line carry across. Only
    // what each run needs again, its guidance, is given again.
    const continuing = silenceContinuation(session) === "resuming";
    coldReviewRanForTurn = false;
    escalatedForTurn = false;
    skillHarnessGate.resetTurn();
    const selected = beginWorkModeRequest(session, !continuing);
    const state = current(session);
    if (!continuing) {
      toolRanForRequest = false;
      lastReply = "";
      sentOnForRequest = false;
      lastPrompt = typeof (event as any).prompt === "string" ? (event as any).prompt : "";
      // A Standard request of the owning parent that can call `delegate`, the tool a sign-off hold asks for: its
      // sign-off follows the delivered change (signoffFollowsDelivery in final-review.ts).
      const active = (pi as any).getActiveTools;
      const callable = typeof active !== "function" || active().includes("delegate");
      const standard = Boolean(state && !state.inherited && selected?.mode === "standard" && callable);
      if (ctx?.cwd)
        beginReviewedRequest(session, ctx.cwd, beginRequestSnapshot(session, ctx.cwd), standard, lastPrompt);
      // What this request runs, for both reviews; only the owning parent keeps a record (decision 2026-12-04).
      beginReviewEvidence(session);
      pendingRemarks = undefined;
      const owning = session.depth === 0 && !session.ownExecutionId;
      requestStart = owning ? { index: ctx?.sessionManager?.getBranch?.()?.length ?? 0, at: Date.now() } : undefined;
      // Only a new prompt starts a request; Pi's settle continuations never re-emit before_agent_start.
      budget.begin(lastPrompt, lastPrompt ? typed : undefined);
      // The request's `Done when:` lines: the user's, or in Ambitious the worker's (request-contract.ts, 2026-12-05).
      beginContract(pi, session, lastPrompt, !state?.inherited && selected?.mode === "ambitious");
    }
    typed = undefined;
    if (state?.inherited) return;
    const guidance = workModeGuidance(selected, "parent", { contract: contractAsked() });
    if (!guidance) return;
    if (continuing) return injectWorkModeGuidance(event.systemPromptOptions, guidance);

    // Mechanical lever 1: for explicit `speed` (without depth/altitude), lower thinking to "low".
    // Never force-bump parent thinking upward; spend deeper reasoning on the 1-shot cold review.
    const getThinking = (pi as any).getThinkingLevel;
    const setThinking = (pi as any).setThinkingLevel;
    if (selected?.mode === "ambitious" && typeof getThinking === "function" && typeof setThinking === "function") {
      const cur = getThinking();
      const hasDepthOrAlt = selected.emphases.includes("depth") || selected.emphases.includes("altitude");
      const hasSpeedOnly = selected.emphases.includes("speed") && !hasDepthOrAlt;
      if (hasSpeedOnly && ["medium", "high", "xhigh", "max"].includes(cur)) {
        savedThinking = cur;
        try {
          setThinking("low");
        } catch {
          savedThinking = undefined;
        }
      }
    }

    // Mechanical lever 1b: auto-activate Phase-2 tools for balanced Ambitious or matching emphases.
    const getTools = (pi as any).getActiveTools;
    const setTools = (pi as any).setActiveTools;
    if (selected?.mode === "ambitious" && typeof getTools === "function" && typeof setTools === "function") {
      const balanced = selected.emphases.length === 0;
      const extras: string[] = [];
      if ((balanced || selected.emphases.includes("range")) && session.mayDelegate) {
        extras.push("delegate_tournament");
      }
      if (balanced || selected.emphases.includes("altitude") || selected.emphases.includes("depth")) {
        extras.push("quick_review");
      }
      if (extras.length > 0) {
        const currentTools: string[] = getTools();
        const missing = extras.filter((t) => !currentTools.includes(t));
        if (missing.length > 0) {
          savedTools = [...currentTools];
          try {
            setTools([...currentTools, ...missing]);
          } catch {
            savedTools = undefined;
          }
        }
      }
    }

    injectWorkModeGuidance(event.systemPromptOptions, guidance);
  });

  // Mechanical lever 1c: the owning parent's review budget and, in Ambitious, delegation by stated size
  // (extensions/review-budget.ts). Inherited child sessions are untouched. The model may restate the size.
  const ambitiousParent = () => !current(session)?.inherited && capturedWorkMode(session)?.mode === "ambitious";
  pi.on("message_end", (event) => {
    const message = (event as { message?: { role?: string; content?: unknown } }).message;
    if (message?.role !== "assistant" || !Array.isArray(message.content)) return;
    const text = message.content
      .filter((part: any) => part?.type === "text" && typeof part.text === "string")
      .map((part: any) => part.text)
      .join("\n");
    budget.noteText(text);
    noteContractText(session, text);
    if (text.trim()) lastReply = text;
  });
  pi.on("tool_call", (event, ctx) => {
    const call = event as { toolName: string; input?: unknown; toolCallId?: string };
    toolRanForRequest = true;
    const state = current(session);
    if (!state || state.inherited || delegationUnits(call.toolName, call.input) === undefined) return;
    const cwd = (ctx as { cwd?: string } | undefined)?.cwd;
    return budget.toolCall(call.toolName, call.input, cwd, ambitiousParent(), call.toolCallId);
  });
  // A sign-off review call that ended before a review child was launched gives its claim back (2026-12-03).
  pi.on("tool_execution_end", (event) => {
    budget.toolEnded(event.toolCallId, event.result, event.isError === true);
    noteToolEnd(session, event.toolCallId, event.result, event.isError === true);
  });
  // The owning parent's shell runs and file edits, recorded for both reviews (review-evidence.ts, 2026-12-04).
  pi.on("tool_execution_start", (event) => noteToolStart(session, event.toolCallId, event.toolName, event.args));

  // Mechanical lever 2: Skill Harness failure gate (tracked by skill + scenario; bounded
  // automatic retries, then explicit unresolved operator decision) + automatic scoped cold diff review.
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
    // The review rounds this request allows already ran (Standard below large has none), or a sign-off passed: the
    // remaining gate is the sign-off.
    if (coldReviewRanForTurn || !lastPrompt || !budget.coldReviewMayRun()) return;
    const active = capturedWorkMode(session);
    const ambitiousBalanced = active?.mode === "ambitious" && active.emphases.length === 0;
    const explicitDepth = active?.mode === "ambitious" && active.emphases.includes("depth");
    const wantsAmbitiousDepth = ambitiousBalanced || explicitDepth;
    if (!wantsAmbitiousDepth && process.env.PI_DADDY_AUTO_REVIEW === "0") return;
    const { model } = selectRegistryModel(ctx.modelRegistry, resolveEcosystemModelCandidates("strong"), ctx.model);
    if (!wantsAmbitiousDepth) {
      const strong = model as typeof ctx.model;
      if (!strong || (strong.provider === ctx.model?.provider && strong.id === ctx.model?.id)) return;
    }
    // Standard and balanced Ambitious skip the automatic review for a small diff (one file, under 60 lines).
    // Only an explicit Deeper proof emphasis reviews every diff.
    const since = requestSnapshot(session, ctx.cwd);
    if (!explicitDepth) {
      const scope = resolveReviewScope(ctx.cwd, lastPrompt);
      const preview = await collectReviewDiff(ctx.cwd, scope, since);
      const fileCount = (preview.match(/^\+\+\+ b\//gm) ?? []).length;
      const lineCount = preview.split("\n").length;
      if (fileCount < REVIEW_MIN_FILES && lineCount < REVIEW_MIN_LINES) return;
    }
    coldReviewRanForTurn = true;
    const verdict = await runColdDiffReview(
      ctx,
      lastPrompt,
      model,
      (ctx as any)?.signal,
      pi,
      noteColdReview,
      undefined,
      since,
      "cold-review",
      {
        evidence: reviewEvidence(session),
        history: reviewHistory(session),
        contract: contractReviewText(session, false),
      },
    );
    // Only a review that gave a verdict spends a round; one that could not finish is recorded instead.
    if (verdict.reviewed) {
      budget.countColdReview();
      const said = verdict.pass ? ["VERDICT: PASS", verdict.remarks ?? ""].join("\n") : (verdict.feedback ?? "");
      noteReviewFinding(session, "automatic review", verdict.pass ? "PASS" : "FAIL", said);
    }
    if (verdict.pass && verdict.remarks) pendingRemarks = verdict.remarks;
    if (verdict.pass || !verdict.feedback) return;
    recordColdReviewBlocker(session);
    const content = coldReviewBlockerContent(verdict.scope.label, verdict.feedback);
    return {
      entries: [
        ...(Array.isArray(event?.entries) ? event.entries : []),
        { type: "custom_message", customType: COLD_REVIEW_BLOCKERS_MESSAGE, content, display: false },
      ],
      continue: true,
    };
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
    let decision =
      sendOnUnstartedPlan(event) ??
      (await qualityGate(pi, session, event)) ??
      (await assessBeforeSettle(event, ctx)) ??
      settleReviewedRequest(session, event);
    // A passing cold review's notes reach the user when the request settles, not while it continues (also when an
    // earlier extension's settle hook continued it).
    if (pendingRemarks && !(decision?.continue ?? event?.continue)) {
      const notes = {
        type: "custom_message",
        customType: COLD_REVIEW_NOTES_MESSAGE,
        content: `Automatic review passed.\n${pendingRemarks}`,
        display: true,
      };
      const base = decision?.entries ?? (Array.isArray(event?.entries) ? event.entries : []);
      const last = base.at(-1) as { type?: string; customType?: string } | undefined;
      // The verdict message stays last, where print mode and the benchmark look for it.
      const verdictLast =
        last?.type === "custom_message" &&
        (last.customType === FINAL_REVIEW_BLOCKED_MESSAGE || last.customType === FINAL_REVIEW_UNCONFIRMED_MESSAGE);
      const entries = verdictLast ? [...base.slice(0, -1), notes, base.at(-1)] : [...base, notes];
      decision = { ...(decision ?? {}), entries } as typeof decision;
      pendingRemarks = undefined;
    }
    const entry = decision?.entries?.at(-1);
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

  pi.on("agent_settled", (event, ctx) => {
    // A run Daddy stopped for a silent model call is not the end of the request: a continuation follows.
    if (event?.aborted && silenceContinuation(session)) return;
    // Recorded once the request is over, whichever extension's settle hook spoke last (decision 2026-12-05).
    if (requestStart) {
      const entries = ctx?.sessionManager?.getBranch?.()?.slice(requestStart.index) ?? [];
      const health = requestHealth(
        entries,
        Date.now() - requestStart.at,
        signoffReviewsRun(session),
        contractSummary(session),
        snapshotFailedInRepository(session),
      );
      recordRequestHealth(pi, health, { print: ctx?.mode === "print", aborted: Boolean(event?.aborted) });
    }
    requestStart = undefined;
    forgetContract(session);
    forgetReviewedRequest(session);
    forgetRequestSnapshot(session);
    forgetReviewEvidence(session);
    pendingRemarks = undefined;
    restoreThinking();
    restoreTools();
    finishWorkModeRequest(session);
  });
  pi.on("session_tree", (_event, ctx) => initializeWorkMode(pi, session, ctx, "tree"));
  registerWorkModeCommand(pi, session);
  return (ctx: ModeContext, reason: string, environment: NodeJS.ProcessEnv) => {
    initializeWorkMode(pi, session, ctx, reason, environment);
    const state = current(session);
    if (state) syncModeFanout(session, state.selection);
  };
}
