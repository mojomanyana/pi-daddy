/**
 * A definition whose ceiling names Daddy's own delegation tools is planned against the tools Daddy registered.
 *
 * The defect (demo of 2026-11-30): every `/grants` listing printed
 * `BLOCK orchestrator — unknown capabilities: tool:delegate, tool:delegate_all, tool:delegate_chain,
 * tool:delegate_describe — not present in this session's catalog (typo, or an uninstalled package?)`
 * (`delegate_chain` was a Daddy tool until 2.0.0).
 * The session catalog holds Pi's built-ins from the start and extension tools only after the first provider
 * request, and a lean Turn-1 surface never observes the inactive delegation tools at all. Daddy's own tools
 * were therefore "unknown" to the planner while Daddy itself had registered them, so principal-pi-skills'
 * `orchestrator` could not be listed as spawnable, nor spawned before that observation.
 *
 * These cases run `planDelegation`, which the `/grants` preview, the startup summary and dispatch share.
 * Production change that breaks the first case: removing `withGovernedTools` from the unknown-capability check
 * in `src/kernel/delegate.ts`. The others break if that recognition is widened past Daddy's own registered
 * entrypoint, or if it replaces the grant, depth or delivery checks it sits in front of.
 */
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { planDelegation } from "../src/kernel/delegate.ts";
import { definitionEntries, makeCatalog } from "../src/kernel/catalog.ts";
import { parseSkillDefinition, type SkillDefinition } from "../src/kernel/definitions.ts";
import { PI_BUILTIN_TOOLS, WILDCARD } from "../src/kernel/pi-tools.ts";
import { deriveOwnGrant } from "../src/kernel/propagation.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { toolSources } from "./tool-sources-fixture.ts";
import { fileURLToPath } from "node:url";

after(cleanupTempDirs);

const extensionPath = fileURLToPath(new URL("../extensions/grants.ts", import.meta.url));

function definition(name: string, allowed: string): SkillDefinition {
  const parsed = parseSkillDefinition(
    `/defs/${name}/SKILL.md`,
    `---\nname: ${name}\ndescription: ${name} for the test\nallowed-tools: ${allowed}\n---\nBody of ${name}.\n`,
  );
  assert.ok(parsed, `fixture ${name} parses`);
  return parsed;
}

// The shape of principal-pi-skills' `orchestrator` ceiling, cut to what the planner decides on. Before 7.4.0 it
// also named `delegate_chain`, which Daddy removed in 2.0.0 (OLD_ORCHESTRATOR).
const ORCHESTRATOR = "read, grep, find, ls, delegate, delegate_all, delegate_describe, agent:plan, agent:review";
const OLD_ORCHESTRATOR = ORCHESTRATOR.replace("delegate_all,", "delegate_all, delegate_chain,");

function context(
  defs: SkillDefinition[],
  overrides: Partial<Parameters<typeof planDelegation>[1]> = {},
): Parameters<typeof planDelegation>[1] {
  const definitions = new Map(defs.map((d) => [d.name, d]));
  return {
    // The default root grant before any provider request: `deriveOwnGrant([tool:*], null)`.
    ownGrant: deriveOwnGrant([WILDCARD], null),
    depth: 0,
    maxDepth: 4,
    gated: [],
    extensionPath,
    childToolSources: toolSources(),
    definitions,
    // The cold session catalog exactly as `buildCatalog` makes it with `observedTools: null`.
    catalog: makeCatalog([
      ...PI_BUILTIN_TOOLS.map((name) => ({ capability: `tool:${name}` as const, kind: "builtin" as const })),
      ...definitionEntries(definitions),
    ]),
    ...overrides,
  };
}

const defs = () => [definition("orchestrator", ORCHESTRATOR), definition("plan", "read"), definition("review", "read")];

test("an orchestrator naming Daddy's delegation tools is spawnable before any provider request", () => {
  const plan = planDelegation({ task: "(preview)", agent: "orchestrator" }, context(defs()));
  assert.equal(plan.ok, true, plan.reason);
  for (const tool of ["delegate", "delegate_all", "delegate_describe"])
    assert.ok(plan.effective.includes(`tool:${tool}`), `granted tool:${tool}`);
  // Delivered through Daddy's own entrypoint, which is what makes the tools exist in the child.
  assert.equal(plan.args[plan.args.indexOf("-e") + 1], extensionPath);
});

// Breaks if Daddy no longer knows its own tools when Pi reaches the package through a link (a dotfiles manager, a
// profile kept on another drive): Pi then reports the path with the link, and the extension knows only the real file.
test("Daddy's delegation tools are its own when the package is reached through a link", async () => {
  const linked = join(await tempDir("linked-profile-"), "extensions");
  symlinkSync(dirname(extensionPath), linked, "junction");
  const childToolSources = toolSources().map((tool) =>
    tool.sourceInfo.path === extensionPath
      ? { ...tool, sourceInfo: { source: "local", path: join(linked, "grants.ts") } }
      : tool,
  );
  const plan = planDelegation({ task: "(preview)", agent: "orchestrator" }, context(defs(), { childToolSources }));
  assert.equal(plan.ok, true, plan.reason);
  assert.ok(plan.effective.includes("tool:delegate_all"));
});

// Breaks if the removed `delegate_chain` makes an orchestrator of principal-pi-skills before 7.4.0 unspawnable
// (refused as an unknown capability) instead of being dropped from its ceiling (OPTIONAL_RUNTIME_TOOLS).
test("an older orchestrator that still names delegate_chain spawns without it", () => {
  const plan = planDelegation(
    { task: "(preview)", agent: "orchestrator" },
    context([definition("orchestrator", OLD_ORCHESTRATOR), ...defs().slice(1)]),
  );
  assert.equal(plan.ok, true, plan.reason);
  assert.equal(plan.effective.includes("tool:delegate_chain"), false);
  assert.ok(plan.effective.includes("tool:delegate_all"));
});

test("a parent that does not hold a delegation tool is refused for that, not told the tool does not exist", () => {
  // An explicit (non-wildcard) grant observed on a lean Turn-1 surface: only `delegate` is active, so the derived
  // grant drops the other delegation tools. (A `tool:*` holder keeps its wildcard by `deriveOwnGrant`'s rule.)
  const inherited = [
    ...["read", "grep", "find", "ls", "delegate", "delegate_all", "delegate_describe"].map((name) => `tool:${name}`),
    "agent:orchestrator",
    "agent:plan",
    "agent:review",
  ];
  const observed = [...PI_BUILTIN_TOOLS, "delegate"];
  const plan = planDelegation(
    { task: "(preview)", agent: "orchestrator" },
    context(defs(), { ownGrant: deriveOwnGrant(inherited, observed) }),
  );
  assert.equal(plan.ok, false);
  assert.equal(plan.refusal?.code, "CAPABILITY_ESCALATION", plan.reason);
  assert.doesNotMatch(plan.reason ?? "", /not present in this session's catalog/);
  assert.ok(plan.result.denied.includes("tool:delegate_all"));
});

test("a delegation tool registered from any other entrypoint, or with no inventory, is still unknown", () => {
  const impostor = toolSources().map((tool) =>
    tool.name === "delegate_all" ? { ...tool, sourceInfo: { source: "local", path: "/elsewhere/fake.ts" } } : tool,
  );
  const foreign = planDelegation(
    { task: "(preview)", agent: "orchestrator" },
    context(defs(), { childToolSources: impostor }),
  );
  assert.equal(foreign.refusal?.code, "UNKNOWN_TOOL");
  assert.match(foreign.reason ?? "", /unknown capability: tool:delegate_all — not present/);

  const uninventoried = planDelegation(
    { task: "(preview)", agent: "orchestrator" },
    context(defs(), { childToolSources: undefined }),
  );
  assert.equal(uninventoried.refusal?.code, "UNKNOWN_TOOL");

  const noEntrypoint = planDelegation(
    { task: "(preview)", agent: "orchestrator" },
    context(defs(), { extensionPath: undefined }),
  );
  assert.equal(noEntrypoint.refusal?.code, "UNKNOWN_TOOL");
});

test("an unknown third-party tool beside Daddy's tools is still refused as unknown, and only it is named", () => {
  const plan = planDelegation(
    { task: "(preview)", agent: "orchestrator" },
    context([definition("orchestrator", `${ORCHESTRATOR}, web_magic`), ...defs().slice(1)]),
  );
  assert.equal(plan.refusal?.code, "UNKNOWN_TOOL");
  assert.match(plan.reason ?? "", /^unknown capability: tool:web_magic — not present/);
});

test("the depth budget still refuses with its own reason", () => {
  const plan = planDelegation({ task: "(preview)", agent: "orchestrator" }, context(defs(), { depth: 4, maxDepth: 4 }));
  assert.equal(plan.refusal?.code, "DEPTH_EXCEEDED");
});

test("the /grants listing path hands the planner the inventory and entrypoint that recognise Daddy's tools", async () => {
  // Breaks if `session.delegationContext` stops passing `childToolSources` or `extensionPath`, which would leave
  // the listing and a cold dispatch with no evidence and the orchestrator refused as unknown again.
  const { createGrantsSession } = await import("../extensions/session.ts");
  const { planWithApprovals } = await import("../extensions/run-delegation.ts");
  const session = createGrantsSession(extensionPath);
  const base = context(defs());
  session.ownGrant = base.ownGrant;
  session.depth = 0;
  session.maxDepth = 4;
  session.gated = [];
  session.definitions = base.definitions!;
  session.catalog = base.catalog!;
  session.catalogReady = Promise.resolve(session.catalog);
  session.childToolSources = () => toolSources();
  assert.equal(session.observed, false, "before the first provider request");
  const { plan } = await planWithApprovals(session, { task: "(preview)", agent: "orchestrator" }, {}, "listing");
  assert.equal(plan.ok, true, plan.reason);
  assert.ok(plan.effective.includes("tool:delegate_all"));
});
