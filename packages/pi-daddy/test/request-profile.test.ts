/** The request profile, recorded in shadow (extensions/request-profile.ts; decision 2026-12-06). */
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { featureOn } from "../extensions/features.ts";
import { MODEL_USAGE_ENTRY } from "../extensions/model-usage.ts";
import {
  PROFILE_MAX_BOUNDARIES,
  REQUEST_PROFILE_ENTRY,
  profileModel,
  profileRecord,
  registerRequestProfile,
  type ProfileState,
} from "../extensions/request-profile.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { PLAN_NOT_STARTED_MESSAGE } from "../extensions/work-mode.ts";
import { askDecisions } from "../src/products/decision-classifier.ts";
import {
  ABSTAIN,
  PROFILE_KINDS,
  PROFILE_REPLIES,
  PROFILE_REPLY_CHARS,
  PROFILE_REQUEST_CHARS,
  boundaryQuestions,
  boundaryState,
  choiceOf,
  clauseQuestions,
  clauseState,
  openingQuestions,
  openingState,
  probabilityOf,
} from "../src/products/request-profile.ts";

const saved = { ...process.env };
afterEach(() => {
  for (const name of ["PI_DADDY_FEATURES", "PI_DADDY_PROFILE_MODEL", "PI_CODING_AGENT_DIR"])
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
});

const MODEL = "llama/kev";
const PROMPT = "Add floorArea to area.cjs. It must throw on an empty outline. Use the key sk-abcdefghijklmnop1234.";

test("the questions offer the harness's own categories and one yes/no per numbered sentence", () => {
  // Breaks if: a category the harness acts on is missing from a question, a choice has no way to abstain, the sizes
  // drift from the ones the worker is told, or a sentence gets no question of its own.
  const opening = openingQuestions();
  assert.deepEqual(Object.keys(opening.kind.criteria), [...PROFILE_KINDS, ABSTAIN]);
  assert.deepEqual(Object.keys(opening.size.criteria), ["small", "medium", "large", ABSTAIN]);
  const boundary = boundaryQuestions();
  assert.deepEqual(Object.keys(boundary.reply.criteria), [...PROFILE_REPLIES, ABSTAIN]);
  assert.equal(boundary.review.type, "bool");
  const clauses = clauseQuestions(3);
  assert.deepEqual(Object.keys(clauses), ["c1", "c2", "c3"]);
  assert.match(clauses.c2!.instructions, /sentence 2 /);
  assert.ok(Object.values(clauses).every((question) => question.type === "bool"));
  assert.deepEqual(clauseQuestions(0), {});
});

test("what the decision model is sent is bounded, and a long reply keeps its start and its end", () => {
  // Breaks if: a pasted specification or a long final answer is sent whole, or the end of a reply (where it says
  // how it stopped) is cut away.
  assert.equal(openingState("x".repeat(PROFILE_REQUEST_CHARS + 50)).request.length, PROFILE_REQUEST_CHARS);
  assert.deepEqual(clauseState("r", ["one", "y".repeat(400)]).sentences, ["1. one", `2. ${"y".repeat(300)}`]);
  const long = boundaryState({ request: "r", reply: `START${"z".repeat(3000)}END`, edits: 2, runs: 1 });
  assert.ok(long.reply.length <= PROFILE_REPLY_CHARS + 10);
  assert.match(long.reply, /^START/);
  assert.match(long.reply, /END$/);
  assert.match(long.filesChanged, /^2 edit/);
  assert.match(long.commandsRun, /^1 shell/);
  assert.equal(boundaryState({ request: "r", reply: "short", edits: 0, runs: 0 }).reply, "short");
});

test("an answer outside what was offered is read as no answer", () => {
  // Breaks if: an invented label or a number outside [0, 1] is recorded as if the model had answered.
  assert.equal(choiceOf("plan", PROFILE_KINDS), "plan");
  assert.equal(choiceOf(ABSTAIN, PROFILE_KINDS), ABSTAIN);
  assert.equal(choiceOf("refactor", PROFILE_KINDS), null);
  assert.equal(choiceOf(undefined, PROFILE_KINDS), null);
  assert.equal(probabilityOf(0.666), 0.67);
  assert.equal(probabilityOf(1.2), null);
  assert.equal(probabilityOf("0.5"), null);
  assert.equal(probabilityOf(Number.NaN), null);
});

test("several questions go to the classifier in one call and each answer comes back under its own key", async () => {
  // Breaks if: a profile costs one call per question, a choice and a probability are mixed up, or a question the
  // model left out is reported as answered.
  const calls: any[] = [];
  const registry = {
    getModelOfType: (_type: string, provider: string, id: string) => ({ provider, id }),
    classify: async (_model: unknown, context: any) => {
      calls.push(context);
      return {
        provider: "llama",
        model: "kev",
        stopReason: "stop",
        answers: { kind: { type: "choice", choice: "change" }, c1: { type: "bool", probability: 0.9 } },
      };
    },
  };
  const questions = { ...openingQuestions(), ...clauseQuestions(1) };
  const asked = await askDecisions(registry as never, MODEL, { request: "r" }, questions, AbortSignal.timeout(1000));
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0].questions), ["kind", "size", "c1"]);
  assert.deepEqual(asked, { answers: { kind: "change", size: undefined, c1: 0.9 }, model: "llama/kev" });
  await assert.rejects(askDecisions(registry as never, "nomodel", {}, questions, AbortSignal.timeout(1000)));
});

test("the feature is on only when named itself, and its model comes from the environment", () => {
  // Breaks if: `all` starts sending requests to the decision model's provider, or the named model is ignored.
  assert.equal(featureOn("profile", { PI_DADDY_FEATURES: "all" }), false);
  assert.equal(featureOn("profile", { PI_DADDY_FEATURES: "ledger, Profile" }), true);
  assert.equal(featureOn("ledger", { PI_DADDY_FEATURES: "profile" }), false);
  const env = { PI_CODING_AGENT_DIR: "/nonexistent-profile-dir", PI_DADDY_PROFILE_MODEL: ` ${MODEL} ` };
  assert.equal(profileModel(env).model, MODEL);
  assert.equal(typeof profileModel(env).threshold, "number");
  assert.deepEqual(profileModel({ PI_CODING_AGENT_DIR: "/nonexistent-profile-dir" }), { threshold: null });
});

const blank = (given: Partial<ProfileState> = {}): ProfileState => ({
  model: MODEL,
  threshold: 0.5,
  request: "r",
  clauses: [],
  opening: {},
  clauseAnswers: {},
  boundaries: [],
  skipped: 0,
  edits: 0,
  runs: 0,
  lastReply: "",
  ...given,
});
const said = { type: "message", message: { role: "assistant", content: [] } };
const hidden = (customType: string) => ({ type: "custom_message", customType, content: "", display: false });

test("the record sets each reply's reading beside what the harness did after it", () => {
  // Breaks if: a reply sent on as an unstarted plan, one continued for another reason and the one the request
  // settled on are not told apart, a missing answer is recorded as an answer, or a call that gave none is not named.
  const branch = [said, hidden(PLAN_NOT_STARTED_MESSAGE), said, hidden("pi-daddy-requirements-check"), said];
  const record = profileRecord(
    blank({
      clauses: ["a", "b"],
      opening: { answers: { kind: "change", size: "huge" }, ms: 40 },
      clauseAnswers: { answers: { c1: 0.91, c2: 0.049 }, ms: 55 },
      boundaries: [
        { index: 1, asked: { answers: { reply: "announcement", review: 0.2 }, ms: 30 } },
        { index: 3, asked: { answers: { reply: "finished" }, ms: 70 } },
        { index: 5, asked: {} },
      ],
      skipped: 2,
      edits: 3,
      runs: 4,
      stated: "medium",
    }),
    branch,
  );
  assert.deepEqual(record, {
    v: 1,
    model: MODEL,
    threshold: 0.5,
    kind: "change",
    size: null,
    clauses: [0.91, 0.05],
    boundaries: [
      { reply: "announcement", review: 0.2, harness: "sent-on" },
      { reply: "finished", review: null, harness: "continued" },
      { reply: null, review: null, harness: "settled" },
    ],
    boundariesSkipped: 2,
    facts: { edits: 3, runs: 4, statedSize: "medium", clauseCount: 2 },
    unavailable: ["boundary"],
    ms: { opening: 40, clauses: 55, boundary: 70 },
  });
  const silent = profileRecord(blank({ clauses: ["a", "b"] }), []);
  assert.deepEqual(silent.unavailable, ["opening", "clauses"]);
  assert.deepEqual(silent.clauses, []);
  assert.deepEqual(silent.ms, { opening: null, clauses: null, boundary: null });
  assert.deepEqual(profileRecord(blank({ model: undefined, threshold: null }), []).unavailable, ["no-model"]);
});

/** A fake Pi that keeps every handler in order, a classifier that answers after a tick, and what was recorded. */
function wired(session: GrantsSession, classify?: (context: any) => Promise<any> | any) {
  const hooks = new Map<string, ((...args: any[]) => any)[]>();
  const entries: { customType: string; data: any }[] = [];
  const sent: any[] = [];
  const pi = {
    appendEntry: (customType: string, data: unknown) => void entries.push({ customType, data }),
    on: (name: string, handler: (...args: any[]) => any) => void hooks.set(name, [...(hooks.get(name) ?? []), handler]),
  };
  const answers = (context: any) =>
    "reply" in context.questions
      ? { reply: { type: "choice", choice: "finished" }, review: { type: "bool", probability: 0.31 } }
      : "kind" in context.questions
        ? { kind: { type: "choice", choice: "change" }, size: { type: "choice", choice: "small" } }
        : Object.fromEntries(
            Object.keys(context.questions).map((key, i) => [key, { type: "bool", probability: i ? 0.9 : 0.2 }]),
          );
  const branch: unknown[] = [];
  const ctx = {
    modelRegistry: {
      getModelOfType: (_type: string, provider: string, id: string) => ({ provider, id }),
      classify: async (_model: unknown, context: any) => {
        sent.push(context);
        await new Promise((resolve) => setImmediate(resolve));
        const given = classify ? await classify(context) : answers(context);
        return { provider: "llama", model: "kev", stopReason: "stop", answers: given };
      },
    },
    sessionManager: { getBranch: () => branch },
  };
  registerRequestProfile(pi as unknown as ExtensionAPI, session);
  const emit = async (name: string, event: object = {}) => {
    let last: unknown;
    for (const handler of hooks.get(name) ?? []) last = await handler(event, ctx);
    return last;
  };
  const reply = async (text: string) => {
    await emit("message_end", { message: { role: "assistant", content: [{ type: "text", text }] } });
    branch.push(said);
  };
  const profiles = () => entries.filter((entry) => entry.customType === REQUEST_PROFILE_ENTRY).map((e) => e.data);
  return { emit, reply, entries, sent, branch, profiles };
}
const owner = () => ({ depth: 0 }) as GrantsSession;
const on = () => {
  process.env.PI_DADDY_FEATURES = "profile";
  process.env.PI_DADDY_PROFILE_MODEL = MODEL;
  process.env.PI_CODING_AGENT_DIR = "/nonexistent-profile-dir";
};

test("a request is read as it begins and at each stop, and one record is written when it has settled", async () => {
  // Breaks if: the request waits for the decision model before it starts, a secret in the request reaches the
  // model's provider, the calls go unrecorded in the session's usage, the record is written before the answers are
  // in, or anything is returned to Pi that could steer the request.
  on();
  const pi = wired(owner());
  assert.equal(await pi.emit("before_agent_start", { prompt: PROMPT }), undefined);
  assert.equal(pi.profiles().length, 0, "nothing is recorded while the request runs");
  await pi.emit("tool_execution_start", { toolName: "write", toolCallId: "a" });
  await pi.emit("tool_execution_start", { toolName: "bash", toolCallId: "b" });
  await pi.reply("Size: small\nI will add the function.");
  assert.equal(await pi.emit("agent_before_settle", { outcome: "completed", entries: [] }), undefined);
  pi.branch.push(hidden(PLAN_NOT_STARTED_MESSAGE));
  await pi.reply("Added floorArea and ran the test: 3 passed.");
  assert.equal(await pi.emit("agent_before_settle", { outcome: "completed", entries: [] }), undefined);
  await pi.emit("agent_settled", {});

  const [record, ...more] = pi.profiles();
  assert.equal(more.length, 0);
  assert.deepEqual(
    [record.model, record.kind, record.size, record.clauses, record.unavailable],
    [MODEL, "change", "small", [0.2, 0.9, 0.9], []],
  );
  assert.deepEqual(record.boundaries, [
    { reply: "finished", review: 0.31, harness: "sent-on" },
    { reply: "finished", review: 0.31, harness: "settled" },
  ]);
  assert.deepEqual(record.facts, { edits: 1, runs: 1, statedSize: "small", clauseCount: 3 });
  assert.equal(pi.sent.length, 4, "one call for kind and size, one for the sentences, one for each stop");
  assert.ok(pi.sent.every((context) => !JSON.stringify(context.state).includes("sk-abcdefghijklmnop1234")));
  assert.match(pi.sent[0].state.request, /REDACTED/);
  assert.equal(pi.sent[3].state.reply, "Added floorArea and ran the test: 3 passed.");
  const usage = pi.entries.filter((entry) => entry.customType === MODEL_USAGE_ENTRY);
  assert.ok(usage.length >= 4 && usage.every((entry) => entry.data.purpose === "request-profile"));
  // The record comes after its calls' usage, so the health line computed next counts them.
  assert.equal(pi.entries.at(-1)!.customType, REQUEST_PROFILE_ENTRY);

  await pi.emit("agent_settled", {});
  assert.equal(pi.profiles().length, 1, "a second settle writes nothing");
});

test("nothing is asked or recorded unless the feature is named, and never for a child session", async () => {
  // Breaks if: the request text leaves the session for a decision model the user did not turn on, or a delegated
  // child's request is profiled.
  process.env.PI_DADDY_PROFILE_MODEL = MODEL;
  for (const features of [undefined, "all", "ledger,acceptance"]) {
    if (features === undefined) delete process.env.PI_DADDY_FEATURES;
    else process.env.PI_DADDY_FEATURES = features;
    const pi = wired(owner());
    await pi.emit("before_agent_start", { prompt: PROMPT });
    await pi.reply("Done.");
    await pi.emit("agent_before_settle", {});
    await pi.emit("agent_settled", {});
    assert.deepEqual([pi.sent.length, pi.entries.length], [0, 0], String(features));
  }
  on();
  for (const session of [{ depth: 1 }, { depth: 0, ownExecutionId: "x" }]) {
    const pi = wired(session as GrantsSession);
    await pi.emit("before_agent_start", { prompt: PROMPT });
    await pi.reply("Done.");
    await pi.emit("agent_before_settle", {});
    await pi.emit("agent_settled", {});
    assert.deepEqual([pi.sent.length, pi.entries.length], [0, 0]);
  }
});

test("a decision model that is missing, fails or answers nonsense is recorded as such and never stops the request", async () => {
  // Breaks if: a classifier outage throws into Pi's hooks, a failed call is recorded as an answer, a named feature
  // with no model leaves no trace, or an aborted request leaves a half record.
  on();
  delete process.env.PI_DADDY_PROFILE_MODEL;
  const none = wired(owner());
  await none.emit("before_agent_start", { prompt: PROMPT });
  await none.reply("Done.");
  await none.emit("agent_before_settle", {});
  await none.emit("agent_settled", {});
  assert.deepEqual(
    [none.sent.length, none.profiles()[0].unavailable, none.profiles()[0].boundaries],
    [0, ["no-model"], []],
  );

  on();
  const failing = wired(owner(), (context) => {
    if ("kind" in context.questions) throw new Error("provider down");
    if ("reply" in context.questions) return { reply: { type: "choice", choice: "celebration" } };
    return {};
  });
  await failing.emit("before_agent_start", { prompt: PROMPT });
  await failing.reply("Done.");
  await failing.emit("agent_before_settle", {});
  await failing.emit("agent_settled", {});
  const [record] = failing.profiles();
  assert.deepEqual(record.unavailable, ["opening"]);
  assert.deepEqual([record.kind, record.size, record.clauses], [null, null, [null, null, null]]);
  assert.deepEqual(record.boundaries, [{ reply: null, review: null, harness: "settled" }]);

  const aborted = wired(owner());
  await aborted.emit("before_agent_start", { prompt: PROMPT });
  await aborted.reply("Done.");
  await aborted.emit("agent_settled", { aborted: true });
  assert.equal(aborted.profiles().length, 0);
});

test("a request that stops many times has only its first replies read, and the rest counted", async () => {
  // Breaks if: a request held again and again makes a decision call at every stop without limit.
  on();
  const pi = wired(owner());
  await pi.emit("before_agent_start", { prompt: "Fix it." });
  for (let i = 0; i < PROFILE_MAX_BOUNDARIES + 2; i++) {
    await pi.reply(`Attempt ${i}.`);
    await pi.emit("agent_before_settle", {});
  }
  await pi.emit("agent_settled", {});
  const [record] = pi.profiles();
  assert.equal(record.boundaries.length, PROFILE_MAX_BOUNDARIES);
  assert.equal(record.boundariesSkipped, 2);
  assert.equal(record.clauses.length, 0, "a one-sentence request has no numbered list");
  assert.equal(pi.sent.length, 1 + PROFILE_MAX_BOUNDARIES);
});
