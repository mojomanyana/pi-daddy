/** Features as settings: the environment, the saved list and the default (extensions/features.ts; 2026-12-06). */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import {
  DEFAULT_FEATURES,
  FEATURES,
  FEATURE_NOTES,
  featureOn,
  featureStates,
  namedFeatures,
  setFeature,
} from "../extensions/features.ts";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import { registerWebDashboard } from "../extensions/web-dashboard.ts";
import { readEcosystemConfig, readPanelLocator, saveEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { renderTerminalPanel } from "../src/products/terminal-panel.ts";
import { startWebDashboard, type WebDashboardState } from "../src/products/web-dashboard.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);
const profile = async () => ({ PI_CODING_AGENT_DIR: await tempDir("feature-settings-") }) as NodeJS.ProcessEnv;
const on = (env: NodeJS.ProcessEnv) => FEATURES.filter((feature) => featureOn(feature, env));

test("the environment decides alone when it is set, then the saved settings, then the default", async () => {
  // Breaks if: a benchmark arm or wrapper that sets PI_DADDY_FEATURES (even to nothing) picks up the operator's
  // saved features, saved settings are ignored when the variable is unset, or something is on that nobody named.
  const env = await profile();
  assert.deepEqual(namedFeatures(env), { names: [...DEFAULT_FEATURES], source: "default" });
  // The shipped default is the four features whose marks held on the holdout run (AGENTS.md, 2026-12-07). One that
  // missed a mark, was dropped, or sends requests to another provider is never on unless somebody names it.
  assert.deepEqual(DEFAULT_FEATURES, ["editcheck", "brief", "answer", "fixfirst"]);
  assert.deepEqual(on(env), ["editcheck", "brief", "answer", "fixfirst"]);
  for (const off of ["ledger", "oracle", "acceptance", "profile"] as const) assert.equal(featureOn(off, env), false);

  saveEcosystemConfig({ features: ["editcheck", "Acceptance", "no-such-feature"] }, env);
  assert.deepEqual(namedFeatures(env), { names: ["editcheck", "acceptance", "no-such-feature"], source: "settings" });
  assert.deepEqual(on(env), ["editcheck", "ledger", "acceptance"], "acceptance brings the ledger with it");

  assert.deepEqual(on({ ...env, PI_DADDY_FEATURES: "" }), [], "an empty variable means none, not the settings");
  assert.deepEqual(namedFeatures({ ...env, PI_DADDY_FEATURES: "brief" }), { names: ["brief"], source: "environment" });
  assert.deepEqual(on({ ...env, PI_DADDY_FEATURES: "brief" }), ["brief"]);

  // A change to the file is seen without a restart; a file that cannot be read names nothing.
  saveEcosystemConfig({ features: ["answer"] }, env);
  assert.deepEqual(on(env), ["answer"]);
  writeFileSync(join(env.PI_CODING_AGENT_DIR!, "ecosystem.json"), "{ not json, and longer than before");
  assert.deepEqual(namedFeatures(env), { names: [...DEFAULT_FEATURES], source: "default" });
});

test("a feature is switched in the saved settings, and refused where the switch would do nothing", async () => {
  // Breaks if: a toggle rewrites other settings, saves an unknown name, appears to work while the environment
  // overrides it, or turns the ledger off underneath the features that need it.
  const env = await profile();
  saveEcosystemConfig({ models: { strong: "p/strong" }, dashboard: { autoStart: true } }, env);
  // Starting from an empty saved list, so the defaults play no part in what is written.
  saveEcosystemConfig({ models: { strong: "p/strong" }, dashboard: { autoStart: true }, features: [] }, env);
  assert.equal(setFeature("fixfirst", true, env), "feature fixfirst=on");
  assert.equal(setFeature("acceptance", true, env), "feature acceptance=on");
  assert.deepEqual(readEcosystemConfig(env), {
    models: { strong: "p/strong" },
    dashboard: { autoStart: true },
    features: ["acceptance", "fixfirst"],
  });
  assert.deepEqual(on(env), ["ledger", "acceptance", "fixfirst"]);
  assert.throws(() => setFeature("ledger", false, env), /ledger is needed by oracle and acceptance/);
  assert.equal(setFeature("acceptance", false, env), "feature acceptance=off");
  assert.deepEqual(on(env), ["fixfirst"]);
  assert.throws(() => setFeature("everything", true, env), /Unknown feature/);
  assert.throws(
    () => setFeature("brief", true, { ...env, PI_DADDY_FEATURES: "" }),
    /PI_DADDY_FEATURES is set in this session's environment and decides the features/,
  );
  assert.deepEqual(readEcosystemConfig(env)?.features, ["fixfirst"]);

  // One step for everything: all on leaves out the feature that sends requests elsewhere and the one that takes a
  // check away, unless either was already on.
  const namedOnly = ["profile", "nosignoff"];
  assert.equal(setFeature("all", true, env), "feature all=on");
  assert.deepEqual(
    readEcosystemConfig(env)?.features,
    FEATURES.filter((feature) => !namedOnly.includes(feature)),
  );
  setFeature("profile", true, env);
  setFeature("all", true, env);
  assert.deepEqual(
    readEcosystemConfig(env)?.features,
    FEATURES.filter((feature) => feature !== "nosignoff"),
  );
  // Breaks if: `all` starts to switch the sign-off review off. `nosignoff` is the one feature that removes a check,
  // so it is on only when it is named, in the settings and in the environment alike.
  assert.equal(featureOn("nosignoff", env), false);
  assert.equal(featureOn("nosignoff", { ...env, PI_DADDY_FEATURES: "all" }), false);
  assert.equal(featureOn("nosignoff", { ...env, PI_DADDY_FEATURES: "editcheck,nosignoff" }), true);
  assert.equal(setFeature("nosignoff", true, env), "feature nosignoff=on");
  assert.equal(featureOn("nosignoff", env), true);
  setFeature("all", true, env);
  assert.deepEqual(readEcosystemConfig(env)?.features, [...FEATURES]);
  setFeature("all", false, env);
  assert.deepEqual(readEcosystemConfig(env)?.features, []);
  assert.deepEqual(namedFeatures(env), { names: [], source: "settings" });

  // `all` in a hand-edited file is written out as the features it stands for, without the one that sends data.
  saveEcosystemConfig({ features: ["all"] }, env);
  setFeature("answer", false, env);
  assert.deepEqual(readEcosystemConfig(env)?.features, [
    "editcheck",
    "brief",
    "ledger",
    "oracle",
    "acceptance",
    "fixfirst",
    "probes",
  ]);
  assert.throws(
    () => saveEcosystemConfig({ features: "all" as never }, env) && readEcosystemConfig(env),
    /list of feature names/,
  );
});

test("the dashboard shows each feature with who decided it, and its toggle reaches the settings", async () => {
  // Breaks if: the settings screen stops listing a feature or its cost, the toggle request is dropped on the way to
  // the settings file, a refusal is not shown to the operator, or the panel offers a toggle the environment overrides.
  const env = await profile();
  const defaults = featureStates(env);
  assert.equal(defaults.source, "default");
  assert.deepEqual(
    defaults.items.filter((item) => item.on).map((item) => item.name),
    [...DEFAULT_FEATURES],
  );
  // The first toggle from the defaults writes the defaults out with the change, so nothing else flips with it.
  setFeature("brief", false, env);
  assert.deepEqual(readEcosystemConfig(env)?.features, ["editcheck", "answer", "fixfirst"]);
  saveEcosystemConfig({ features: [] }, env);
  const states = featureStates(env);
  assert.equal(states.source, "settings");
  assert.deepEqual(
    states.items.map((item) => item.name),
    [...FEATURES],
  );
  assert.ok(states.items.every((item) => item.on === false && item.note === FEATURE_NOTES[item.name]));
  for (const costly of ["oracle", "acceptance"] as const) assert.match(FEATURE_NOTES[costly], /extra cost/);
  assert.match(FEATURE_NOTES.profile, /sends it to that model's provider/);

  const state = (): WebDashboardState =>
    ({
      sessionId: "s",
      cwd: "/w",
      platform: "linux/x64",
      model: "p/m",
      thinking: "medium",
      autoEnabled: false,
      activeTools: ["read"],
      optionalTools: [],
      modelTiers: { fast: "", work: "", strong: "" },
      workMode: { available: true, selection: { mode: "standard", emphases: [] }, inherited: false },
      busy: false,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheHitPct: 0, costUsd: 0, turns: 0 },
      tasks: [],
      memoryLines: [],
      researchLines: [],
      recentEvents: [],
      features: featureStates(env),
    }) as WebDashboardState;
  const handle = await startWebDashboard({
    getState: state,
    onConfigChange: (patch) => {
      if (patch.toggleFeature) setFeature(patch.toggleFeature.name, patch.toggleFeature.enabled, env);
    },
  });
  try {
    const page = await (await fetch(handle.url)).text();
    assert.match(page, /<h2>Quality features<\/h2>/);
    assert.doesNotMatch(
      page,
      /onclick="toggle(Tool|Feature)\(' \+ JSON/,
      "a quoted name inside onclick ends the attribute",
    );
    const post = (body: unknown) =>
      fetch(`http://127.0.0.1:${handle.port}/api/config?token=${handle.token}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    assert.equal((await post({ toggleFeature: { name: "editcheck", enabled: true } })).status, 200);
    assert.deepEqual(JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR!, "ecosystem.json"), "utf8")), {
      features: ["editcheck"],
    });
    const refused = await post({ toggleFeature: { name: "no-such", enabled: true } });
    assert.deepEqual([refused.status, await refused.json()], [400, { error: "Unknown feature" }]);
    const shown = (await (
      await fetch(`http://127.0.0.1:${handle.port}/api/state?token=${handle.token}`)
    ).json()) as WebDashboardState;
    assert.equal(shown.features?.source, "settings");
    assert.deepEqual(
      shown.features?.items.filter((item) => item.on).map((item) => item.name),
      ["editcheck"],
    );
  } finally {
    await handle.close();
  }

  const panel = renderTerminalPanel(state(), "", 100, 5, 80);
  assert.match(panel, /Quality features/);
  assert.match(panel, /\[u\] Choose a feature to toggle \(next request\)/);
  assert.match(panel, /\[x\] editcheck {2}Check the syntax of a file after each edit/);
  assert.match(panel, /\[ \] acceptance {2}Tests written first on the strong tier/);
  const fixed = { ...state(), features: featureStates({ ...env, PI_DADDY_FEATURES: "ledger" }) } as WebDashboardState;
  const fixedPanel = renderTerminalPanel(fixed, "", 100, 5, 80);
  assert.match(fixedPanel, /Set by PI_DADDY_FEATURES for this session/);
  assert.doesNotMatch(fixedPanel, /\[u\] Choose a feature/);
  assert.match(fixedPanel, /\[x\] ledger/);
  assert.match(fixedPanel, /\[ \] editcheck/);
});

test("the running dashboard of a real session lists the features and saves a toggle made in it", async (t) => {
  // Breaks if: the extension stops putting the features into the dashboard's state, or its config handler stops
  // passing a feature toggle on to the settings (the screen would then show switches that do nothing).
  const agentDir = await tempDir("feature-dashboard-");
  const names = ["PI_CODING_AGENT_DIR", "PI_DADDY_FEATURES", "TMUX", "KITTY_WINDOW_ID", "WEZTERM_PANE"];
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names)
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
  });
  for (const name of names) delete process.env[name];
  process.env.PI_CODING_AGENT_DIR = agentDir;
  saveEcosystemConfig({ dashboard: { autoStart: false, autoSplit: false } });

  let dashboard!: Parameters<ExtensionAPI["registerCommand"]>[1];
  const pi = {
    on() {},
    events: { on() {}, emit() {} },
    registerCommand(_name: string, command: typeof dashboard) {
      dashboard = command;
    },
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd: agentDir,
    hasUI: true,
    mode: "tui",
    sessionManager: { getSessionId: () => "feature-session" },
    ui: { notify() {}, setStatus() {} },
  } as unknown as ExtensionCommandContext;
  const reader = { read: async () => ({ enabled: false }) };
  registerWebDashboard(pi, {
    cwd: agentDir,
    depth: 0,
    episodeId: "ep-features",
    autoMode: reader,
    reloadLifecycle: { autoMode: { reader, nativeSessionId: "feature-session" } },
  } as unknown as GrantsSession);
  try {
    await dashboard.handler("", ctx);
    const url = new URL(readPanelLocator(agentDir)!.url);
    const at = (path: string) => `${url.origin}${path}${url.search}`;
    const read = async () => ((await (await fetch(at("/api/state"))).json()) as WebDashboardState).features!;
    assert.equal((await read()).source, "default");
    assert.equal(featureOn("ledger"), false);
    const posted = await fetch(at("/api/config"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ toggleFeature: { name: "ledger", enabled: true } }),
    });
    assert.equal(posted.status, 200);
    assert.deepEqual(readEcosystemConfig()?.features, ["editcheck", "brief", "answer", "ledger", "fixfirst"]);
    const after = await read();
    assert.equal(after.source, "settings");
    assert.deepEqual(
      after.items.filter((item) => item.on).map((item) => item.name),
      ["editcheck", "brief", "answer", "ledger", "fixfirst"],
    );
    assert.equal(featureOn("ledger"), true, "the session itself sees it from the next request");
  } finally {
    await dashboard.handler("stop", ctx);
  }
});
