/**
 * Daddy's tool text is sent on every model call of every session and child, so it is measured, not assumed.
 *
 * 2026-11-30: a captured first request of a real Pi 1.6.1 with the five ecosystem packages carried about 18.3 KB of
 * Daddy tool text (descriptions plus JSON schemas of the six tools). Three changes took it to about 10.9 KB with no
 * parameter removed: correlation became one opaque object (the planner was already the authority), unions of string
 * literals became enums, and the per-item copies in `delegate_all` (and `delegate_chain`, removed in 2.0.0) point at
 * `delegate` for field explanations. The ceilings below fail if any of that is undone.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { planDelegation } from "../src/kernel/delegate.ts";
import { ENV_GRANT } from "../src/kernel/propagation.ts";
import { harness, restoreEnv } from "./delegation-harness.ts";
import { cleanupTempDirs } from "./tmp.ts";

after(cleanupTempDirs);
afterEach(restoreEnv);

// The harness ToolSpec does not type `description`; the registered object carries it.
type Described = { description?: string; parameters?: unknown };
const bytes = (spec: Described) =>
  Buffer.byteLength(spec.description ?? "") + Buffer.byteLength(JSON.stringify(spec.parameters));
const described = (spec: unknown) => (spec as Described).description ?? "";

// Measured in this harness on 2026-11-30 (before → after): delegate 5,291 → 3,778, delegate_all 5,492 → 2,533,
// delegate_chain 5,045 → 2,212, quick_review 569 → 506 in the captured request; the harness advertises fewer
// agents, so its numbers are a little lower. Each ceiling sits a few percent above the measured value.
const CEILINGS: Record<string, number> = {
  delegate: 3_900,
  delegate_all: 2_650,
  delegate_describe: 320,
  delegate_tournament: 1_620,
  quick_review: 530,
};

test("Daddy's tool text stays under its measured ceilings", async () => {
  // Breaks if extensions/correlation-shape.ts spells the 22 correlation fields out again, if a union of literals
  // comes back in extensions/schema-enum.ts callers, or if delegation.ts re-describes every per-item field instead of
  // pointing at `delegate`.
  const { tools } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  for (const [name, ceiling] of Object.entries(CEILINGS)) {
    const spec = tools.get(name);
    assert.ok(spec, `${name} is registered`);
    assert.ok(bytes(spec) <= ceiling, `${name}: ${bytes(spec)} bytes of tool text, ceiling ${ceiling}`);
  }
});

test("the per-item copies keep every shared delegate field and point at delegate for the explanations", async () => {
  // Breaks if a field is dropped from childShape, or if a description stops saying where the fields are explained.
  // `delegate` is active whenever `delegate_all` is (setDelegationActive), so that is where they live.
  const { tools } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  const single = Object.keys((tools.get("delegate")!.parameters as any).properties).sort();
  const child = (tools.get("delegate_all")!.parameters as any).properties.children.items;
  const inspection = (tools.get("delegate")!.parameters as any).properties.inspection;
  assert.equal(inspection.minItems, 1);
  assert.equal(inspection.maxItems, undefined, "too many files are refused with both numbers, not by Pi's validator");
  assert.equal("inspection" in child.properties, false);
  assert.deepEqual(
    Object.keys(child.properties).sort(),
    single.filter((key) => key !== "inspection"),
  );
  assert.deepEqual(child.properties.context.properties.mode.enum, ["none", "files", "pruned", "summary", "fork"]);
  assert.match(described(tools.get("delegate_all")), /`delegate`'s fields, explained there/);
  assert.match((tools.get("delegate")!.parameters as any).properties.context.properties.mode.description, /fork/);
});

test("a grouped delegation cannot silently drop a pinned inspection restriction", async () => {
  // Breaks if delegate_all admits a batch with a single-only scope and drops it in planning.
  const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  await assert.rejects(
    tools
      .get("delegate_all")!
      .execute("top", { children: [{ task: "inspect" }], inspection: [] }, undefined, undefined, ctx),
    /Pinned inspection requires a single delegate call/,
  );
  const children = [{ task: "inspect", inspection: ["a".repeat(64) + ":" + "b".repeat(64)] }];
  await assert.rejects(
    tools.get("delegate_all")!.execute("pinned", { children }, undefined, undefined, ctx),
    /Pinned inspection requires a single delegate call/,
  );
});

test("Pi's own validator still refuses an unknown enum value and accepts a listed one", async () => {
  // Breaks if stringEnum stops emitting `enum` (for example an empty Type.Unsafe), which would let any string
  // through Pi's argument validation into the planner.
  const { tools } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  const call = (name: string, args: Record<string, unknown>) =>
    validateToolArguments(tools.get(name) as never, { type: "toolCall", id: "c", name, arguments: args } as never);
  assert.throws(() => call("delegate", { task: "t", thinking: "turbo" }), /thinking/);
  assert.throws(() => call("delegate", { task: "t", context: { mode: "everything" } }), /mode/);
  assert.throws(
    () => call("delegate_all", { children: [{ task: "t", workspace: { workspace_id: "w", access: "admin" } }] }),
    /access/,
  );
  assert.throws(() => call("quick_review", { role: "build", question: "q" }), /role/);
  assert.equal(call("delegate", { task: "t", thinking: "high", context: { mode: "none" } }).thinking, "high");
  assert.equal(call("quick_review", { role: "investigate", question: "q" }).role, "investigate");
});

test("both tool schemas carry correlation as one opaque object the planner validates", async () => {
  // 2026-11-30: the 22 fields and two scope variants were spelled out in the schema of all three tools, about 300
  // tokens each on every model call. `normaliseCorrelation` was already the authority, and `planDelegation` turns
  // its refusal into a recorded decision (R-112). The production changes that break this: spelling the fields
  // back out in extensions/correlation-shape.ts, or letting planDelegation launch with an undeclared field.
  const { tools } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  for (const name of ["delegate", "delegate_all"]) {
    const parameters = tools.get(name)?.parameters as any;
    const item = name === "delegate" ? parameters : parameters.properties.children.items;
    const correlation = item.properties.correlation;
    assert.equal(correlation.type, "object", `${name} still offers correlation`);
    assert.equal(correlation.properties, undefined, `${name} does not spell the fields out`);
    assert.match(correlation.description, /schema 1\.0/, `${name} names the contract version`);
  }
  const ctx = { ownGrant: ["tool:read"], depth: 0, maxDepth: 2, gated: [], definitions: new Map() };
  const undeclared = planDelegation({ task: "t", tools: ["read"], correlation: { invented: "x" } as never }, ctx);
  assert.equal(undeclared.ok, false);
  assert.equal(undeclared.refusal?.code, "CORRELATION_INVALID");
  assert.match(undeclared.refusal?.message ?? "", /outside the pinned schema 1\.0 contract: invented/);
  const version = planDelegation({ task: "t", tools: ["read"], correlation: { schema_version: "1.1" } as never }, ctx);
  assert.equal(version.refusal?.code, "CORRELATION_INVALID");
  const openScope = planDelegation(
    { task: "t", tools: ["read"], correlation: { assurance_scope: { type: "entire-run", selectors: ["x"] } } as never },
    ctx,
  );
  assert.equal(openScope.ok, false, "an entire-run scope with selectors is still refused");
  const accepted = planDelegation(
    { task: "t", tools: ["read"], correlation: { schema_version: "1.0", run_id: "run-1" } },
    ctx,
  );
  assert.equal(accepted.ok, true);
});
