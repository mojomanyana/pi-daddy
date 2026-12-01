import {
  beginReviewedRequest,
  finalReviewHold,
  forgetReviewedRequest,
  noteReviewRequest,
  recordColdReviewBlocker,
  settleReviewedRequest,
} from "./final-review.ts";
/** Session-owned optional guidance. Selection is operator input, never a model tool or memory inference. */
import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "./session.ts";
import {
  ambitiousEffortRefusal,
  delegationUnits,
  ENV_WORK_MODE,
  MAX_REVIEW_ROUNDS,
  parseWorkMode,
  reviewRoundRefusal,
  startsReviewRound,
  statedTaskSize,
  type TaskSize,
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
import { usageMeter } from "./model-usage.ts";
import {
  beginRequestSnapshot,
  forgetRequestSnapshot,
  preexistingWorkNotice,
  requestSnapshot,
  type RequestSnapshot,
} from "./request-snapshot.ts";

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

async function runColdDiffReview(
  ctx: ExtensionContext,
  originalPrompt: string,
  model: unknown,
  signal?: AbortSignal,
  pi?: ExtensionAPI,
  onAttempt?: (scope: ReviewScope) => void,
  explicitRoots?: readonly string[],
  since?: RequestSnapshot,
  purpose: "cold-review" | "escalation-review" = "cold-review",
): Promise<{ pass: boolean; feedback?: string; scope: ReviewScope }> {
  const scope = resolveReviewScope(ctx.cwd, originalPrompt, explicitRoots);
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
    if (!model || typeof found?.streamSimple !== "function") throw Error("Review model unavailable");
    // Recorded in the session file, the one place a call made outside any tool can be seen (decision 2026-12-01).
    const registry = usageMeter(pi).registry(found, purpose);
    const clippedDiff = trimmed.length > 24_000 ? `${trimmed.slice(0, 24_000)}\n...[truncated]` : trimmed;
    const reviewPrompt = [
      "You are an independent, cold senior engineer reviewing ONLY this git diff against",
      "the user's original requirements. Check EVERY explicit requirement: correctness,",
      "concurrency/race conditions, boundary/edge cases, memory/resource cleanup, and API",
      "compatibility. If EVERY requirement is solidly satisfied, reply EXACTLY:",
      "VERDICT: PASS",
      "Otherwise reply: VERDICT: FAIL followed by a concise bullet list of ONLY concrete,",
      "verified [BLOCKER] defects (file, exact flaw, minimal fix). No style nitpicks.",
      "",
      "=== ORIGINAL REQUEST ===",
      originalPrompt.slice(0, 4000),
      "",
      since ? "=== CHANGES MADE SINCE THIS REQUEST BEGAN ===" : "=== GIT DIFF & NEW FILES ===",
      clippedDiff,
      ...(since ? ["", preexistingWorkNotice(since)] : []),
    ].join("\n");
    const timeoutSignal = AbortSignal.timeout(15_000);
    const effectiveSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const stream = registry.streamSimple(
      model,
      {
        messages: [{ role: "user", content: [{ type: "text", text: reviewPrompt }], timestamp: Date.now() }],
      },
      { signal: effectiveSignal, reasoning: "low" },
    );
    const message = await stream.result();
    const text = (message?.content ?? [])
      .filter((c: any) => c?.type === "text" && typeof c.text === "string")
      .map((c: any) => c.text)
      .join("\n")
      .trim();
    if (!text || message?.stopReason === "error" || message?.stopReason === "aborted")
      throw Error("Review model unavailable");
    if (text === "VERDICT: PASS") {
      pi?.events?.emit?.("pi-daddy:ecosystem-activity:v1", {
        producer: "principal",
        kind: "review-completed",
        detail: `Principal · review passed (${scope.label})`,
      });
      return { pass: true, scope };
    }
    pi?.events?.emit?.("pi-daddy:ecosystem-activity:v1", {
      producer: "principal",
      kind: "review-failed",
      detail: `Principal · review found blocker(s) (${scope.label})`,
    });
    return { pass: false, feedback: text.slice(0, 2500), scope };
  } catch {
    if (!signal?.aborted && ctx.hasUI)
      ctx.ui?.notify?.(
        "Independent review could not finish. Choose a connected STRONG model in /dashboard settings, then use Escalate to retry.",
        "warning",
      );
    return { pass: false, scope };
  }
}

export function registerWorkMode(pi: ExtensionAPI, session: GrantsSession) {
  let savedThinking: string | undefined;
  let savedTools: string[] | undefined;
  let lastPrompt = "";
  let lastCtx: ExtensionContext | undefined;
  let coldReviewRanForTurn = false;
  let escalatedForTurn = false;
  // Per-request effort bound in Ambitious: the size the model (or the prompt) last stated and the child units started.
  let statedSize: TaskSize | undefined;
  let delegatedUnits = 0;
  // Review rounds in this root request, either mode; the automatic cold review counts as one.
  let reviewRounds = 0;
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
    statedSize = undefined;
    delegatedUnits = 0;
    reviewRounds = 0;
    skillHarnessGate.resetSession();
  };

  for (const ev of ["session_start", "session_switch", "session_fork", "session_shutdown"]) {
    (pi as any).on(ev, resetLifecycle);
  }

  pi.on("before_agent_start", (event, ctx) => {
    if (ctx?.cwd) beginReviewedRequest(session, ctx.cwd, beginRequestSnapshot(session, ctx.cwd));
    lastCtx = ctx;
    coldReviewRanForTurn = false;
    escalatedForTurn = false;
    skillHarnessGate.resetTurn();
    lastPrompt = typeof (event as any).prompt === "string" ? (event as any).prompt : "";
    statedSize = statedTaskSize(lastPrompt);
    delegatedUnits = 0;
    reviewRounds = 0;
    const selected = beginWorkModeRequest(session, true);
    if (current(session)?.inherited) return;
    const guidance = workModeGuidance(selected, "parent");
    if (!guidance) return;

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

    // Inject into structured XML section (preserves Pi 1.6 prompt-diff prefix caching).
    const opts = event.systemPromptOptions as any;
    if (opts.forceSystemPrompt !== undefined) {
      opts.forceSystemPrompt += `\n\n<pi-daddy-work-mode>\n${guidance}\n</pi-daddy-work-mode>`;
    } else {
      opts.sections = { ...(opts.sections ?? {}), "pi-daddy-work-mode": guidance };
    }
  });

  // Mechanical lever 1c: Ambitious delegation follows the stated task size. Only the owning parent is bounded;
  // Standard and inherited child sessions are untouched. The model may restate the size to raise or lower it.
  const ambitiousParent = () => !current(session)?.inherited && capturedWorkMode(session)?.mode === "ambitious";
  pi.on("message_end", (event) => {
    const message = (event as { message?: { role?: string; content?: unknown } }).message;
    if (message?.role !== "assistant" || !Array.isArray(message.content)) return;
    const text = message.content
      .filter((part: any) => part?.type === "text" && typeof part.text === "string")
      .map((part: any) => part.text)
      .join("\n");
    statedSize = statedTaskSize(text) ?? statedSize;
  });
  pi.on("tool_call", (event, ctx) => {
    const call = event as { toolName: string; input?: unknown };
    const state = current(session);
    if (!state || state.inherited || delegationUnits(call.toolName, call.input) === undefined) return;
    // A pending final sign-off asks for exactly this call; refusing it would hold the request until it is BLOCKED.
    // It is neither bounded nor counted, matching the predicate run-delegation.ts uses to attach the assignment.
    // Its own bound is the sign-off review count in final-review.ts.
    const input = (call.input ?? {}) as { agent?: unknown; workspace?: unknown };
    const cwd = (ctx as { cwd?: string } | undefined)?.cwd;
    const hold = call.toolName === "delegate" && input.agent === "review" && !input.workspace && cwd;
    if (hold && finalReviewHold(session, cwd) === "open") return;
    if (hold && finalReviewHold(session, cwd) === "spent")
      return {
        block: true,
        reason:
          "delegate did not run: every final sign-off review this request allows has run. Do not change the delivery " +
          "further; report the remaining blockers to the user. The delivery settles as unverified.",
      };
    const review = startsReviewRound(call.toolName, call.input);
    if (review && reviewRounds >= MAX_REVIEW_ROUNDS)
      return { block: true, reason: reviewRoundRefusal(call.toolName, reviewRounds) };
    if (ambitiousParent()) {
      const reason = ambitiousEffortRefusal(statedSize, delegatedUnits, call.toolName, call.input);
      if (reason) return { block: true, reason };
      delegatedUnits += delegationUnits(call.toolName, call.input)!;
    }
    if (review) reviewRounds++;
  });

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
    // Two review rounds already ran: the remaining gate is the final sign-off, not another round.
    if (coldReviewRanForTurn || !lastPrompt || reviewRounds >= MAX_REVIEW_ROUNDS) return;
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
      if (fileCount < 2 && lineCount < 60) return;
    }
    coldReviewRanForTurn = true;
    reviewRounds++;
    const verdict = await runColdDiffReview(
      ctx,
      lastPrompt,
      model,
      (ctx as any)?.signal,
      pi,
      noteColdReview,
      undefined,
      since,
    );
    if (verdict.pass || !verdict.feedback) return;
    recordColdReviewBlocker(session);
    const content = [
      `Independent cold diff review (${verdict.scope.label}) found concrete blocker(s) against the user's requirements:`,
      "",
      verdict.feedback,
      "",
      "Fix these verified issues, re-run tests to prove they pass, then provide your final reply. Keep changes that " +
        "were already uncommitted before this request (the user's work in progress) unless the request asks to change them.",
    ].join("\n");
    return {
      entries: [
        ...(Array.isArray(event?.entries) ? event.entries : []),
        { type: "custom_message", customType: "pi-daddy-cold-review", content, display: false },
      ],
      continue: true,
    };
  };

  pi.on("agent_before_settle", async (event, ctx) => {
    const decision = (await assessBeforeSettle(event, ctx)) ?? settleReviewedRequest(session, event);
    const entry = decision?.entries?.at(-1);
    // Pi plain print emits only the last assistant message. Its CLI preserves a nonzero application exit status.
    if (
      ctx?.mode === "print" &&
      entry?.type === "custom_message" &&
      entry.customType === "pi-daddy-final-review-blocked"
    ) {
      process.stderr.write(String(entry.content) + "\n");
      if (!Number(process.exitCode)) process.exitCode = 1;
    }
    return decision;
  });

  pi.on("agent_settled", () => {
    forgetReviewedRequest(session);
    forgetRequestSnapshot(session);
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
