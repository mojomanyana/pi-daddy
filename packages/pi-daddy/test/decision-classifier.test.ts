import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { registerWebDashboard } from "../extensions/web-dashboard.ts";
import { createClassifierSettings } from "../extensions/classifier-settings.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { readEcosystemConfig, saveEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { exerciseFor, createTurnHarvestTracker } from "../src/products/session-harvest.ts";
import { askClassifier } from "../src/products/decision-classifier.ts";
import { ecosystemPreferences } from "../extensions/ecosystem-preferences.ts";
import {
  editTerminalClassifier,
  editTerminalHarvest,
  editTerminalPreferences,
} from "../src/products/terminal-panel.ts";

function profile(t: TestContext) {
  const old = process.env.PI_CODING_AGENT_DIR;
  const key = process.env.OPENROUTER_API_KEY;
  process.env.PI_CODING_AGENT_DIR = mkdtempSync(join(tmpdir(), "decision-settings-"));
  const dir = process.env.PI_CODING_AGENT_DIR;
  delete process.env.OPENROUTER_API_KEY;
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    if (key === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = key;
  });
}
const models = [
  { provider: "llama", id: "kev" },
  { provider: "other", id: "kev" },
];
test("the Harvest mode is independent of the classifier and never asks a provider", async (t) => {
  profile(t);
  let reads = 0;
  const ctx = {
    get modelRegistry() {
      reads++;
      throw Error("Provider unavailable");
    },
  } as unknown as ExtensionContext;
  const settings = createClassifierSettings(
    () => ctx,
    () => true,
  );
  const original = { classifier: "other/kev", thresholds: { "other/kev": 0.6 } };
  saveEcosystemConfig({ harvest: { ...original, mode: "off" } });
  const edit = (value: string) => editTerminalHarvest(settings.action, async () => value);
  assert.equal(await edit(""), "Cancelled.");
  await assert.rejects(edit("yes"), /suggest/);
  for (const input of [
    { action: "mode", mode: "unknown" },
    { action: "mode", mode: "auto", model: "other/kev" },
    { action: "mode", mode: "auto", shadow: true },
    { action: "save", model: "other/kev", mode: "auto", threshold: 0.3 },
    { action: "save", model: "other/kev", threshold: 0.3, shadow: true },
    { action: "test", model: "other/kev", threshold: 0.3, mode: "auto" },
  ])
    await assert.rejects(settings.action(input), /Invalid/);
  await assert.rejects(
    createClassifierSettings(
      () => ctx,
      () => false,
    ).action({ action: "mode", mode: "auto" }),
    /root/,
  );
  assert.deepEqual(readEcosystemConfig()?.harvest, { ...original, mode: "off" });
  for (const mode of ["suggest", "auto", "off"]) {
    assert.match(await edit(mode), new RegExp(mode));
    assert.deepEqual(readEcosystemConfig()?.harvest, { ...original, mode });
    assert.deepEqual(await settings.action({ action: "mode", mode }), { mode, changed: false });
  }
  assert.equal(reads, 0);
});
test("a reset while loading the catalog cancels both list and save", async (t) => {
  profile(t);
  const ctx = {
    modelRegistry: {
      getAvailableOfType: async () => {
        ui.reset();
        return models;
      },
    },
  } as unknown as ExtensionContext;
  const ui = createClassifierSettings(
    () => ctx,
    () => true,
  );
  await assert.rejects(ui.action({ action: "list" }), /Refresh/);
  await assert.rejects(ui.action({ action: "save", model: "llama/kev", threshold: 0.7 }), /Refresh/);
  assert.equal(readEcosystemConfig()?.harvest, undefined);
});
test("saving an optional test keeps a later change to Harvest mode", async (t) => {
  profile(t);
  const ctx = {
    modelRegistry: {
      getAvailableOfType: async () => {
        saveEcosystemConfig({ harvest: { mode: "off" } });
        return models;
      },
    },
  } as unknown as ExtensionContext;
  const ui = createClassifierSettings(
    () => ctx,
    () => true,
  );
  saveEcosystemConfig({ harvest: { mode: "suggest" } });
  await ui.action({ action: "save", model: "llama/kev", threshold: 0.6 });
  assert.equal(readEcosystemConfig()?.harvest?.mode, "off");
});
test("terminal picker tests without saving and persists per-model settings through the dashboard controller", async (t) => {
  profile(t);
  const ctx = {
    modelRegistry: {
      getAvailableOfType: async () => models,
      getModelOfType: () => models[0],
      classify: async () => ({
        model: "kev",
        provider: "llama",
        stopReason: "stop",
        answers: { save: { type: "bool", probability: 0.61 } },
      }),
    },
  } as unknown as ExtensionContext;
  const settings = createClassifierSettings(
    () => ctx,
    () => true,
  );
  const prompts: string[] = [];
  const edit = (...answers: string[]) =>
    editTerminalClassifier(settings.action, async (label) => {
      prompts.push(label);
      assert.ok(answers.length);
      return answers.shift()!;
    });
  assert.match(await edit("1", "0.61", "test"), /probability 0.61, save/);
  assert.equal(readEcosystemConfig()?.harvest, undefined);
  assert.match(await edit("1", "0.61", "save"), /0.61/);
  assert.equal(readEcosystemConfig()?.harvest?.mode, undefined);
  await edit("2", "0.9", "save");
  assert.deepEqual(readEcosystemConfig()?.harvest?.thresholds, { "llama/kev": 0.61, "other/kev": 0.9 });
  assert.equal(await edit("1", "", ""), "Cancelled.");
  assert.ok(prompts.includes("Save threshold, 0 to 1 [0.61]"));
  assert.equal(readEcosystemConfig()?.harvest?.classifier, "other/kev");
  await assert.rejects(edit("1", "1.1"), /threshold/);
  await edit("0", "0", "save");
  assert.equal(readEcosystemConfig()?.harvest?.minConfidence, 0);
  assert.equal(readEcosystemConfig()?.harvest?.classifier, undefined);
});
test("an unavailable saved classifier explains reconnection before the terminal offers a test", async (t) => {
  profile(t);
  const model = "openrouter/typesafe/jev-1.14";
  saveEcosystemConfig({ harvest: { classifier: model, mode: "suggest" } });
  let connected = false;
  const ctx = {
    modelRegistry: {
      getAvailableOfType: async () => (connected ? [{ provider: "openrouter", id: "typesafe/jev-1.14" }] : []),
    },
  } as unknown as ExtensionContext;
  const settings = createClassifierSettings(
    () => ctx,
    () => true,
  );
  const prompts: string[] = [];
  const edit = (...answers: string[]) =>
    editTerminalClassifier(settings.action, async (label) => {
      prompts.push(label);
      assert.ok(answers.length);
      return answers.shift()!;
    });
  assert.match(await edit("1"), /\/login openrouter/);
  assert.match(prompts[0], /saved, unavailable/);
  assert.equal(prompts.length, 1);
  assert.equal(readEcosystemConfig()?.harvest?.mode, "suggest");
  await assert.rejects(settings.action({ action: "test", model, threshold: 0.53 }), /\/login openrouter/);
  await editTerminalHarvest(settings.action, async () => "off");
  assert.equal(readEcosystemConfig()?.harvest?.mode, "off");
  connected = true;
  prompts.length = 0;
  await edit("");
  assert.match(prompts[0], /jev-1\.14 \(current\)/);
  assert.doesNotMatch(prompts[0], /unavailable|\/login/);
});
test("root picker remembers thresholds by full ID and checks synthetic-only harvest independently of classifier settings", async (t) => {
  profile(t);
  let value = 0.51;
  let digest = "";
  const ctx = {
    modelRegistry: {
      getAvailableOfType: async () => models,
      getModelOfType: (_: string, p: string, id: string) => models.find((m) => m.provider === p && m.id === id),
      classify: async (m: (typeof models)[number], request: { state: { turn: string } }) => {
        digest = request.state.turn;
        return {
          provider: m.provider,
          model: m.id,
          stopReason: "stop",
          answers: { save: { type: "bool", probability: value } },
        };
      },
    },
  } as unknown as ExtensionContext;
  const ui = createClassifierSettings(
    () => ctx,
    () => true,
  );
  await ui.action({ action: "list" });
  const selection = { action: "save", model: "llama/kev", threshold: 0.51 };
  await ui.action(selection);
  await ui.action({ ...selection, model: "other/kev", threshold: 0.67 });
  await ui.action(selection);
  assert.deepEqual(readEcosystemConfig()?.harvest?.thresholds, { "llama/kev": 0.51, "other/kev": 0.67 });
  assert.ok("save" in (await ui.action({ ...selection, action: "test" })));
  const tracker = createTurnHarvestTracker();
  tracker.reset();
  tracker.markReviewBlocker();
  assert.deepEqual(tracker.snapshot(), {
    thrashDetected: false,
    reviewBlocker: true,
    userSteered: false,
    toolFailedAndEdited: false,
  });
  assert.equal(exerciseFor(tracker.snapshot())?.id, "unresolved-review");
  assert.equal(Object.hasOwn(tracker.snapshot(), "prompt"), false);
  await assert.rejects(ui.action({ ...selection, threshold: 1.1 }), /Threshold/);
  await assert.rejects(
    createClassifierSettings(
      () => ctx,
      () => false,
    ).action({ action: "list" }),
    /root/,
  );
});

test("OpenRouter direct uses its decisions endpoint and validates the returned answer type", async (t) => {
  profile(t);
  process.env.OPENROUTER_API_KEY = "synthetic-fixture";
  let sent;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "https://openrouter.ai/api/alpha/decisions");
    sent = JSON.parse(String(options.body));
    return Response.json({ model: "snapshot", answers: { route: { type: "choice", choice: "c1" } } });
  });
  const out = await askClassifier(
    {} as ExtensionContext["modelRegistry"],
    "openrouter-direct/typesafe/jev-1.14",
    { request: "synthetic" },
    { type: "choice", instructions: "choose", criteria: { c1: "verify" } },
    AbortSignal.timeout(1000),
  );
  assert.equal(out.value, "c1");
  assert.deepEqual(sent, {
    model: "typesafe/jev-1.14",
    state: { request: "synthetic" },
    questions: { route: { type: "choice", instructions: "choose", criteria: { c1: "verify" } } },
  });
});

test("no automatic shadow observer or conversation log is exposed", () => {
  assert.equal(existsSync(new URL("../extensions/classifier-shadow.ts", import.meta.url)), false);
});
test("root and specialist activity cannot start a shadow observer via either extension", () => {
  for (const filename of ["grants", "web-dashboard"]) {
    const source = readFileSync(new URL("../extensions/" + filename + ".ts", import.meta.url), "utf8");
    assert.doesNotMatch(source, /registerClassifierShadow|classifier-shadow|shadowLog/);
  }
});
test("terminal saves the same Scout preference the browser reads, and rejects disconnected models", async (t) => {
  profile(t);
  const ctx = { model: models[0], modelRegistry: { getAvailable: () => models } } as unknown as ExtensionContext;
  const request = async (input: Record<string, unknown>) => ecosystemPreferences(ctx, input, true);
  const answers = ["1", "3"];
  await editTerminalPreferences(request, async () => answers.shift()!);
  const list = ecosystemPreferences(ctx, { action: "list" }, true);
  assert.equal(list.values?.scoutModel, "other/kev");
  assert.equal(list.values?.autoSyncReviews, true);
  assert.equal(list.values?.workspaceMemory, true);
  const memoryAnswers = ["8", "2"];
  await editTerminalPreferences(request, async () => memoryAnswers.shift()!);
  assert.equal(ecosystemPreferences(ctx, { action: "list" }, true).values?.workspaceMemory, false);
  assert.throws(
    () => ecosystemPreferences(ctx, { action: "save", key: "autoSyncReviews", value: false }, true),
    /Bookie review sync update/,
  );
  ecosystemPreferences(ctx, { action: "save", key: "autoSyncReviews", value: false }, true, true);
  assert.equal(ecosystemPreferences(ctx, { action: "list" }, true).values?.autoSyncReviews, false);
  assert.throws(
    () => ecosystemPreferences(ctx, { action: "save", key: "scoutModel", value: "fireworks/missing" }, true),
    /available/,
  );
  assert.throws(
    () => ecosystemPreferences(ctx, { action: "save", key: "scoutModel", value: "session" }, false),
    /Scout settings update/,
  );
  ecosystemPreferences(ctx, { action: "save", key: "autoRecall", value: false }, true);
  ecosystemPreferences(ctx, { action: "save", key: "scoutModel", value: "session" }, true);
  assert.equal(ecosystemPreferences(ctx, { action: "list" }, true).values?.autoRecall, false);
});

test("fresh interactive start repairs unreachable tiers with one choice and preserves connected tiers", async (t) => {
  profile(t);
  for (const key of ["PI_ECO_MODEL_FAST", "PI_ECO_MODEL_WORK", "PI_ECO_MODEL_STRONG", "PI_DADDY_DASHBOARD"]) {
    const previous = process.env[key];
    delete process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const { saveEcosystemConfig } = await import("../src/kernel/ecosystem-config.ts");
  saveEcosystemConfig({ models: { fast: "fireworks/missing", strong: "fireworks/other", work: "other/kev" } });
  const handlers = new Map<string, Function>();
  const pi = {
    on: (name: string, handler: Function) => {
      handlers.set(name, handler);
    },
    events: { on() {} },
    registerCommand() {},
  } as unknown as ExtensionAPI;
  registerWebDashboard(pi, { depth: 0 } as GrantsSession);
  let prompts = 0;
  const ctx = {
    hasUI: true,
    model: models[1],
    modelRegistry: { getAvailable: () => models },
    ui: {
      select: async (label: string, options: string[]) => {
        prompts++;
        assert.match(label, /fireworks/);
        assert(!options.some((v) => v.includes("fireworks")));
        return options[0];
      },
    },
  };
  await handlers.get("session_start")!({}, ctx);
  assert.deepEqual(readEcosystemConfig()?.models, { fast: "session", strong: "session", work: "other/kev" });
  await handlers.get("session_start")!({}, ctx);
  assert.equal(prompts, 1);
});

test("askClassifier rejects malformed model IDs and classifierSettings populates catalog lazily before save", async (t) => {
  profile(t);
  const ctx = {
    modelRegistry: {
      getAvailableOfType: async () => models,
      getModelOfType: () => models[0],
      classify: async () => ({
        model: "kev",
        provider: "llama",
        stopReason: "stop",
        answers: { save: { type: "bool", probability: 0.8 } },
      }),
    },
  } as unknown as ExtensionContext;
  const question = { type: "bool" as const, instructions: "y", criteria: { true: "yes", false: "no" } };
  await assert.rejects(
    askClassifier(ctx.modelRegistry, "no-slash", { prompt: "x" }, question, new AbortController().signal),
    /provider\/model/,
  );
  await assert.rejects(
    askClassifier(ctx.modelRegistry, "/leading", { prompt: "x" }, question, new AbortController().signal),
    /provider\/model/,
  );
  const settings = createClassifierSettings(
    () => ctx,
    () => true,
  );
  const saved = await settings.action({
    action: "save",
    model: "llama/kev",
    threshold: 0.7,
  });
  assert.deepEqual(saved, { saved: true });
  assert.equal(readEcosystemConfig()?.harvest?.classifier, "llama/kev");
});

test("ecosystem.json rejects unrecognized bookie.workspaceMemory values", async (t) => {
  profile(t);
  const { writeFileSync } = await import("node:fs");
  writeFileSync(
    join(process.env.PI_CODING_AGENT_DIR!, "ecosystem.json"),
    JSON.stringify({ bookie: { workspaceMemory: "sometimes" } }),
  );
  assert.throws(() => readEcosystemConfig(), /Expected a boolean for bookie\.workspaceMemory/);
});
