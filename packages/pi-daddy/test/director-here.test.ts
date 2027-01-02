/**
 * The package Director is the one that speaks to the user when it leads the window (extensions/director-here.ts).
 * Then Daddy says nothing of its own: no status entries, no ordinary start lines, no health message and no review that
 * it demands. Warnings, errors, "governance off" and the push for a plan that was only announced stay. Without
 * Director every line is what it was; each test here runs both ways.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after } from "node:test";
import type { AgentBeforeSettleEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { registerActivityTimeline } from "../extensions/activity-timeline.ts";
import { directorHere, tellDirector } from "../extensions/director-here.ts";
import { readRequestStart } from "../extensions/final-review.ts";
import grantsExtension from "../extensions/grants.ts";
import {
  recordRequestHealth,
  REQUEST_HEALTH_ENTRY,
  REQUEST_HEALTH_EVENT,
  requestHealth,
} from "../extensions/request-health.ts";
import { createGrantsSession, type GrantsSession } from "../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { registerWebDashboard } from "../extensions/web-dashboard.ts";
import {
  initializeWorkMode,
  PLAN_NOT_STARTED_MESSAGE,
  registerWorkMode,
  setWorkMode,
} from "../extensions/work-mode.ts";
import { saveGrant } from "../src/governance/grant-store.ts";
import { directorEvents } from "./director-fixture.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { toolSources } from "./tool-sources-fixture.ts";

after(cleanupTempDirs);

const main = { depth: 0, ownerBound: true };

// Breaks if Daddy goes quiet beside a Director that stays out or fails, or speaks beside one that is older than `leads`.
test("Director leads when it answers and does not say that it stays out", () => {
  const ask = (leads?: (() => unknown) | null) => directorHere(directorEvents(leads), main);
  assert.equal(ask(), true, "an answer without `leads`");
  assert.equal(
    ask(() => true),
    true,
  );
  assert.equal(
    ask(() => false),
    false,
  );
  assert.equal(
    ask(() => undefined),
    false,
  );
  assert.equal(ask(null), false, "nobody answers");
  assert.equal(directorHere({}, main), false, "a host without an event bus");
});

// Breaks if an error in another package reaches the user through Pi's bus, or stops what Daddy was doing.
test("an error in Director's answer counts as no Director, without a word", (t) => {
  const written = t.mock.method(console, "error", () => {});
  const failing = () => {
    throw new Error("not ready");
  };
  assert.equal(directorHere(directorEvents(failing), main), false);
  const events = { emit: failing } as unknown as ExtensionAPI["events"];
  assert.equal(directorHere({ events }, main), false);
  assert.equal(written.mock.callCount(), 0);
});

// Breaks if Daddy takes a line for said that nobody said, or has one said by a Director that stays out.
test("a line counts as said only when Director leads and takes it", () => {
  const said: string[][] = [];
  const tell = (leads: (() => unknown) | null | undefined, answer: unknown, window: object = main) =>
    tellDirector(
      directorEvents(leads, (...line) => (said.push(line), answer)),
      window,
      "a line",
      "warning",
    );
  assert.equal(tell(undefined, true), true);
  assert.deepEqual(said.splice(0), [["a line", "warning"]]);
  for (const answer of [false, undefined, "yes"])
    assert.equal(
      tell(() => true, answer),
      false,
    );
  said.length = 0;
  assert.equal(
    tell(() => false, true),
    false,
  );
  assert.equal(tell(null, true), false);
  assert.equal(tell(undefined, true, { depth: 1, ownerBound: true }), false);
  assert.deepEqual(said, []);
  assert.equal(tellDirector(directorEvents(), main, "a line", "info"), false, "a Director without `tell`");
});

// Breaks if the answer is kept: Director may stay out of the next session of the same window.
test("Director is asked every time", () => {
  let leads = true;
  const pi = directorEvents(() => leads);
  assert.equal(directorHere(pi, main), true);
  leads = false;
  assert.equal(directorHere(pi, main), false);
  assert.equal(pi.asked(), 2);
});

// Breaks if a sub-agent asks, or if the window forgets Director between /new or /reload and its own session_start:
// until then Daddy reads the marks that it wrote for its sub-agents as its own.
test("only the main window asks, also while it is loaded again", () => {
  const pi = directorEvents();
  assert.equal(directorHere(pi, undefined), false, "the observer in a sub-agent has no session");
  assert.equal(directorHere(pi, { depth: 1, ownerBound: true }), false);
  assert.equal(directorHere(pi, { depth: 0, ownerBound: true, ownExecutionId: "child" }), false);
  assert.equal(directorHere(pi, { depth: 1, ownerBound: false, ownExecutionId: "child" }), false);
  assert.equal(pi.asked(), 0);
  assert.equal(directorHere(pi, { depth: 1, ownerBound: false }), true, "loaded again, not yet bound");
});

const environment = (t: { after(fn: () => unknown): void }, values: Record<string, string>) => {
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  for (const key of Object.keys(process.env)) if (key.startsWith("PI_DADDY_")) delete process.env[key];
  Object.assign(process.env, values);
};

/** Starts a window through the real hooks and returns what Daddy says, and what it writes into the status line. */
async function startUp(
  t: { after(fn: () => unknown): void },
  events: ExtensionAPI["events"] | undefined,
  env: Record<string, string> = {},
  prepare: (cwd: string) => Promise<unknown> = async () => {},
  others: { name: string; path: string }[] = [],
) {
  const cwd = await tempDir("director-here-project-");
  environment(t, { PI_CODING_AGENT_DIR: await tempDir("director-here-agent-"), PI_DADDY_AUTO: "0", ...env });
  await prepare(cwd);
  const conversation = (file: string) => ({
    getSessionId: () => file,
    getSessionFile: () => file,
    getBranch: () => [],
    getEntries: () => [],
  });
  const said: { message: string; level?: string }[] = [];
  const status = new Map<string, string | undefined>();
  const load = () => {
    const hooks = new Map<string, Function[]>();
    const api = {
      events,
      on: (name: string, fn: Function) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
      registerTool: () => {},
      registerCommand: () => {},
      getAllTools: () => [
        ...toolSources(["read", "write", "bash", "delegate"]),
        ...others.map(({ name, path }) => ({ name, sourceInfo: { source: "local", path } })),
      ],
      getActiveTools: () => ["read", "write", "bash", "delegate"],
      setActiveTools: () => {},
    };
    grantsExtension(api as never, createGrantsSession(undefined));
    return async (name: string, event: object) => {
      const answers: any[] = [];
      for (const hook of hooks.get(name) ?? []) answers.push(await hook(event, ctx));
      return answers;
    };
  };
  const ctx = {
    cwd,
    mode: "tui",
    hasUI: true,
    sessionManager: conversation("first"),
    ui: {
      notify: (message: string, level?: string) => said.push({ message, level }),
      select: async () => undefined,
      setStatus: (key: string, text: string | undefined) => status.set(key, text),
      setWidget: () => {},
    },
    modelRegistry: { find: () => undefined, getAvailable: () => [] },
  };
  const window = { fire: load() };
  await window.fire("session_start", { reason: "startup" });
  t.after(() => window.fire("session_shutdown", { reason: "quit" }));
  return {
    status,
    heard: () => said.splice(0),
    fire: (name: string, event: object) => window.fire(name, event),
    /** /reload keeps the conversation, /new begins one with another file. Pi loads the packages again for both. */
    again: async (reason: "reload" | "new") => {
      await window.fire("session_shutdown", { reason, ...(reason === "new" ? { targetSessionFile: "second" } : {}) });
      if (reason === "new") ctx.sessionManager = conversation("second");
      window.fire = load();
      await window.fire("session_start", { reason, ...(reason === "new" ? { previousSessionFile: "first" } : {}) });
    },
  };
}
const ON = "Pi Daddy is on. /grants shows permissions and sub-agents.";
const ACTIVITY = "pi-daddy activity: local observation on (metadata only); governance is unchanged.";
const OFF = "grants: governance off by PI_DADDY_GOVERNANCE; observation and the local timeline remain independent.";
const messages = (said: { message: string }[]) => said.map((each) => each.message);

test("the ordinary start lines are Director's to say, also after /reload and /new", async (t) => {
  const led = await startUp(t, directorEvents().events);
  assert.deepEqual(led.heard(), []);
  for (const command of ["reload", "new"] as const) {
    assert.equal(process.env.PI_DADDY_DEPTH, "1", "the mark that Daddy writes for its sub-agents");
    await led.again(command);
    assert.deepEqual(led.heard(), [], `/${command}: the mark does not make the window one of them`);
    await led.fire("agent_start", {});
    assert.deepEqual(
      [...led.status.values()].filter((text) => text !== undefined),
      [],
    );
  }
});

test("without Director nothing changes: the start lines", async (t) => {
  for (const events of [undefined, directorEvents(null).events, directorEvents(() => false).events]) {
    const window = await startUp(t, events);
    assert.deepEqual(messages(window.heard()), [ACTIVITY, ON]);
    for (const command of ["reload", "new"] as const) {
      await window.again(command);
      assert.deepEqual(messages(window.heard()), [ACTIVITY, ON]);
    }
  }
});

// Breaks if quiet hides what the user has to know: a limit that did not take effect, or that nothing is limited.
test("warnings and governance off are said with Director too", async (t) => {
  const off = { PI_DADDY_GOVERNANCE: "off" };
  assert.deepEqual(messages((await startUp(t, directorEvents().events, off)).heard()), [OFF]);
  assert.deepEqual(messages((await startUp(t, undefined, off)).heard()), [ACTIVITY, `${ON}\n${OFF}`]);
  const broken = { PI_DADDY_MAX_DEPTH: "two" };
  const warned = (await startUp(t, directorEvents().events, broken)).heard();
  assert.equal(warned.length, 1);
  assert.equal(warned[0]!.level, "warning");
  assert.match(warned[0]!.message, /PI_DADDY_MAX_DEPTH could not be read/);
});

test("saved permissions are restored without a line; PI_DADDY_VERBOSE=1 still shows the full report", async (t) => {
  const stored = (cwd: string) => saveGrant(cwd, ["tool:read", "tool:delegate"]);
  const restored = "Pi Daddy restored this project's saved permissions.";
  assert.deepEqual((await startUp(t, directorEvents().events, {}, stored)).heard(), []);
  assert.deepEqual(messages((await startUp(t, undefined, {}, stored)).heard()), [ACTIVITY, `${ON}\n${restored}`]);
  const asked = messages((await startUp(t, directorEvents().events, { PI_DADDY_VERBOSE: "1" }, stored)).heard());
  assert.equal(asked[0], ACTIVITY);
  assert.match(asked[1]!, /grants: depth 0\/4, holding \[tool:delegate, tool:read\]/);
});

// Breaks if an error of the activity record is swallowed together with its ordinary line.
test("a failure of the activity record is still a warning", async (t) => {
  for (const events of [undefined, directorEvents().events]) {
    environment(t, { PI_CODING_AGENT_DIR: await tempDir("director-here-agent-") });
    const cwd = await tempDir("director-here-project-");
    const session = {
      ...main,
      get activityRootId(): string {
        throw new Error("no place for the record");
      },
    };
    let start: Function | undefined;
    const said: { message: string; level?: string }[] = [];
    const pi = {
      events,
      on: (name: string, fn: Function) => (name === "session_start" ? (start = fn) : undefined),
      registerTool: () => {},
    };
    registerActivityTimeline(pi as never, session);
    await start!({}, { cwd, ui: { notify: (message: string, level?: string) => said.push({ message, level }) } });
    assert.equal(said.length, 1);
    assert.equal(said[0]!.level, "warning");
  }
});

// Breaks if Daddy refuses the one tool with which Director starts its sub-agents, or lets another package's tool of the
// same name past the refusal: that one would start sub-agents that no grant limits.
test("Director's own subagent is let through, and no other tool that starts sub-agents", async (t) => {
  const director = "/packages/pi-director/index.js";
  const tools = (subagent: string) => [
    { name: "steps", path: director },
    { name: "subagent", path: subagent },
  ];
  const refusal = async (events: ExtensionAPI["events"] | undefined, from: string, toolName = "subagent") => {
    const window = await startUp(t, events, {}, undefined, tools(from));
    const answers = await window.fire("tool_call", { toolName, toolCallId: "c", input: {} });
    return answers.find((answer) => answer?.block)?.reason;
  };
  const leads = () => directorEvents().events;
  assert.equal(await refusal(leads(), director), undefined);
  const refused = /"subagent" spawns sub-agents outside this session's governance/;
  assert.match(await refusal(leads(), "/extensions/subagent/index.ts"), refused, "another package's tool");
  assert.match(await refusal(directorEvents(() => false).events, director), refused, "Director stays out");
  assert.match(await refusal(undefined, director), refused, "nobody answers");
  assert.match(await refusal(leads(), director, "Agent"), /"Agent" spawns sub-agents outside/);
});

// Breaks if Daddy's entries stay beside Director's status line, or the ones it wrote before are left standing.
test("the status line has no entries of Daddy when Director leads", async (t) => {
  const entries = async (events: ExtensionAPI["events"] | undefined) => {
    const window = await startUp(t, events);
    await window.fire("agent_start", {});
    return window.status;
  };
  const led = await entries(directorEvents().events);
  assert.deepEqual(
    [...led.values()].filter((text) => text !== undefined),
    [],
  );
  for (const events of [undefined, directorEvents(() => false).events])
    assert.match((await entries(events)).get("pi-daddy") ?? "", /^Daddy · Standard/);
});

test("Director may take the window over later, then the entries go", async (t) => {
  environment(t, { PI_CODING_AGENT_DIR: await tempDir("director-here-agent-") });
  let leads = false;
  const hooks = new Map<string, Function[]>();
  const pi = {
    events: directorEvents(() => leads).events,
    on: (name: string, fn: Function) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
    registerCommand: () => {},
    registerShortcut: () => {},
  };
  const status = new Map<string, string | undefined>();
  const session = { ...main, episodeId: "footer", reloadLifecycle: { root: {} } } as unknown as GrantsSession;
  registerWebDashboard(pi as never, session);
  const ctx = {
    cwd: await tempDir("director-here-project-"),
    hasUI: true,
    ui: { notify: () => {}, setStatus: (key: string, text: string | undefined) => status.set(key, text) },
  };
  const working = async () => {
    for (const hook of hooks.get("agent_start") ?? []) await hook({}, ctx);
  };
  await working();
  assert.match(status.get("pi-daddy") ?? "", /^Daddy/);
  leads = true;
  await working();
  assert.equal(status.get("pi-daddy"), undefined);
  assert.equal(status.get("pi-daddy-activity"), undefined);
});

/** The owning window's work mode, as test/verify-review.test.ts builds it: a real checkout and a `review` sub-agent. */
async function working(t: { after(fn: () => unknown): void }, events: ExtensionAPI["events"] | undefined) {
  environment(t, { PI_CODING_AGENT_DIR: await tempDir("director-here-agent-"), PI_DADDY_FEATURES: "" });
  const cwd = await tempDir("director-here-checkout-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd });
  git("init", "--quiet");
  await writeFile(join(cwd, "app.ts"), "one\n");
  git("add", ".");
  git("commit", "-qm", "base");
  const session = {
    ...main,
    episodeId: "director-here",
    reloadLifecycle: { root: {} },
    mayDelegate: true,
    maxDepth: 3,
    definitions: new Map([["review", { allowedTools: "read, grep, find, ls" }]]),
  } as unknown as GrantsSession;
  const hooks = new Map<string, (...args: any[]) => any>();
  const records: { type: string; customType: string; data: any }[] = [];
  const shown: any[] = [];
  const active = ["read", "tool_search"];
  const pi = {
    events,
    appendEntry: (customType: string, data: unknown) => records.push({ type: "custom", customType, data }),
    sendMessage: (message: unknown) => shown.push(message),
    on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
    registerCommand: () => {},
    getActiveTools: () => [...active],
    setActiveTools: (names: string[]) => active.splice(0, active.length, ...names),
    getAllTools: () => [{ name: "delegate" }, { name: "read" }],
  } as unknown as ExtensionAPI;
  const ctx = {
    sessionManager: { getSessionId: () => "native", getEntries: () => records, getBranch: () => records },
    ui: { notify: () => {} },
    cwd,
    model: { provider: "fixture", id: "active" },
  } as unknown as ExtensionContext;
  await initializeSessionAutoMode(session, {}, "native");
  t.after(() => closeSessionAutoMode(session));
  registerWorkMode(pi, session);
  initializeWorkMode(pi, session, ctx, "startup", {});
  const boundary = { outcome: "completed", entries: [], continue: false } as unknown as AgentBeforeSettleEvent;
  return {
    session,
    active,
    shown,
    health: () => records.filter((record) => record.customType === REQUEST_HEALTH_ENTRY),
    start: (prompt: string) => {
      hooks.get("before_agent_start")!({ prompt, systemPromptOptions: { sections: {} } }, ctx);
      return readRequestStart(session);
    },
    say: (text: string) =>
      hooks.get("message_end")!({ message: { role: "assistant", content: [{ type: "text", text }] } }, ctx),
    call: (toolName: string, input: object) =>
      hooks.get("tool_call")!({ type: "tool_call", toolCallId: "c", toolName, input }, ctx),
    change: async () => {
      for (const file of ["app.ts", "lib.ts"])
        await writeFile(join(cwd, file), Array.from({ length: 80 }, () => `${Math.random()}\n`).join(""));
    },
    settle: async () => {
      const held = (await hooks.get("agent_before_settle")!({ ...boundary }, ctx)) as any;
      records.push(...(held?.entries ?? []));
      return held;
    },
    settled: () => hooks.get("agent_settled")!({ aborted: false }, ctx),
  };
}

// Breaks if Daddy still demands its own review beside Director, who decides about the check itself, or if it no longer
// does without Director: when the user asks for one, in Ambitious, and with the feature `verify`.
test("Daddy demands no review when Director leads, whatever switched it on", async (t) => {
  const reasons = {
    asked: { prompt: "Build the limiter, then have it reviewed" },
    ambitious: { prompt: "Build the limiter", mode: "ambitious" as const },
    verify: { prompt: "Build the limiter", features: "verify" },
  };
  for (const [name, reason] of Object.entries(reasons) as [
    string,
    { prompt: string; mode?: "ambitious"; features?: string },
  ][])
    for (const leads of [true, false]) {
      const f = await working(t, directorEvents(() => leads).events);
      process.env.PI_DADDY_FEATURES = reason.features ?? "";
      if (reason.mode) setWorkMode(f.session, { mode: reason.mode, emphases: [] }, "session");
      await f.start(reason.prompt);
      f.say("Size: medium. Wrote the code.");
      await f.change();
      const held = await f.settle();
      if (leads) assert.equal(held, undefined, name);
      else assert.equal(held?.entries.at(-1).customType, "pi-daddy-final-review", name);
      assert.equal(f.active.includes("delegate"), !leads, `${name}: delegate is not offered for a review of its own`);
      f.settled();
    }
});

test("a plan that was only announced is sent on with and without Director", async (t) => {
  for (const leads of [true, false]) {
    const f = await working(t, directorEvents(() => leads).events);
    await f.start("Write lru.cjs");
    f.say("Size: small (one file). I’ll add `lru.cjs` and run a quick demonstration.");
    const sent = await f.settle();
    assert.equal(sent?.continue, true);
    assert.equal(sent.entries.at(-1).customType, PLAN_NOT_STARTED_MESSAGE);
    f.settled();
    assert.equal(f.health().length, 1, "the record is kept");
    assert.match(f.health()[0]!.data.flags.join(), /announcing a plan/);
    assert.equal(f.shown.length, leads ? 0 : 1, "the message is Daddy's only without Director");
  }
});

// Breaks if quiet drops the record or the dashboard's event together with the message.
test("a quiet health record is written and sent to the dashboard, and shown nowhere", (t) => {
  const branch = [{ type: "custom_message", customType: PLAN_NOT_STARTED_MESSAGE }];
  const measured = requestHealth(branch, 1000, 0);
  assert.equal(measured.flags.length, 1, "something is off");
  const written = t.mock.method(process.stderr, "write", () => true);
  const outcome = (options: object) => {
    const { events } = directorEvents(null);
    const seen = { entries: 0, events: 0, messages: 0, stderr: 0 };
    events.on(REQUEST_HEALTH_EVENT, () => seen.events++);
    const before = written.mock.callCount();
    const pi = { events, appendEntry: () => void seen.entries++, sendMessage: () => void seen.messages++ };
    recordRequestHealth(pi, measured, { print: true, ...options });
    seen.stderr = written.mock.callCount() - before;
    return seen;
  };
  assert.deepEqual(outcome({ quiet: true }), { entries: 1, events: 1, messages: 0, stderr: 0 });
  assert.deepEqual(outcome({}), { entries: 1, events: 1, messages: 1, stderr: 1 });
});

// Breaks if Director's own review jobs use up the rounds that the model may start, or are refused by its limits, or if
// a number that only looks like Director's gets past the limits where Director does not lead.
test("Director's jobs are no review rounds of the model", async (t) => {
  const job = { agent: "review", operation_id: "director:s:1:1" };
  const led = await working(t, directorEvents().events);
  await led.start("Build the limiter");
  led.say("Size: small");
  assert.equal(led.call("delegate", { agent: "review" })?.block, true, "the model's own review is still refused");
  assert.equal(led.call("delegate", job), undefined);
  led.say("Size: large");
  for (let i = 0; i < 3; i++) assert.equal(led.call("delegate", job), undefined);
  assert.equal(led.call("delegate", { agent: "review" }), undefined, "the model's one round is still there");
  assert.match(led.call("delegate", { agent: "review" }).reason, /already had 1 review round/);
  assert.equal(led.call("delegate", job), undefined);
  led.settled();
  const alone = await working(t, undefined);
  await alone.start("Build the limiter");
  alone.say("Size: small");
  const refused = alone.call("delegate", { agent: "review" });
  assert.equal(refused?.block, true);
  assert.deepEqual(alone.call("delegate", job), refused);
  alone.settled();
});
