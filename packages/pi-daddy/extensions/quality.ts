/**
 * The quality features under measurement, wired into Pi's events (AGENTS.md decision of 2026-12-06). Each is off
 * unless PI_DADDY_FEATURES names it (extensions/features.ts):
 *
 *   editcheck   a syntax check after `edit` or `write`, its error appended to the tool result (edit-check.ts)
 *   brief       the workspace's files, scripts and git state, once as a session's first request begins
 *   answer      a standard final answer, as a system prompt section in either work mode
 *   ledger      the request's own sentences, numbered (src/kernel/requirements.ts): the contract both reviews judge
 *               when the user wrote no `Done when:` list, and a check the worker gets once before a request that
 *               changed files may end
 *   oracle      one planning call that names conflicting requirements and what to watch (planning-oracle.ts)
 *   acceptance  tests written from the numbered sentences before any implementation exists, frozen outside the
 *               workspace; the worker is told to run them, and their recorded result is kept (acceptance-tests.ts)
 *
 * Only the owning parent's requests are touched, apart from the edit check, which follows the environment. Daddy
 * runs no model-written code itself: the worker runs the acceptance file through its own `bash` tool, under the
 * session's usual approvals, and Daddy reads that tool call's result.
 */
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveEcosystemModelCandidates, selectRegistryModel } from "../src/kernel/ecosystem-config.ts";
import { ENV_PLANNER_MODEL } from "../src/kernel/env-names.ts";
import { FINAL_ANSWER_GUIDANCE, requirementClauses, requirementsCheck } from "../src/kernel/requirements.ts";
import {
  acceptanceGateText,
  acceptanceOutcome,
  acceptanceRetryText,
  disposeAcceptanceSuite,
  isAcceptanceCommand,
  prepareAcceptanceSuite,
  type AcceptanceSuite,
} from "./acceptance-tests.ts";
import { editCheckResult } from "./edit-check.ts";
import { featureOn } from "./features.ts";
import { silenceContinuation } from "./model-silence.ts";
import { planningAdvice } from "./planning-oracle.ts";
import { setRequestClauses } from "./request-contract.ts";
import { ACCEPTANCE_ENTRY } from "./request-health.ts";
import type { GrantsSession } from "./session.ts";
import { workspaceBrief } from "./workspace-brief.ts";

/** Hidden message as a request begins: the workspace brief and the planning check's advice. */
export const REQUEST_BRIEF_MESSAGE = "pi-daddy-request-brief";
/** Hidden message that continues a request once before it ends: the numbered sentences and the acceptance run. */
export const REQUIREMENTS_CHECK_MESSAGE = "pi-daddy-requirements-check";
/** Further continuations a failing or missing acceptance run may ask for. */
export const ACCEPTANCE_RETRIES = 2;
const NAMED_FILES = 5;
const NAMED_FILE_BYTES = 64_000;

interface Run {
  command: string;
  exitCode?: number;
  output: string;
}
interface State {
  clauses: string[];
  edits: number;
  gated: boolean;
  rounds: number;
  recorded: boolean;
  preparing?: Promise<AcceptanceSuite | undefined>;
  suite?: AcceptanceSuite;
  pending: Map<string, string>;
  runs: Run[];
}
const states = new WeakMap<GrantsSession, State>();

/** The planning model: PI_DADDY_PLANNER_MODEL, then the strong tier, then the session's own model. */
function plannerModel(ctx: any): unknown {
  const named = process.env[ENV_PLANNER_MODEL]?.trim();
  const candidates = [...(named ? [named] : []), ...resolveEcosystemModelCandidates("strong")];
  return selectRegistryModel(ctx?.modelRegistry, candidates, ctx?.model).model;
}

/** Existing workspace files the request names, for the interfaces a blind test may rely on. */
export function filesNamedIn(request: string, cwd: string): { path: string; text: string }[] {
  const found: { path: string; text: string }[] = [];
  const seen = new Set<string>();
  for (const match of request.matchAll(/[\w@~./-]*[\w-]\.[A-Za-z][A-Za-z0-9]{0,5}\b/g)) {
    const name = match[0].replace(/^\.\//, "");
    const path = resolve(cwd, name);
    const inside = relative(cwd, path);
    if (seen.has(path) || isAbsolute(name) || !inside || inside.startsWith("..") || isAbsolute(inside)) continue;
    seen.add(path);
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > NAMED_FILE_BYTES) continue;
      found.push({ path: inside.split("\\").join("/"), text: readFileSync(path, "utf8") });
    } catch {
      // Not a file of this workspace: the request named something else.
    }
    if (found.length >= NAMED_FILES) break;
  }
  return found;
}

const resultText = (result: unknown): string =>
  (Array.isArray((result as { content?: unknown })?.content) ? (result as { content: unknown[] }).content : [])
    .map((part) => (typeof (part as { text?: unknown })?.text === "string" ? (part as { text: string }).text : ""))
    .join("\n");

/**
 * The owning parent's last check before a request that changed files may end (called from work-mode's settle hook,
 * so it runs before the reviews). First the numbered sentences, once; then, while the acceptance tests fail or were
 * not run, up to ACCEPTANCE_RETRIES more continuations; then their result is recorded and the request goes on.
 */
export async function qualityGate(
  pi: Partial<Pick<ExtensionAPI, "appendEntry">>,
  session: GrantsSession,
  event: any,
): Promise<{ entries: unknown[]; continue: true } | undefined> {
  const state = states.get(session);
  if (!state || event?.continue || !state.clauses.length || !state.edits) return;
  if (event?.outcome !== undefined && event.outcome !== "completed") return;
  const base = Array.isArray(event?.entries) ? event.entries : [];
  const hold = (content: string) => ({
    entries: [...base, { type: "custom_message", customType: REQUIREMENTS_CHECK_MESSAGE, content, display: false }],
    continue: true as const,
  });
  if (!state.gated) {
    state.gated = true;
    state.suite = await state.preparing;
    return hold(
      [requirementsCheck(state.clauses), ...(state.suite ? [acceptanceGateText(state.suite)] : [])].join("\n\n"),
    );
  }
  const suite = state.suite;
  if (!suite || state.recorded) return;
  const outcome = acceptanceOutcome(suite, state.runs);
  const open = !outcome.ran || outcome.failed.length > 0;
  if (open && outcome.intact && !outcome.broken && state.rounds < ACCEPTANCE_RETRIES) {
    state.rounds++;
    return hold(outcome.ran ? acceptanceRetryText(suite, outcome) : acceptanceGateText(suite));
  }
  state.recorded = true;
  const count = (status: string) => outcome.results.filter((result) => result.status === status).length;
  try {
    pi.appendEntry?.(ACCEPTANCE_ENTRY, {
      v: 1,
      ran: outcome.ran,
      intact: outcome.intact,
      ...(outcome.broken ? { broken: outcome.broken.slice(0, 300) } : {}),
      checks: suite.checks,
      passed: count("pass"),
      failed: count("fail"),
      skipped: count("skip"),
      failing: outcome.failed.slice(0, 8),
    });
  } catch (error) {
    console.error("pi-daddy: the acceptance result could not be recorded", error);
  }
  return;
}

export function registerQuality(pi: ExtensionAPI, session: GrantsSession): void {
  const owning = () => session.depth === 0 && !session.ownExecutionId;
  let briefedFor: string | undefined;
  const forget = () => {
    const state = states.get(session);
    states.delete(session);
    // The file is removed once its preparation has ended, whether or not the request got as far as using it.
    void state?.preparing?.then((suite) => suite && disposeAcceptanceSuite(suite));
  };

  // The hook's result type wants Pi's own content parts; the check only appends one text part to those it was given.
  pi.on("tool_result", (async (event: unknown, ctx: { cwd?: string } | undefined) =>
    featureOn("editcheck") ? editCheckResult(event, ctx?.cwd) : undefined) as never);

  pi.on("before_agent_start", async (event, ctx) => {
    // The run Daddy starts after stopping a silent model call continues the same request (model-silence.ts).
    const continuing = silenceContinuation(session) === "resuming";
    if (!continuing) forget();
    if (!owning()) return;
    if (featureOn("answer")) {
      const options = (event as any).systemPromptOptions;
      if (options?.forceSystemPrompt !== undefined) options.forceSystemPrompt += `\n\n${FINAL_ANSWER_GUIDANCE}`;
      else if (options)
        options.sections = { ...(options.sections ?? {}), "pi-daddy-final-answer": FINAL_ANSWER_GUIDANCE };
    }
    if (continuing) return;
    const prompt = typeof (event as any).prompt === "string" ? ((event as any).prompt as string) : "";
    const clauses = featureOn("ledger") ? requirementClauses(prompt) : [];
    const state: State = { clauses, edits: 0, gated: false, rounds: 0, recorded: false, pending: new Map(), runs: [] };
    states.set(session, state);
    setRequestClauses(session, clauses);
    const cwd = (ctx as { cwd?: string } | undefined)?.cwd;
    const planned = clauses.length > 0 && (featureOn("oracle") || featureOn("acceptance"));
    const brief = cwd && (featureOn("brief") || planned) ? workspaceBrief(cwd) : undefined;
    const parts: string[] = [];
    const sessionId = (ctx as any)?.sessionManager?.getSessionId?.() ?? "session";
    if (featureOn("brief") && brief && briefedFor !== sessionId) {
      briefedFor = sessionId;
      parts.push(brief);
    }
    if (planned) {
      const call = {
        registry: (ctx as any)?.modelRegistry,
        model: plannerModel(ctx),
        pi,
        request: prompt,
        clauses,
        ...(brief ? { brief } : {}),
        signal: (ctx as any)?.signal as AbortSignal | undefined,
      };
      // Written while the worker works; the gate waits for it. A suite that cannot be had is no suite.
      if (featureOn("acceptance"))
        state.preparing = prepareAcceptanceSuite({ ...call, files: cwd ? filesNamedIn(prompt, cwd) : [] }).then(
          (suite) => ("path" in suite ? suite : undefined),
          () => undefined,
        );
      if (featureOn("oracle")) {
        const advice = await planningAdvice(call).catch(() => undefined);
        if (advice && "note" in advice) parts.push(advice.note);
      }
    }
    if (!parts.length) return;
    return { message: { customType: REQUEST_BRIEF_MESSAGE, content: parts.join("\n\n"), display: false } };
  });

  pi.on("tool_execution_start", (event) => {
    const state = states.get(session);
    if (!state) return;
    const name = (event as { toolName?: unknown }).toolName;
    if (name === "edit" || name === "write") state.edits++;
    const command = (event as { args?: { command?: unknown } }).args?.command;
    if (name === "bash" && typeof command === "string") state.pending.set(String(event.toolCallId), command);
  });
  pi.on("tool_execution_end", (event) => {
    const state = states.get(session);
    const command = state?.pending.get(String(event.toolCallId));
    if (!state || command === undefined) return;
    state.pending.delete(String(event.toolCallId));
    // Only the acceptance file's own runs are kept, whole: the review evidence keeps a short tail of every run.
    if (!state.suite || !isAcceptanceCommand(state.suite, command)) return;
    const output = resultText(event.result).slice(-20_000);
    const structured = (event.result as { structuredContent?: { exit_code?: unknown } } | undefined)?.structuredContent;
    const exited = /Command exited with code (\d+)\s*$/.exec(output.trimEnd());
    const exitCode =
      typeof structured?.exit_code === "number" ? structured.exit_code : exited ? Number(exited[1]) : undefined;
    state.runs.push({ command, output, ...(exitCode === undefined ? {} : { exitCode }) });
  });
  pi.on("agent_settled", (event) => {
    if ((event as { aborted?: boolean } | undefined)?.aborted && silenceContinuation(session)) return;
    forget();
  });
  for (const name of ["session_start", "session_switch", "session_fork", "session_shutdown"])
    (pi as any).on(name, forget);
}

/** Test seam: the state a request holds, as the gate sees it. */
export function qualityState(session: GrantsSession): Readonly<State> | undefined {
  return states.get(session);
}
/** Test seam and wiring for callers without Pi's events: begin a request with these clauses. */
export function beginQualityRequest(session: GrantsSession, clauses: string[], suite?: AcceptanceSuite): State {
  const state: State = { clauses, edits: 0, gated: false, rounds: 0, recorded: false, pending: new Map(), runs: [] };
  if (suite) state.preparing = Promise.resolve(suite);
  states.set(session, state);
  return state;
}
