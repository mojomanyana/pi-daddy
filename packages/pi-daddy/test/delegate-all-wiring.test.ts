import {
  activityTaskKey,
  defaultActivityTimelinePath,
  detailForTimeline,
  parseActivityTimeline,
} from "../src/products/activity-timeline.ts";
import { ENV_PUBLIC_EVIDENCE_DIR } from "../src/kernel/env-names.ts";
import { evidenceFromProvider } from "./execution-evidence-fixture.ts";
import { executionEvidenceSummary } from "../extensions/execution-evidence.ts";
import { toolSources } from "./tool-sources-fixture.ts";
import { piFixtureScript } from "./pi-fixture.ts";
import { parseAutoModeRef } from "../src/kernel/auto-mode.ts";
import { connectAutoMode } from "../src/governance/auto-mode-policy.ts";
/**
 * Wiring tests for `delegate_all` — the fan-out tool as the extension actually registers it.
 *
 * `src/` is pure and `test/fanout.test.ts` covers the budget arithmetic, but R-28 was a defect **in an
 * argument list** that 226 pure tests could not see. So this loads the real extension against a fake `pi`
 * and invokes the registered tool, which is the only way to test that the pieces are connected.
 *
 * Refusal cases stop before spawn; runtime cases install private Node scripts named `pi` on PATH.
 * Those inert children exercise governance, identity and reporting without a live pi agent or model.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import grantsExtension from "../extensions/grants.ts";
import { MAX_CHILDREN_PER_CALL } from "../src/kernel/fanout.ts";
import {
  ENV_APPROVED,
  ENV_DEPTH,
  ENV_EXECUTION_ID,
  ENV_FANOUT,
  ENV_GATED,
  ENV_GRANT,
  ENV_LEDGER,
  ENV_MAX_DEPTH,
  ENV_PARENT_ID,
} from "../src/kernel/propagation.ts";
import { verifyLedger } from "../src/governance/ledger.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { ENV_WORKSPACE_REGISTRY, validateRegisteredWorkspace } from "../src/kernel/workspace.ts";
import { ENV_WORKSPACE_PIN } from "../src/kernel/workspace-pin.ts";
import { acquireWorkspaceLease, ENV_WORKSPACE_LEASE_DIR } from "../src/governance/workspace-lease.ts";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { claimTaskWriter } from "../extensions/task-worktree-writer.ts";
import { TaskDispatch } from "../src/governance/task-dispatch.ts";
import { recordLines } from "./record-fixtures.ts";

after(cleanupTempDirs);

const KEYS = [
  ENV_PUBLIC_EVIDENCE_DIR,
  ENV_GRANT,
  ENV_DEPTH,
  ENV_MAX_DEPTH,
  ENV_GATED,
  ENV_APPROVED,
  ENV_LEDGER,
  ENV_FANOUT,
  ENV_PARENT_ID,
  ENV_EXECUTION_ID,
  ENV_WORKSPACE_REGISTRY,
  // ADR-0042. Not cosmetic: a pin established by one test's registry survived into the next, whose workspace
  // is a different directory, so routing refused with "the registry has been rewritten" against a registry
  // nobody had touched. The mechanism was right and the harness was leaking state between tests.
  ENV_WORKSPACE_PIN,
  ENV_WORKSPACE_LEASE_DIR,
];
const saved = new Map<string, string | undefined>();

afterEach(() => {
  for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v);
  saved.clear();
});

interface ToolSpec {
  name: string;
  /** Captured so a test can read what the MODEL is told, which is where R-39 lived. */
  parameters?: unknown;
  execute: (
    id: string,
    params: Record<string, unknown>,
    signal: AbortSignal | undefined,
    onUpdate: undefined,
    ctx: unknown,
  ) => Promise<unknown>;
}

async function harness(env: Record<string, string>, existingDir?: string, durable = false, taskScope = false) {
  // `existingDir` lets a test stage `SKILL.md` definitions before the extension loads them.
  const dir = existingDir ?? (await tempDir("grants-fanout-"));
  for (const k of KEYS) if (!saved.has(k)) saved.set(k, process.env[k]);
  for (const k of KEYS) delete process.env[k];
  if (durable && !saved.has("PI_CODING_AGENT_DIR")) saved.set("PI_CODING_AGENT_DIR", process.env.PI_CODING_AGENT_DIR);
  Object.assign(process.env, { ...(durable ? { PI_CODING_AGENT_DIR: dir } : {}), ...env });

  const tools = new Map<string, ToolSpec>(),
    commands = new Map<string, any>(),
    activeTools = new Set(["read", "grep", "write"]);
  const hooks = new Map<string, (e: unknown, c: unknown) => unknown>();
  const shutdownHandlers: Array<(event: unknown, context: unknown) => unknown> = [];
  const ctx = {
    ...(durable ? { sessionManager: { getSessionId: () => `fixture:${dir}` } } : {}),
    cwd: dir,
    ui: { notify: () => {}, select: async () => undefined },
    signal: undefined,
    modelRegistry: {
      find: (provider: string, id: string) => (provider === "known" && id === "model" ? { provider, id } : undefined),
    },
  };

  grantsExtension({
    ...(taskScope
      ? {
          events: {
            on: () => () => {},
            emit: (name: string, request: any) => {
              if (name === "pi.task-history.v1.scope")
                request.accept({ projectId: "project", taskId: "reviews", revision: 1, assertCurrent: async () => {} });
            },
          },
        }
      : {}),
    on: (name: string, handler: (e: unknown, c: unknown) => unknown) => {
      if (name === "session_shutdown") shutdownHandlers.push(handler);
      else hooks.set(name, handler);
    },
    registerTool: (spec: ToolSpec) => void tools.set(spec.name, spec),
    registerCommand: (name: string, spec: any) => void commands.set(name, spec),
    getAllTools: () => toolSources([...toolSources().map(({ name }) => name), "scout_research"]),
    getActiveTools: () => [...activeTools],
    setActiveTools: (names: string[]) => {
      activeTools.clear();
      names.forEach((name) => activeTools.add(name));
    },
  } as never);

  await hooks.get("session_start")!({}, ctx);
  const shutdown = async () => {
    for (const handler of shutdownHandlers) await handler({ reason: "shutdown" }, ctx);
  };
  return { dir, tools, commands, ctx, activeTools, hooks, shutdown };
}

/**
 * The `agent` parameter description as the MODEL receives it.
 *
 * Two shapes, deliberately handled in one place: `delegate` has `agent` at the top level, while
 * `delegate_all` nests it inside each `children` item. Getting this wrong is how a test passes for the
 * wrong tool — it happened while writing these, and the assertion caught it.
 */
test("delegate and delegate_all expose explicit bounded thinking levels", async () => {
  const { tools } = await harness({ [ENV_GRANT]: "tool:delegate" });
  const single = tools.get("delegate")!.parameters as any;
  const child = (tools.get("delegate_all")!.parameters as any).properties.children.items;
  assert.deepEqual(
    single.properties.thinking.anyOf.map((value: any) => value.const),
    ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
  );
  assert.deepEqual(child.properties.thinking, single.properties.thinking);
  const fanout = tools.get("delegate_all")!.parameters as any;
  // Cleanup 2026-09-21: primary/shadow fan-out was deleted; the schema must not quietly grow it back.
  assert.equal(fanout.properties.completion, undefined);
  assert.equal(fanout.properties.primary, undefined);
});

function agentDescriptionOf(spec: ToolSpec): string {
  const schema = spec.parameters as {
    properties?: {
      agent?: { description?: string };
      children?: { items?: { properties?: { agent?: { description?: string } } } };
    };
  };
  return (
    schema?.properties?.agent?.description ?? schema?.properties?.children?.items?.properties?.agent?.description ?? ""
  );
}

/** Children that request a capability a read-only session cannot grant, so none of them spawns. */
const refusedChildren = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ task: `audit module ${i + 1}`, tools: ["write"] }));

test("delegate_all is registered when the session may delegate", async () => {
  const { tools } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  assert.ok(tools.has("delegate_all"), "fan-out must be reachable");
  assert.ok(tools.has("delegate"), "and the single form stays");
});

test("unsupported child delivery refuses single and chain without prompts while a valid fan-out sibling completes", async () => {
  const bin = await tempDir("grants-delivery-shim-");
  const started = join(bin, "started.jsonl");
  await writeFile(
    join(bin, "pi"),
    piFixtureScript(
      `#!/usr/bin/env node\nrequire('node:fs').appendFileSync(${JSON.stringify(started)},JSON.stringify(process.argv.at(-1))+'\\n');console.log('valid sibling completed');\n`,
    ),
  );
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, hooks, ctx } = await harness({
      [ENV_GRANT]: "tool:read,tool:write,tool:scout_research,tool:delegate",
      [ENV_GATED]: "tool:write",
    });
    let prompts = 0;
    Object.assign(ctx, { hasUI: true });
    ctx.ui.select = async () => {
      prompts++;
      return undefined;
    };
    await hooks.get("before_provider_request")!(
      { payload: { tools: [{ name: "read" }, { name: "write" }, { name: "scout_research" }, { name: "delegate" }] } },
      ctx,
    );
    const unsupported = { task: "unsupported child", tools: ["write", "scout_research"] };
    await assert.rejects(
      () => tools.get("delegate")!.execute("single-unavailable", unsupported, undefined, undefined, ctx),
      /child tool unavailable/,
    );
    await assert.rejects(
      () =>
        tools.get("delegate_chain")!.execute(
          "chain-unavailable",
          {
            steps: [{ task: "valid predecessor", tools: ["read"] }, unsupported],
          },
          undefined,
          undefined,
          ctx,
        ),
      /child tool unavailable/,
    );
    assert.equal(await readFile(started, "utf8").catch(() => ""), "", "neither single nor any chain step started");
    assert.equal(prompts, 0);
    const result = (await tools.get("delegate_all")!.execute(
      "mixed-delivery",
      {
        children: [{ task: "valid independent sibling", tools: ["read"] }, unsupported],
      },
      undefined,
      undefined,
      ctx,
    )) as any;
    assert.equal(result.details.outcomes[0].ok, true);
    assert.equal(result.details.outcomes[1].refusal.details.kind, "child-tool-unavailable");
    assert.equal(result.details.outcomes[1].work, undefined);
    assert.equal(result.details.outcomes[1].cleanup, undefined);
    assert.equal(prompts, 0, "permission cannot repair missing provider delivery");
    assert.deepEqual(
      (await readFile(started, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
      [" valid independent sibling"],
    );
  } finally {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
});

test("all three tool schemas expose only correlation contract 1.0 and its closed scope", async () => {
  const { tools } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  for (const name of ["delegate", "delegate_all", "delegate_chain"]) {
    const parameters = tools.get(name)?.parameters as any;
    const item =
      name === "delegate" ? parameters : parameters.properties[name === "delegate_all" ? "children" : "steps"].items;
    const correlation = item.properties.correlation;
    assert.equal(correlation.properties.schema_version.const, "1.0", `${name} pins the upstream version`);
    assert.equal(
      correlation.additionalProperties,
      false,
      `${name} rejects undeclared correlation fields in its tool schema`,
    );
    const variants = correlation.properties.assurance_scope.anyOf ?? correlation.properties.assurance_scope.oneOf;
    assert.equal(variants.length, 2, `${name} exposes exactly the two scope variants`);
    assert.deepEqual(variants.map((variant: any) => variant.properties.type.const).sort(), ["entire-run", "selectors"]);
    assert.ok(
      variants.every((variant: any) => variant.additionalProperties === false),
      `${name} closes each scope variant`,
    );
  }
});

test("a relative ledger becomes one absolute child-inherited path before routing can change cwd", async () => {
  const dir = await tempDir("grants-ledger-root-");
  await harness({ [ENV_GRANT]: "tool:read,tool:delegate", [ENV_LEDGER]: ".pi/grants.jsonl" }, dir);
  assert.equal(
    process.env[ENV_LEDGER],
    join(dir, ".pi", "grants.jsonl"),
    "every descendant must inherit the root ledger, not resolve the same relative text in another workspace",
  );
});

test("delegation definitions stay inactive when tool:delegate is withheld", async () => {
  // Reload must register provisional definitions, but the owner-bound activation is S-5's enforcement:
  // withholding tool:delegate still makes the model-facing surface a leaf.
  const { tools, activeTools } = await harness({ [ENV_GRANT]: "tool:read" });
  assert.ok(tools.has("delegate_all"), "definitions are available for a later owner-bound restoration");
  assert.ok(!activeTools.has("delegate_all"));
  assert.ok(!activeTools.has("delegate"));
});

test("more children than the per-call limit is refused before anything runs", async () => {
  const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate", [ENV_FANOUT]: "1000" });
  await assert.rejects(
    () =>
      tools
        .get("delegate_all")!
        .execute("t", { children: refusedChildren(MAX_CHILDREN_PER_CALL + 1) }, undefined, undefined, ctx),
    /per-call limit/,
  );
});

test("a fan-out wider than the remaining budget is refused, naming the remedy", async () => {
  const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate", [ENV_FANOUT]: "2" });
  await assert.rejects(
    () => tools.get("delegate_all")!.execute("t", { children: refusedChildren(4) }, undefined, undefined, ctx),
    /budget exhausted[\s\S]*PI_DADDY_FANOUT/,
  );
});

test("every child is reported, and an all-failed fan-out throws rather than returning text", async () => {
  // R-03: a missing result must never be indistinguishable from an empty one. A fan-out that returned a
  // cheerful report when nothing ran is how an orchestrator summarises four reviews that never happened.
  const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  await assert.rejects(
    () => tools.get("delegate_all")!.execute("t", { children: refusedChildren(3) }, undefined, undefined, ctx),
    (error: Error & { code?: string }) => {
      assert.equal(error.code, "CAPABILITY_ESCALATION");
      assert.match(error.message, /every child was refused/);
      for (const n of [1, 2, 3])
        assert.match(error.message, new RegExp(`child ${n} — FAILED`), `child ${n} must appear`);
      assert.match(error.message, /tool:write/, "and the reason must name the capability");
      return true;
    },
  );
});

test("a progress renderer failure cannot kill a process child", async () => {
  const bin = await tempDir("grants-progress-failure-shim-");
  await writeFile(join(bin, "pi"), piFixtureScript("#!/usr/bin/env node\nconsole.log('child completed')\n"));
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({
      [ENV_PUBLIC_EVIDENCE_DIR]: await tempDir("public-evidence-wiring-"),
      [ENV_GRANT]: "tool:read,tool:delegate",
    });
    let updates = 0;
    const result = (await tools.get("delegate")!.execute(
      "display-failure",
      { task: "finish despite display failure", tools: ["read"] },
      undefined,
      (() => {
        updates += 1;
        throw new Error("display callback failed");
      }) as never,
      ctx,
    )) as any;
    assert.match(result.content[0]?.text ?? "", /child completed/);
    // Owner decision 2026-11-17: complete receipts are read from the capture; the model saw their summary.
    const evidence = (await assertPublicCapture(result, "delegate", 1)).runtimeEvidence;
    assert.equal(evidence.tool, "delegate");
    assert.equal(evidence.outcomes[0].final.sha256, createHash("sha256").update(result.details.text).digest("hex"));
    assert.deepEqual(evidence.outcomes[0].cleanup, result.details.cleanup);
    assert.equal(evidence.outcomes[0].cleanup.receipt.reapedAll, true);
    assert.equal(result.content[0].text, result.details.text, "authored final stays byte-identical");
    assert.ok(updates >= 2, "the final frame should still be attempted after a failed interim frame");
  } finally {
    process.env.PATH = oldPath;
  }
});

test("a chain progress renderer failure cannot kill its process step", async () => {
  const bin = await tempDir("grants-chain-progress-failure-shim-");
  await writeFile(join(bin, "pi"), piFixtureScript("#!/usr/bin/env node\nconsole.log('chain child completed')\n"));
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({
      [ENV_PUBLIC_EVIDENCE_DIR]: await tempDir("public-evidence-wiring-"),
      [ENV_GRANT]: "tool:read,tool:delegate",
      [ENV_FANOUT]: "12",
    });
    let updates = 0;
    const result = (await tools.get("delegate_chain")!.execute(
      "chain-display-failure",
      { steps: [{ task: "finish despite display failure", tools: ["read"] }] },
      undefined,
      (() => {
        updates += 1;
        throw new Error("chain display callback failed");
      }) as never,
      ctx,
    )) as any;
    assert.match(result.content[0]?.text ?? "", /chain child completed/);
    // Owner decision 2026-11-17: complete receipts are read from the capture; the model saw their summary.
    const evidence = (await assertPublicCapture(result, "delegate_chain", 1)).runtimeEvidence;
    assert.equal(evidence.tool, "delegate_chain");
    assert.deepEqual(evidence.outcomes[0].cleanup, result.details.outcomes[0].cleanup);
    assert.equal(evidence.outcomes[0].final.messageId, result.details.outcomes[0].final.messageId);
    assert.ok(updates >= 2, "the chain final frame should still be attempted");
  } finally {
    process.env.PATH = oldPath;
  }
});

test("mixed all-failed fan-out does not assign one child's refusal code to the aggregate", async () => {
  const bin = await tempDir("grants-mixed-failure-shim-");
  await writeFile(join(bin, "pi"), piFixtureScript("#!/usr/bin/env node\nprocess.exit(1)\n"));
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({
      [ENV_PUBLIC_EVIDENCE_DIR]: await tempDir("public-evidence-wiring-"),
      [ENV_GRANT]: "tool:read,tool:delegate",
    });
    const result = (await tools.get("delegate_all")!.execute(
      "mixed",
      {
        children: [
          { task: "denied", tools: ["write"] },
          { task: "runtime", tools: ["read"] },
        ],
      },
      undefined,
      undefined,
      ctx,
    )) as any;
    assert.equal(result.isError, true);
    assert.equal(result.details.outcomes.length, 2);
    const codes = result.details.outcomes.map((outcome: any) => outcome.refusal?.code);
    assert.ok(codes.includes("CAPABILITY_ESCALATION"));
    assert.ok(codes.includes("CHILD_EXIT_NONZERO"));
    assert.equal(result.details.outcomes[1].work, "failed");
    assert.equal(result.details.outcomes[1].cleanup.state, "settled");
    // Owner decision 2026-11-17: complete receipts are read from the capture; the model saw their summary.
    const evidence = (await assertPublicCapture(result, "delegate_all", 2)).runtimeEvidence;
    assert.equal(evidence.tool, "delegate_all");
    assert.deepEqual(
      evidence.outcomes.map((outcome: any) => outcome.ordinal),
      [1, 2],
    );
    assert.equal(evidence.outcomes[0].cleanup, null, "pre-launch refusal has no invented receipt");
    assert.equal(evidence.outcomes[1].work, "failed");
    assert.deepEqual(evidence.outcomes[1].cleanup, result.details.outcomes[1].cleanup);
  } finally {
    process.env.PATH = oldPath;
  }
});

test("F8: concurrent siblings get distinct, hierarchical ledger ids", async () => {
  // The defect this fixes: every child was recorded as `delegate@d1`, so four concurrent siblings produced
  // four lines identical except `ts` — and two in the same millisecond were indistinguishable. Refusals are
  // recorded too (G6), which is why this works without spawning anything.
  const dir = await tempDir("grants-ledger-");
  const ledger = join(dir, "ledger.jsonl");
  const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate", [ENV_LEDGER]: ledger });

  await tools
    .get("delegate_all")!
    .execute("t", { children: refusedChildren(3) }, undefined, undefined, ctx)
    .catch(() => undefined);

  const lines = (await readFile(ledger, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l).body)
    .filter((body) => body.event === "capability_decision");
  assert.equal(lines.length, 3, "each child is audited, including refusals");
  const ids = lines.map((l) => l.childId);
  assert.equal(new Set(ids).size, 3, `siblings must be distinguishable, got ${JSON.stringify(ids)}`);
  assert.deepEqual([...ids].sort(), ["d0.1", "d0.2", "d0.3"]);
  for (const line of lines) assert.equal(line.parentId, "d0", "and every one names its real parent");
});

test("two concurrent delegate calls reuse the logical position but never the execution occurrence", async () => {
  const dir = await tempDir("grants-occurrence-");
  const ledger = join(dir, "ledger.jsonl");
  const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate", [ENV_LEDGER]: ledger });
  const delegate = tools.get("delegate")!;

  await Promise.all([
    delegate.execute("a", { task: "first", tools: ["write"] }, undefined, undefined, ctx).catch(() => undefined),
    delegate.execute("b", { task: "second", tools: ["write"] }, undefined, undefined, ctx).catch(() => undefined),
  ]);

  const records = (await readFile(ledger, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line).body)
    .filter((body) => body.event === "capability_decision");
  assert.deepEqual(
    records.map((record) => record.childId),
    ["d0.1", "d0.1"],
  );
  assert.equal(new Set(records.map((record) => record.executionId)).size, 2);
  assert.ok(records.every((record) => record.parentExecutionId === null));
});

test("ADR-0018: the digest reaches the LEDGER FILE, not just the plan", async () => {
  // The class of defect this catches is the one that keeps recurring here: a correct value on the plan that
  // the call site never passes to `buildRecord` (R-28, B-I3). Only a real ledger line can show it.
  //
  // Nothing spawns: the definition declares a sub-tool pattern, which `--tools` cannot express, so the plan
  // is refused — but refused AFTER the file is read, which is exactly the case that must still be
  // identified. Deterministic, and no child process.
  const dir = await tempDir("grants-digest-");
  const TASK_SENTINEL = "ZZ-task-text-that-must-never-be-recorded-ZZ";
  const body = "# Patterned\n\nDo the patterned thing.";
  await mkdir(join(dir, ".pi", "skills", "patterned"), { recursive: true });
  const skillText = `---\nname: patterned\ndescription: Declares a sub-tool pattern.\nallowed-tools: Read, Bash(git:*)\n---\n${body}`;
  await writeFile(join(dir, ".pi", "skills", "patterned", "SKILL.md"), skillText);

  const ledger = join(dir, "ledger.jsonl");
  const { tools, ctx } = await harness(
    { [ENV_GRANT]: "agent:patterned,tool:read,tool:bash,tool:delegate", [ENV_LEDGER]: ledger },
    dir,
  );

  await tools
    .get("delegate")!
    .execute("t", { task: TASK_SENTINEL, agent: "patterned" }, undefined, undefined, ctx)
    .catch(() => undefined);

  const [line] = (await readFile(ledger, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l).body)
    .filter((body) => body.event === "capability_decision");
  assert.equal(line.blocked, true);
  assert.equal(line.definitionDigest?.name, "patterned");
  assert.equal(
    line.definitionDigest?.sha256,
    createHash("sha256").update(body, "utf8").digest("hex"),
    "the recorded digest must be of the body the child would have received",
  );
  assert.equal(
    line.definitionHash,
    createHash("sha256").update(skillText, "utf8").digest("hex"),
    "the grant record stamps the complete SKILL.md",
  );
  assert.equal(line.definitionPackageVersion, undefined, "a local definition has no package version");
  assert.ok(!JSON.stringify(line).includes(TASK_SENTINEL), "the TASK is never written to the ledger (ADR-0018)");
});

test("a child's ledger id descends from an inherited parent id, not from depth", async () => {
  // Without this every level restarts at `d0` and the ledger cannot be joined into a tree across process
  // boundaries — the half of F8 that only shows up below the root.
  const dir = await tempDir("grants-ledger-");
  const ledger = join(dir, "ledger.jsonl");
  const { tools, ctx } = await harness({
    [ENV_GRANT]: "tool:read,tool:delegate",
    [ENV_LEDGER]: ledger,
    [ENV_DEPTH]: "1",
    [ENV_PARENT_ID]: "d0.2",
    [ENV_EXECUTION_ID]: "exec:00000000-0000-4000-8000-000000000009",
  });

  await tools
    .get("delegate_all")!
    .execute("t", { children: refusedChildren(2) }, undefined, undefined, ctx)
    .catch(() => undefined);

  const lines = (await readFile(ledger, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l).body)
    .filter((body) => body.event === "capability_decision");
  assert.deepEqual(lines.map((l) => l.childId).sort(), ["d0.2.1", "d0.2.2"]);
  assert.ok(lines.every((line) => line.parentExecutionId === "exec:00000000-0000-4000-8000-000000000009"));
});

test("R-39: the model is told which definitions it may spawn", async () => {
  // The defect: `spawnable` was computed when `registerDelegationTools` ran, which is synchronous in the
  // extension factory — before the `session_start` hook that loads `session.definitions`. So the map was
  // always empty and every model in every governed session read `Available: none.`, then reasonably used
  // `delegate({tools})` instead: the path with no operator-authored instructions, no `agent:` prerequisite,
  // no body digest on the record and no `always` approval available. ADR-0017 and ADR-0019 were both dead
  // machinery for the reason ADR-0019 was written to fix.
  //
  // Reintroduce it by moving the `refreshSpawnable()` call out of `session_start` and this fails.
  const dir = await tempDir("grants-fanout-");
  await mkdir(join(dir, ".pi", "skills", "reviewer"), { recursive: true });
  await writeFile(
    join(dir, ".pi", "skills", "reviewer", "SKILL.md"),
    "---\nname: reviewer\ndescription: Reviews a diff.\nallowed-tools: Read\n---\nReview the diff.",
    "utf8",
  );

  const { tools } = await harness({ [ENV_GRANT]: "agent:reviewer,tool:read,tool:delegate" }, dir);

  for (const name of ["delegate", "delegate_all"]) {
    const described = agentDescriptionOf(tools.get(name)!);
    assert.match(described, /reviewer/, `${name} must name the definition this session may spawn`);
    assert.doesNotMatch(described, /Available: none/, `${name} must not claim there are none`);
  }
});

test("R-39: a definition the session may NOT spawn is not advertised", async () => {
  // The other half, and the reason the list is filtered rather than just "every definition on disk":
  // telling the model it can spawn something every attempt at which is refused is R-28's shape in a
  // description. `reviewer` exists on disk; the grant does not carry `agent:reviewer`.
  const dir = await tempDir("grants-fanout-");
  await mkdir(join(dir, ".pi", "skills", "reviewer"), { recursive: true });
  await writeFile(
    join(dir, ".pi", "skills", "reviewer", "SKILL.md"),
    "---\nname: reviewer\ndescription: Reviews a diff.\nallowed-tools: Read\n---\nReview the diff.",
    "utf8",
  );

  const { tools } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" }, dir);

  const described = agentDescriptionOf(tools.get("delegate")!);
  assert.match(described, /Available: none/, "an unauthorised definition must not be advertised (ADR-0017)");
});

test("a definition whose tools no governed child can load is not advertised, though the grant covers it", async () => {
  // The description disagreeing with the enforcer again, over a newer rule. 0.57.0 made the planner refuse,
  // before any prompt, a delegation naming a tool a governed child cannot load, and the description kept
  // listing such definitions because it asked only `maySpawnDefinition`. `scout_research` is another
  // extension's tool in this harness's inventory and is in the grant with `agent:scout-public`, so child
  // delivery is all that stands between it and a spawn.
  //
  // Reintroduce it by dropping the `childToolDeliveryRefusal` filter from `spawnable()` in
  // `extensions/delegation.ts` and the description assertions fail with `Available: reviewer, scout-public.`
  const dir = await tempDir("grants-fanout-");
  for (const [name, allowedTools] of [
    ["reviewer", "Read"],
    ["scout-public", "scout_research"],
  ]) {
    await mkdir(join(dir, ".pi", "skills", name), { recursive: true });
    await writeFile(
      join(dir, ".pi", "skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Does ${name} work.\nallowed-tools: ${allowedTools}\n---\nDo the work.`,
      "utf8",
    );
  }
  const { tools, commands, hooks, ctx } = await harness(
    { [ENV_GRANT]: "agent:reviewer,agent:scout-public,tool:read,tool:scout_research,tool:delegate" },
    dir,
  );
  const assertAdvertised = (when: string) => {
    for (const name of ["delegate", "delegate_all"])
      assert.match(agentDescriptionOf(tools.get(name)!), /Available: reviewer\.$/, `${name} ${when}`);
  };
  assertAdvertised("once session_start has loaded the definitions");
  // The first provider request tightens the grant and teaches the catalog `scout_research`; the list is
  // refreshed there too, and must not regain the name once the session demonstrably holds the tool.
  await hooks.get("before_provider_request")!(
    { payload: { tools: ["read", "scout_research", "delegate", "delegate_all"].map((name) => ({ name })) } },
    ctx,
  );
  assertAdvertised("after the first provider request");

  // The enforcer on this same session: the hidden name is one every attempt at which is refused.
  await assert.rejects(
    () =>
      tools
        .get("delegate")!
        .execute("hidden-definition", { task: "research", agent: "scout-public" }, undefined, undefined, ctx),
    /child tool unavailable: scout_research/,
  );
  // `/grants` previews through the planner and already told the operator so; it is unchanged by this.
  const shown: string[] = [];
  Object.assign(ctx.ui, { notify: (text: string) => void shown.push(text) });
  await commands.get("grants").handler("", ctx);
  assert.match(shown.join("\n"), /BLOCK {2}scout-public {2}.*child tool unavailable: scout_research/);
  assert.match(shown.join("\n"), /allow {2}reviewer {2}/);
});

test("ADR-0032: delegate_all paints DURING the run, one block covering every child", async () => {
  // A final combined frame alone proves nothing about streaming. Both inert children print distinct
  // markers, then wait for the SAME combined running frame to release them. A painter per child or
  // final-only updates cannot release either child; the bounded fixture deadline fails the execution.
  const bin = await tempDir("grants-fanout-progress-shim-");
  const release = join(bin, "release");
  await writeFile(
    join(bin, "pi"),
    piFixtureScript(`#!/usr/bin/env node
const { existsSync } = require('node:fs');
const task = process.argv.at(-1).trim();
if (!['one', 'two'].includes(task)) throw new Error('unexpected fixture task');
process.stdout.write('child-' + task + '-ready\\n');
const deadline = setTimeout(() => process.exit(1), 10000);
const poll = setInterval(() => {
  if (!existsSync(${JSON.stringify(release)})) return;
  clearInterval(poll);
  clearTimeout(deadline);
  process.stdout.write('child-' + task + '-done\\n');
}, 10);
`),
  );
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    const frames: string[] = [];
    let combinedWhileRunning: string | undefined;
    const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
    const onUpdate = (partial: { content: Array<{ text: string }> }) => {
      const frame = partial.content[0].text;
      frames.push(frame);
      if (
        !combinedWhileRunning &&
        frame.includes("child-one-ready") &&
        frame.includes("child-two-ready") &&
        (frame.match(/^delegate\s+running\b/gm) ?? []).length === 2
      ) {
        // Assertions belong below: production deliberately isolates renderer callback exceptions.
        writeFileSync(release, "both children observed running with output\n");
        combinedWhileRunning = frame;
      }
    };

    const result = (await tools.get("delegate_all")!.execute(
      "t",
      {
        children: [
          { task: "one", tools: ["read"] },
          { task: "two", tools: ["read"] },
        ],
      },
      undefined,
      onUpdate as never,
      ctx,
    )) as { content: Array<{ text: string }>; details: { children: number; failed: number } };

    assert.ok(combinedWhileRunning, "both children's output must share an update before either settles");
    assert.equal(result.details.children, 2);
    assert.equal(result.details.failed, 0, "both inert children must exit successfully, not partial success");
    assert.match(result.content[0].text, /child-one-done/);
    assert.match(result.content[0].text, /child-two-done/);
    for (const [index, frame] of frames.entries()) {
      assert.match(frame, /2 children/, `frame ${index} lost a child: ${JSON.stringify(frame.slice(0, 120))}`);
    }
  } finally {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
});

test("ADR-0032: delegate paints too — it is the one-child case of the same block", async () => {
  // `_onUpdate` was discarded here, so a single delegation showed the bare word `delegate` for up to ten
  // minutes. The production change that breaks this: renaming it back to `_onUpdate`.
  const frames: string[] = [];
  const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  const onUpdate = (partial: { content: Array<{ text: string }> }) => void frames.push(partial.content[0].text);

  await tools
    .get("delegate")!
    .execute("t", { task: "audit", tools: ["write"] }, undefined, onUpdate as never, ctx)
    .catch(() => undefined);

  assert.ok(frames.length > 0);
  assert.match(frames[frames.length - 1], /1 child/);
});

test("ADR-0032: the block names the executor it is running under", async () => {
  // So a transcript read later says where those children ran, matching the ledger and the banner.
  const frames: string[] = [];
  const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
  const onUpdate = (partial: { content: Array<{ text: string }> }) => void frames.push(partial.content[0].text);

  await tools
    .get("delegate")!
    .execute("t", { task: "audit", tools: ["write"] }, undefined, onUpdate as never, ctx)
    .catch(() => undefined);

  assert.match(frames[frames.length - 1], /captured subprocesses/);
});

test("ADR-0031: the ledger records the executor a REAL spawn ran under, not a constant", async () => {
  // **The highest-value gap a reviewer found.** Hardcoding BOTH ledger call sites to `executor: "process"` left
  // all 442 tests green, because the three `ledger-integrity` tests pass the value in themselves — they exercise
  // `buildRecord`'s plumbing, never the wiring. So ADR-0031's stated reason for making the field required
  // ("nothing outside the record preserves which argv ran") was itself unverified.
  //
  // This drives the real extension end to end and reads the real ledger file, once per executor. The production
  // change that breaks it: hardcoding either call site, or dropping `session.executor.kind`.
  {
    const dir = await tempDir("grants-executor-ledger-");
    const ledger = join(dir, "ledger.jsonl");
    const { tools, ctx } = await harness({
      [ENV_GRANT]: "tool:read,tool:delegate",
      [ENV_LEDGER]: ledger,
    });
    await tools
      .get("delegate")!
      .execute("t", { task: "audit", tools: ["write"] }, undefined, undefined, ctx)
      .catch(() => undefined);

    const lines = (await readFile(ledger, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l).body)
      .filter((body) => body.event !== "session_config");
    assert.ok(lines.length >= 1, "no record written for process executor");
    for (const record of lines) {
      assert.equal(record.executor, "process", "must record executor process");
    }
  }
});

async function registeredWorkspaceFixture() {
  const dir = await tempDir("grants-workspace-wiring-");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  await writeFile(join(dir, "README.md"), "x\n");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-qm", "base"], { cwd: dir });
  const configDir = await tempDir("grants-workspace-config-");
  const registry = join(configDir, "registry.json");
  const leaseDir = join(configDir, "leases");
  await writeFile(registry, JSON.stringify({ version: 1, workspaces: { w1: { path: dir } } }));
  return { dir, registry, leaseDir };
}

test("delegate_all takes turns for same-copy writers while a reader and separate worktree writer run immediately", async (t) => {
  const { dir, registry, leaseDir } = await registeredWorkspaceFixture();
  const bin = await tempDir("grants-review-writers-");
  const other = join(bin, "other");
  execFileSync("git", ["worktree", "add", "--detach", "-q", other, "HEAD"], { cwd: dir });
  await writeFile(registry, JSON.stringify({ version: 1, workspaces: { w1: { path: dir }, w2: { path: other } } }));
  for (const name of ["review-a", "review-b"]) {
    const folder = join(dir, ".pi", "skills", name);
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "SKILL.md"),
      `---\ndescription: Reviews the diff.\nallowed-tools: Read Bash\n---\nInspect the diff.`,
    );
  }
  const starts = join(bin, "starts");
  const release = join(bin, "release");
  await writeFile(
    join(bin, "pi"),
    piFixtureScript(`
    const fs = require("node:fs");
    const task = process.argv.at(-1).trim();
    fs.appendFileSync(${JSON.stringify(starts)}, JSON.stringify({ task, cwd: process.cwd() }) + "\\n");
    const gate = setInterval(() => {
      if (fs.existsSync(${JSON.stringify(release)})) {
        clearInterval(gate);
        process.stdout.write(task);
      }
    }, 10);
  `),
  );
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  t.after(() => {
    process.env.PATH = oldPath;
  });
  const { tools, ctx, shutdown } = await harness(
    {
      [ENV_GRANT]: "tool:delegate,tool:read,tool:bash,agent:review-a,agent:review-b,workspace:w1,workspace:w2",
      [ENV_GATED]: "",
      [ENV_WORKSPACE_REGISTRY]: registry,
      [ENV_WORKSPACE_LEASE_DIR]: leaseDir,
    },
    dir,
    true,
    true,
  );
  t.after(shutdown);
  const children = [
    { agent: "review-a", task: "shared first" },
    { agent: "review-b", task: "shared second" },
    { tools: ["read", "bash"], task: "shared registered", workspace: { workspace_id: "w1", access: "read" } },
    { tools: ["read", "bash"], task: "other", workspace: { workspace_id: "w2", access: "read" } },
    { tools: ["read"], task: "reader" },
  ];
  const batch = tools.get("delegate_all")!.execute("reviews", { children }, undefined, undefined, ctx) as Promise<any>;
  // Await the batch in finally, including when a regression makes the barrier fail.
  const readStarts = async () =>
    (await readFile(starts, "utf8").catch(() => ""))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { task: string; cwd: string });
  try {
    const end = Date.now() + 5000;
    while ((await readStarts()).length < 3 && Date.now() < end) await delay(10);
    const running = await readStarts();
    assert.equal(running.filter((row) => row.task.includes("shared")).length, 1, JSON.stringify(running));
    assert.ok(running.some((row) => row.task === "other" && row.cwd === other));
    assert.ok(running.some((row) => row.task === "reader" && row.cwd === dir));
    await assert.rejects(claimTaskWriter(dir, dir, { cwd: dir, sessionId: "outsider" }, "outsider"), /already owns/);
  } finally {
    await writeFile(release, "");
    await batch;
  }
  const result = await batch;
  assert.equal(result.details.failed, 0, JSON.stringify(result.details.outcomes));
  assert.deepEqual(
    result.details.outcomes.map((o: any) => o.text),
    children.map((c) => c.task),
  );
  assert.deepEqual(
    result.details.granted,
    children.map((c) => (c.task === "reader" ? ["tool:read"] : ["tool:bash", "tool:read"])),
  );
  const external = await claimTaskWriter(dir, dir, { cwd: dir, sessionId: "elsewhere" }, "external");
  try {
    await assert.rejects(
      tools.get("delegate_all")!.execute("blocked", { children: children.slice(0, 2) }, undefined, undefined, ctx),
      /already owns this working copy/,
    );
    assert.equal((await readStarts()).length, 5);
  } finally {
    external("not-started");
  }
  const tasks = new TaskDispatch(dir, "project", "reviews").snapshot(1);
  assert.equal(tasks.admitted, 5);
  assert.equal(tasks.outstanding, 0);
});

test("an unresolved model is ledgered and starts no child process", async () => {
  const bin = await tempDir("grants-model-preflight-");
  const marker = join(bin, "started");
  await writeFile(
    join(bin, "pi"),
    piFixtureScript(`#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)}, 'started')\n`),
  );
  await chmod(join(bin, "pi"), 0o755);
  const ledger = join(bin, "ledger.jsonl");
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate", [ENV_LEDGER]: ledger });
    await assert.rejects(
      () =>
        tools
          .get("delegate")!
          .execute("bad-model", { task: "read", tools: ["read"], model: "missing/model" }, undefined, undefined, ctx),
      (error: Error & { code?: string }) => error.code === "MODEL_UNRESOLVED" && /missing\/model/.test(error.message),
    );
    await assert.rejects(() => readFile(marker), /ENOENT/, "preflight must happen before spawn");
    const decisions = (await readFile(ledger, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).body);
    assert.equal(decisions.at(-1)?.refusal?.code, "MODEL_UNRESOLVED");
  } finally {
    process.env.PATH = oldPath;
  }
});

test("BLOCKED_CRITICAL_ASSURANCE from a child remains a failed delegation and the token is unchanged", async () => {
  const bin = await tempDir("grants-pi-blocked-shim-");
  const shim = join(bin, "pi");
  await writeFile(
    shim,
    piFixtureScript(
      "#!/usr/bin/env node\nprocess.stdout.write('BLOCKED_CRITICAL_ASSURANCE\\nMissing controls:\\n- review');process.exit(3)\n",
    ),
  );
  await chmod(shim, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
    await assert.rejects(
      () => tools.get("delegate")!.execute("blocked", { task: "gate", tools: ["read"] }, undefined, undefined, ctx),
      (error: Error) => {
        assert.equal(error.message, "BLOCKED_CRITICAL_ASSURANCE\nMissing controls:\n- review");
        return true;
      },
    );
  } finally {
    process.env.PATH = oldPath;
  }
});

test("fan-out and chain cannot turn one BLOCKED_CRITICAL_ASSURANCE child into partial success", async () => {
  const bin = await tempDir("grants-pi-partial-blocked-shim-");
  const shim = join(bin, "pi");
  await writeFile(
    shim,
    piFixtureScript(`#!/usr/bin/env node
const blocked=process.argv.join(' ').includes('BLOCKME');
process.stdout.write(blocked?'BLOCKED_CRITICAL_ASSURANCE\\nMissing controls:\\n- review':'OK');
process.exit(blocked?3:0);
`),
  );
  await chmod(shim, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
    for (const [name, args] of [
      [
        "delegate_all",
        {
          children: [
            { task: "good", tools: ["read"] },
            { task: "BLOCKME", tools: ["read"] },
          ],
        },
      ],
      [
        "delegate_chain",
        {
          steps: [
            { task: "good", tools: ["read"] },
            { task: "BLOCKME", tools: ["read"] },
          ],
        },
      ],
    ] as const) {
      await assert.rejects(
        () => tools.get(name)!.execute("blocked", args, undefined, undefined, ctx),
        (error: Error) => {
          assert.equal(error.message, "BLOCKED_CRITICAL_ASSURANCE\nMissing controls:\n- review");
          return true;
        },
      );
    }
  } finally {
    process.env.PATH = oldPath;
  }
});

test("partial chain results retain per-step structured refusals", async () => {
  const bin = await tempDir("grants-chain-refusal-shim-");
  await writeFile(join(bin, "pi"), piFixtureScript("#!/usr/bin/env node\nprocess.stdout.write('OK')\n"));
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({
      [ENV_GRANT]: "tool:read,tool:bash,tool:delegate",
      [ENV_GATED]: "tool:bash",
    });
    Object.assign(ctx, { hasUI: false, mode: "rpc" });
    const result = (await tools.get("delegate_chain")!.execute(
      "partial",
      {
        steps: [
          { task: "first", tools: ["read"] },
          { task: "second", tools: ["bash"], correlation: { run_id: "run-1" } },
        ],
      },
      undefined,
      undefined,
      ctx,
    )) as { details: { refusals: Array<{ code?: string } | null> } };
    assert.equal(result.details.refusals[0], null);
    assert.equal(result.details.refusals[1]?.code, "GATED_UNAPPROVED");
  } finally {
    process.env.PATH = oldPath;
  }
});

test("chain once approvals are attributed and consumed by the step/capability they named", async () => {
  const bin = await tempDir("grants-chain-once-shim-");
  const shim = join(bin, "pi");
  await writeFile(shim, piFixtureScript("#!/usr/bin/env node\nprocess.stdout.write('OK')\n"));
  await chmod(shim, 0o755);
  const ledger = join(await tempDir("grants-chain-once-ledger-"), "ledger.jsonl");
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({
      [ENV_GRANT]: "tool:read,tool:bash,tool:delegate",
      [ENV_GATED]: "tool:read,tool:bash",
      [ENV_LEDGER]: ledger,
    });
    let prompts = 0;
    Object.assign(ctx, { hasUI: true, mode: "rpc" });
    (ctx.ui as { select: () => Promise<string | undefined> }).select = async () => {
      prompts += 1;
      return "Allow once";
    };
    await tools.get("delegate_chain")!.execute(
      "once",
      {
        steps: [
          { task: "read", tools: ["read"] },
          { task: "shell", tools: ["bash"] },
        ],
      },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(prompts, 2, "the step-2 approval must not be spent or re-prompted on step 1");
    const decisions = (await readFile(ledger, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).body)
      .filter((event) => event.event === "capability_decision" && !event.blocked);
    assert.deepEqual(
      decisions.map((record) => record.approved),
      [["tool:read"], ["tool:bash"]],
    );
  } finally {
    process.env.PATH = oldPath;
  }
});

test("a correlated session approval cannot replay for a different task", async () => {
  const bin = await tempDir("grants-pi-binding-shim-");
  const shim = join(bin, "pi");
  await writeFile(shim, piFixtureScript("#!/usr/bin/env node\nprocess.stdout.write('OK')\n"));
  await chmod(shim, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:bash,tool:delegate" });
    let prompts = 0;
    Object.assign(ctx, { hasUI: true, mode: "rpc" });
    (ctx.ui as { select: () => Promise<string | undefined> }).select = async () => {
      prompts += 1;
      return prompts === 1 ? "Allow for this session" : undefined;
    };
    const common = { tools: ["bash"], correlation: { run_id: "run-1", task_id: "task-1", context_id: "ctx-1" } };
    await tools.get("delegate")!.execute("a", { ...common, task: "probe exact failure" }, undefined, undefined, ctx);
    await tools.get("delegate")!.execute("b", { ...common, task: "probe exact failure" }, undefined, undefined, ctx);
    assert.equal(prompts, 1, "same exact binding may reuse the session answer");
    await assert.rejects(
      () =>
        tools
          .get("delegate")!
          .execute("c", { ...common, task: "probe a different failure" }, undefined, undefined, ctx),
      (error: Error & { code?: string }) => {
        assert.equal(error.code, "APPROVAL_SCOPE_MISMATCH");
        assert.match(error.message, /^delegation refused: .*dismissed/);
        return true;
      },
    );
    assert.equal(prompts, 2, "a different task must ask again rather than replay");
  } finally {
    process.env.PATH = oldPath;
  }
});

test("a failed always-store write is ledgered as session-only with no fake expiry", async () => {
  const dir = await tempDir("grants-persist-downgrade-");
  await mkdir(join(dir, ".pi", "skills", "worker"), { recursive: true });
  await writeFile(
    join(dir, ".pi", "skills", "worker", "SKILL.md"),
    "---\nname: worker\ndescription: works\nallowed-tools: Bash\n---\nWork.\n",
  );
  const ledger = join(dir, "ledger.jsonl");
  const bin = await tempDir("grants-persist-downgrade-bin-");
  await writeFile(join(bin, "pi"), piFixtureScript("#!/usr/bin/env node\nprocess.stdout.write('OK')\n"));
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PATH = `${bin}:${oldPath}`;
  const agentDir = await tempDir("grants-persist-downgrade-agent-");
  process.env.PI_CODING_AGENT_DIR = agentDir;
  // Fail only the approval-cache write. Making the entire agent directory unreadable also disables
  // configured skill discovery, so the test would never reach its intended persistence boundary.
  await mkdir(join(agentDir, "pi-daddy"), { recursive: true });
  await writeFile(join(agentDir, "pi-daddy", "approvals"), "not a directory");
  try {
    const { tools, ctx } = await harness(
      {
        [ENV_GRANT]: "agent:worker,tool:bash,tool:delegate",
        [ENV_LEDGER]: ledger,
      },
      dir,
    );
    Object.assign(ctx, { hasUI: true, mode: "rpc" });
    (ctx.ui as { select: () => Promise<string | undefined> }).select = async () =>
      "Always allow in this project (30 days)";
    await tools.get("delegate")!.execute("persist", { task: "work", agent: "worker" }, undefined, undefined, ctx);
    const record = (await readFile(ledger, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).body)
      .find((event) => event.event === "capability_decision");
    assert.equal(record.approvalScopes["tool:bash"], "session");
    assert.equal(record.approvalExpiresAt, undefined);
  } finally {
    process.env.PATH = oldPath;
    if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
  }
});

test("a write-capable child cannot underdeclare read access to bypass a writer conflict", async () => {
  const { dir, registry, leaseDir } = await registeredWorkspaceFixture();
  const ledger = join(await tempDir("grants-workspace-ledger-"), "ledger.jsonl");
  const workspace = await validateRegisteredWorkspace({ workspaceId: "w1", registeredRoot: dir });
  const held = await acquireWorkspaceLease({ workspace, access: "write", leaseDir, ownerId: "existing" });
  try {
    const { tools, ctx } = await harness(
      {
        // `workspace:w1` required since ADR-0035: routing is an authority the caller must hold.
        [ENV_GRANT]: "tool:read,tool:bash,tool:delegate,workspace:w1",
        [ENV_LEDGER]: ledger,
        [ENV_WORKSPACE_REGISTRY]: registry,
        [ENV_WORKSPACE_LEASE_DIR]: leaseDir,
      },
      dir,
    );
    await assert.rejects(
      () =>
        tools.get("delegate")!.execute(
          "t",
          {
            task: "write despite the label",
            tools: ["bash"],
            workspace: { workspace_id: "w1", access: "read" },
            correlation: { schema_version: "1.0", run_id: "run-1", task_id: "task-1", tree_sha: "a".repeat(40) },
          },
          undefined,
          undefined,
          ctx,
        ),
      (error: Error & { code?: string }) => {
        assert.equal(error.code, "WORKSPACE_WRITE_CONFLICT");
        assert.match(error.message, /^delegation refused: .*active pi-daddy-governed writer/);
        return true;
      },
    );
    const lines = (await readFile(ledger, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).body);
    const refusedLease = lines.find((line) => line.event === "workspace_lease" && line.outcome === "refused");
    assert.ok(refusedLease);
    assert.equal(refusedLease.access, "write", "trusted capabilities override the model's read label");
    const decision = lines.find((line) => line.event === "capability_decision");
    assert.equal(decision.refusal.code, "WORKSPACE_WRITE_CONFLICT");
    assert.equal(
      lines.some((line) => line.event === "child_lifecycle"),
      false,
      "no process reached starting",
    );
  } finally {
    await held.release("test-complete");
  }
});

test("a governed process starts in the validated workspace with the same effective --tools", async () => {
  const { dir, registry, leaseDir } = await registeredWorkspaceFixture();
  const bin = await tempDir("grants-pi-shim-");
  const shim = join(bin, "pi");
  await writeFile(
    shim,
    piFixtureScript(
      `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({cwd:process.cwd(),argv:process.argv.slice(2)}))\n`,
    ),
  );
  await chmod(shim, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness(
      {
        [ENV_GRANT]: "tool:read,tool:delegate,workspace:w1",
        [ENV_WORKSPACE_REGISTRY]: registry,
        [ENV_WORKSPACE_LEASE_DIR]: leaseDir,
      },
      dir,
    );
    const result = (await tools.get("delegate")!.execute(
      "t",
      {
        task: "report",
        tools: ["read"],
        workspace: { workspace_id: "w1", access: "read" },
        correlation: { run_id: "run-1", task_id: "task-1", workspace_id: "w1" },
      },
      undefined,
      undefined,
      ctx,
    )) as { content: Array<{ text: string }> };
    const child = JSON.parse(result.content[0].text);
    assert.equal(child.cwd, dir);
    const at = child.argv.indexOf("--tools");
    assert.equal(child.argv[at + 1], "read", "workspace routing must not widen the grant");
  } finally {
    process.env.PATH = oldPath;
  }
});

test("ADR-0042: a delegated child inherits a NARROWED destination pin on the spawn path", async () => {
  // **The fork this project has already been caught by once.** `delegate.ts` builds a child's environment
  // itself rather than through `childEnv`, and the comment there records that the "never inherit
  // `workspace:*`" rule lived only in `childEnv` so this path handed the wildcard straight down — with the
  // test beside that fix exercising the wrong path. The pin reached the same fork, and ADR-0042 is explicit
  // that both paths must share one builder. This drives the real `delegate` tool and reads the child's own
  // environment, so it cannot pass while the spawn path is unwired.
  //
  // Breaks by: removing the `workspacePinEnv` call from `delegate.ts`, or letting it pass the unnarrowed map.
  const { dir, registry, leaseDir } = await registeredWorkspaceFixture();
  const bin = await tempDir("grants-pin-shim-");
  const shim = join(bin, "pi");
  await writeFile(
    shim,
    piFixtureScript(
      `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({pin:process.env.PI_DADDY_WORKSPACE_PIN}))\n`,
    ),
  );
  await chmod(shim, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness(
      {
        [ENV_GRANT]: "tool:read,tool:delegate,workspace:w1",
        [ENV_WORKSPACE_REGISTRY]: registry,
        [ENV_WORKSPACE_LEASE_DIR]: leaseDir,
      },
      dir,
    );
    const pinned = (await tools.get("delegate")!.execute(
      "t",
      // `workspace:w1` in the child's OWN capabilities, not merely the routing field: a child the parent
      // places in a workspace but does not grant the capability to cannot route onward, so its correct pin is
      // empty. The pin follows the authority to route, not the cwd.
      { task: "report", tools: ["read", "workspace:w1"], workspace: { workspace_id: "w1", access: "read" } },
      undefined,
      undefined,
      ctx,
    )) as { content: Array<{ text: string }> };
    const withWorkspace = JSON.parse(pinned.content[0].text).pin as string;
    assert.match(withWorkspace, /^w1:[0-9a-f]{32}$/, `a routed child must inherit its pin, got ${withWorkspace}`);

    // And a child granted no workspace inherits an EMPTY pin rather than its parent's. Empty rather than
    // absent matters: an omitted key does not overwrite, so absent would leave the parent's value in place.
    const unrouted = (await tools
      .get("delegate")!
      .execute("t", { task: "report", tools: ["read"] }, undefined, undefined, ctx)) as {
      content: Array<{ text: string }>;
    };
    assert.equal(JSON.parse(unrouted.content[0].text).pin, "", "a child holding no workspace must be pinned to none");
  } finally {
    process.env.PATH = oldPath;
  }
});

test("a pre-v3 ledger line without ledgerVersion 3 is rejected as corrupt", async () => {
  const dir = await tempDir("grants-legacy-ledger-");
  const ledger = join(dir, "ledger.jsonl");
  const legacy = {
    ts: "2026-08-16T10:00:00.000Z",
    parentId: "d0",
    childId: "d0.1",
    depth: 1,
    agentType: "review",
    requested: ["tool:read"],
    parentGrant: ["tool:read"],
    effective: ["tool:read"],
    denied: [],
    clipped: [],
    gatedBlocked: [],
    blocked: false,
  };
  await writeFile(ledger, recordLines(legacy));

  const report = await verifyLedger(ledger);
  assert.equal(report.ok, false, "unversioned pre-v3 lines are rejected");
  assert.equal(report.records, 0);
});

test("a complete final too large for required handoff blocks only the dependent step", async () => {
  const bin = await tempDir("grants-complete-handoff-");
  const calls = join(bin, "calls");
  const final = "BEGIN完整\n" + "🙂".repeat(9000) + "\nEND  ";
  await writeFile(
    join(bin, "pi"),
    piFixtureScript(
      `require('node:fs').appendFileSync(${JSON.stringify(calls)}, 'spawn\\n');process.stdout.write(${JSON.stringify(final)});`,
    ),
  );
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({
      [ENV_PUBLIC_EVIDENCE_DIR]: await tempDir("public-evidence-chain-"),
      [ENV_GRANT]: "tool:read,tool:delegate",
      [ENV_FANOUT]: "8",
    });
    const result = (await tools.get("delegate_chain")!.execute(
      "large-final",
      {
        steps: [
          { task: "produce complete final", tools: ["read"] },
          { task: "use {previous}", tools: ["read"] },
        ],
      },
      undefined,
      undefined,
      ctx,
    )) as any;
    assert.equal(result.isError, true);
    assert.equal(result.details.aborted, true);
    assert.equal(result.details.outcomes.length, 1);
    assert.equal(result.details.outcomes[0].text, final);
    // Owner decision 2026-11-17: complete receipts are read from the capture; the model saw their summary.
    const evidence = (await assertPublicCapture(result, "delegate_chain", 2)).runtimeEvidence;
    assert.equal(evidence.requested, 2);
    assert.equal(evidence.outcomes.length, 1, "the blocked dependent step must have no invented outcome");
    assert.equal(evidence.outcomes[0].final.sha256, createHash("sha256").update(final).digest("hex"));
    assert.deepEqual(evidence.outcomes[0].cleanup, result.details.outcomes[0].cleanup);
    assert.equal(result.details.outcomes[0].final.state, "complete");
    assert.match(result.details.blockedReason, /handoff/i);
    assert.equal(await readFile(calls, "utf8"), "spawn\n");
  } finally {
    process.env.PATH = oldPath;
  }
});

test("chain composition passes exact authored text without coordinator evidence", async () => {
  const bin = await tempDir("grants-evidence-handoff-");
  const calls = join(bin, "calls.jsonl");
  const final = "exact authored final\n  ";
  await writeFile(
    join(bin, "pi"),
    piFixtureScript(
      `require('node:fs').appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.at(-1))+'\\n');process.stdout.write(${JSON.stringify(final)});`,
    ),
  );
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({
      [ENV_PUBLIC_EVIDENCE_DIR]: await tempDir("public-evidence-chain-"),
      [ENV_GRANT]: "tool:read,tool:delegate",
      [ENV_FANOUT]: "8",
    });
    const result = (await tools.get("delegate_chain")!.execute(
      "evidence-chain",
      {
        steps: [
          { task: "first", tools: ["read"] },
          { task: "input:{previous}:end", tools: ["read"] },
        ],
      },
      undefined,
      undefined,
      ctx,
    )) as any;
    assert.equal(result.isError, false);
    const tasks = (await readFile(calls, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(tasks[0], " first");
    const handoff = /<<<PRIOR-AGENT-OUTPUT ([a-f0-9]{32})>>>\n([\s\S]*)\n<<<END \1>>>:end$/.exec(tasks[1]);
    assert.ok(handoff, "existing data-only handoff wrapper stays intact");
    assert.equal(handoff[2], final, "only exact authored bytes enter the next step");
    assert.doesNotMatch(tasks[1], /Runtime execution evidence|Public evidence capture/);
    // Owner decision 2026-11-17: complete receipts are read from the capture; the model saw their summary.
    const evidence = (await assertPublicCapture(result, "delegate_chain", 2)).runtimeEvidence;
    assert.equal(evidence.requested, 2);
    assert.equal(evidence.outcomes.length, 2);
    assert.notEqual(
      evidence.outcomes[0].cleanup.identity.executionId,
      evidence.outcomes[1].cleanup.identity.executionId,
    );
    for (const [index, outcome] of result.details.outcomes.entries()) {
      assert.deepEqual(evidence.outcomes[index].cleanup, outcome.cleanup);
      assert.equal(evidence.outcomes[index].final.sha256, createHash("sha256").update(final).digest("hex"));
    }
  } finally {
    process.env.PATH = oldPath;
  }
});

/** The model-visible block alone: the authored text above it is the child's and the report's, not evidence. */
function evidenceBlock(result: any): string {
  const block = result.content.find((item: any) => item.text.startsWith("Runtime execution evidence"));
  assert.ok(block, "every executed delegation returns its runtime evidence block");
  return block.text;
}
/** A captured process child's complete receipt, as `details` must keep it once the model sees only a summary. */
function assertCompleteReceipt(outcome: any) {
  assert.equal(outcome.cleanup.state, "settled");
  assert.deepEqual(outcome.cleanup.receipt.identity, outcome.cleanup.identity);
  assert.equal(outcome.cleanup.receipt.reapedAll, true);
  for (const key of ["nonce", "root", "bootId", "pidNamespace", "helperPid", "workerPid", "receiptPath"])
    assert.ok(key in outcome.cleanup.identity, key);
  assert.match(outcome.final.sessionId, /\S/);
}
/** Neither a receipt field name nor a path, session identity or digest reaches the model. */
function assertNoHostFacts(block: string, outcomes: any[]) {
  assert.doesNotMatch(block, /\/|"(nonce|bootId|pidNamespace|helperPid|workerPid|receipt|sessionId|reapedAll)"/);
  for (const outcome of outcomes.filter((item) => item.final?.state === "complete"))
    for (const value of [outcome.final.sessionId, outcome.final.messageId, outcome.final.sha256])
      assert.ok(!block.includes(value), value);
}
const briefReason = (text: string) =>
  Array.from(text).length <= 160 ? text : Array.from(text).slice(0, 159).join("") + "…";

// Owner decision 2026-11-17. Breaks if a real delegation without capture shows the model the complete receipt,
// drops a child's settled cleanup or execution identity from the summary, or stops returning the receipt in details.
test("without capture, all three tools show the model a summary while details keep every complete receipt", async () => {
  const bin = await tempDir("grants-evidence-summary-");
  await writeFile(join(bin, "pi"), piFixtureScript("#!/usr/bin/env node\nprocess.stdout.write('summary final');"));
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate", [ENV_FANOUT]: "8" });
    const read = (n: number) => ({ task: `inspect ${n}`, tools: ["read"] });
    const single = (await tools.get("delegate")!.execute("one", read(1), undefined, undefined, ctx)) as any;
    const all = (await tools
      .get("delegate_all")!
      .execute(
        "all",
        { children: [read(2), { task: "denied", tools: ["write"] }, read(3)] },
        undefined,
        undefined,
        ctx,
      )) as any;
    const chain = (await tools
      .get("delegate_chain")!
      .execute(
        "chain",
        { steps: [read(4), { task: "use {previous}", tools: ["read"] }] },
        undefined,
        undefined,
        ctx,
      )) as any;
    const settled = (outcome: any, ordinal: number) => ({
      ordinal,
      ok: true,
      work: "succeeded",
      final: { state: "complete" },
      cleanup: { state: "settled", identity: { executionId: outcome.cleanup.identity.executionId } },
    });
    for (const [tool, result, natives] of [
      ["delegate", single, [single.details]],
      ["delegate_all", all, all.details.outcomes],
      ["delegate_chain", chain, chain.details.outcomes],
    ] as const) {
      const evidence = evidenceFromProvider(result);
      assert.deepEqual([evidence.version, evidence.tool, evidence.requested], [2, tool, natives.length]);
      const expected = natives.map((outcome: any, index: number) =>
        outcome.cleanup
          ? settled(outcome, index + 1)
          : {
              ordinal: index + 1,
              ok: false,
              work: null,
              reason: briefReason(outcome.reason),
              final: null,
              cleanup: null,
              observation: null,
            },
      );
      assert.deepEqual(evidence.outcomes, expected, tool);
      assertNoHostFacts(evidenceBlock(result), natives);
      for (const outcome of natives.filter((item: any) => item.cleanup)) assertCompleteReceipt(outcome);
    }
    assert.equal(all.details.outcomes[1].refusal.code, "CAPABILITY_ESCALATION");
    assert.equal(evidenceFromProvider(all).outcomes.filter((outcome: any) => outcome.cleanup).length, 2);
  } finally {
    process.env.PATH = oldPath;
  }
});

// Breaks if a stable operation's summary stops citing its operation ID, or if the complete receipt stops being
// recoverable outside model context: from details, the native receipt file, the runtime settlement journal and the
// retained operation record that `pi-daddy:operation-status:v1` and `operation-history:v1` serve.
test("a stable operation shows its ID to the model while Daddy's records keep the complete receipt", async () => {
  const bin = await tempDir("grants-evidence-operation-");
  await writeFile(join(bin, "pi"), piFixtureScript("#!/usr/bin/env node\nprocess.stdout.write('operation final');"));
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { tools, ctx, dir } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" }, undefined, true);
    const spec = { operation_id: "build:compact-evidence", task: "inspect", tools: ["read"] };
    const result = (await tools.get("delegate")!.execute("operation", spec, undefined, undefined, ctx)) as any;
    const outcome = result.details;
    assert.deepEqual(evidenceFromProvider(result).outcomes, [
      {
        ordinal: 1,
        operation: { operationId: "build:compact-evidence", state: "settled" },
        ok: true,
        work: "succeeded",
        final: { state: "complete" },
        cleanup: { state: "settled" },
      },
    ]);
    const block = evidenceBlock(result);
    assertNoHostFacts(block, [outcome]);
    assert.ok(!block.includes(outcome.operation.executionId), "one citable identity: the operation ID");
    assertCompleteReceipt(outcome);
    const { identity, receipt } = outcome.cleanup;
    assert.equal(outcome.operation.executionId, identity.executionId);
    assert.deepEqual(JSON.parse(await readFile(identity.receiptPath, "utf8")), receipt);
    const journals = join(dir, "pi-daddy", "runtime-settlement");
    const [journal] = (await readdir(journals)).filter((name) => name.endsWith(".json"));
    const entry = JSON.parse(await readFile(join(journals, journal), "utf8")).executions.find(
      (execution: any) => execution.id === identity.executionId,
    );
    assert.deepEqual(entry, {
      id: identity.executionId,
      state: "settled",
      identity,
      receiptSha256: createHash("sha256").update(JSON.stringify(receipt)).digest("hex"),
    });
    const record = JSON.parse(await readFile(outcome.operation.artifact.manifest.path, "utf8"));
    assert.equal(record.operation.operationId, "build:compact-evidence");
    assert.deepEqual(record.operation.runtime.cleanup, {
      state: "settled",
      receiptPath: identity.receiptPath,
      executionId: identity.executionId,
    });
    const { text: _text, ...final } = outcome.final;
    assert.deepEqual(record.operation.runtime.final, final);
  } finally {
    process.env.PATH = oldPath;
  }
});

async function assertPublicCapture(result: any, tool: string, requested: number) {
  const status = JSON.parse(result.content.at(-1).text.slice("Public evidence capture: ".length));
  assert.equal(status.status, "captured");
  const bytes = await readFile(status.ref.path);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), status.ref.sha256);
  const manifest = JSON.parse(bytes.toString("utf8"));
  assert.equal(manifest.tool, tool);
  assert.equal(manifest.requested.length, requested);
  const response = JSON.parse(await readFile(manifest.response.path, "utf8"));
  assert.deepEqual(response, { isError: result.isError ?? false, content: result.content.slice(0, -1) });
  assert.equal("details" in response, false);
  const evidence = manifest.runtimeEvidence;
  assert.equal(evidence.version, 1, "capture keeps the complete projection");
  assert.deepEqual(evidenceFromProvider(result), executionEvidenceSummary(evidence), "the model saw its summary");
  const nativeOutcomes = result.details.outcomes ?? [result.details];
  assert.equal(manifest.finals.length, nativeOutcomes.length);
  for (const [index, outcome] of nativeOutcomes.entries()) {
    const copy = manifest.finals[index];
    assert.equal(copy.ordinal, index + 1);
    assert.equal(copy.executionId, manifest.requested[index].executionId);
    if (outcome.final?.state === "complete") {
      assert.equal(await readFile(copy.final.content.path, "utf8"), outcome.final.text);
      assert.equal(copy.final.content.sha256, outcome.final.sha256);
      assert.equal(copy.final.messageId, outcome.final.messageId);
    } else assert.equal(copy.final, null);
  }

  for (const outcome of evidence.outcomes) {
    if (outcome.cleanup?.identity) {
      assert.equal(manifest.requested[outcome.ordinal - 1].executionId, outcome.cleanup.identity.executionId);
      assert.deepEqual(outcome.cleanup.receipt.identity, outcome.cleanup.identity);
    }
  }
  return manifest;
}

// Breaks if duplicate election happens after capacity reservation, or a reference feeds a chain successor.
test("an occupied child is reused across delegate, fanout and chain without another process", async () => {
  const bin = await tempDir("operation-child-"),
    started = join(bin, "started"),
    release = join(bin, "release");
  await writeFile(
    join(bin, "pi"),
    piFixtureScript(`#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(started)}, 'started\\n');
const timer = setInterval(() => { if (fs.existsSync(${JSON.stringify(release)})) { clearInterval(timer); console.log('qualified final'); } }, 10);
`),
  );
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  let original: Promise<any> | undefined;
  try {
    const { tools, ctx } = await harness(
      { [ENV_GRANT]: "tool:read,tool:delegate", [ENV_FANOUT]: "1" },
      undefined,
      true,
    );
    const spec = { operation_id: "build:exact", task: "inspect exact candidate", tools: ["read"] };
    original = tools.get("delegate")!.execute("original", spec, undefined, undefined, ctx) as Promise<any>;
    // Wait for observable process entry, not a guessed dispatch duration.
    let ready = false;
    for (let i = 0; i < 200; i++) {
      ready = await readFile(started, "utf8").then(
        () => true,
        () => false,
      );
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(ready, true, "the inert child must actually start");
    const duplicate = (await tools.get("delegate")!.execute("duplicate", spec, undefined, undefined, ctx)) as any;
    assert.equal(duplicate.details.operation.reused, true);
    assert.equal(duplicate.isError, false, "returning an existing reference is an observation, not a failed child");
    assert.equal(duplicate.details.operation.state, "running");
    assert.equal(duplicate.details.work, "unknown");
    const all = (await tools
      .get("delegate_all")!
      .execute("all", { children: [spec, spec] }, undefined, undefined, ctx)) as any;
    assert.equal(all.details.outcomes.length, 2);
    assert.ok(all.details.outcomes.every((x: any) => x.operation.reused));
    const chain = (await tools
      .get("delegate_chain")!
      .execute(
        "chain",
        { steps: [spec, { task: "must not start", tools: ["read"] }] },
        undefined,
        undefined,
        ctx,
      )) as any;
    assert.equal(chain.details.outcomes.length, 1);
    assert.equal(chain.details.completed, 0);
    await assert.rejects(
      tools.get("delegate")!.execute("conflict", { ...spec, task: "different" }, undefined, undefined, ctx),
      /identity conflict/,
    );
    await assert.rejects(
      tools.get("delegate")!.execute("escalation", { ...spec, tools: ["write"] }, undefined, undefined, ctx),
      /not hold|escalat|grant|denied/i,
    );
    await writeFile(release, "go");
    const completed = await original;
    assert.equal(completed.details.cleanup.state, "settled");
    assert.equal(completed.details.operation.state, "settled");
    assert.equal(completed.details.cwd, ctx.cwd);
    assert.equal(completed.details.operation.executionId, duplicate.details.operation.executionId);
    const terminal = (await tools.get("delegate")!.execute("terminal", spec, undefined, undefined, ctx)) as any;
    assert.equal(terminal.details.operation.state, "settled");
    assert.equal(terminal.details.final, undefined, "a completed mutation is not replayed");
    assert.equal((await readFile(started, "utf8")).trim().split("\n").length, 1);
  } finally {
    await writeFile(release, "go");
    await original?.catch(() => undefined);
    process.env.PATH = oldPath;
  }
});

test("session shutdown closes the delegation owner after dashboard handlers register", async () => {
  const { shutdown } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" }, undefined, true);
  const reader = connectAutoMode(parseAutoModeRef(process.env.PI_DADDY_AUTO_MODE_REF!));
  try {
    assert.equal((await reader.read()).ownerId, reader.reference.ownerId);
    await shutdown();
    await assert.rejects(reader.read(), /unavailable/i);
  } finally {
    await reader.close();
  }
});

test("operation owner loss after launch preserves the native final and settlement as an observation failure", async () => {
  const bin = await tempDir("operation-owner-loss-"),
    started = join(bin, "started"),
    release = join(bin, "release");
  await writeFile(
    join(bin, "pi"),
    piFixtureScript(`#!/usr/bin/env node
const fs = require('node:fs'); fs.writeFileSync(${JSON.stringify(started)}, 'started');
const timer = setInterval(() => { if (fs.existsSync(${JSON.stringify(release)})) { clearInterval(timer); console.log('preserved native final'); } }, 10);
`),
  );
  await chmod(join(bin, "pi"), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  let pending: Promise<any> | undefined;
  try {
    const { tools, ctx, shutdown } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" }, undefined, true);
    pending = tools
      .get("delegate")!
      .execute(
        "leader",
        { operation_id: "preserve:one", task: "inspect", tools: ["read"] },
        undefined,
        undefined,
        ctx,
      ) as Promise<any>;
    let ready = false;
    for (let i = 0; i < 200; i++) {
      ready = await readFile(started).then(
        () => true,
        () => false,
      );
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(ready, true);
    await shutdown();
    await writeFile(release, "go");
    const result = await pending;
    assert.equal(result.isError, true);
    assert.equal(result.details.control, "failed");
    assert.equal(result.details.cleanup.state, "settled");
    assert.equal(result.details.final.state, "complete");
    assert.equal(result.details.operation.state, "uncertain");
    assert.match(result.content[0].text, /preserved native final/);
  } finally {
    await writeFile(release, "go");
    await pending?.catch(() => undefined);
    process.env.PATH = oldPath;
  }
});

test("single, parallel and chained delegates bind only the display purpose to the actual child's execution", async () => {
  const bin = await tempDir("grants-dashboard-purpose-");
  const executable = join(bin, "pi");
  await writeFile(executable, piFixtureScript("#!/usr/bin/env node\nprocess.stdout.write('fixture complete');"));
  await chmod(executable, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath ?? ""}`;
  try {
    const { tools, dir, ctx } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate" });
    const one = (n: number) => ({
      task: `private instruction ${n}`,
      dashboardSummary: `Check case ${n}`,
      tools: ["read"],
    });
    for (const [name, params] of [
      ["delegate", one(1)],
      ["delegate_all", { children: [one(2), one(3)] }],
      ["delegate_chain", { steps: [one(4), one(5)] }],
    ] as const) {
      await tools.get(name)!.execute(name, params, undefined, undefined, ctx);
    }
    const text = await readFile(defaultActivityTimelinePath(dir), "utf8");
    const timeline = parseActivityTimeline(text);
    const children = timeline.tasks.filter((task) => task.dashboardSummary);
    assert.deepEqual(
      children.map((task) => task.dashboardSummary).sort(),
      [1, 2, 3, 4, 5].map((n) => `Check case ${n}`),
    );
    assert.equal(new Set(children.map((task) => task.id)).size, 5);
    for (const task of children) {
      const prompt = await detailForTimeline(
        defaultActivityTimelinePath(dir),
        activityTaskKey(task.rootId, task.id),
        "prompt",
      );
      assert.ok(prompt.text.includes(`private instruction ${task.dashboardSummary!.slice(-1)}`));
      assert.doesNotMatch(prompt.text, /Check case/);
    }
  } finally {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  }
});
