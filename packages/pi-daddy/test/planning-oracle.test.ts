/**
 * The planning oracle (src/kernel/oracle.ts, extensions/planning-oracle.ts) and the one-shot model call it makes
 * (extensions/one-shot-call.ts), 2026-12-06.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  ORACLE_CONFLICT_RULE,
  ORACLE_NOTE_HEADING,
  oracleAdvice,
  oracleNote,
  oraclePrompt,
} from "../src/kernel/oracle.ts";
import { planningAdvice } from "../extensions/planning-oracle.ts";
import { askModelOnce } from "../extensions/one-shot-call.ts";

const clauses = [
  "Return the area of the outline.",
  "Throw when the outline crosses or touches itself anywhere.",
  "Accept outlines with fewer than three points and return 0.",
];

function recorder() {
  const entries: { customType: string; data: any }[] = [];
  const pi = { appendEntry: (customType: string, data: unknown) => entries.push({ customType, data }) };
  return { pi: pi as unknown as Partial<ExtensionAPI>, entries };
}

/** A registry whose one call answers `answer` (or what `answer` returns, given the call's options). */
function fakeRegistry(answer: unknown | ((options: any) => Promise<unknown>)) {
  const calls: { model: unknown; context: any; options: any }[] = [];
  const registry = {
    streamSimple: (model: unknown, context: any, options: any) => {
      calls.push({ model, context, options });
      return {
        result: async () => (typeof answer === "function" ? (answer as (o: any) => Promise<unknown>)(options) : answer),
      };
    },
  };
  return { registry, calls };
}

const text = (value: string, extra: Record<string, unknown> = {}) => ({
  content: [{ type: "text", text: value }],
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { total: 0.01 } },
  ...extra,
});

/** A provider that answers only when stopped, as a real one does: `stopReason: "aborted"`, no throw. The deadline's
 * own timer is unref'd, so a referenced timer keeps the test's event loop alive until then. */
const abortable = (options: any) =>
  new Promise((resolve) => {
    const alive = setTimeout(() => {}, 10_000);
    options.signal.addEventListener("abort", () => {
      clearTimeout(alive);
      resolve(text("", { stopReason: "aborted" }));
    });
  });

test("the oracle prompt numbers every clause, names both sections and states the three prohibitions", () => {
  // Breaks if: a clause is dropped or numbered from 0, a section name changes (the parser would find nothing), the
  // no-code / no-restating / no-new-requirements rules go, the request is not cut, or the brief is lost.
  const prompt = oraclePrompt({ request: `Write area(). ${"x".repeat(7000)}`, clauses, brief: "A small JS library." });
  for (const [i, clause] of clauses.entries()) assert.ok(prompt.includes(`${i + 1}. ${clause}`), clause);
  assert.match(prompt, /^CONFLICTS:$/m);
  assert.match(prompt, /^WATCH:$/m);
  assert.match(prompt, /Do not write code/);
  assert.match(prompt, /Do not restate the clauses/);
  assert.match(prompt, /Do not add requirements the request does not state/);
  assert.match(prompt, /\.\.\.\[truncated\]/);
  assert.ok(!prompt.includes("x".repeat(6001)));
  assert.match(prompt, /A small JS library\./);
  assert.doesNotMatch(oraclePrompt({ request: "r", clauses }), /WORKSPACE/);
});

test("the advice is read from the forms models write, and lines without a clause number in range are dropped", () => {
  // Breaks if: Markdown headings or emphasis hide a section, `none` becomes a line, an inline first item after the
  // heading is lost, a bullet that starts with "watch" is taken for a heading, prose or an out-of-range clause number
  // is kept, or a line is not cut at 300 characters.
  const answer = [
    "Here is my check.",
    "**CONFLICTS:**",
    "- **2, 3** — [[0,0],[1,1]]: two points touch nothing yet clause 3 returns 0 while clause 2 asks to throw",
    "- 7 — beyond the clauses",
    "Some prose with no number.",
    "## Watch",
    "- 2 — touching at a vertex, not only crossing edges",
    "* Clause 1: a clockwise outline gives a negative signed area",
    "- watch the empty list",
    `- 3 — ${"y".repeat(400)}`,
  ].join("\n");
  const advice = oracleAdvice(answer, 3)!;
  assert.deepEqual(advice.conflicts, [
    "2, 3 — [[0,0],[1,1]]: two points touch nothing yet clause 3 returns 0 while clause 2 asks to throw",
  ]);
  assert.equal(advice.watch.length, 3);
  assert.equal(advice.watch[0], "2 — touching at a vertex, not only crossing edges");
  assert.equal(advice.watch[1], "Clause 1: a clockwise outline gives a negative signed area");
  assert.equal(advice.watch[2]!.length, 300);
  const inline = oracleAdvice("CONFLICTS: none\nWATCH: 1 — zero-area outline", 3)!;
  assert.deepEqual(inline, { conflicts: [], watch: ["1 — zero-area outline"] });
});

test("caps, none and missing sections: undefined when nothing is left", () => {
  // Breaks if: the caps of 4 conflicts and 6 watch lines go, two `none` sections or an answer without sections read
  // as advice, or a missing CONFLICTS section loses the WATCH lines.
  const many = ["CONFLICTS:", ...Array.from({ length: 6 }, () => "- 1, 2 — x"), "WATCH:"];
  many.push(...Array.from({ length: 9 }, () => "- 3 — y"));
  const capped = oracleAdvice(many.join("\n"), 3)!;
  assert.equal(capped.conflicts.length, 4);
  assert.equal(capped.watch.length, 6);
  assert.equal(oracleAdvice("CONFLICTS:\nnone\n\nWATCH:\n- None.", 3), undefined);
  assert.equal(oracleAdvice("I found no problems.", 3), undefined);
  assert.equal(oracleAdvice("", 3), undefined);
  assert.deepEqual(oracleAdvice("WATCH:\n- 2 — touching", 3), { conflicts: [], watch: ["2 — touching"] });
});

test("the note marks itself as advice, quotes the named clauses and carries the conflict rule only with conflicts", () => {
  // Breaks if: the heading that marks the note as advice changes, the rule on conflicts is lost or shown without
  // a conflict, the clauses the lines name are not quoted, or a clause no line names is quoted.
  const note = oracleNote({ conflicts: ["2, 3 — two points"], watch: ["2 — touching"] }, clauses);
  const lines = note.split("\n");
  assert.equal(lines[0], ORACLE_NOTE_HEADING);
  assert.equal(
    ORACLE_NOTE_HEADING,
    "Planning check of the request's requirements (advice; the request itself decides):",
  );
  assert.ok(lines.includes("Conflicts:") && lines.includes("Watch:"));
  assert.ok(lines.includes(`2. ${clauses[1]}`) && lines.includes(`3. ${clauses[2]}`));
  assert.ok(!lines.includes(`1. ${clauses[0]}`));
  assert.ok(note.includes(ORACLE_CONFLICT_RULE));
  assert.match(ORACLE_CONFLICT_RULE, /pick one, keep it consistently in the code, and say in your final answer/);
  const watchOnly = oracleNote({ conflicts: [], watch: ["1 — negative area"] });
  assert.ok(!watchOnly.includes(ORACLE_CONFLICT_RULE));
  assert.ok(!watchOnly.includes("Conflicts:"));
});

test("planningAdvice asks once at high reasoning and records the call as planning-oracle", async () => {
  // Breaks if: the oracle asks more than once, stops asking at high reasoning, sends a prompt without the clauses,
  // bypasses the usage meter (no pi-daddy:model-usage:v1 pair with purpose planning-oracle), or the note is not built.
  const { registry, calls } = fakeRegistry(text("CONFLICTS:\n- 2, 3 — [[0,0],[0,0]]\nWATCH:\n- 2 — touching"));
  const { pi, entries } = recorder();
  const model = { provider: "fixture", id: "strong" };
  const got = await planningAdvice({ registry, model, pi, request: "Write area().", clauses });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.model, model);
  assert.equal(calls[0]!.options.reasoning, "high");
  assert.match(calls[0]!.context.messages[0].content[0].text, /2\. Throw when the outline crosses or touches/);
  assert.ok(got && "note" in got);
  assert.deepEqual(got.advice, { conflicts: ["2, 3 — [[0,0],[0,0]]"], watch: ["2 — touching"] });
  assert.ok(got.note.startsWith(ORACLE_NOTE_HEADING));
  const metered = entries.filter((e) => e.customType === "pi-daddy:model-usage:v1").map((e) => e.data);
  assert.deepEqual(
    metered.map((d) => [d.kind, d.purpose]),
    [
      ["started", "planning-oracle"],
      ["call", "planning-oracle"],
    ],
  );
});

test("planningAdvice: an answer with nothing to say is undefined; failures are unavailable, never thrown", async () => {
  // Breaks if: two `none` sections produce an empty note, or a timeout, provider error or empty answer throws or
  // reads as advice instead of naming why there is none.
  const model = { id: "strong" };
  const none = fakeRegistry(text("CONFLICTS: none\nWATCH: none"));
  assert.equal(await planningAdvice({ registry: none.registry, model, request: "r", clauses }), undefined);
  const hang = fakeRegistry(abortable);
  const timedOut = await planningAdvice({ registry: hang.registry, model, request: "r", clauses, timeoutSec: 0.02 });
  assert.deepEqual(timedOut, { unavailable: "timeout" });
  const error = fakeRegistry(text("", { stopReason: "error", errorMessage: "overloaded" }));
  assert.deepEqual(await planningAdvice({ registry: error.registry, model, request: "r", clauses }), {
    unavailable: "provider-error",
    detail: "overloaded",
  });
  const empty = fakeRegistry(text("   "));
  assert.deepEqual(await planningAdvice({ registry: empty.registry, model, request: "r", clauses }), {
    unavailable: "no-answer",
  });
});

test("askModelOnce tells each failure apart and returns the answer's text", async () => {
  // Breaks if: a missing model or registry reaches the provider, the caller's stop reads as a timeout or a provider
  // error, `stopReason: "error"` is taken for an answer, an empty answer is returned as text, a thrown error escapes,
  // text parts are not joined, or the default reasoning stops being medium.
  const base = { pi: undefined, purpose: "planning-oracle" as const, prompt: "p" };
  const ok = fakeRegistry({
    content: [{ type: "text", text: "a" }, { type: "thinking" }, { type: "text", text: "b" }],
  });
  assert.deepEqual(await askModelOnce({ ...base, registry: ok.registry, model: { id: "m" } }), { text: "a\nb" });
  assert.equal(ok.calls[0]!.options.reasoning, "medium");
  assert.deepEqual(await askModelOnce({ ...base, registry: ok.registry, model: undefined }), {
    unavailable: "no-model",
  });
  assert.deepEqual(await askModelOnce({ ...base, registry: {}, model: { id: "m" } }), { unavailable: "no-model" });
  assert.equal(ok.calls.length, 1);

  const controller = new AbortController();
  const stoppable = fakeRegistry(abortable);
  const pending = askModelOnce({
    ...base,
    registry: stoppable.registry,
    model: { id: "m" },
    signal: controller.signal,
  });
  controller.abort();
  assert.deepEqual(await pending, { unavailable: "stopped" });
  const aborted = AbortSignal.abort();
  assert.deepEqual(await askModelOnce({ ...base, registry: ok.registry, model: { id: "m" }, signal: aborted }), {
    unavailable: "stopped",
  });

  const error = fakeRegistry(text("partial", { stopReason: "error", errorMessage: "rate limited" }));
  assert.deepEqual(await askModelOnce({ ...base, registry: error.registry, model: { id: "m" } }), {
    unavailable: "provider-error",
    detail: "rate limited",
  });
  const empty = fakeRegistry(text(""));
  assert.deepEqual(await askModelOnce({ ...base, registry: empty.registry, model: { id: "m" } }), {
    unavailable: "no-answer",
  });
  const thrown = fakeRegistry(async () => {
    throw new Error("socket closed");
  });
  assert.deepEqual(await askModelOnce({ ...base, registry: thrown.registry, model: { id: "m" } }), {
    unavailable: "failed",
    detail: "socket closed",
  });
  const throwsAtCall = {
    streamSimple: () => {
      throw new Error("bad model");
    },
  };
  assert.deepEqual(await askModelOnce({ ...base, registry: throwsAtCall, model: { id: "m" } }), {
    unavailable: "failed",
    detail: "bad model",
  });
});
