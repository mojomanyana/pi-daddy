/**
 * One window of Pi for private-session.test.ts, without Pi: it leaves what Daddy leaves during a request with two
 * jobs, one finished and one still running, through the modules the extension uses. Every text carries FIXTURE_WORD.
 * Then it answers each line on its input: `work` runs one more job, anything else closes the window.
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { bindOperationFinals } from "../extensions/delegation-operations.ts";
import { captureWorkingTree } from "../extensions/request-snapshot.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { activitySessionFor } from "../src/executors/activity-session.ts";
import { clearLeftFolders, openPrivateFolder } from "../src/kernel/private-session.ts";
import { ActivityTimelineRecorder } from "../src/products/activity-timeline.ts";

const word = process.env.FIXTURE_WORD!;
const cwd = process.cwd();
const folder = openPrivateFolder();
await clearLeftFolders();

const session = { reloadLifecycle: {} } as unknown as GrantsSession;
bindOperationFinals(session, `session-${process.pid}`, cwd);
const reports = session.reloadLifecycle.operationFinals!.artifacts!;

async function job(id: string, finished: boolean) {
  const request = {
    operationId: id,
    executionId: `exec:${id}`,
    requestDigest: "a".repeat(64),
    cwd,
    workspaceId: null,
  };
  reports.admit(request);
  const recorder = new ActivityTimelineRecorder(cwd);
  await recorder.childStarted(request.executionId, undefined, "investigate", `Task ${word}`, "m", "off", word);
  const conversation = await activitySessionFor(["--print", "--no-session", " task"], request.executionId);
  writeFileSync(conversation.path, `${word}\n`);
  if (!finished) return;
  const text = `Report ${word}`;
  const identity = { sessionId: "child", messageId: "m", leafId: "l" };
  const final = { state: "complete" as const, ...identity, sha256: createHash("sha256").update(text).digest("hex") };
  const at = new Date().toISOString();
  reports.finish(request, {
    operation: {
      operationId: id,
      executionId: request.executionId,
      cwd,
      workspaceId: null,
      state: "settled",
      startedAt: at,
      updatedAt: at,
      runtime: { work: "succeeded", final, cleanup: { state: "settled" } },
    },
    final: { ...final, text },
  });
  await recorder.childFinished(request.executionId, undefined, "investigate", text, "completed");
  await conversation.dispose();
}

const recorder = new ActivityTimelineRecorder(cwd);
await recorder.start(`Question ${word}`);
await recorder.finish(`Answer ${word}`);
if (!captureWorkingTree(cwd)) throw Error("the project could not be pictured");
await job("done", true);
await job("running", false);
console.log(JSON.stringify({ folder }));

let count = 0;
for await (const line of createInterface({ input: process.stdin })) {
  if (line !== "work") break;
  await job(`more-${++count}`, true);
  console.log(JSON.stringify({ folder }));
}
process.exit(0);
