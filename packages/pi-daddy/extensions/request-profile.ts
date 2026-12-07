/**
 * Request profile, in shadow (AGENTS.md decision of 2026-12-06; feature `profile`, off unless PI_DADDY_FEATURES names
 * it). A decision model reads each request of the owning parent as it begins (what it asks for, how large it is,
 * which of its numbered sentences are requirements) and each reply the worker stops on (finished, partial, a
 * question, or an announcement; whether the delivery needs a review). One `pi-daddy-request-profile` entry per request
 * records those answers beside what the harness did at the same point. Nothing reads the entry back: no rule, review
 * or tool changes because of it. The questions are in src/products/request-profile.ts.
 *
 * The request starts without waiting for any answer. The record is written when the request has settled, before the
 * health line, so the health line counts these calls; the settle waits at most PROFILE_SETTLE_WAIT_MS for answers
 * still on their way. The request, its sentences and the replies go to the decision model's provider, with secrets
 * redacted as for the harvest classifier.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { ENV_PROFILE_MODEL } from "../src/kernel/env-names.ts";
import { requirementClauses } from "../src/kernel/requirements.ts";
import { statedTaskSize, type TaskSize } from "../src/kernel/work-mode.ts";
import {
  askDecisions,
  thresholdFor,
  type Decision,
  type DecisionQuestion,
} from "../src/products/decision-classifier.ts";
import {
  PROFILE_KINDS,
  PROFILE_REPLIES,
  boundaryQuestions,
  boundaryState,
  choiceOf,
  clauseQuestions,
  clauseState,
  openingQuestions,
  openingState,
  probabilityOf,
  sizeOf,
} from "../src/products/request-profile.ts";
import { redactHarvestText } from "../src/products/session-harvest.ts";
import { featureOn } from "./features.ts";
import { usageMeter } from "./model-usage.ts";
import type { GrantsSession } from "./session.ts";
import { PLAN_NOT_STARTED_MESSAGE } from "./work-mode.ts";

export const REQUEST_PROFILE_ENTRY = "pi-daddy-request-profile";
export const PROFILE_CALL_TIMEOUT_MS = 12_000;
export const PROFILE_SETTLE_WAIT_MS = 8_000;
/** Replies read per request; a request that stops more often has the rest counted as skipped. */
export const PROFILE_MAX_BOUNDARIES = 6;

/** One call's answers and how long it took; `answers` stays undefined when the call gave none. */
interface Asked {
  answers?: Record<string, Decision>;
  ms?: number;
}
export interface ProfileState {
  model: string | undefined;
  threshold: number | null;
  request: string;
  clauses: string[];
  opening: Asked;
  clauseAnswers: Asked;
  /** Each reply the worker stopped on: where the branch stood, and the answers about it. */
  boundaries: { index: number; asked: Asked }[];
  skipped: number;
  edits: number;
  runs: number;
  stated?: TaskSize;
  lastReply: string;
}
interface Live extends ProfileState {
  pending: Promise<void>[];
  abort: AbortController;
}

/** PI_DADDY_PROFILE_MODEL, else the classifier chosen in the dashboard; undefined when neither names one. */
export function profileModel(env: NodeJS.ProcessEnv = process.env): { model?: string; threshold: number | null } {
  let config: ReturnType<typeof readEcosystemConfig>;
  try {
    config = readEcosystemConfig(env);
  } catch {
    config = undefined;
  }
  const model = env[ENV_PROFILE_MODEL]?.trim() || config?.harvest?.classifier;
  return model ? { model, threshold: thresholdFor(config?.harvest, model) } : { threshold: null };
}

/** What the harness did after the reply at `from`: sent it on as an unstarted plan, continued the request, or settled. */
function harnessAction(branch: readonly any[], from: number, to: number): "sent-on" | "continued" | "settled" {
  const span = branch.slice(from, to);
  if (span.some((entry) => entry?.type === "custom_message" && entry.customType === PLAN_NOT_STARTED_MESSAGE))
    return "sent-on";
  return span.some((entry) => entry?.type === "message" && entry.message?.role === "assistant")
    ? "continued"
    : "settled";
}

/** The entry for one request: the decision model's answers, the harness's own facts, and what gave no answer. */
export function profileRecord(state: ProfileState, branch: readonly unknown[]): Record<string, unknown> {
  const unavailable: string[] = [];
  if (!state.model) unavailable.push("no-model");
  else {
    if (!state.opening.answers) unavailable.push("opening");
    if (state.clauses.length && !state.clauseAnswers.answers) unavailable.push("clauses");
    if (state.boundaries.some((boundary) => !boundary.asked.answers)) unavailable.push("boundary");
  }
  const slowest = state.boundaries.map((boundary) => boundary.asked.ms).filter((ms) => ms !== undefined);
  return {
    v: 1,
    model: state.model ?? null,
    threshold: state.threshold,
    kind: choiceOf(state.opening.answers?.kind, PROFILE_KINDS),
    size: sizeOf(state.opening.answers?.size),
    clauses: state.clauseAnswers.answers
      ? state.clauses.map((_, i) => probabilityOf(state.clauseAnswers.answers![`c${i + 1}`]))
      : [],
    boundaries: state.boundaries.map((boundary, i) => ({
      reply: choiceOf(boundary.asked.answers?.reply, PROFILE_REPLIES),
      review: probabilityOf(boundary.asked.answers?.review),
      harness: harnessAction(branch, boundary.index, state.boundaries[i + 1]?.index ?? branch.length),
    })),
    ...(state.skipped ? { boundariesSkipped: state.skipped } : {}),
    facts: {
      edits: state.edits,
      runs: state.runs,
      statedSize: state.stated ?? null,
      clauseCount: state.clauses.length,
    },
    unavailable,
    ms: {
      opening: state.opening.ms ?? null,
      clauses: state.clauseAnswers.ms ?? null,
      boundary: slowest.length ? Math.max(...slowest) : null,
    },
  };
}

export function registerRequestProfile(pi: ExtensionAPI, session: GrantsSession): void {
  const owning = () => session.depth === 0 && !session.ownExecutionId;
  let live: Live | undefined;
  const forget = () => {
    live?.abort.abort();
    live = undefined;
  };
  /** Starts one call and never throws; its answers land in `into` if they come before the request is forgotten. */
  const ask = (
    registry: unknown,
    state: Live,
    into: Asked,
    about: object,
    questions: Record<string, DecisionQuestion>,
  ) => {
    const started = performance.now();
    const signal = AbortSignal.any([state.abort.signal, AbortSignal.timeout(PROFILE_CALL_TIMEOUT_MS)]);
    state.pending.push(
      Promise.resolve()
        .then(() =>
          askDecisions(
            // Each call is recorded in the session file under its purpose (decision 2026-12-01).
            usageMeter(pi).registry(registry, "request-profile") as never,
            state.model!,
            about as never,
            questions,
            signal,
          ),
        )
        .then(({ answers }) => {
          into.answers = answers;
          into.ms = Math.round(performance.now() - started);
        })
        .catch(() => {}),
    );
  };

  pi.on("before_agent_start", (event, ctx) => {
    forget();
    if (!owning() || !featureOn("profile")) return;
    const prompt = typeof (event as any).prompt === "string" ? ((event as any).prompt as string) : "";
    if (!prompt.trim()) return;
    const request = redactHarvestText(prompt);
    const state: Live = {
      ...profileModel(),
      request,
      clauses: requirementClauses(request),
      opening: {},
      clauseAnswers: {},
      boundaries: [],
      skipped: 0,
      edits: 0,
      runs: 0,
      lastReply: "",
      pending: [],
      abort: new AbortController(),
    } as Live;
    live = state;
    if (!state.model) return;
    const registry = (ctx as any)?.modelRegistry;
    ask(registry, state, state.opening, openingState(request), openingQuestions());
    if (state.clauses.length)
      ask(
        registry,
        state,
        state.clauseAnswers,
        clauseState(request, state.clauses),
        clauseQuestions(state.clauses.length),
      );
  });

  pi.on("message_end", (event) => {
    const message = (event as { message?: { role?: string; content?: unknown } }).message;
    if (!live || message?.role !== "assistant" || !Array.isArray(message.content)) return;
    const text = message.content
      .filter((part: any) => part?.type === "text" && typeof part.text === "string")
      .map((part: any) => part.text)
      .join("\n");
    if (!text.trim()) return;
    live.lastReply = text;
    live.stated = statedTaskSize(text) ?? live.stated;
  });
  pi.on("tool_execution_start", (event) => {
    if (!live) return;
    const name = (event as { toolName?: unknown }).toolName;
    if (name === "edit" || name === "write") live.edits++;
    if (name === "bash") live.runs++;
  });

  // Registered before work mode's own settle hook, so this sees every stop, whatever the harness then does with it.
  pi.on("agent_before_settle", (_event, ctx) => {
    const state = live;
    if (!state?.model || !state.lastReply) return;
    if (state.boundaries.length >= PROFILE_MAX_BOUNDARIES) {
      state.skipped++;
      return;
    }
    const boundary = { index: (ctx as any)?.sessionManager?.getBranch?.()?.length ?? 0, asked: {} as Asked };
    state.boundaries.push(boundary);
    ask(
      (ctx as any)?.modelRegistry,
      state,
      boundary.asked,
      boundaryState({
        request: state.request,
        reply: redactHarvestText(state.lastReply),
        edits: state.edits,
        runs: state.runs,
      }),
      boundaryQuestions(),
    );
    return undefined;
  });

  // Registered before work mode's, so the health line it computes there counts these calls.
  pi.on("agent_settled", async (event, ctx) => {
    const state = live;
    live = undefined;
    if (!state) return;
    if ((event as { aborted?: unknown } | undefined)?.aborted) return void state.abort.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(state.pending),
      new Promise((resolve) => (timer = setTimeout(resolve, PROFILE_SETTLE_WAIT_MS))),
    ]);
    clearTimeout(timer);
    state.abort.abort();
    try {
      pi.appendEntry?.(REQUEST_PROFILE_ENTRY, profileRecord(state, (ctx as any)?.sessionManager?.getBranch?.() ?? []));
    } catch (error) {
      console.error("pi-daddy: the request profile could not be recorded", error);
    }
  });
  for (const name of ["session_start", "session_switch", "session_fork", "session_shutdown"])
    (pi as any).on(name, forget);
}
