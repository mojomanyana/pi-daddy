import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { claimWithArtifact } from "../extensions/delegation-artifacts.ts";
import { finishDelegationOperation, operationFinalScope } from "../extensions/delegation-operations.ts";
import { createAutoModeAuthority } from "../src/governance/auto-mode-policy.ts";
import { readOperationHistory } from "../src/governance/operation-artifacts.ts";
import {
  registerRuntimeSnapshot,
  OPERATION_HISTORY_EVENT,
  OPERATION_STATUS_EVENT,
} from "../extensions/runtime-snapshot.ts";
import type { GrantsSession } from "../extensions/session.ts";
after(cleanupTempDirs);

test(
  "Windows keeps the verified artifact without granting live or historical runtime authority",
  { skip: process.platform !== "win32" && "Windows native file ownership" },
  async () => {
    assert.equal(process.platform, "win32");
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
      const request = {
        operationId: "generic:one",
        executionId: "exec:one",
        requestDigest: "a".repeat(64),
        cwd: root,
        workspaceId: null,
      };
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
      ticket.beforeRuntimeBegin!(undefined);
      assert.equal((await task.snapshot())?.outstanding, 1);
      assert.equal((await task.snapshot())?.usage?.reportedTokens, 11);
      session.depth = 1;
      assert.throws(() => ticket.beforeRuntimeBegin!(undefined), /owner changed/);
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
      assert.equal(session.reloadLifecycle.runtimeSettlement, undefined);
      assert.equal(entries.length, 1);
      assert.equal(entries[0].key, "pi-daddy:operation-artifact:v1");
      assert.equal(entries[0].ref.producer, "pi-daddy");
      assert.equal(session.dashboardArtifacts?.[0]?.description?.summary, "Check the customer update");
      assert.equal(session.dashboardArtifacts?.[0]?.description?.content, "answer");
      assert.equal(session.dashboardArtifacts?.[0]?.executionId, request.executionId);
      assert.ok(JSON.stringify(entries).length < 2000);
      assert.doesNotMatch(JSON.stringify(entries), /authored result|Check the customer update/);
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
    } finally {
      await mode.close();
      if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = previous;
    }
  },
);
