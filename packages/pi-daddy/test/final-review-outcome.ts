/** A native child review outcome for sign-off tests: a captured session that read each path in full. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ChildFinalCapture } from "../src/executors/child-final.ts";
import type { DelegationOutcome } from "../extensions/execute-child.ts";
import { tempDir } from "./tmp.ts";

export function exchange(
  file: string,
  id: string,
  args: Record<string, unknown> = {},
  error = false,
  text = "read output",
) {
  return [
    {
      role: "assistant",
      content: [{ type: "toolCall", id, name: "read", arguments: { path: file, ...args } }],
      stopReason: "toolUse",
      timestamp: 1,
    },
    {
      role: "toolResult",
      toolName: "read",
      toolCallId: id,
      isError: error,
      content: [{ type: "text", text }],
      timestamp: 2,
    },
  ];
}
export async function nativeOutcome(
  cwd: string,
  paths: string[],
  verdict = "VERDICT: PASS",
): Promise<DelegationOutcome> {
  const root = await tempDir("final-review-child-");
  const header = { type: "session", version: 3, id: randomUUID(), timestamp: new Date().toISOString(), cwd: root };
  const user = { role: "user", content: [{ type: "text", text: "Dedicated review" }], timestamp: 0 };
  const assistant = { role: "assistant", content: [{ type: "text", text: verdict }], stopReason: "stop", timestamp: 3 };
  const observed = await Promise.all(
    paths.map(async (path, i) => exchange(path, "r" + i, {}, false, await readFile(join(cwd, path), "utf8"))),
  );
  const messages = [user, ...observed.flat(), assistant];
  const file = join(root, "session.jsonl");
  const entries = [
    header,
    ...messages.map((message, i) => ({
      type: "message",
      id: String(i),
      parentId: i ? String(i - 1) : null,
      message,
      timestamp: header.timestamp,
    })),
  ];
  const serial = (values: unknown[]) => values.map((v) => JSON.stringify(v)).join("\n") + "\n";
  await writeFile(file, serial(entries));
  const capture = new ChildFinalCapture();
  capture.observe(
    Buffer.from(
      serial([
        header,
        { type: "agent_start" },
        ...messages.map((message) => ({ type: "message_end", message })),
        { type: "agent_settled" },
      ]),
    ),
  );
  const final = await capture.finish(file);
  assert.equal(final.state, "complete");
  const identity = {
    revision: 1 as const,
    executionId: "exec:test",
    nonce: "test",
    root,
    rootDevice: "1",
    rootInode: "2",
    bootId: "test",
    pidNamespace: "test",
    helperPid: 100,
    helperStartTicks: "3",
    helperSha256: "a".repeat(64),
    workerPid: 101,
    ownershipPath: join(root, "ownership"),
    receiptPath: join(root, "receipt"),
  };
  return {
    ok: true,
    exitCode: 0,
    work: "succeeded",
    text: verdict,
    final,
    granted: ["tool:read"],
    depth: 1,
    cleanup: {
      state: "settled",
      identity,
      receipt: {
        state: "settled",
        identity,
        workerCode: 0,
        workerSignal: 0,
        reason: "worker-exit",
        reapedAll: true,
      },
    },
    observation: { state: "complete", reasons: [] },
  };
}
