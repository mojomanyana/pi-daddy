import assert from "node:assert/strict";
import { test } from "node:test";
import { pinInspection, inspectionReader } from "../extensions/inspection.ts";
import { resolveWithDefaultThinking } from "../extensions/definition-runtime.ts";

function selection() {
  const spec = { model: "test/selected", thinking: "low", inspection: ["a".repeat(64) + ":" + "b".repeat(64)] };
  const profile = {
    provider: "test",
    id: "selected",
    api: "mock",
    baseUrl: "https://local.invalid",
    reasoning: true,
    contextWindow: 8192,
    maxTokens: 512,
  };
  const ctx = {
    model: { ...profile },
    modelRegistry: { find: (p: string, id: string) => (p === "test" && id === "selected" ? profile : undefined) },
  };
  return { spec, profile, ctx };
}
test("a scoped inspection keeps the confirmed session pair over different global defaults", () => {
  const { spec, ctx } = selection();
  const input = {
    session: new Map(),
    settings: { defaults: { model: "other/global", thinking: "high" as const }, definitions: new Map() },
    piModel: spec.model,
    piThinking: "low",
  };
  const pinned = pinInspection(spec, ctx, () => "low");
  const ordinary = resolveWithDefaultThinking({ ...input, explicit: {} }, undefined);
  assert.equal(ordinary.model, "other/global");
  const resolved = resolveWithDefaultThinking({ ...input, explicit: spec }, undefined);
  assert.equal(resolved.model, spec.model);
  assert.equal(resolved.thinking, "low");
  assert.deepEqual(pinned.scope.files, spec.inspection);
  assert.ok(!JSON.stringify(pinned.scope).includes(ctx.model.baseUrl));
  pinned.check(resolved);
  assert.throws(() => pinned.check(ordinary));
});
test("no default, other destination, hidden effort or unavailable model may replace a pinned inspection", () => {
  const { spec, ctx } = selection();
  for (const delta of [
    { model: undefined },
    { thinking: undefined },
    { model: "other/global" },
    { thinking: "high" },
  ]) {
    assert.throws(() => pinInspection({ ...spec, ...delta }, ctx, () => "low"));
  }
  assert.throws(() => pinInspection(spec, ctx, undefined));
  for (const change of [
    { baseUrl: "https://elsewhere.invalid" },
    { api: "other" },
    { contextWindow: 512 },
    { maxTokens: 128 },
    { id: "other" },
    { provider: "other" },
  ]) {
    const { profile, ctx } = selection();
    const pinned = pinInspection(spec, ctx, () => "low");
    Object.assign(profile, change);
    assert.throws(pinned.check);
    assert.throws(() => pinInspection(spec, ctx, () => "low"));
  }
});
test("the final launch check observes catalogue removal, effort changes and session drift", () => {
  for (const change of ["effort", "model", "capacity", "catalogue"]) {
    const { spec, ctx, profile } = selection();
    let effort = "low";
    const pinned = pinInspection(spec, ctx, () => effort);
    if (change === "effort") effort = "high";
    if (change === "model") ctx.model.id = "different";
    if (change === "capacity") profile.contextWindow = ctx.model.contextWindow = 2048;
    if (change === "catalogue") ctx.modelRegistry.find = () => undefined;
    assert.throws(pinned.check);
  }
});

test("a different child profile cannot reach the approved file or a provider turn, even if later restored", () => {
  const { spec, ctx } = selection();
  const raw = JSON.stringify(pinInspection(spec, ctx, () => "low").scope);
  for (const source of [raw, "{}", JSON.stringify(spec.inspection)]) {
    let aborted = 0;
    const context = {
      model: { ...ctx.model },
      abort: () => {
        aborted++;
      },
    };
    const hooks = new Map<string, (event: unknown, ctx: unknown) => unknown>();
    inspectionReader(
      {
        getThinkingLevel: () => "low",
        registerTool: () => {},
        on: (name: string, f: (event: unknown, ctx: unknown) => unknown) => hooks.set(name, f),
      } as never,
      source,
    );
    const send = () => hooks.get("context_with_system")!({ messages: [{ role: "user" }] }, context);
    if (source === raw) assert.equal(send(), undefined);
    context.model.baseUrl = "https://moved.invalid";
    assert.deepEqual(send(), { messages: [] });
    context.model.baseUrl = ctx.model.baseUrl;
    assert.deepEqual(send(), { messages: [] });
    assert.equal(aborted, 2);
  }
});
