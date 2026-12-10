/**
 * A limit on a model call that sends nothing (AGENTS.md decision of 2026-12-10).
 *
 * What forced it: in the gpt-6-luna guards run of 2026-12-10 one session's third model call never produced
 * anything, and the session sat until the benchmark ended it at 1800 seconds. Pi has its own limit, 300 seconds
 * without data on a provider's HTTP stream or Codex WebSocket (`httpIdleTimeoutMs`), and retries when it fires; it
 * did not fire, so that wait was somewhere Pi's limit does not reach: before the request was sent, or in a hook that
 * the stream waits on. Outside a benchmark nothing ends such a wait.
 *
 * So Daddy watches each model call from the turn's start until its answer ends. Anything the call streams, and
 * anything Pi reports about the request, counts as a sign of life. When a call has shown none for the limit
 * (PI_DADDY_MODEL_SILENCE, 600 seconds unless set; `0` or `off` turns it off), Daddy records it, stops the run as
 * Escape would, and starts one continuation with a message that says what happened. Pi retries nothing an extension
 * aborted, so the continuation is a new run; work mode and the quality features treat it as the same request
 * (`silenceContinuation`): the delivered change, the sign-off it owes and the health line carry across. At most
 * MAX_SILENCE_CONTINUATIONS a request; after that the stop stands and the request ends there.
 *
 * Time spent running tools is not a model call and is not watched: shell commands have their own limit
 * (command-limit.ts) and delegated children their own deadlines. Nor is time between runs, such as Pi's own retry
 * backoff or the automatic review. What it cannot do: a wait that an abort cannot end (a hook that ignores the
 * signal) stays a wait; the record and the notice still say it happened.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ENV_MODEL_SILENCE } from "../src/kernel/env-names.ts";

export const DEFAULT_MODEL_SILENCE_SEC = 600;
export const MAX_SILENCE_CONTINUATIONS = 2;
/** The session entry for each stop, and the custom message that starts a continuation. */
export const MODEL_SILENCE_ENTRY = "pi-daddy-model-silence";
export const MODEL_SILENCE_MESSAGE = "pi-daddy-model-silence-continue";

/** Seconds a model call may send nothing; undefined when the limit is off. */
export function modelSilenceSec(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const raw = env[ENV_MODEL_SILENCE]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return DEFAULT_MODEL_SILENCE_SEC;
  if (raw === "0" || raw === "off") return undefined;
  const seconds = Number(raw);
  // A value that is no number of seconds is a typing mistake, and the default is safer than no limit.
  return Number.isFinite(seconds) && seconds >= 1 ? seconds : DEFAULT_MODEL_SILENCE_SEC;
}

const minutes = (seconds: number) =>
  seconds % 60 === 0 ? `${seconds / 60} minute${seconds === 60 ? "" : "s"}` : `${seconds} seconds`;

/** What the continuation tells the model. */
export function silenceContinuationText(seconds: number): string {
  return (
    `[pi-daddy] Your last model call sent nothing for ${minutes(seconds)}, so Daddy stopped it and is asking ` +
    "again. Nothing you did before it was lost. Carry on with the request from where you left off."
  );
}

/** What the user is told when Daddy stops a call and will ask again. */
export function silenceStopText(seconds: number): string {
  return `[pi-daddy] The model call sent nothing for ${minutes(seconds)}; Daddy stopped it and is asking again.`;
}

/** What the user is told when a stop is final. */
export function silenceFinalText(seconds: number, continuations: number): string {
  return (
    `[pi-daddy] The model call sent nothing for ${minutes(seconds)} and Daddy stopped it. It had already asked ` +
    `again ${continuations} time${continuations === 1 ? "" : "s"} in this request, the most it does, so the request ` +
    "ends here. Ask again when the provider responds."
  );
}

type Phase = "stopped" | "resuming";
interface State {
  /** stopped: the run was aborted for silence and a continuation will follow; resuming: it has been asked for. */
  phase?: Phase;
  /** Continuations already started in the current request. */
  continuations: number;
}
const states = new WeakMap<object, State>();

/**
 * Whether the session's current run ends, or begins, as part of a silence continuation. Work mode and the quality
 * features keep their request on `"stopped"` when the run settles aborted, and on `"resuming"` when the next run
 * starts, instead of ending and beginning one.
 */
export function silenceContinuation(session: object): Phase | undefined {
  return states.get(session)?.phase;
}

type Clock = { now(): number; every(ms: number, fn: () => void): () => void };
const realClock: Clock = {
  now: () => Date.now(),
  every(ms, fn) {
    const handle = setInterval(fn, ms);
    handle.unref?.();
    return () => clearInterval(handle);
  },
};

export function registerModelSilence(
  pi: Pick<ExtensionAPI, "on" | "appendEntry" | "sendMessage">,
  session: object,
  options: { env?: NodeJS.ProcessEnv; clock?: Clock } = {},
): void {
  const clock = options.clock ?? realClock;
  const state: State = { continuations: 0 };
  states.set(session, state);
  let watching: { since: number; ctx: ExtensionContext | undefined; seconds: number; stop: () => void } | undefined;

  const unwatch = () => {
    watching?.stop();
    watching = undefined;
  };
  const alive = () => {
    if (watching) watching.since = clock.now();
  };
  const fire = () => {
    const watch = watching;
    if (!watch) return;
    unwatch();
    const resume = state.continuations < MAX_SILENCE_CONTINUATIONS;
    try {
      pi.appendEntry(MODEL_SILENCE_ENTRY, {
        v: 1,
        seconds: watch.seconds,
        continuation: resume ? state.continuations + 1 : null,
      });
    } catch {
      // The stop matters more than its record.
    }
    if (resume) state.phase = "stopped";
    const text = resume ? silenceStopText(watch.seconds) : silenceFinalText(watch.seconds, state.continuations);
    // On screen when there is one; otherwise (print and JSON mode) on standard error, beside Pi's own messages.
    if (watch.ctx?.hasUI) watch.ctx.ui?.notify?.(text, "warning");
    else process.stderr.write(text + "\n");
    watch.ctx?.abort();
  };
  const watch = (ctx: ExtensionContext | undefined) => {
    const seconds = modelSilenceSec(options.env);
    unwatch();
    if (seconds === undefined) return;
    const ms = seconds * 1000;
    const record = {
      since: clock.now(),
      ctx,
      seconds,
      stop: clock.every(Math.max(250, Math.min(15_000, ms / 4)), () => {
        if (watching === record && clock.now() - record.since >= ms) fire();
      }),
    };
    watching = record;
  };

  pi.on("before_agent_start", () => {
    // A new request starts its own count; a continuation keeps the request's.
    if (state.phase !== "resuming") state.continuations = 0;
  });
  pi.on("agent_start", () => {
    if (state.phase === "resuming") state.phase = undefined;
  });
  // The model call: from the turn's start until its answer ends.
  pi.on("turn_start", (_event, ctx) => watch(ctx));
  pi.on("message_start", alive);
  pi.on("message_update", alive);
  (pi as Pick<ExtensionAPI, "on">).on("before_provider_request" as never, alive as never);
  (pi as Pick<ExtensionAPI, "on">).on("provider_stream_event" as never, alive as never);
  pi.on("message_end", (event) => {
    if ((event as { message?: { role?: string } }).message?.role === "assistant") unwatch();
  });
  pi.on("tool_execution_start", unwatch);
  pi.on("agent_end", unwatch);
  pi.on("agent_settled", (event) => {
    unwatch();
    if (state.phase !== "stopped") return;
    if (!(event as { aborted?: boolean }).aborted) {
      // The run ended on its own before the stop took effect: nothing to continue.
      state.phase = undefined;
      return;
    }
    state.phase = "resuming";
    state.continuations++;
    const seconds = modelSilenceSec(options.env) ?? DEFAULT_MODEL_SILENCE_SEC;
    pi.sendMessage(
      { customType: MODEL_SILENCE_MESSAGE, content: silenceContinuationText(seconds), display: true },
      { triggerTurn: true },
    );
  });
  for (const name of ["session_start", "session_switch", "session_fork", "session_shutdown"])
    (pi as Pick<ExtensionAPI, "on">).on(
      name as never,
      (() => {
        unwatch();
        state.phase = undefined;
        state.continuations = 0;
      }) as never,
    );
}
