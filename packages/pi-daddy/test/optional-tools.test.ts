/**
 * The dashboard's switch for Daddy's optional tools while Pi's tool_search is on (2026-12-29). The search may load both
 * at any time, so a tool that is not loaded is not "off", and one the user switched off has to be refused.
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { registerWebDashboard } from "../extensions/web-dashboard.ts";
import { initializeWorkMode, registerWorkMode } from "../extensions/work-mode.ts";
import { readPanelLocator, saveEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { renderTerminalPanel } from "../src/products/terminal-panel.ts";
import type { WebDashboardState } from "../src/products/web-dashboard.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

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
