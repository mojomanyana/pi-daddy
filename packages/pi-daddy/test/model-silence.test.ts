/**
 * The limit on a silent model call (extensions/model-silence.ts, AGENTS.md decision of 2026-12-10), driven by a fake
 * Pi and a fake clock. The real CLI runs the same rules in test-integration/pi-sdk/model-silence.it.ts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MODEL_SILENCE_SEC,
  MAX_SILENCE_CONTINUATIONS,
  MODEL_SILENCE_ENTRY,
  MODEL_SILENCE_MESSAGE,
  modelSilenceSec,
  registerModelSilence,
  silenceContinuation,
} from "../extensions/model-silence.ts";

import { registerWorkerContext } from "../extensions/worker-context.ts";
import { WORKER_ENTRY } from "../src/executors/worker-metrics.ts";
function harness(env: NodeJS.ProcessEnv = { PI_DADDY_MODEL_SILENCE: "10" }, worker = false) {
  const handlers = new Map<string, ((event: unknown, ctx?: unknown) => unknown)[]>();
  const entries: { type: string; data: unknown }[] = [];
  const messages: { message: { customType: string; content: string }; options: unknown }[] = [];
  let now = 0;
  const ticks: (() => void)[] = [];
  let aborts = 0;
  const pi = {
    on(name: string, fn: (event: unknown, ctx?: unknown) => unknown) {
      handlers.set(name, [...(handlers.get(name) ?? []), fn]);
    },
    appendEntry(type: string, data: unknown) {
      entries.push({ type, data });
    },
    sendMessage(message: { customType: string; content: string }, options: unknown) {
      messages.push({ message, options });
    },
  };
  const session = {};
  const clock = {
    now: () => now,
    every(_ms: number, fn: () => void) {
      ticks.push(fn);
      return () => ticks.splice(ticks.indexOf(fn), 1);
    },
  };
  registerModelSilence(pi as never, session, { env, clock });
  if (worker) registerWorkerContext(pi as never, session);
  const ctx = { hasUI: true, ui: { notify() {} }, abort: () => aborts++ };
  const emit = (name: string, event: unknown = {}) => {
    for (const fn of handlers.get(name) ?? []) fn(event, ctx);
  };
  const wait = (seconds: number) => {
    now += seconds * 1000;
    for (const tick of [...ticks]) tick();
  };
  return { emit, wait, entries, messages, session, aborts: () => aborts, watching: () => ticks.length };
}

test("the worker keeps its original counters and guidance when a stopped request resumes", () => {
  const h = harness(undefined, true);
  const one = { systemPromptOptions: { sections: {} } },
    two = structuredClone(one);
  h.emit("before_agent_start", one);
  h.emit("agent_start");
  h.emit("tool_execution_start", { toolName: "read", toolCallId: "one" });
  h.emit("turn_start");
  h.wait(11);
  h.emit("agent_settled", { aborted: true });
  assert.equal(
    h.entries.some((e) => e.type === WORKER_ENTRY),
    false,
  );
  h.emit("before_agent_start", two);
  h.emit("agent_start");
  assert.deepEqual(one, two);
  h.emit("tool_execution_start", { toolName: "read", toolCallId: "two" });
  h.emit("agent_settled", { aborted: false });
  assert.deepEqual(
    h.entries.filter((e) => e.type === WORKER_ENTRY).map((e) => (e.data as any).counters.reads),
    [2],
  );
});

// Breaks if the default, the off switch or the reading of a bad value changes.
test("the limit: 600 seconds by default, off with 0 or off, the default for a value that is no number", () => {
  assert.equal(modelSilenceSec({}), DEFAULT_MODEL_SILENCE_SEC);
  assert.equal(DEFAULT_MODEL_SILENCE_SEC, 600);
  assert.equal(modelSilenceSec({ PI_DADDY_MODEL_SILENCE: "120" }), 120);
  assert.equal(modelSilenceSec({ PI_DADDY_MODEL_SILENCE: "0" }), undefined);
  assert.equal(modelSilenceSec({ PI_DADDY_MODEL_SILENCE: " OFF " }), undefined);
  assert.equal(modelSilenceSec({ PI_DADDY_MODEL_SILENCE: "ten minutes" }), 600);
  assert.equal(modelSilenceSec({ PI_DADDY_MODEL_SILENCE: "0.5" }), 600, "under a second is a mistake");
});

// Breaks if anything the call streams stops counting as a sign of life, or if a silent call is not stopped.
test("a call is stopped only after the limit passes with no sign of life", () => {
  const h = harness();
  h.emit("before_agent_start");
  h.emit("agent_start");
  h.emit("turn_start");
  h.wait(9);
  h.emit("message_update");
  h.wait(9);
  h.emit("provider_stream_event");
  h.wait(9);
  assert.equal(h.aborts(), 0, "each sign of life restarts the wait");
  h.wait(2);
  assert.equal(h.aborts(), 1);
  assert.deepEqual(h.entries, [{ type: MODEL_SILENCE_ENTRY, data: { v: 1, seconds: 10, continuation: 1 } }]);
  assert.equal(silenceContinuation(h.session), "stopped");
  h.emit("agent_settled", { aborted: true });
  assert.equal(silenceContinuation(h.session), "resuming");
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0].message.customType, MODEL_SILENCE_MESSAGE);
  assert.deepEqual(h.messages[0].options, { triggerTurn: true });
  h.emit("before_agent_start");
  assert.equal(silenceContinuation(h.session), "resuming", "every module's start hook sees the continuation");
  h.emit("agent_start");
  assert.equal(silenceContinuation(h.session), undefined);
});

// Breaks if time spent outside a model call is watched: running a tool, or waiting between runs.
test("only the model call is watched: not a running tool, not the time after the answer", () => {
  const h = harness();
  h.emit("before_agent_start");
  h.emit("turn_start");
  h.emit("message_end", { message: { role: "assistant" } });
  h.emit("tool_execution_start");
  h.wait(100);
  assert.equal(h.aborts(), 0, "a long tool run is not a silent call");
  assert.equal(h.watching(), 0);
  h.emit("turn_start");
  h.emit("agent_end");
  h.wait(100);
  assert.equal(h.aborts(), 0, "between runs nothing is watched");
  const off = harness({ PI_DADDY_MODEL_SILENCE: "off" });
  off.emit("turn_start");
  off.wait(10_000);
  assert.equal(off.aborts(), 0, "switched off");
});

// Breaks if the continuations do not end, or if a new request does not start its own count.
test("at most two continuations a request; a new request counts again; an unaborted settle continues nothing", () => {
  const h = harness();
  const stall = () => {
    h.emit("turn_start");
    h.wait(11);
    h.emit("agent_settled", { aborted: true });
  };
  h.emit("before_agent_start");
  h.emit("agent_start");
  for (let i = 0; i < MAX_SILENCE_CONTINUATIONS; i++) {
    stall();
    h.emit("before_agent_start");
    h.emit("agent_start");
  }
  assert.equal(h.messages.length, MAX_SILENCE_CONTINUATIONS);
  stall();
  assert.equal(h.messages.length, MAX_SILENCE_CONTINUATIONS, "the third stop stands");
  assert.equal(silenceContinuation(h.session), undefined);
  assert.equal((h.entries.at(-1)?.data as { continuation: unknown }).continuation, null);
  h.emit("before_agent_start");
  h.emit("agent_start");
  stall();
  assert.equal(h.messages.length, MAX_SILENCE_CONTINUATIONS + 1, "a new request may be continued again");
  // A run that ended on its own after the stop was asked for has nothing to continue.
  const raced = harness();
  raced.emit("turn_start");
  raced.wait(11);
  raced.emit("agent_settled", { aborted: false });
  assert.equal(raced.messages.length, 0);
  assert.equal(silenceContinuation(raced.session), undefined);
});
