import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createHash } from "node:crypto";
import { writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { dashboardFile, dashboardOlder, dashboardSelectedDetail } from "../src/products/dashboard-file-cache.ts";
import { dashboardFrame } from "../src/products/dashboard-cli.ts";
import { createDashboardDisplayControls } from "../src/products/dashboard-display-controls.ts";
import type { DashboardSessionSnapshot } from "../src/products/dashboard-session-client.ts";
import { readRecords } from "../src/governance/record.ts";
import { recordLinesOf } from "./record-fixtures.ts";
import {
  ActivityTimelineRecorder,
  defaultActivityTimelinePath,
  parseActivityTimeline,
  activityTaskKey,
} from "../src/products/activity-timeline.ts";
import { tempDir, cleanupTempDirs } from "./tmp.ts";
after(cleanupTempDirs);
test("metadata cache bounds reads and refreshes changed or missing files without rewriting them", async () => {
  const root = await tempDir("dashboard-cache-"),
    path = join(root, "metadata");
  await writeFile(path, "first");
  assert.equal(await dashboardFile(path, 1000), "first");
  await writeFile(path, "second");
  assert.equal(await dashboardFile(path, 1100), "first", "one second display cache is explicit");
  assert.equal(await dashboardFile(path, 2100), "second");
  assert.equal(dashboardOlder(path), 0);
  const line = "x".repeat(1023) + "\n";
  await writeFile(path, "the oldest line\n" + line.repeat(9 * 1024));
  const newest = await dashboardFile(path, 3200);
  assert.ok(newest.startsWith("xxx") && newest.length <= 8 * 1024 * 1024 && newest.length % 1024 === 0);
  assert.equal(dashboardOlder(path), 16 + 9 * 1024 * 1024 - newest.length);
  await rm(path);
  await assert.rejects(dashboardFile(path, 4300), { code: "ENOENT" });
});

/** A project's activity file: `requests` of 65 KB each, as 40 skills and 30 tool calls write them. */
function activityFile(requests: { rootId: string; taskId: string }[]) {
  const digest = createHash("sha256").update("a skill").digest("hex");
  const events: object[] = [];
  for (const [index, request] of requests.entries()) {
    const at = new Date(Date.UTC(2026, 10, 1) + index * 60_000).toISOString();
    const event = (kind: string, more: object) =>
      events.push({ version: 1, id: `e${events.length}`, kind, at, episodeId: "episode", ...request, ...more });
    event("task_started", { dashboardSummary: `Work on ${request.taskId}`, agent: "builder" });
    for (let i = 0; i < 40; i++)
      event("skill_available", { skill: { name: `skill-${i}`, source: `/skills/${"s".repeat(160)}${i}`, digest } });
    for (let i = 0; i < 60; i++)
      event("tool_started", { tool: "read", cwd: "/work", dashboardSummary: "Read a project file" });
    event("task_finished", { outcome: "completed" });
  }
  return recordLinesOf("activity", ...events);
}
// Breaks if the panel beside Pi goes back to showing nothing once the project's activity file is over 2 MiB, which
// took about thirty requests, or if older work of the session itself is left out without a word.
test("a large activity file still shows this session, and says when older work of it is not shown", async () => {
  const cwd = await tempDir("dashboard-large-"),
    path = join(cwd, "activity.jsonl");
  const draw = (rootId: string, taskId: string) => {
    const screen = createDashboardDisplayControls(false, true).screen;
    screen.destination = "work" as never;
    const observedAt = "2026-11-04T12:00:00.000Z";
    const session = {
      rows: [],
      cost: null,
      auto: { enabled: false, source: "session" },
      pendingApprovals: [],
      activity: { rootId, taskId, path },
      observation: {
        version: 1,
        sessionId: "owner",
        cwd,
        generation: "one",
        sequence: 1,
        observedAt,
        capture: { transcripts: false, diagnostics: false },
        resources: { scope: "owner-process", sampledAt: observedAt, rssBytes: 1, hostHealth: "unknown" },
        sources: [],
      },
    } as unknown as DashboardSessionSnapshot;
    return dashboardFrame({ cwd, ledgerPath: path, width: 130, height: 60, screen, session, connected: true });
  };
  const requests = Array.from({ length: 190 }, (_, i) => ({ rootId: "other-session", taskId: `old-${i}` }));
  requests.push({ rootId: "this-session", taskId: "mine" });
  const text = activityFile(requests);
  assert.ok(text.length > 9 * 1024 * 1024, String(text.length));
  await writeFile(path, text);
  const mine = await draw("this-session", "mine");
  assert.doesNotMatch(mine, /unavailable|damaged|not shown/i);
  assert.match(mine, /Work on mine/);
  assert.doesNotMatch(mine, /Work on old/);
  assert.match(
    await draw("other-session", "old-189"),
    /Older work of this session is not shown\. In a terminal, pi-daddy/,
  );
  // The whole file is still checked from its first record.
  assert.equal(readRecords(text).damage, null);
  const cut = text.slice(text.indexOf("\n") + 1);
  assert.equal(readRecords(cut).damage?.reason, "sequence gap");
  assert.equal(readRecords(cut, true).damage, null);
});
test("retained bodies are read once per explicit selection and revalidated for a new selection", async () => {
  const root = await tempDir("dashboard-selected-"),
    recorder = new ActivityTimelineRecorder(root, {
      PI_DADDY_ACTIVITY_ROOT: "selected-root",
      PI_DADDY_ACTIVITY_CONTENT: "on",
    });
  await recorder.start("private selected prompt");
  await recorder.finish("private selected final");
  const path = defaultActivityTimelinePath(root),
    task = parseActivityTimeline(await readFile(path, "utf8")).tasks[0]!;
  const key = activityTaskKey(task.rootId, task.id),
    selection = { field: "final" as const };
  assert.equal((await dashboardSelectedDetail(selection, path, key)).text, "private selected final");
  await rm(path);
  assert.equal(
    (await dashboardSelectedDetail(selection, path, key)).text,
    "private selected final",
    "same visible snapshot does not re-read on redraw",
  );
  await assert.rejects(dashboardSelectedDetail({ field: "final" }, path, key));
});
