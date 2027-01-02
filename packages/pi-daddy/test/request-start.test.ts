/**
 * When the start of a request is read (readRequestStart, extensions/final-review.ts; 2026-12-29): before the first tool
 * call that could change the working copy, and only then. It used to be read as every request began, so "Thanks!" cost
 * seven to eleven Git commands and froze the window meanwhile: about a second in a small project, three to six in one
 * with 24,000 files.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { REQUEST_HEALTH_ENTRY, SNAPSHOT_FAILED_FLAG } from "../extensions/request-health.ts";
import { initializeWorkMode, registerWorkMode } from "../extensions/work-mode.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

/** A session's real request hooks in a real repository, and the Git commands they run (Git's own trace). */
async function window(t: { after(fn: () => unknown): void }, depth = 0) {
  const cwd = await tempDir("request-start-");
  const trace = await tempDir("request-start-trace-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd });
  git("init", "--quiet");
  await writeFile(join(cwd, "app.ts"), "export const app = 1;\n");
  git("add", ".");
  git("commit", "-qm", "base");
  const session = {
    episodeId: "request-start",
    ownerBound: true,
    depth,
    mayDelegate: true,
    maxDepth: 3,
    definitions: new Map([["review", { allowedTools: "read" }]]),
    reloadLifecycle: { root: {} },
  } as unknown as GrantsSession;
  const hooks = new Map<string, ((event: object, ctx: unknown) => unknown)[]>();
  const health: { flags: string[] }[] = [];
  const pi = {
    on: (name: string, hook: never) => hooks.set(name, [...(hooks.get(name) ?? []), hook]),
    registerCommand: () => {},
    sendMessage: () => {},
    appendEntry: (type: string, data: never) => type === REQUEST_HEALTH_ENTRY && health.push(data),
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd,
    sessionManager: { getSessionId: () => "request-start", getEntries: () => [], getBranch: () => [] },
    ui: { notify: () => {} },
  } as unknown as ExtensionContext;
  await initializeSessionAutoMode(session, {}, "request-start");
  registerWorkMode(pi, session);
  initializeWorkMode(pi, session, ctx, "startup", {});
  /** As Pi does: one hook after the other, each awaited. */
  const run = async (name: string, event: object) => {
    let result: unknown;
    for (const hook of hooks.get(name) ?? []) result = (await hook(event, ctx)) ?? result;
    return result;
  };
  const before = process.env.GIT_TRACE2_EVENT;
  process.env.GIT_TRACE2_EVENT = trace;
  t.after(async () => {
    before === undefined ? delete process.env.GIT_TRACE2_EVENT : (process.env.GIT_TRACE2_EVENT = before);
    await closeSessionAutoMode(session);
  });
  return {
    cwd,
    health,
    begin: (prompt: string) => run("before_agent_start", { prompt, systemPromptOptions: { sections: {} } }),
    call: (toolName: string) => run("tool_call", { toolCallId: toolName, toolName, input: {} }),
    settle: async () =>
      JSON.stringify(await run("agent_before_settle", { outcome: "completed", entries: [], continue: false })),
    settled: (aborted = false) => run("agent_settled", { aborted }),
    /** The commands Git started and finished, in order. */
    commands: () =>
      readdirSync(trace)
        .sort()
        .map((file) => readFileSync(join(trace, file), "utf8"))
        .filter((text) => text.includes('"event":"exit"'))
        .map((text) => /"argv":\["[^"]*",("[^\]]*)\]/.exec(text)![1]),
  };
}
const ASKED = "Fix the app and have it reviewed";

// Breaks if a request reads its start when it begins, or for a tool that only reads.
test("a request that answers or only reads runs no Git command", async (t) => {
  const f = await window(t);
  for (const prompt of ["Thanks!", ASKED]) {
    await f.begin(prompt);
    for (const tool of ["read", "grep", "find", "ls", "tool_search", "bookie_search", "bookie_read"])
      await f.call(tool);
    assert.equal(await f.settle(), undefined, "nothing was delivered, so nothing is held");
    await f.settled();
  }
  assert.deepEqual(f.commands(), []);
  assert.deepEqual(
    f.health.map((line) => line.flags),
    [[], []],
  );
});

// Breaks if a tool that can change files, or one nobody knows, runs before the start of its request was read; if
// parallel or later calls read it again; or if the window stands still while Git works.
for (const first of ["write", "edit", "bash", "powershell", "codemode", "delegate", "a_tool_nobody_knows"])
  test(`the start of the request is read before ${first} runs, once, without freezing the window`, async (t) => {
    const f = await window(t);
    await f.begin(ASKED);
    await f.call("read");
    let turns = 0;
    const timer = setInterval(() => turns++, 1).unref();
    const siblings = [first, "edit", "bash"].map((tool) =>
      f.call(tool).then(() => f.commands().filter((command) => command.includes("write-tree")).length),
    );
    assert.deepEqual(await Promise.all(siblings), [1, 1, 1], "each waits until the working copy is recorded");
    clearInterval(timer);
    assert.ok(turns > 0, "the window kept running");
    const cost = f.commands().length;
    await writeFile(join(f.cwd, "app.ts"), "export const app = 2;\n");
    await f.call("edit");
    assert.equal(f.commands().length, cost, "a later call reuses it");
    assert.match(
      await f.settle(),
      /this request changed 1 file \(2 lines added or removed\)/,
      "and the review sees it",
    );
  });

// Breaks if a helper, whose delivery its parent has reviewed, reads a start of its own that nothing uses.
test("a sub-agent that changes files reads no start", async (t) => {
  const f = await window(t, 1);
  await f.begin(ASKED);
  await f.call("edit");
  await f.settled();
  assert.deepEqual(f.commands(), []);
});

// Breaks if a start that was still being read when its request ended is taken for the next request's.
test("a request that was stopped while its start was read leaves the next one alone", async (t) => {
  const f = await window(t);
  await f.begin(ASKED);
  const stopped = f.call("edit");
  await f.settled(true);
  await writeFile(join(f.cwd, ".git", "index"), "damaged");
  await f.begin("Thanks!");
  await stopped;
  await f.settled();
  assert.deepEqual(f.health.at(-1)!.flags, [], "a question has no start to lose");

  await f.begin(ASKED);
  await f.call("edit");
  await f.settled();
  assert.deepEqual(f.health.at(-1)!.flags, [SNAPSHOT_FAILED_FLAG], "a change without one is said, as before");
});
