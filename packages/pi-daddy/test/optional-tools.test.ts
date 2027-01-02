/**
 * The dashboard's switch for Daddy's optional tools while Pi's tool_search is on (2026-12-29). The search may load both
 * at any time, so a tool that is not loaded is not "off", and one the user switched off has to be refused.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import daddy from "../extensions/grants.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { registerWebDashboard } from "../extensions/web-dashboard.ts";
import { initializeWorkMode, registerWorkMode } from "../extensions/work-mode.ts";
import { readPanelLocator, saveEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { renderTerminalPanel } from "../src/products/terminal-panel.ts";
import type { WebDashboardState } from "../src/products/web-dashboard.ts";
import { sessionHooks } from "./session-hooks.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { toolSources } from "./tool-sources-fixture.ts";

after(cleanupTempDirs);

/** A root session's real dashboard and request hooks, with `active` as Pi's active tools. */
async function dashboard(t: { after(fn: () => unknown): void }, active: string[]) {
  const names = ["PI_CODING_AGENT_DIR", "TMUX", "KITTY_WINDOW_ID", "WEZTERM_PANE"];
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  const cwd = (process.env.PI_CODING_AGENT_DIR = await tempDir("optional-tools-"));
  saveEcosystemConfig({ dashboard: { autoStart: false, autoSplit: false } });
  const commands = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
  const hooks: ((event: object, ctx: unknown) => unknown)[] = [];
  const pi = {
    on: (name: string, hook: never) => name === "tool_call" && hooks.push(hook),
    events: { on() {}, emit() {} },
    registerCommand: (name: string, command: never) => commands.set(name, command),
    appendEntry() {},
    getActiveTools: () => active,
    setActiveTools: (tools: string[]) => (active = [...tools]),
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd,
    hasUI: true,
    mode: "tui",
    sessionManager: { getSessionId: () => "optional-tools", getEntries: () => [], getBranch: () => [] },
    ui: { notify() {}, setStatus() {} },
  } as unknown as ExtensionCommandContext;
  const session = { cwd, depth: 0, episodeId: "optional-tools", ownerBound: true, reloadLifecycle: { root: {} } };
  const owner = session as unknown as GrantsSession;
  await initializeSessionAutoMode(owner, {}, "optional-tools");
  registerWorkMode(pi, owner);
  initializeWorkMode(pi, owner, ctx, "startup", {});
  registerWebDashboard(pi, owner);
  await commands.get("dashboard")!.handler("", ctx);
  t.after(async () => {
    await commands.get("dashboard")!.handler("stop", ctx);
    await closeSessionAutoMode(owner);
    for (const name of names)
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
  });
  const url = new URL(readPanelLocator(cwd)!.url);
  const at = (path: string) => `${url.origin}${path}${url.search}`;
  return {
    /** What Pi's tool_search does with its matches. */
    search: (...found: string[]) => pi.setActiveTools([...active, ...found]),
    async toggle(name: string, enabled: boolean) {
      const body = JSON.stringify({ toggleTool: { name, enabled } });
      const headers = { "content-type": "application/json" };
      assert.equal((await fetch(at("/api/config"), { method: "POST", headers, body })).status, 200);
    },
    async call(toolName: string) {
      for (const hook of hooks) {
        const answer = (await hook({ toolCallId: "c", toolName, input: {} }, ctx)) as { reason: string } | undefined;
        if (answer) return answer.reason;
      }
    },
    /** The tools' lines in the side panel's settings. */
    async shown() {
      const state = (await (await fetch(at("/api/state"))).json()) as WebDashboardState;
      const lines = renderTerminalPanel(state, "", 100, 5, 80).split("\n");
      return lines.map((line) => line.trim()).filter((line) => /^\[.\] (quick_review|delegate_all)\b/.test(line));
    },
  };
}

// Breaks if a tool that the user switched off runs after a tool_search found it again, or is then shown as on; or if
// one that nobody switched off is shown as off because it is not loaded yet.
test("a tool switched off in the dashboard stays off when tool_search loads it again", async (t) => {
  const d = await dashboard(t, ["read", "tool_search"]);
  assert.deepEqual(await d.shown(), ["[x] quick_review  loaded when needed", "[x] delegate_all  loaded when needed"]);
  await d.toggle("quick_review", false);
  d.search("quick_review", "delegate_all");
  assert.deepEqual(await d.shown(), ["[ ] quick_review", "[x] delegate_all"]);
  assert.match((await d.call("quick_review"))!, /switched off by the user for this session/);
  assert.equal(await d.call("delegate_all"), undefined);
  await d.toggle("quick_review", true);
  assert.deepEqual(await d.shown(), ["[x] quick_review", "[x] delegate_all"]);
  assert.equal(await d.call("quick_review"), undefined);
});

// Breaks if a tool that nothing can load is promised.
test("without tool_search a tool that is not active is off", async (t) => {
  const d = await dashboard(t, ["read", "delegate_all"]);
  assert.deepEqual(await d.shown(), ["[ ] quick_review", "[x] delegate_all"]);
});

// Breaks if `/reload`, which builds Daddy anew for the same conversation, forgets what the user switched off (`toolsOff`
// in extensions/reload-environment.ts) or offers it to the model again, or if another conversation starts with it off.
test("a tool switched off in the dashboard stays off after /reload", async (t) => {
  const before = { ...process.env };
  t.after(() => {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  });
  for (const name of Object.keys(process.env))
    if (/^PI_DADDY_|^(TMUX|KITTY_WINDOW_ID|WEZTERM_PANE)$/.test(name)) delete process.env[name];
  const cwd = (process.env.PI_CODING_AGENT_DIR = await tempDir("optional-tools-"));
  saveEcosystemConfig({ dashboard: { autoStart: false, autoSplit: false } });
  let active = ["read", "bash"];
  const conversation = (id: string) => ({
    getSessionId: () => id,
    getSessionFile: () => undefined,
    getEntries: () => [],
    getBranch: () => [],
    getHeader: () => ({}),
  });
  const ui = { notify() {}, setStatus() {}, setWidget() {}, onTerminalInput: () => () => {} };
  const ctx = {
    cwd,
    hasUI: true,
    mode: "tui",
    ui,
    sessionManager: conversation("one"),
    isProjectTrusted: () => true,
    modelRegistry: { getAll: () => [], getAvailable: () => [], find: () => undefined },
  };
  const load = () => {
    const hooks = sessionHooks();
    const calls: ((event: unknown, ctx: unknown) => unknown)[] = [];
    const commands = new Map<string, { handler(args: string, ctx: unknown): Promise<void> }>();
    daddy({
      on: (name: string, hook: never) => (name === "tool_call" ? calls.push(hook) : hooks.on(name, hook)),
      events: { on: () => () => {}, emit() {} },
      registerCommand: (name: string, command: never) => commands.set(name, command),
      registerTool() {},
      registerMessageRenderer() {},
      registerEntryRenderer() {},
      registerShortcut() {},
      appendEntry() {},
      sendMessage() {},
      getActiveTools: () => active,
      setActiveTools: (tools: string[]) => (active = [...tools]),
      getAllTools: () => toolSources(["read", "bash", "delegate", "delegate_all", "quick_review"]),
      getCommands: () => [],
      getThinkingLevel: () => "low",
    } as unknown as ExtensionAPI);
    const refused = async () => {
      for (const hook of calls) {
        const answer = await hook({ toolCallId: "c", toolName: "quick_review", input: {} }, ctx);
        if (answer) return (answer as { reason: string }).reason;
      }
      return "not refused";
    };
    return { hooks, commands, refused };
  };
  const first = load();
  await first.hooks.get("session_start")({ reason: "startup" }, ctx);
  assert.ok(active.includes("quick_review"));
  await first.commands.get("dashboard")!.handler("", ctx);
  const url = new URL(readPanelLocator(cwd)!.url);
  await fetch(`${url.origin}/api/config${url.search}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ toggleTool: { name: "quick_review", enabled: false } }),
  });
  assert.match(await first.refused(), /switched off by the user for this session/);
  await first.commands.get("dashboard")!.handler("stop", ctx);
  await first.hooks.get("session_shutdown")({ reason: "reload" }, ctx);
  const second = load();
  await second.hooks.get("session_start")({ reason: "reload" }, ctx);
  assert.deepEqual(active.sort(), ["bash", "delegate", "delegate_all", "read"], "not offered again");
  assert.match(await second.refused(), /switched off by the user for this session/);
  await second.hooks.get("session_shutdown")({ reason: "new" }, ctx);
  ctx.sessionManager = conversation("two");
  const third = load();
  await third.hooks.get("session_start")({ reason: "new" }, ctx);
  assert.ok(active.includes("quick_review"), "another conversation starts with every tool");
  await third.hooks.get("session_shutdown")({ reason: "quit" }, ctx);
});

// `delegate` starts the reviews that Daddy asks for, and it has no switch (OPTIONAL_TOOLS in extensions/web-dashboard.ts).
// Breaks if it gets one: a request that owes a review would then ask for a call that is refused.
test("the dashboard does not switch `delegate` off", async (t) => {
  const d = await dashboard(t, ["read", "tool_search", "delegate"]);
  await assert.rejects(d.toggle("delegate", false));
  assert.equal(await d.call("delegate"), undefined);
});
