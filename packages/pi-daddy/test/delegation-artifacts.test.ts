import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { readOperationHistory } from "../src/governance/operation-artifacts.ts";
import { join } from "node:path";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { claimWithArtifact } from "../extensions/delegation-artifacts.ts";
import {
  bindOperationFinals,
  finishDelegationOperation,
  operationFinalScope,
} from "../extensions/delegation-operations.ts";
import { createAutoModeAuthority } from "../src/governance/auto-mode-policy.ts";
import {
  registerRuntimeSnapshot,
  OPERATION_HISTORY_EVENT,
  OPERATION_STATUS_EVENT,
} from "../extensions/runtime-snapshot.ts";
import type { GrantsSession } from "../extensions/session.ts";
after(cleanupTempDirs);
const requestFor = (cwd: string) => ({
  operationId: "generic:one",
  requestDigest: "a".repeat(64),
  executionId: "exec:one",
  cwd,
  workspaceId: null,
});
test("restart cannot dispatch a retained uncertain attempt or rewrite its changed request", async () => {
  const root = await tempDir("durable-election-"),
    prior = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  const first = await createAutoModeAuthority({ enabled: false, source: "default" });
  const next = await createAutoModeAuthority({ enabled: false, source: "default" });
  const session = (auto: typeof first) =>
    ({ autoMode: auto, reloadLifecycle: { root: {} } }) as unknown as GrantsSession;
  try {
    const original = session(first);
    bindOperationFinals(original, "parent", root);
    const request = requestFor(root);
    assert.equal((await claimWithArtifact(original, request, () => first.operations!.claim(request))).reused, false);
    await first.close();
    const restarted = session(next);
    bindOperationFinals(restarted, "parent", root);
    let attempts = 0;
    const elect = () => {
      attempts++;
      return next.operations!.claim(request);
    };
    const recovered = await claimWithArtifact(restarted, { ...request, executionId: "exec:replacement" }, elect);
    assert.equal(recovered.reused, true);
    assert.equal(recovered.operation.executionId, "exec:one");
    assert.equal(recovered.operation.state, "uncertain");
    assert.equal(recovered.finish, undefined);
    assert.equal(attempts, 0);
    assert.equal(await next.operations!.read(request.operationId), null);
    await assert.rejects(
      claimWithArtifact(restarted, { ...request, requestDigest: "b".repeat(64) }, elect),
      /identity conflict/,
    );
    assert.equal(attempts, 0);
  } finally {
    await first.close();
    await next.close();
    prior === undefined ? delete process.env.PI_CODING_AGENT_DIR : (process.env.PI_CODING_AGENT_DIR = prior);
  }
});
test("saved results survive owner loss without granting unsupported runtime authority", async () => {
  const root = await realpath(await tempDir("file-owner-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  const mode = await createAutoModeAuthority({ enabled: false, source: "default" });
  try {
    const calls = new Map<string, (value: any) => void>();
    const entries: any[] = [];
    const pi = {
      events: {
        emit(name: string, req: any) {
          if (name === "pi.task-history.v1.scope" && req.sessionId === owner.sessionId && req.cwd === root)
            req.accept({ projectId: "project", taskId: "task", revision: 1, assertCurrent: async () => {} });
          if (name === "principal:observation-check:v1") req.allow();
        },
        on: (name: string, fn: any) => {
          calls.set(name, fn);
          return () => calls.delete(name);
        },
      },
      appendEntry: (key: string, ref: any) => entries.push({ key, ref }),
    };
    const owner = { sessionId: "original", cwd: root };
    const session = {
      autoMode: mode,
      ownerBound: true,
      depth: 0,
      reloadLifecycle: { root: {} },
      executor: { kind: "process" },
      capacity: { reserved: 0 },
    } as unknown as GrantsSession;
    const request = requestFor(root);
    const query = (event: string, sessionId = owner.sessionId) =>
      new Promise<any>((reply) =>
        calls.get(event)!({
          version: 1,
          requestId: "check",
          sessionId,
          cwd: root,
          operationId: request.operationId,
          includeFinal: true,
          reply,
        }),
      );
    await registerRuntimeSnapshot(pi as never, session).bind({
      cwd: root,
      sessionManager: { getSessionId: () => owner.sessionId },
    } as never);
    const task = session.taskDispatch!;
    await task.captureUsage()!({
      wallMs: 5,
      reportedTokens: 11,
      tokens: { input: 6, output: 3, cacheRead: 2, cacheWrite: 0, unclassified: 0 },
      costUsd: 0,
      costIncomplete: true,
    });
    const ticket = await task.capture()!("live", root);
    const runtime = session.reloadLifecycle.runtimeSettlement;
    const wrong = runtime ? undefined : ({} as NonNullable<typeof runtime>);
    assert.throws(() => ticket.beforeRuntimeBegin!(wrong), /owner changed/);
    ticket.beforeRuntimeBegin!(runtime);
    assert.equal((await task.snapshot())?.outstanding, 1);
    assert.equal((await task.snapshot())?.usage?.reportedTokens, 11);
    session.depth = 1;
    assert.throws(() => ticket.beforeRuntimeBegin!(runtime), /owner changed/);
    assert.equal(task.captureUsage(), undefined);
    session.depth = 0;
    ticket.finish("settled");
    assert.equal((await task.snapshot())?.outstanding, 0);
    const claim = await claimWithArtifact(
      session,
      request,
      () => mode.operations!.claim(request),
      session.reloadLifecycle.operationFinals,
      { agent: "review", summary: "Check the customer update" },
    );
    const text = "The useful authored result. ".repeat(200);
    const final = {
      state: "complete",
      text,
      sessionId: "child",
      messageId: "message",
      leafId: "leaf",
      sha256: createHash("sha256").update(text).digest("hex"),
    };
    await finishDelegationOperation(
      claim,
      {
        ok: true,
        work: "succeeded",
        text,
        final,
        cwd: root,
        cleanup: {
          state: "settled",
          identity: { executionId: request.executionId, receiptPath: join(root, "receipt") },
        },
      } as never,
      session,
      operationFinalScope(session),
    );
    assert.equal(entries.length, 1);
    assert.equal(entries[0].key, "pi-daddy:operation-artifact:v1");
    assert.equal(entries[0].ref.producer, "pi-daddy");
    assert.equal(session.dashboardArtifacts?.[0]?.description?.summary, "Check the customer update");
    assert.equal(session.dashboardArtifacts?.[0]?.description?.content, "answer");
    assert.equal(session.dashboardArtifacts?.[0]?.executionId, request.executionId);
    assert.ok(JSON.stringify(entries).length < 2000);
    assert.doesNotMatch(JSON.stringify(entries), /authored result|Check the customer update/);
    if (process.platform === "win32") {
      assert.equal(session.reloadLifecycle.runtimeSettlement, undefined);
      const read = () => readOperationHistory(root, owner, request.operationId, true);
      const check = async () => {
        const status = await query(OPERATION_STATUS_EVENT);
        assert.equal(status.qualified, false);
        assert.equal(status.operation, null);
        assert.equal(status.final, undefined);
        for (const id of [owner.sessionId, "foreign"]) {
          const history = await query(OPERATION_HISTORY_EVENT, id);
          assert.equal(history.history, true);
          assert.equal(history.operation, null);
          assert.equal(history.final, undefined);
        }
        assert.equal(read()?.artifact?.manifest.sha256, entries[0].ref.manifest.sha256);
        assert.equal(read()?.final?.text, text);
        assert.equal(readOperationHistory(root, { ...owner, sessionId: "foreign" }, request.operationId), null);
      };
      await check();
      await mode.close();
      await check();
    } else {
      const live = await query(OPERATION_STATUS_EVENT);
      assert.equal(live.qualified, true);
      assert.equal(live.final.text, text);
      assert.equal(live.operation.artifact.producer, "pi-daddy");
      assert.equal(live.operation.artifact.manifest.sha256, entries[0].ref.manifest.sha256);
      const history = await query(OPERATION_HISTORY_EVENT);
      assert.equal(history.history, true);
      assert.equal(history.qualified, undefined);
      assert.equal(history.final.text, text);
      assert.equal(history.operation.artifact.manifest.sha256, live.operation.artifact.manifest.sha256);
      assert.equal((await query(OPERATION_HISTORY_EVENT, "foreign")).operation, null);
      await mode.close();
      assert.equal((await query(OPERATION_STATUS_EVENT)).qualified, false);
      assert.equal((await query(OPERATION_HISTORY_EVENT)).final.text, text);
    }
  } finally {
    await mode.close();
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  }
});

test("admission race cannot turn the original uncertain attempt into a later local no-start proof", async () => {
  const root = await tempDir("durable-race-"),
    prior = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  const auto = await createAutoModeAuthority({ enabled: false, source: "default" });
  const session = { autoMode: auto, reloadLifecycle: { root: {} } } as unknown as GrantsSession;
  try {
    bindOperationFinals(session, "parent", root);
    const request = { ...requestFor(root), executionId: "exec:loser" };
    const store = session.reloadLifecycle!.operationFinals!.artifacts!;
    let claims = 0;
    const raced = () => {
      claims++;
      return auto.operations!.claim(request).then((claim) => {
        assert.equal(store.admit({ ...request, executionId: "exec:winner" }).created, true);
        return claim;
      });
    };
    await assert.rejects(claimWithArtifact(session, request, raced), /already owns this attempt/);
    assert.equal((await auto.operations!.read(request.operationId))!.state, "not-started");
    const retry = await claimWithArtifact(session, { ...request, executionId: "exec:retry" }, raced);
    assert.equal(retry.operation.executionId, "exec:winner");
    assert.equal(retry.operation.state, "uncertain");
    assert.equal(retry.reused, true);
    assert.equal(retry.finish, undefined);
    assert.equal(claims, 1);
    assert.equal(store.history(request.operationId)!.operation.state, "uncertain");
  } finally {
    await auto.close();
    prior === undefined ? delete process.env.PI_CODING_AGENT_DIR : (process.env.PI_CODING_AGENT_DIR = prior);
  }
});
test("session ownership captured before admission cannot move across an awaited live election", async () => {
  const root = await tempDir("durable-owner-switch-"),
    prior = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  const auto = await createAutoModeAuthority({ enabled: false, source: "default" });
  const session = { autoMode: auto, reloadLifecycle: { root: {} } } as unknown as GrantsSession;
  try {
    bindOperationFinals(session, "parent", root);
    const request = requestFor(root),
      original = session.reloadLifecycle!.operationFinals!;
    await assert.rejects(
      claimWithArtifact(session, request, async () => {
        const claim = await auto.operations!.claim(request);
        bindOperationFinals(session, "new-parent", root);
        return claim;
      }),
      /owner changed during admission/,
    );
    assert.equal((await auto.operations!.read(request.operationId))!.state, "not-started");
    const retained = original.artifacts!.history(request.operationId)!;
    assert.equal(retained.operation.state, "not-started");
    assert.equal(retained.operation.runtime?.cleanup?.state, "not-started");
    assert.equal(retained.artifact?.owner.sessionId, "parent", "cleanup stays with original owner");
    assert.equal(retained.operation.executionId, request.executionId);
    assert.equal(session.reloadLifecycle!.operationFinals!.artifacts!.history(request.operationId), null);
  } finally {
    await auto.close();
    prior === undefined ? delete process.env.PI_CODING_AGENT_DIR : (process.env.PI_CODING_AGENT_DIR = prior);
  }
});
