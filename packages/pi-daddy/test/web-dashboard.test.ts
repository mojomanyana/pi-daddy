/** Unit tests for 5-tab Side-Panel Steering & Configuration Dashboard (cross-OS: macOS/Linux/Windows). */
import { PanelServerLifecycle } from "../src/products/panel-server-lifecycle.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { handleConnectedCommand } from "../extensions/grants-connected-command.ts";
import {
  startWebDashboard,
  type WebDashboardConfigUpdate,
  type WebDashboardState,
} from "../src/products/web-dashboard.ts";
import { renderTerminalPanel } from "../src/products/terminal-panel.ts";
import { standardWorkMode } from "../src/kernel/work-mode.ts";

test("side-panel dashboard enforces token auth and supports steering, auto, work mode, config, and 5 terminal tabs", async () => {
  let currentMode = standardWorkMode();
  let autoEnabled = false;
  let thinking = "low";
  const steered: Array<{ message: string; deliverAs: string }> = [];
  const harvests: string[] = [];
  const activeTools = new Set(["read", "bash", "edit", "write", "delegate"]);
  const modelTiers = { fast: "", work: "", strong: "" };

  const makeState = (): WebDashboardState => ({
    sessionId: "s-1",
    cwd: "/workspace/demo",
    platform: `${process.platform}/${process.arch}`,
    model: "google/gemini-3.8-flash",
    thinking,
    autoEnabled,
    activeTools: [...activeTools],
    optionalTools: ["delegate_tournament", "quick_review"],
    modelTiers: { ...modelTiers },
    workMode: { available: true, selection: currentMode, inherited: false },
    busy: false,
    usage: {
      inputTokens: 12000,
      outputTokens: 800,
      cacheReadTokens: 36000,
      cacheHitPct: 75,
      costUsd: 0.0123,
      turns: 4,
    },
    tasks: [{ at: "2026-11-24T08:00:01.000Z", kind: "delegate_tournament", status: "done", detail: "2 candidates" }],
    memoryLines: ["Bookie memory (ready · 5 notes)"],
    researchLines: ["Scout brief (1 saved)"],
    recentEvents: [{ at: "2026-11-24T08:00:00.000Z", kind: "agent", detail: "ready" }],
  });

  const handle = await startWebDashboard({
    getState: makeState,
    onPreferences: (input) => ({ action: input.action, current: "fixture/agent" }),
    onClassifierSettings: async (input) => ({ action: input.action, selected: "local/kev" }),
    onWorkModeChange: (sel) => {
      currentMode = sel;
    },
    onSteer: (message, deliverAs) => {
      steered.push({ message, deliverAs });
    },
    onAutoModeChange: (enabled) => {
      autoEnabled = enabled;
    },
    onConfigChange: (patch: WebDashboardConfigUpdate) => {
      if (patch.thinking) thinking = patch.thinking;
      if (patch.modelTiers) Object.assign(modelTiers, patch.modelTiers);
      if (patch.toggleTool) {
        if (patch.toggleTool.enabled) activeTools.add(patch.toggleTool.name);
        else activeTools.delete(patch.toggleTool.name);
      }
    },
    onHarvest: (reason) => {
      harvests.push(reason ?? "manual");
      return { saved: true, scenarioId: "auth-fix", path: "/tmp/spec.yaml" };
    },
  });
  try {
    assert.equal((await fetch(`http://127.0.0.1:${handle.port}/api/state`)).status, 403);
    assert.match(await (await fetch(handle.url)).text(), /Live Steering/);

    const post = (path: string, body: unknown) =>
      fetch(`http://127.0.0.1:${handle.port}${path}?token=${handle.token}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    assert.equal((await post("/api/steer", { message: "Focus on edge cases", deliverAs: "steer" })).status, 200);
    assert.deepEqual(await (await post("/api/classifiers", { action: "list" })).json(), {
      action: "list",
      selected: "local/kev",
    });
    assert.deepEqual(await (await post("/api/preferences", { action: "list" })).json(), {
      action: "list",
      current: "fixture/agent",
    });
    const client = await (await fetch(handle.url)).text();
    assert.match(client, /id="ecosystem-settings"/);
    assert.match(client, /id="harvest-mode"/);
    assert.doesNotMatch(client, /classifier-shadow|classifierNeedsModel|classifier-recovery|classifier-mode"/);
    assert.match(client, /id="classifier-threshold"/);
    assert.match(client, /Test with a synthetic turn/);
    assert.match(client, /id="ecosystem-activity"/);
    assert.match(client, /id="context-use"/);
    assert.match(client, /id="worker-use"/);
    assert.match(client, /getElementById\('worker-use'\).textContent/);
    assert.match(client, /getElementById\('context-use'\).textContent/);
    new Function(client.match(/<script>([\s\S]*?)<\/script>/)![1]!);
    assert.deepEqual(steered, [{ message: "Focus on edge cases", deliverAs: "steer" }]);
    assert.equal(
      (await post("/api/work-mode", { mode: "ambitious", emphases: ["depth"], scope: "session" })).status,
      200,
    );
    assert.equal((await post("/api/auto-mode", { enabled: true })).status, 200);
    assert.equal(
      (
        await post("/api/config", {
          thinking: "high",
          modelTiers: { strong: "fireworks/qwen3.8-max" },
          toggleTool: { name: "quick_review", enabled: true },
        })
      ).status,
      200,
    );
    assert.equal((await post("/api/escalate", { reason: "thrash" })).status, 404, "escalation was removed in 2.0.0");
    const harvestResp = await post("/api/harvest", { reason: "panel" });
    assert.equal(harvestResp.status, 200);
    assert.equal(((await harvestResp.json()) as { scenarioId?: string }).scenarioId, "auth-fix");
    assert.deepEqual(harvests, ["panel"]);

    // Verify all 5 terminal side-panel tabs render cleanly (including [h] harvest key)
    const s = makeState();
    assert.match(renderTerminalPanel(s, "ok", 80, 1), /\$0\.0123.*75% cache/);
    assert.match(renderTerminalPanel(s, "ok", 80, 1), /\[h\] harvest/);
    assert.match(
      renderTerminalPanel({ ...s, contextUse: ["Repeat reads 2/3 · other repeats 0"] }, "ok", 80, 1),
      /Repeat reads 2\/3/,
    );
    assert.match(
      renderTerminalPanel(
        { ...s, workerUse: ["#1 review · fresh 42 · cached 502 · out 51", "3 reads (2 repeats)"] },
        "ok",
        80,
        2,
      ),
      /Worker usage[\s\S]*fresh 42[\s\S]*3 reads/,
    );
    assert.match(renderTerminalPanel(s, "ok", 80, 2), /delegate_tournament/);
    assert.match(renderTerminalPanel(s, "ok", 80, 3), /Bookie memory/);
    assert.match(renderTerminalPanel(s, "ok", 80, 4), /Scout brief/);
    assert.match(renderTerminalPanel(s, "ok", 80, 5), /fireworks\/qwen3\.8-max/);
    const compact = renderTerminalPanel({ ...s, harvestMode: "off" }, "", 42, 5, 14);
    assert.match(compact, /\[g\] Harvest mode +off/);
    assert.match(compact, /\[c\] Select model/);
    assert.ok(compact.split("\n").length <= 14);
    assert.ok(compact.split("\n").every((line) => [...line].length <= 42));
    assert.match(renderTerminalPanel(s, "", 42, 5, 14, 999), /Optional tools/);
  } finally {
    await handle.close();
  }
});

// Breaks if a long message typed or pasted in the panel is refused or cut again, if letters that take several bytes are
// broken where two parts of it meet, or if a message that is really too large only gives "Invalid JSON body".
test("a long message from the panel arrives whole, and one that is too large says so", async () => {
  const steered: string[] = [];
  const handle = await startWebDashboard({
    getState: () => ({}) as WebDashboardState,
    onSteer: (message) => void steered.push(message),
  });
  const send = async (message: string) => {
    const response = await fetch(`http://127.0.0.1:${handle.port}/api/steer?token=${handle.token}`, {
      method: "POST",
      body: JSON.stringify({ message, deliverAs: "followUp" }),
    });
    return ((await response.json()) as { error?: string }).error;
  };
  try {
    const long = 'Пример «кавычки» "quotes"\n東京 '.repeat(8_000).trim();
    assert.ok(long.length > 200_000);
    assert.equal(await send(long), undefined);
    assert.ok(steered[0] === long, "the message arrived changed");
    assert.equal(await send("  "), "Write a message first.");
    assert.equal(
      await send("x".repeat(16.1 * 2 ** 20)),
      "This is 17 MiB and at most 16 MiB fit. Save it as a file in the project and name the file here instead.",
    );
    assert.equal(steered.length, 1);
  } finally {
    await handle.close();
  }
});

test("/grants dashboard notifies with standalone Side Panel guidance and reports errors", async () => {
  const notices: Array<{ message: string; level: "info" | "error" }> = [];
  const ui = { notify: (message: string, level: "info" | "error") => notices.push({ message, level }) };
  assert.equal(
    await handleConnectedCommand("dashboard", {
      openDashboard: async () => "Use `/dashboard open` or `/dashboard split` for the standalone Side Panel.",
      ui,
    }),
    true,
  );
  assert.equal(
    await handleConnectedCommand("dashboard", {
      openDashboard: async () => {
        throw new Error("socket closed");
      },
      ui,
    }),
    true,
  );
  assert.equal(await handleConnectedCommand("other", { openDashboard: async () => "x", ui }), false);
  assert.deepEqual(notices, [
    { message: "Use `/dashboard open` or `/dashboard split` for the standalone Side Panel.", level: "info" },
    { message: "grants: dashboard unavailable — socket closed", level: "error" },
  ]);
});

test("a delayed panel start closes after shutdown while the new session keeps its own panel", async () => {
  const panel = new PanelServerLifecycle();
  const published: number[] = [],
    closed: number[] = [];
  const create = (port: number) => ({
    port,
    url: "",
    token: "fixture",
    push() {},
    async close() {
      closed.push(port);
    },
  });
  let release!: (handle: ReturnType<typeof create>) => void;
  const delayed = new Promise<ReturnType<typeof create>>((resolve) => {
    release = resolve;
  });
  const oldStart = panel.start(
    () => delayed,
    (h) => published.push(h.port),
  );
  assert.equal(
    panel.start(
      () => {
        throw Error("duplicate start");
      },
      () => {},
    ),
    oldStart,
  );
  const stopping = panel.stop();
  const next = await panel.start(
    async () => create(2),
    (h) => published.push(h.port),
  );
  release(create(1));
  assert.equal(await oldStart, undefined);
  await stopping;
  assert.equal(panel.current, next);
  assert.deepEqual(published, [2]);
  assert.deepEqual(closed, [1]);
  await panel.stop();
  assert.deepEqual(closed, [1, 2]);
});
