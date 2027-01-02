/**
 * Jobs that Director starts in the background, numbered `director:…`, and the places that a job takes. Nobody sits in
 * front of such a job: it opens no question (Auto may still answer), and its answer is kept when the user opened a new
 * conversation meanwhile. It gets only tools that read, whatever its definition asks for. A sub-agent that cannot start others takes one place, so several of them run side by side,
 * with and without Director. Inert Node scripts named `pi` stand in for the sub-agents: no model, no network.
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import grantsExtension from "../extensions/grants.ts";
import { childMayDelegate } from "../extensions/session-capacity.ts";
import { createGrantsSession } from "../extensions/session.ts";
import { openOperationArtifacts } from "../src/governance/operation-artifacts.ts";
import { planDelegation } from "../src/kernel/delegate.ts";
import { directorOperation } from "../src/kernel/dispatch-operation.ts";
import { installPiFixture } from "./pi-fixture.ts";
import { sessionHooks } from "./session-hooks.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { toolSources } from "./tool-sources-fixture.ts";

after(cleanupTempDirs);

/** Notes its start, its own places, its tools and its grant, waits for the file `release` when its task says "hold", then answers. */
const CHILD = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const dir = process.env.DIRECTOR_JOBS_DIR, task = process.argv.at(-1) || "";
const tools = process.argv[process.argv.indexOf("--tools") + 1], grant = process.env.PI_DADDY_GRANT;
fs.appendFileSync(path.join(dir, "starts"), JSON.stringify({ places: process.env.PI_DADDY_FANOUT, tools, grant }) + "\\n");
const answer = () => process.stdout.write("the report");
if (!task.includes("hold")) answer();
else {
  const timer = setInterval(() => {
    if (!fs.existsSync(path.join(dir, "release"))) return;
    clearInterval(timer);
    answer();
  }, 20);
}
`;
const STALE = "This extension ctx is stale after session replacement or reload.";

async function harness(
  t: { after(fn: () => unknown): void },
  env: Record<string, string> = {},
  definitions: Record<string, string | undefined> = {},
) {
  const dir = await tempDir("director-jobs-");
  const fixtures = await tempDir("director-jobs-starts-");
  const bin = join(fixtures, "bin");
  await mkdir(bin);
  await installPiFixture(bin, CHILD);
  for (const [name, tools] of Object.entries(definitions)) {
    await mkdir(join(dir, ".pi", "skills", name), { recursive: true });
    await writeFile(
      join(dir, ".pi", "skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Does ${name} work.\n${tools === undefined ? "" : `allowed-tools: ${tools}\n`}---\nDo the ${name} job.`,
    );
  }
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  for (const key of Object.keys(process.env)) if (key.startsWith("PI_DADDY_")) delete process.env[key];
  Object.assign(process.env, {
    PATH: `${bin}${delimiter}${saved.PATH ?? ""}`,
    PI_CODING_AGENT_DIR: dir,
    DIRECTOR_JOBS_DIR: fixtures,
    PI_DADDY_GRANT: "tool:read,tool:grep,tool:delegate,agent:*",
    PI_DADDY_GATED: "",
    ...env,
  });
  const tools = new Map<string, any>();
  const hooks = sessionHooks();
  const questions: string[] = [];
  let stale = false;
  /** Pi's own context throws from every getter once /new or /reload has replaced the session. */
  const live = <T>(value: T) => {
    if (stale) throw new Error(STALE);
    return value;
  };
  const manager = { getSessionId: () => "fixture", getSessionFile: () => undefined };
  const ui = {
    notify: () => {},
    select: async (title: string, choices: string[]) => {
      questions.push(title);
      return choices.find((choice) => choice.includes("once"));
    },
  };
  const ctx = {
    get cwd() {
      return live(dir);
    },
    get hasUI() {
      return live(true);
    },
    get mode() {
      return live("tui");
    },
    get model() {
      return live({ provider: "known", id: "model" });
    },
    get sessionManager() {
      return live(manager);
    },
    get modelRegistry() {
      return live({
        find: (provider: string, id: string) =>
          provider === "known" && ["model", "other"].includes(id) ? { provider, id } : undefined,
        getAvailable: () => [{ provider: "known", id: "model" }],
      });
    },
    get ui() {
      return live(ui);
    },
  };
  const session = createGrantsSession(
    fileURLToPath(new URL("../extensions/grants.ts", import.meta.url)),
    undefined,
    fileURLToPath(new URL("../extensions/activity-timeline.ts", import.meta.url)),
  );
  grantsExtension(
    {
      on: hooks.on,
      registerTool: (spec: { name: string }) => void tools.set(spec.name, spec),
      registerCommand: () => {},
      getAllTools: () => toolSources(["read", "grep", "write", "delegate"]),
      getActiveTools: () => ["read", "grep", "delegate"],
      setActiveTools: () => {},
      getCommands: () =>
        Object.keys(definitions).map((name) => ({
          source: "skill",
          name: `skill:${name}`,
          sourceInfo: { path: join(dir, ".pi", "skills", name, "SKILL.md") },
        })),
    } as never,
    session,
  );
  await hooks.get("session_start")({ reason: "startup" }, ctx);
  const starts = async (): Promise<{ places: string; tools: string; grant: string }[]> => {
    const text = await readFile(join(fixtures, "starts"), "utf8").catch(() => "");
    return text
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };
  const release = () => writeFile(join(fixtures, "release"), "");
  t.after(release); // also after a failed test, so that no stand-in waits for ever
  let calls = 0;
  return {
    dir,
    session,
    questions,
    starts,
    call: (params: Record<string, unknown>, tool = "delegate") =>
      tools.get(tool).execute(`call-${++calls}`, params, undefined, undefined, ctx) as Promise<any>,
    untilStarted: async (count: number) => {
      for (let i = 0; i < 1000 && (await starts()).length < count; i++) await new Promise((r) => setTimeout(r, 10));
      assert.equal((await starts()).length, count);
    },
    release,
    /** What /new does to a job that is still running: Pi says goodbye to the old session and closes its context. */
    replace: async () => {
      await hooks.get("session_shutdown")({ reason: "new" }, ctx);
      stale = true;
    },
  };
}
const full = (error: unknown) => (error as { code?: string })?.code === "FANOUT_EXCEEDED";

test("a job is Director's by the beginning of its number", () => {
  assert.equal(directorOperation("director:session:1:1"), true);
  for (const id of ["director", "Director:1", "my-director:1", "", undefined, 7])
    assert.equal(directorOperation(id), false, String(id));
});

// Breaks if a role that cannot start others is counted as if it could, or one that can is given no places for them.
test("only a sub-agent that can start others needs places for them", () => {
  const definitions = new Map(
    Object.entries({ reader: "read, grep", lead: "read, delegate", every: "*", none: undefined }).map(
      ([name, allowedTools]) => [name, { name, allowedTools }],
    ),
  ) as never;
  const may = (spec: { agent?: string; tools?: string[] }) => childMayDelegate({ definitions }, spec);
  assert.equal(may({ tools: ["read", "grep"] }), false);
  assert.equal(may({}), false, "no tools at all");
  for (const tool of ["delegate", "tool:delegate", "*"]) assert.equal(may({ tools: ["read", tool] }), true, tool);
  assert.equal(may({ agent: "reader" }), false);
  assert.equal(may({ agent: "lead" }), true);
  assert.equal(may({ agent: "every" }), true);
  // The planner refuses these two before anything starts; they keep the reservation that they had.
  assert.equal(may({ agent: "none" }), true);
  assert.equal(may({ agent: "unknown" }), true);
});

// Breaks if the first sub-agent takes all places again, so that the second one is refused.
test("two sub-agents that cannot start others run side by side in two places", async (t) => {
  const h = await harness(t, { PI_DADDY_FANOUT: "2" }, { reader: "read, grep" });
  const both = [h.call({ task: "hold one", tools: ["read"] }), h.call({ task: "hold two", agent: "reader" })];
  await h.untilStarted(2);
  assert.deepEqual(
    (await h.starts()).map((start) => start.places),
    ["0", "0"],
  );
  await assert.rejects(h.call({ task: "a third", tools: ["read"] }), full);
  await h.release();
  for (const result of await Promise.all(both)) assert.equal(result.isError, false, JSON.stringify(result));
});

test("a sub-agent that can start others still takes the other places", async (t) => {
  const h = await harness(t, { PI_DADDY_FANOUT: "2" });
  const lead = h.call({ task: "hold", tools: ["read", "delegate"] });
  await h.untilStarted(1);
  assert.equal((await h.starts())[0].places, "1");
  await assert.rejects(h.call({ task: "a second", tools: ["read"] }), full);
  await h.release();
  assert.equal((await lead).isError, false);
});

// Breaks if a job in the background opens a box on the user's screen, or if an ordinary call no longer asks.
test("a job of Director asks nobody for a permission; Auto may still give it", async (t) => {
  const gated = { PI_DADDY_GATED: "tool:grep" };
  const spec = { task: "look", tools: ["read", "grep"] };
  const h = await harness(t, gated);
  await assert.rejects(h.call({ ...spec, operation_id: "director:s:1:1" }), /tool:grep requires approval/);
  assert.deepEqual(h.questions, []);
  assert.equal((await h.starts()).length, 0);
  assert.equal((await h.call({ ...spec, operation_id: "investigate:1" })).isError, false);
  assert.equal(h.questions.length, 1, "an ordinary call still asks");
  const auto = await harness(t, { ...gated, PI_DADDY_AUTO_MODE: "1" });
  const result = await auto.call({ ...spec, operation_id: "director:s:1:1" });
  assert.equal(result.isError, false, JSON.stringify(result));
  assert.deepEqual(auto.questions, []);
});

test("a job of Director asks nobody for another model", async (t) => {
  const h = await harness(t);
  const spec = { task: "look", tools: ["read"], model: "gone/model" };
  await assert.rejects(h.call({ ...spec, operation_id: "director:s:1:1" }), /gone\/model/);
  assert.deepEqual(h.questions, []);
  await h.call({ ...spec, operation_id: "investigate:1" }).catch(() => {});
  assert.equal(h.questions.length, 1, "an ordinary call still asks");
});

// Breaks if anything reads the window's context after the sub-agent has ended: Pi throws then, and the answer is lost.
test("the answer of a job is kept when the user opened a new conversation meanwhile", async (t) => {
  for (const [operation_id, tools] of [
    ["director:s:1:1", ["read"]],
    ["mine:1", ["read", "write"]], // only an ordinary job can write
  ] as const) {
    const h = await harness(t, { PI_DADDY_GRANT: "tool:read,tool:write,tool:delegate" });
    const job = h.call({ tools, task: "hold", operation_id });
    await h.untilStarted(1);
    await h.replace();
    await h.release();
    const { details } = await job;
    assert.equal(details.final?.state, "complete", JSON.stringify(details));
    assert.equal(details.final.text, "the report");
    assert.doesNotMatch(String(details.reason), /stale/);
    const kept = openOperationArtifacts(h.dir, { sessionId: "fixture", cwd: h.dir }).history(operation_id, true);
    assert.equal(kept?.final?.text, "the report", JSON.stringify(kept));
  }
});

/** A role that asks for everything: a shell, writing, sub-agents, a tool of a connected server, one of an extension. */
const EVERYTHING =
  "read, grep, bash, edit, write, codemode, delegate, delegate_all, agent:*, context:files, mcp:wiki/search, ext:notes/keep, a_tool";
const plan = (allowedTools: string | undefined, operation_id = "director:s:1:1") =>
  planDelegation({ task: "look", agent: "review", operation_id }, {
    depth: 0,
    maxDepth: 3,
    ownGrant: ["tool:*"],
    gated: ["tool:bash", "tool:write"],
    definitions: new Map([
      [
        "review",
        { name: "review", description: "Reviews.", allowedTools, body: "Look.", source: "/user/review/SKILL.md" },
      ],
    ]),
  } as never);

// Breaks if a skill of the user or of the project with the name of a role gives a job of Director more than reading.
test("a job of Director keeps the reading tools of its definition, and no other", () => {
  const { ok, requested, effective, env, reason } = plan(EVERYTHING);
  assert.equal(ok, true, reason);
  assert.deepEqual(requested, ["agent:*", "tool:codemode", "tool:grep", "tool:read"]);
  assert.deepEqual([...effective].sort(), [...requested].sort());
  assert.doesNotMatch(env.PI_DADDY_GRANT, /bash|edit|write|delegate|mcp:|ext:|a_tool|tool:\*/);
  assert.equal(plan("*").ok, false, "every tool is not one that is known to read");
  // The pattern of a tool that goes anyway stands in nobody's way. One on a reading tool cannot be kept, so it is still refused.
  assert.deepEqual(plan("Read, Grep, Bash(git diff:*)").requested, ["tool:grep", "tool:read"]);
  assert.equal(plan("Read(src/**), Grep").refusal?.code, "CEILING_PATTERNS_UNRESOLVED");
});

test("a job of Director is refused in one sentence when its definition names no reading tool", () => {
  for (const tools of ["bash, write", "Bash(git diff:*)", "delegate, agent:*", "mcp:wiki/search", "", undefined]) {
    const { ok, reason, args } = plan(tools);
    assert.equal(ok, false, tools);
    assert.deepEqual(args, []);
    assert.equal(
      reason,
      "/user/review/SKILL.md names no tool that only reads: add read, grep, find and ls to its allowed-tools",
      tools,
    );
  }
});

test("under any other number a definition gets what it asks for, as before", () => {
  assert.deepEqual(plan("read, bash, write", "mine:1").requested, ["tool:bash", "tool:read", "tool:write"]);
  assert.equal(plan("read, bash, write", "mine:1").refusal?.code, "GATED_UNAPPROVED");
  assert.equal(plan("Read, Bash(git diff:*)", "mine:1").refusal?.code, "CEILING_PATTERNS_UNRESOLVED");
  assert.equal(plan(undefined, "mine:1").refusal?.code, "UNDECLARED_TOOLS");
});

// Breaks if the number of the job does not reach the planner, also where it plans before a job is admitted, or if Auto gives such a job what it may not have.
test("a job of Director runs with the reading tools of the user's own role, an ordinary call with all of them", async (t) => {
  const own = {
    review: "read, grep, write, Bash(git diff:*), delegate, agent:*",
    writer: "read, write",
    only: "write",
    silent: undefined,
  };
  const env = { PI_DADDY_GRANT: "tool:*", PI_DADDY_GATED: "tool:write", PI_DADDY_AUTO_MODE: "1", PI_DADDY_FANOUT: "2" };
  const h = await harness(t, env, own);
  const jobs = ["a", "b"].map((n) => h.call({ task: `hold ${n}`, agent: "review", operation_id: `director:s:1:${n}` }));
  await h.untilStarted(2); // it cannot start others, so it takes one place
  await h.release();
  for (const job of await Promise.all(jobs)) assert.equal(job.isError, false, JSON.stringify(job));
  for (const start of await h.starts()) {
    assert.equal(start.tools, "grep,read");
    assert.equal(start.grant, "agent:*,tool:grep,tool:read");
    assert.equal(start.places, "0");
  }
  for (const agent of ["only", "silent"])
    await assert.rejects(
      h.call({ task: "look", agent, operation_id: `director:s:1:${agent}` }),
      /names no tool that only reads/,
    );
  assert.equal((await h.starts()).length, 2, "nothing was started");
  assert.equal((await h.call({ task: "look", agent: "writer", operation_id: "mine:1" })).isError, false);
  assert.match((await h.starts())[2].tools, /write/);
  assert.deepEqual(h.questions, []);
});
