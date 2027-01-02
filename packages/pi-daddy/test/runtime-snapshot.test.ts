import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { finishDelegationOperation, operationFinalScope } from "../extensions/delegation-operations.ts";
import { join } from "node:path";
import { after, test } from "node:test";
import { tempDir, cleanupTempDirs } from "./tmp.ts";
import { registerRuntimeSnapshot, RUNTIME_SNAPSHOT_EVENT } from "../extensions/runtime-snapshot.ts";
import type { GrantsSession } from "../extensions/session.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DASHBOARD_SOURCE_EVENT, type DashboardSourceRegistrationReply } from "../src/kernel/dashboard-observation.ts";
after(cleanupTempDirs);
const windowsFileOnly = process.platform === "win32" && process.arch === "x64";
test("trusted bridge reports actual owner facts, rejects caller identity and survives replacing a reload registration", async () => {
  const root = await tempDir("runtime-bridge-"),
    prior = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const pi = {
    events: {
      on: (name: string, fn: (value: unknown) => void) => {
        const set = listeners.get(name) ?? new Set();
        set.add(fn);
        listeners.set(name, set);
        return () => set.delete(fn);
      },
      emit: (name: string, value: unknown) => {
        for (const fn of listeners.get(name) ?? []) fn(value);
      },
    },
  } as unknown as ExtensionAPI;
  const session = {
    depth: 1,
    reloadLifecycle: { root: {} },
    executor: { kind: "process" },
    capacity: { reserved: 0 },
  } as unknown as GrantsSession;
  const ctx = { cwd: root, sessionManager: { getSessionId: () => "actual-session" } } as unknown as ExtensionContext;
  const deliveryOwner = () => {
    const replies: { assertMayContinue(): Promise<void> }[] = [];
    pi.events.emit("pi-daddy:delivery-task:v1", {
      version: 1,
      sessionId: "actual-session",
      cwd: root,
      reply: (receipt: (typeof replies)[number]) => replies.push(receipt),
    });
    return replies;
  };
  const snapshot = (sessionId = "actual-session") =>
    new Promise<any>((resolve) =>
      pi.events.emit(RUNTIME_SNAPSHOT_EVENT, {
        version: 1,
        requestId: "request",
        sessionId,
        cwd: root,
        outstandingExecutionIds: [],
        reply: resolve,
      }),
    );
  const assertReloadedListeners = () => {
    assert.equal(listeners.has("pi-daddy:bookie-choice-controls:v1"), true);
    assert.equal(listeners.has("pi.task-dispatch.v1.bind"), true);
    assert.equal(listeners.has("pi.task-history.v1.replay"), true);
    assert.equal(listeners.has("principal:task-usage:v1"), true);
    assert.equal(listeners.size, 12);
    for (const set of listeners.values()) assert.equal(set.size, 1, "one active handler per named event after reload");
  };
  try {
    const first = registerRuntimeSnapshot(pi, session);
    assert.deepEqual(deliveryOwner(), []);
    // The instance was constructed against the previous owner's published child environment.
    session.depth = 0;
    await first.bind(ctx);
    const initialOwners = deliveryOwner();
    assert.equal(initialOwners.length, 1);
    if (windowsFileOnly) {
      await assert.rejects(initialOwners[0]!.assertMayContinue(), /delivery session changed or is unavailable/);
      const status = await snapshot();
      assert.equal(status.state, "unknown");
      assert.equal(status.qualified, false);
      assert.equal(session.reloadLifecycle.runtimeSettlement, undefined);
      await registerRuntimeSnapshot(pi, session).bind(ctx);
      assertReloadedListeners();
      assert.equal((await snapshot()).qualified, false);
      return;
    }
    await initialOwners[0]!.assertMayContinue();
    const actual = await snapshot();
    assert.equal(actual.state, "idle");
    assert.equal(actual.qualified, true);
    assert.equal((await snapshot("forged-session")).state, "unknown");
    session.reloadLifecycle.runtimeSettlement!.begin("actual-owned-execution");
    const busy = await snapshot();
    assert.equal(busy.state, "busy");
    assert.deepEqual(busy.outstandingExecutionIds, ["actual-owned-execution"]);
    await session.reloadLifecycle.runtimeSettlement!.finish("actual-owned-execution", {
      state: "not-started",
      reason: "prelaunch refusal",
    });
    const settled = await snapshot();
    let publisher: Extract<DashboardSourceRegistrationReply, { ok: true }> | undefined;
    pi.events.emit(DASHBOARD_SOURCE_EVENT, {
      version: 1,
      sessionId: "actual-session",
      cwd: root,
      producer: "bookie-memory",
      producerVersion: "fixture",
      refresh: () => ({
        sequence: 0,
        items: [],
        inventory: {
          scope: "Current workspace",
          state: "available",
          summary: "Terminal-only project details",
          count: 1,
          limited: false,
          entries: [{ id: "note", title: "Private topic", summary: "DISPLAY-ONLY-CONTENT" }],
        },
      }),
      reply(value: DashboardSourceRegistrationReply) {
        assert.ok(value.ok);
        publisher = value;
      },
    });
    assert.ok(publisher);
    assert.equal(session.dashboardRefreshSources?.(), true);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(session.dashboardObservations?.()?.sources[0].inventory?.entries[0].summary, "DISPLAY-ONLY-CONTENT");
    assert.doesNotMatch(JSON.stringify(await snapshot()), /DISPLAY-ONLY-CONTENT|Private topic/);
    const replacement = registerRuntimeSnapshot(pi, session);
    await replacement.bind(ctx);
    assert.deepEqual(session.dashboardObservations?.()?.sources, []);
    assert.equal(publisher.publish({ sequence: 1, items: [] }), false);
    assertReloadedListeners();
    const newOwners = deliveryOwner();
    assert.equal(newOwners.length, 1);
    await assert.rejects(initialOwners[0]!.assertMayContinue(), /delivery session changed/);
    await newOwners[0]!.assertMayContinue();
    const reloaded = await snapshot();
    assert.equal(reloaded.ownerScope, settled.ownerScope);
    assert.equal(reloaded.evidenceDigest, settled.evidenceDigest);
    session.executor.refusal = "backend unqualified";
    assert.equal((await snapshot()).qualified, false);
    assert.equal((await snapshot()).state, "unknown");
    await replacement.bind({ ...ctx, cwd: join(root, "missing") });
    assert.equal(session.reloadLifecycle.runtimeSettlement, undefined);
    assert.equal((await snapshot()).state, "unknown");
    session.depth = 1;
    await replacement.bind(ctx);
    assert.deepEqual(deliveryOwner(), []);
    await assert.rejects(newOwners[0]!.assertMayContinue(), /delivery session changed/);
  } finally {
    if (prior === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = prior;
  }
});

test("operation bridge reads owner facts and refuses a different session or cwd", async () => {
  const { createAutoModeAuthority } = await import("../src/governance/auto-mode-policy.ts");
  const { OPERATION_STATUS_EVENT } = await import("../extensions/runtime-snapshot.ts");
  const root = await tempDir("operation-bridge-"),
    prior = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const pi = {
    events: {
      on(name: string, fn: (value: unknown) => void) {
        const set = listeners.get(name) ?? new Set();
        set.add(fn);
        listeners.set(name, set);
        return () => set.delete(fn);
      },
      emit(name: string, value: unknown) {
        for (const fn of listeners.get(name) ?? []) fn(value);
      },
    },
  } as unknown as ExtensionAPI;
  const auto = await createAutoModeAuthority({ enabled: false, source: "default" });
  let session = {
    ownerBound: true,
    autoMode: auto,
    reloadLifecycle: { root: {} },
    executor: { kind: "process" },
    capacity: { reserved: 0 },
  } as unknown as GrantsSession;
  const ctx = { cwd: root, sessionManager: { getSessionId: () => "actual" } } as unknown as ExtensionContext;
  const read = (sessionId = "actual", cwd = root, includeFinal = false, operationId = "review:one") =>
    new Promise<any>((reply) =>
      pi.events.emit(OPERATION_STATUS_EVENT, {
        version: 1,
        requestId: "lookup",
        operationId,
        includeFinal,
        sessionId,
        cwd,
        reply,
      }),
    );
  try {
    await registerRuntimeSnapshot(pi, session).bind(ctx);
    const absent = await read();
    if (windowsFileOnly) {
      assert.equal(absent.qualified, false);
      assert.equal(absent.operation, null);
      assert.equal(absent.final, undefined);
      assert.match(absent.reason, /operation owner is not ready/);
      return;
    }
    assert.equal(absent.qualified, true, "the lookup succeeded, unlike unavailable owner status");
    assert.equal(absent.operation, null);
    assert.match(absent.reason, /absent.*does not prove.*not started/);
    assert.equal(await auto.operations!.read("review:one"), null, "status must not fabricate recovery evidence");
    const claim = await auto.operations!.claim({
      operationId: "review:one",
      requestDigest: "a".repeat(64),
      executionId: "exec:actual",
      cwd: root,
      workspaceId: null,
    });
    const pending = await read();
    assert.equal(pending.qualified, true);
    assert.equal(pending.operation.state, "admitting");
    assert.equal(pending.operation.executionId, "exec:actual");
    assert.equal((await read("foreign")).qualified, false);
    assert.equal((await read("actual", "/wrong")).qualified, false);
    const final = (text: string) => ({
      state: "complete" as const,
      text,
      sessionId: "child",
      messageId: "message",
      leafId: "leaf",
      sha256: createHash("sha256").update(text).digest("hex"),
    });
    const finish = async (owned: typeof claim, text: string, scope = operationFinalScope(session)) => {
      const result = {
        ok: true,
        work: "succeeded",
        text,
        final: final(text),
        cwd: root,
        cleanup: {
          state: "settled",
          identity: { executionId: owned.operation.executionId, receiptPath: "/tmp/receipt" },
        },
      };
      await finishDelegationOperation(owned, result as never, session, scope);
      return result;
    };
    const text = "Verified report\n".repeat(8192); // Greater than the 64 KiB operation socket response bound.
    const original = await finish(claim, text);
    assert.equal((await read()).operation.state, "settled");
    assert.equal((await read()).final, undefined, "ordinary status never includes report text");
    assert.equal((await auto.operations!.read("review:one"))?.runtime?.final?.sha256, original.final.sha256);
    const retained = await read("actual", root, true);
    assert.equal(
      retained.final.text,
      text,
      "explicit in-process bridge transfers the full final without socket truncation",
    );
    assert.equal(retained.final.sha256, original.final.sha256);
    assert.equal((await read("foreign", root, true)).final, undefined);
    const previousSession = session;
    session = { ...previousSession } as GrantsSession; // A real extension reload constructs a new session object.
    assert.notEqual(session, previousSession);
    const replacement = registerRuntimeSnapshot(pi, session);
    await replacement.bind(ctx);
    assert.equal(listeners.get(OPERATION_STATUS_EVENT)?.size, 1);
    assert.equal((await read()).operation.executionId, "exec:actual");
    assert.equal(
      (await read("actual", root, true)).final.text,
      text,
      "native-owner lifecycle survives a new session object",
    );
    // Sixteen of the largest answers there can be fill the room; the first report is then the first to go.
    const secondText = "x".repeat(4 * 1024 * 1024);
    const largest = async (id: string) => {
      const owned = await auto.operations!.claim({
        operationId: id,
        requestDigest: "b".repeat(64),
        executionId: `exec:${id}`,
        cwd: root,
        workspaceId: null,
      });
      await finish(owned, secondText);
    };
    for (let index = 0; index < 15; index++) await largest(`review:big-${index}`);
    assert.equal((await read("actual", root, true)).final.text, text, "one large report does not push out the others");
    await largest("review:two");
    assert.equal(
      (await read("actual", root, true)).final.state,
      "unavailable",
      "bounded retention expires old observation explicitly",
    );
    assert.equal(original.final.text, text, "expiry never mutates the original child result");
    assert.equal((await read("actual", root, true, "review:two")).final.text, secondText);
    const oldScope = operationFinalScope(session);
    const late = await auto.operations!.claim({
      operationId: "review:late",
      requestDigest: "c".repeat(64),
      executionId: "exec:late",
      cwd: root,
      workspaceId: null,
    });
    await replacement.bind({ ...ctx, sessionManager: { getSessionId: () => "next-session" } } as ExtensionContext);
    assert.equal(
      (await read("next-session", root, true, "review:two")).final.state,
      "unavailable",
      "new session never inherits prior text",
    );
    await finish(late, "Old child finishing late.", oldScope);
    assert.equal((await read("next-session", root, true, "review:late")).final.state, "unavailable");
    for (let index = 0; index < 129; index++) {
      const tiny = await auto.operations!.claim({
        operationId: `tiny:${index}`,
        requestDigest: "d".repeat(64),
        executionId: `exec:tiny-${index}`,
        cwd: root,
        workspaceId: null,
      });
      await finish(tiny, "x");
    }
    assert.equal((await read("next-session", root, true, "tiny:0")).final.text, "x", "their number does not count");
    assert.equal((await read("next-session", root, true, "tiny:128")).final.text, "x");
    await auto.close();
    const unavailable = await read("next-session");
    assert.equal(unavailable.qualified, false);
    assert.equal(unavailable.operation, null);
    assert.match(unavailable.reason, /unavailable/);
  } finally {
    await auto.close();
    if (prior === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = prior;
  }
});

test("registerRuntimeSnapshot registers initiative_task at load time without attaching event listeners before bind", () => {
  const registeredTools: string[] = [];
  const attachedEvents: string[] = [];
  const pi = {
    registerTool: (tool: { name: string }) => registeredTools.push(tool.name),
    events: {
      on: (name: string) => {
        attachedEvents.push(name);
        return () => {};
      },
      emit: () => {},
    },
  } as unknown as ExtensionAPI;
  const session = {
    depth: 0,
    mayDelegate: true,
    reloadLifecycle: { root: {} },
    executor: { kind: "process" },
    capacity: { reserved: 0 },
  } as unknown as GrantsSession;
  registerRuntimeSnapshot(pi, session);
  assert.deepEqual(registeredTools, ["initiative_task"]);
  assert.deepEqual(attachedEvents, [], "an unbound discovery copy must not attach pi.events listeners");
});
