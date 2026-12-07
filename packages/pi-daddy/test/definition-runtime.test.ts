import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  definitionRuntimeSettingsFrom,
  resolveDefinitionRuntime,
  resolveWithDefaultThinking,
  type DefinitionRuntimeSettings,
} from "../extensions/definition-runtime.ts";
import { runtimePairUnavailable } from "../src/kernel/model-preflight.ts";
import { createGrantsSession } from "../extensions/session.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const settings: DefinitionRuntimeSettings = {
  defaults: { model: "global/model", thinking: "low" },
  definitions: new Map([["review", { model: "definition/model", thinking: "medium" }]]),
};

test("definition runtime selection follows explicit, session, definition, global, then pi order", () => {
  const session: DefinitionRuntimeSettings["definitions"] = new Map([
    ["review", { model: "session/model", thinking: "high" }],
  ]);
  const input = { definition: "review", session, settings, piModel: "pi/model" };
  assert.deepEqual(resolveDefinitionRuntime({ ...input, explicit: { model: "explicit/model", thinking: "xhigh" } }), {
    model: "explicit/model",
    modelSource: "explicit",
    thinking: "xhigh",
    thinkingSource: "explicit",
  });
  assert.deepEqual(resolveDefinitionRuntime({ ...input, explicit: {} }), {
    model: "session/model",
    modelSource: "session",
    thinking: "high",
    thinkingSource: "session",
  });
  assert.deepEqual(resolveDefinitionRuntime({ ...input, session: new Map(), explicit: {} }), {
    model: "definition/model",
    modelSource: "definition",
    thinking: "medium",
    thinkingSource: "definition",
  });
  assert.deepEqual(resolveDefinitionRuntime({ ...input, definition: "build", session: new Map(), explicit: {} }), {
    model: "global/model",
    modelSource: "global",
    thinking: "low",
    thinkingSource: "global",
  });
  assert.deepEqual(
    resolveDefinitionRuntime({
      definition: "build",
      session: new Map(),
      settings: { defaults: {}, definitions: new Map() },
      piModel: "pi/model",
      explicit: {},
    }),
    { model: "pi/model", modelSource: "pi", thinking: undefined, thinkingSource: "pi" },
  );
});

test("settings parse per-definition and global model/thinking values", () => {
  assert.deepEqual(
    definitionRuntimeSettingsFrom({
      defaults: { model: "openai-codex:gpt-5.6-sol", thinking: "low" },
      definitions: [
        { name: "review", declares: [], spawnable: true, model: "anthropic:claude-opus-4-6", thinking: "high" },
      ],
    }),
    {
      defaults: { model: "openai-codex/gpt-5.6-sol", thinking: "low" },
      definitions: new Map([["review", { model: "anthropic/claude-opus-4-6", thinking: "high" }]]),
    },
  );
});

test("a session loads committed definition runtime settings and starts with no overrides", async () => {
  const cwd = await tempDir("definition-runtime-session-");
  await mkdir(join(cwd, ".pi", "pi-daddy"), { recursive: true });
  await writeFile(
    join(cwd, ".pi", "pi-daddy", "settings.json"),
    JSON.stringify({ defaults: { thinking: "low" }, definitions: [{ name: "review", model: "p:m" }] }),
  );
  const previous = process.cwd();
  try {
    process.chdir(cwd);
    const session = createGrantsSession(undefined);
    assert.deepEqual(session.definitionRuntimeSettings.defaults, { thinking: "low" });
    assert.deepEqual(session.definitionRuntimeSettings.definitions.get("review"), { model: "p/m" });
    assert.equal(session.definitionRuntimeOverrides.size, 0);
  } finally {
    process.chdir(previous);
  }
});

test("a sign-off review's default thinking level falls back on a model that does not offer it", () => {
  // Breaks if: Daddy's own default level (medium, nobody's choice) is again refused like a chosen one. On a model
  // declared without thinking, as a local model usually is, that refused every sign-off review before it started
  // (found 2026-12-07 preparing a local-model run). Also breaks if a level somebody chose is changed instead of
  // refused, or a model that is simply unknown is reported as a thinking problem.
  const models: Record<string, unknown> = {
    "local/plain": { reasoning: false },
    "host/thinker": { reasoning: true },
    "host/high-only": { reasoning: true, thinkingLevelMap: { minimal: null, low: null, medium: null } },
    "host/never-off": { reasoning: true, thinkingLevelMap: { off: null, minimal: null, medium: null } },
  };
  const catalogue = { find: (provider: string, id: string) => models[`${provider}/${id}`] };
  const input = (piModel: string, piThinking: string | undefined, explicit = {}) => ({
    definition: "review",
    explicit,
    session: new Map(),
    settings: { defaults: {}, definitions: new Map() },
    piModel,
    piThinking,
    unavailable: (choice: { model?: string; thinking?: string }) => runtimePairUnavailable(choice, catalogue),
  });
  // What happened before: the default stood where Pi's level would and was refused.
  assert.throws(
    () => resolveDefinitionRuntime(input("local/plain", "medium")),
    /model local\/plain does not support thinking medium/,
  );
  // Pi's own level for a session on that model is off, and the review runs at it.
  assert.deepEqual(resolveWithDefaultThinking(input("local/plain", "off"), "medium"), {
    model: "local/plain",
    modelSource: "pi",
    thinking: "off",
    thinkingSource: "pi",
  });
  // Pi's level unknown: the child is started without a level, and Pi fits its own.
  assert.equal(resolveWithDefaultThinking(input("local/plain", undefined), "medium").thinking, undefined);
  // The session thinks at a level the review's model does not offer either: without thinking, the last thing tried.
  assert.equal(resolveWithDefaultThinking(input("local/plain", "high"), "medium").thinking, "off");
  // A model that offers the default gets it, whatever the session's own level is.
  assert.equal(resolveWithDefaultThinking(input("host/thinker", "high"), "medium").thinking, "medium");
  // A model that offers thinking but not the default reviews at the session's level.
  assert.equal(resolveWithDefaultThinking(input("host/high-only", "high"), "medium").thinking, "high");
  // No default given: exactly resolveDefinitionRuntime, refusal included.
  assert.throws(
    () => resolveWithDefaultThinking(input("local/plain", "medium"), undefined),
    /does not support thinking medium/,
  );
  // A chosen level is never changed: the operator's, or the caller's own.
  assert.throws(
    () => resolveWithDefaultThinking(input("local/plain", "off", { thinking: "low" }), "medium"),
    /model local\/plain does not support thinking low/,
  );
  // When no level fits, the refusal names the default that was wanted, not the last thing tried.
  assert.throws(
    () => resolveWithDefaultThinking(input("host/never-off", "minimal"), "medium"),
    /model host\/never-off does not support thinking medium/,
  );
  // An unknown model is refused for what it is.
  assert.throws(
    () => resolveWithDefaultThinking(input("absent/model", "off"), "medium"),
    /model absent\/model is not in pi's session catalogue/,
  );
});
