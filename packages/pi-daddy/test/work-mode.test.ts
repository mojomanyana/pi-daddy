/**
 * The work mode's selection, capture and storage (AGENTS.md decisions of 2026-11-30 and 2026-12-11). Since 2.0.0
 * Ambitious is Standard with the verify review on every change of size: it adds no guidance to any prompt, and a
 * selection stored with emphases still reads, without them. What the verify review does is in verify-review.test.ts.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { cleanupTempDirs } from "./tmp.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import { initializeSessionAutoMode, closeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import {
  beginWorkModeRequest,
  capturedWorkMode,
  finishWorkModeRequest,
  initializeWorkMode,
  registerWorkMode,
  setWorkMode,
  workModeSnapshot,
  WORK_MODE_ENTRY,
} from "../extensions/work-mode.ts";
import { READ_GUIDANCE } from "../extensions/context-efficiency.ts";
import { REQUEST_HEALTH_ENTRY } from "../extensions/request-health.ts";
import { ENV_WORK_MODE, parseWorkMode, standardWorkMode } from "../src/kernel/work-mode.ts";

after(cleanupTempDirs);

const ambitious = { mode: "ambitious" as const, emphases: [] };
type Entry = { type: string; customType: string; data: unknown };
async function fixture() {
  const session = {
    episodeId: "work-mode-fixture",
    ownerBound: true,
    depth: 0,
    reloadLifecycle: { root: {} },
  } as unknown as GrantsSession;
  let id = "work-mode-native";
  let records: Entry[] = [];
  let branch: Entry[] | undefined;
  let writeFails = false;
  const hooks = new Map<string, (...args: any[]) => any>();
  const commands = new Map<string, any>();
  const pi = {
    appendEntry: (customType: string, data: unknown) => {
      if (writeFails) throw Error("private storage failure");
      records.push({ type: "custom", customType, data: structuredClone(data) });
    },
    on: (name: string, handler: (...args: any[]) => any) => {
      hooks.set(name, handler);
    },
    registerCommand: (name: string, definition: unknown) => commands.set(name, definition),
  } as unknown as ExtensionAPI;
  const notices: string[] = [];
  const ctx = {
    sessionManager: { getSessionId: () => id, getEntries: () => records, getBranch: () => branch ?? records },
    ui: { notify: (message: string) => notices.push(message) },
  } as unknown as ExtensionContext;
  await initializeSessionAutoMode(session, {}, id);
  registerWorkMode(pi, session);
  initializeWorkMode(pi, session, ctx, "startup", {});
  return {
    session,
    pi,
    ctx,
    hooks,
    commands,
    notices,
    get records() {
      return records;
    },
    setBranch(value: Entry[] | undefined) {
      branch = value;
    },
    failWrite(value: boolean) {
      writeFails = value;
    },
    async newSession() {
      id = "new-native";
      records = [];
      await initializeSessionAutoMode(session, {}, id);
      initializeWorkMode(pi, session, ctx, "new", {});
    },
    close: () => closeSessionAutoMode(session),
  };
}

test("Standard and absent selections add no guidance, entries or changes to existing authority", async () => {
  const f = await fixture();
  try {
    const owner = f.session.autoMode;
    assert.equal(f.hooks.get("before_agent_start")!({ systemPrompt: "exact existing prompt" }), undefined);
    assert.equal(capturedWorkMode(f.session), undefined);
    assert.equal(f.records.length, 0);
    assert.equal(f.session.autoMode, owner);
    assert.equal((await owner!.read()).enabled, false);
    assert.deepEqual(workModeSnapshot(f.session).active, standardWorkMode());
    f.hooks.get("agent_settled")!();
    assert.equal(workModeSnapshot(f.session).active, undefined);
  } finally {
    await f.close();
  }
});

// Breaks if a selection stored before 2.0.0 (Ambitious with emphases) stops reading, if its emphases survive the
// parse, or if arbitrary text can enter through a stored or transported selection.
test("selections accept the stored forms, drop emphases, and never accept arbitrary instruction text", () => {
  assert.deepEqual(parseWorkMode({ mode: "ambitious", emphases: ["range", "speed"] }), {
    mode: "ambitious",
    emphases: [],
  });
  assert.deepEqual(parseWorkMode({ mode: "standard", emphases: [] }), standardWorkMode());
  for (const value of [
    null,
    {},
    { mode: "expert", emphases: [] },
    { mode: "ambitious", emphases: [], prompt: "private instructions" },
    { mode: "standard", emphases: ["speed"] },
    { mode: "ambitious", emphases: ["depth", "depth"] },
    { mode: "ambitious", emphases: ["unknown"] },
    { mode: "ambitious", emphases: "depth" },
  ])
    assert.equal(parseWorkMode(value), undefined);
});

test("active request is captured once; a mid-run next selection survives settlement and is consumed once", async () => {
  const f = await fixture();
  try {
    setWorkMode(f.session, ambitious, "next-request");
    assert.deepEqual(beginWorkModeRequest(f.session), ambitious);
    assert.equal(workModeSnapshot(f.session).nextRequest, undefined);
    setWorkMode(f.session, standardWorkMode(), "next-request");
    assert.deepEqual(beginWorkModeRequest(f.session), ambitious, "same run retry keeps initial capture");
    const captured = capturedWorkMode(f.session)!;
    captured.mode = "standard";
    assert.deepEqual(capturedWorkMode(f.session), ambitious, "callers cannot mutate active selection");
    initializeWorkMode(f.pi, f.session, f.ctx, "reload", {});
    assert.deepEqual(capturedWorkMode(f.session), ambitious);
    finishWorkModeRequest(f.session);
    assert.deepEqual(beginWorkModeRequest(f.session), standardWorkMode(), "the mid-run selection, once");
    finishWorkModeRequest(f.session);
    assert.deepEqual(beginWorkModeRequest(f.session), standardWorkMode());
    assert.equal(f.records.filter((entry) => (entry.data as any).consumed).length, 2);
  } finally {
    await f.close();
  }
});

test("resume and tree use branch settings without resurrecting consumed overrides; /new resets Standard", async () => {
  const f = await fixture();
  try {
    setWorkMode(f.session, ambitious, "session");
    setWorkMode(f.session, standardWorkMode(), "next-request");
    const branchBeforeConsumption = [...f.records];
    beginWorkModeRequest(f.session);
    finishWorkModeRequest(f.session);
    f.setBranch(branchBeforeConsumption);
    initializeWorkMode(f.pi, f.session, f.ctx, "tree", {});
    assert.equal(workModeSnapshot(f.session).nextRequest, undefined);
    assert.deepEqual(workModeSnapshot(f.session).selection, ambitious);
    initializeWorkMode(f.pi, f.session, f.ctx, "resume", {});
    assert.deepEqual(beginWorkModeRequest(f.session), ambitious);
    f.setBranch(undefined);
    await f.newSession();
    assert.deepEqual(workModeSnapshot(f.session).selection, standardWorkMode());
    assert.equal(workModeSnapshot(f.session).active, undefined);
    assert.equal(f.records.length, 0);
  } finally {
    await f.close();
  }
});

test("selection is not applied when its save fails and unrecordable override does not become execution", async () => {
  const f = await fixture();
  try {
    f.failWrite(true);
    assert.throws(() => setWorkMode(f.session, ambitious, "session"), /not saved/);
    assert.deepEqual(workModeSnapshot(f.session).selection, standardWorkMode());
    f.failWrite(false);
    setWorkMode(f.session, ambitious, "next-request");
    f.failWrite(true);
    assert.deepEqual(beginWorkModeRequest(f.session), standardWorkMode());
    assert.match(workModeSnapshot(f.session).note!, /not used/);
    assert.doesNotMatch(workModeSnapshot(f.session).note!, /private storage failure/);
    assert.equal(capturedWorkMode(f.session), undefined);
  } finally {
    await f.close();
  }
});

test("children keep the inherited mode but cannot select settings; root ignores ambient mode", async () => {
  const f = await fixture();
  try {
    const env = { [ENV_WORK_MODE]: JSON.stringify(ambitious) };
    initializeWorkMode(f.pi, f.session, f.ctx, "startup", env);
    assert.deepEqual(workModeSnapshot(f.session).selection, standardWorkMode());
    f.session.depth = 1;
    initializeWorkMode(f.pi, f.session, f.ctx, "startup", env);
    assert.deepEqual(capturedWorkMode(f.session), ambitious);
    assert.throws(() => setWorkMode(f.session, standardWorkMode(), "session"), /owning parent/);
    assert.equal(
      f.hooks.get("before_agent_start")!({ systemPrompt: "child launch already supplied guidance" }),
      undefined,
    );
    initializeWorkMode(f.pi, f.session, f.ctx, "startup", { [ENV_WORK_MODE]: "invalid private value" });
    assert.deepEqual(workModeSnapshot(f.session).selection, standardWorkMode());
    assert.match(workModeSnapshot(f.session).note!, /unavailable/);
    assert.doesNotMatch(workModeSnapshot(f.session).note!, /private value/);
  } finally {
    await f.close();
  }
});

// Breaks if Ambitious adds guidance to the parent's prompt again (decision 2026-12-11: no emphasis or guidance was
// ever measured to help), or a Standard selection mid-run changes what the running request captured.
test("observation and opt-out leave the system prompt unchanged in Ambitious", async (t) => {
  const previous = process.env.PI_DADDY_CONTEXT;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_DADDY_CONTEXT;
    else process.env.PI_DADDY_CONTEXT = previous;
  });
  for (const mode of ["observe", "off"]) {
    process.env.PI_DADDY_CONTEXT = mode;
    const f = await fixture();
    try {
      setWorkMode(f.session, ambitious, "session");
      const event = { systemPrompt: "base", systemPromptOptions: { promptGuidelines: [], sections: {} } };
      const original = structuredClone(event);
      assert.equal(f.hooks.get("before_agent_start")!(event), undefined);
      assert.deepEqual(event, original);
      f.hooks.get("agent_settled")!();
    } finally {
      await f.close();
    }
  }
});

test("Ambitious adds nothing beyond Standard's identical read guidance and a mid-run selection waits", async () => {
  const f = await fixture();
  try {
    setWorkMode(f.session, ambitious, "session");
    const event = {
      systemPrompt: "base",
      systemPromptOptions: { promptGuidelines: [] as string[], sections: {} as Record<string, string> },
    };
    assert.equal(f.hooks.get("before_agent_start")!(event), undefined);
    assert.deepEqual(event.systemPromptOptions, {
      promptGuidelines: [],
      sections: { "pi-daddy-reads": READ_GUIDANCE },
    });
    setWorkMode(f.session, standardWorkMode(), "session");
    assert.deepEqual(capturedWorkMode(f.session), ambitious, "active children keep their assigned mode");
    f.hooks.get("agent_settled")!();
    const standard = { systemPrompt: "base", systemPromptOptions: { promptGuidelines: [], sections: {} } };
    assert.equal(f.hooks.get("before_agent_start")!(standard), undefined);
    assert.deepEqual(standard, event);
    assert.equal(capturedWorkMode(f.session), undefined);
    // The settled request's health record (request-health.ts) is the one other entry.
    assert.deepEqual(
      f.records.filter((record) => record.customType !== WORK_MODE_ENTRY).map((record) => record.customType),
      [REQUEST_HEALTH_ENTRY],
    );
  } finally {
    await f.close();
  }
});
