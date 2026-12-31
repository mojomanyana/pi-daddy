/**
 * What Pi Daddy says at start-up (extensions/session-report.ts): one short sentence, and a line more only for what
 * changes what the operator may expect. PI_DADDY_VERBOSE=1 shows the full report, which the wiring tests read.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import grantsExtension from "../extensions/grants.ts";
import { createGrantsSession } from "../extensions/session.ts";
import { saveGrant } from "../src/governance/grant-store.ts";
import { toolSources } from "./tool-sources-fixture.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

/** Starts a session through the real hooks and returns what it says then, and after Pi's first request. */
async function startUp(env: Record<string, string>, definitions: Record<string, string> = {}, stored?: string[]) {
  const cwd = await tempDir("session-report-project-");
  const saved = { ...process.env };
  for (const key of Object.keys(process.env)) if (key.startsWith("PI_DADDY_")) delete process.env[key];
  const agentDir = await tempDir("session-report-agent-");
  Object.assign(process.env, { PI_CODING_AGENT_DIR: agentDir, PI_DADDY_AUTO: "0", ...env });
  for (const [name, tools] of Object.entries(definitions)) {
    await mkdir(join(cwd, ".pi", "skills", name), { recursive: true });
    await writeFile(
      join(cwd, ".pi", "skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${name}\nallowed-tools: ${tools}\n---\nDo the task.\n`,
    );
  }
  if (stored) await saveGrant(cwd, stored);
  const hooks = new Map<string, Function>();
  const said: string[] = [];
  const api = {
    on: (name: string, fn: Function) => hooks.set(name, fn),
    registerTool: () => {},
    registerCommand: () => {},
    getAllTools: () => toolSources(["read", "write", "bash", "delegate"]),
    getActiveTools: () => ["read", "write", "bash", "delegate"],
    setActiveTools: () => {},
  };
  const ctx = {
    cwd,
    mode: "json",
    hasUI: false,
    sessionManager: { getSessionId: () => "first" },
    ui: { notify: (text: string) => said.push(text), select: async () => undefined },
    modelRegistry: { find: () => undefined },
  };
  try {
    grantsExtension(api as never, createGrantsSession(undefined));
    await hooks.get("session_start")!({ reason: "startup" }, ctx);
    const start = said.splice(0).join("\n");
    await hooks.get("before_provider_request")!({ payload: { tools: [{ name: "read" }] } }, ctx);
    return { start, later: said.join("\n") };
  } finally {
    await hooks.get("session_shutdown")?.({}, ctx);
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}
const ON = "Pi Daddy is on. /grants shows permissions and sub-agents.";
const AGENTS = "agent:*,tool:delegate,tool:read,tool:write";

// Breaks if every definition on disk may run with a shell, nothing is asked, and the start says nothing about it.
test("agent:* with an ungated shell is warned about, for PowerShell as for bash", async () => {
  for (const shell of ["tool:bash", "tool:powershell"]) {
    const { start } = await startUp({ PI_DADDY_GRANT: `agent:*,tool:delegate,${shell}`, PI_DADDY_GATED: "" });
    assert.ok(start.includes(`PI_DADDY_GRANT pairs agent:* with ${shell} and gates nothing`), start);
  }
  const { start } = await startUp({ PI_DADDY_GRANT: "agent:*,tool:delegate,tool:powershell" });
  assert.doesNotMatch(start, /pairs agent/, "with the default gates a human is asked");
});

// Breaks if the long report comes back for every start, or is no longer there for the operator who asks for it.
test("an ordinary start is one sentence; PI_DADDY_VERBOSE=1 shows the full report", async () => {
  const definitions = { reader: "Read", writer: "Write" };
  const env = { PI_DADDY_GRANT: AGENTS, PI_DADDY_GATED: "tool:write" };
  assert.deepEqual(await startUp({}), { start: ON, later: "" });
  assert.deepEqual(
    await startUp(env, definitions),
    { start: ON, later: "" },
    "a definition that waits for approval asks when it is used",
  );
  const full = await startUp({ ...env, PI_DADDY_VERBOSE: "1" }, definitions);
  assert.match(full.start, /grants: depth 0\/4, holding \[agent:\*, tool:delegate, tool:read, tool:write\]/);
  assert.match(full.start, /grants: 1 of 2 definitions spawnable — reader/);
  assert.match(full.start, /withheld: writer \(needs your approval for tool:write\)/);
  assert.doesNotMatch(full.start, /Pi Daddy is on\./);
});

// Breaks if the short text hides what the operator cannot see elsewhere before it matters.
test("governance off, restored permissions and definitions that cannot start are still named", async () => {
  const off = await startUp({ PI_DADDY_GOVERNANCE: "off" });
  assert.equal(
    off.start,
    `${ON}\ngrants: governance off by PI_DADDY_GOVERNANCE; observation and the local timeline remain independent.`,
  );
  const restored = await startUp({}, {}, ["tool:read", "tool:delegate"]);
  assert.equal(restored.start, `${ON}\nPi Daddy restored this project's saved permissions.`);
  const withheld = await startUp({ PI_DADDY_GRANT: AGENTS }, { reader: "Read", runner: "Read, Bash" });
  assert.equal(withheld.start, `${ON}\ngrants: withheld: runner (needs tool:bash)`);
  const blocked = await startUp({ PI_DADDY_GRANT: "agent:*,tool:read" }, { reader: "Read" });
  assert.match(blocked.start, /^Pi Daddy is on\..*\ngrants: 1 definition found, none spawnable — /);
});
