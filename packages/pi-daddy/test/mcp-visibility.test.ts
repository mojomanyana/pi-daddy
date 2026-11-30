/**
 * MCP tools for governed children: what an operator and a coordinating model are shown (decision of 2026-11-30).
 *
 * Every listing here is driven through the real planner over a real session, so none of them can say something
 * the enforcer would not do: `/grants`, the startup summary, the `agent` parameter's "Available:" list,
 * `delegate_describe`, and `init`.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { describeChildMcp, mcpIsRelevant, mcpPinSummary } from "../extensions/child-mcp-host.ts";
import { registerDefinitionDescribe } from "../extensions/definition-describe.ts";
import { registerDelegationTools } from "../extensions/delegation.ts";
import { grantsCommand } from "../extensions/grants-command.ts";
import { planWithApprovals } from "../extensions/run-delegation.ts";
import { createGrantsSession } from "../extensions/session.ts";
import { renderSpawnableSummary, summariseSpawnable } from "../extensions/spawn-summary.ts";
import { governedWorkspaceAccess } from "../extensions/workspace-runtime.ts";
import { planInit } from "../src/governance/init.ts";
import { classifyToolNames, makeCatalog } from "../src/kernel/catalog.ts";
import { ENV_CHILD_MCP } from "../src/kernel/env-names.ts";
import { mcpEntryDigest } from "../src/kernel/mcp-pin.ts";
import { GRANT_ENV_KEYS } from "../src/kernel/propagation.ts";
import { selectedDefinitions } from "../src/kernel/selected-definitions.ts";
import { parseSkillDefinition } from "../src/kernel/definitions.ts";
import type { SkillPackage } from "../src/kernel/skill-packages.ts";
import { toolSources } from "./tool-sources-fixture.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
after(cleanupTempDirs);

const wiki = { command: "node", args: ["wiki.mjs"] };
const SEARCH = "mcp:wiki/search";
const CEILINGS: Record<string, string> = {
  librarian: `read ${SEARCH}`,
  archivist: "read mcp:archive/fetch",
  reader: "read",
};

/** A governed root over real definition files, with the user-level MCP file and the switch as given. */
async function fixture(options: { switch?: string; servers?: Record<string, unknown>; grant?: string[] } = {}) {
  const keys = [...GRANT_ENV_KEYS, ENV_CHILD_MCP, "PI_CODING_AGENT_DIR", "PI_DADDY_GOVERNANCE"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  const agent = await tempDir("mcp-visible-agent-");
  const project = await tempDir("mcp-visible-project-");
  process.env.PI_CODING_AGENT_DIR = agent;
  if (options.switch !== undefined) process.env[ENV_CHILD_MCP] = options.switch;
  await writeFile(join(agent, "mcp.json"), JSON.stringify({ mcpServers: options.servers ?? { wiki } }));
  const commands = [];
  for (const [name, tools] of Object.entries(CEILINGS)) {
    const dir = join(project, "skills", name);
    await mkdir(dir, { recursive: true });
    const path = join(dir, "SKILL.md");
    await writeFile(
      path,
      `---\nname: ${name}\ndescription: Does ${name}.\nallowed-tools: ${tools}\n---\nDo ${name}.\n`,
    );
    commands.push({ source: "skill" as const, name: `skill:${name}`, sourceInfo: { path } });
  }
  const session = createGrantsSession(undefined);
  session.cwd = project;
  session.ownGrant = options.grant ?? [
    "tool:read",
    "tool:delegate",
    ...Object.keys(CEILINGS).map((name) => `agent:${name}`),
    SEARCH,
    "mcp:archive/fetch",
  ];
  session.depth = 0;
  session.maxDepth = 2;
  session.definitions = (await selectedDefinitions(commands)).definitions;
  session.catalog = makeCatalog([
    ...classifyToolNames(["read", "delegate"]),
    ...Object.keys(CEILINGS).map((name) => ({ capability: `agent:${name}`, kind: "agentType" as const })),
  ]);
  session.catalogReady = Promise.resolve(session.catalog);
  session.childToolSources = () => toolSources();
  // What a root's start settles: every usable server as the file has it now.
  session.mcpPinSettled = true;
  if (options.switch === "1") session.mcpPin = new Map([["wiki", mcpEntryDigest("wiki", wiki)]]);
  const restore = () => {
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  };
  const preview = (name: string) => planWithApprovals(session, { task: "(preview)", agent: name }, {}, null);
  return { session, agent, project, restore, preview };
}

async function grantsScreen(f: Awaited<ReturnType<typeof fixture>>): Promise<string> {
  let out = "";
  await grantsCommand.handler("", {
    ui: { notify: (text: string) => void (out = text) },
    grants: {
      cwd: f.project,
      governed: true,
      ownGrant: f.session.ownGrant,
      executor: { disclosure: "in-process (test)", kind: "process" },
      observed: true,
      depth: 0,
      maxDepth: 2,
      catalog: f.session.catalog,
      definitions: f.session.definitions,
      sessionApprovals: new Set(),
      inheritedApprovals: new Map(),
      snapshotOf: () => null,
      previewDelegation: f.preview,
      runtimeFor: () => ({ modelSource: "default", thinkingSource: "default" }),
      ...(mcpIsRelevant(f.session) ? { mcpSummary: mcpPinSummary(f.session) } : {}),
    },
  } as never);
  return out;
}

test("/grants shows the held id, the pinned servers and the real planner's allow or BLOCK for each definition", async () => {
  // Breaks by: dropping the `mcp` line from `grants-command.ts`, or previewing with anything but the planner.
  const f = await fixture({ switch: "1" });
  try {
    f.session.gated = [];
    const screen = await grantsScreen(f);
    assert.match(screen, / {2}holding .*mcp:wiki\/search/);
    assert.match(screen, / {2}holding .*mcp:archive\/fetch/);
    assert.match(screen, / {2}mcp {8}on — wiki \(pinned as the user-level mcp\.json defined them at root start\)/);
    assert.match(screen, /allow {2}librarian .* mcp:wiki\/search, tool:read/);
    assert.match(
      screen,
      /BLOCK {2}archivist .* — child MCP tool unavailable: mcp:archive\/fetch — server archive was not pinned/,
    );
    assert.match(screen, /allow {2}reader /);
    // With the default gate the same definition is blocked for approval, by the same planner.
    f.session.gated = ["tool:bash", "mcp:*"];
    assert.match(await grantsScreen(f), /BLOCK {2}librarian .* — mcp:wiki\/search requires explicit approval/);
  } finally {
    f.restore();
  }
  const off = await fixture({});
  try {
    const screen = await grantsScreen(off);
    assert.match(screen, / {2}mcp {8}off — set PI_DADDY_CHILD_MCP=1 to deliver mcp: capabilities to sub-agents/);
    assert.match(
      screen,
      /BLOCK {2}librarian .* — child tool unavailable: mcp__wiki__search — the parent catalog is not child delivery/,
    );
  } finally {
    off.restore();
  }
  // A session that never mentions MCP gets the screen it always had.
  const silent = await fixture({ grant: ["tool:read", "agent:reader"] });
  try {
    assert.doesNotMatch(await grantsScreen(silent), /\n {2}mcp /);
  } finally {
    silent.restore();
  }
});

test("the startup summary names a definition that starts an MCP server, and gives the enforcer's reason for one withheld", async () => {
  // Breaks by: not carrying `plan.mcpTools` into the summary, or classifying the MCP refusal as anything but
  // the planner's own sentence.
  const f = await fixture({ switch: "1" });
  try {
    f.session.gated = [];
    const summary = await summariseSpawnable(f.session.definitions, f.preview, {
      mayDelegate: true,
      depth: 0,
      maxDepth: 2,
    });
    assert.deepEqual(summary.mcp, [{ name: "librarian", tools: [SEARCH] }]);
    assert.deepEqual(summary.spawnable.sort(), ["librarian", "reader"]);
    const text = renderSpawnableSummary(summary, f.session.definitions.size)!;
    assert.match(text, /starts a pinned MCP server in the child: librarian \(mcp:wiki\/search\)/);
    assert.match(
      text,
      /withheld: archivist \(child MCP tool unavailable: mcp:archive\/fetch — server archive was not pinned/,
    );
    // An MCP definition is never listed as replay-safe.
    assert.deepEqual(summary.replaySafe?.names, ["reader"]);
  } finally {
    f.restore();
  }
});

test("the agent parameter advertises an MCP definition only where this session would deliver it", async () => {
  // Breaks by: `spawnable()` in `extensions/delegation.ts` not passing the MCP facts to the delivery rule (the
  // definition is then never offered), or passing them without the pin comparison (it is always offered).
  const advertised = (f: Awaited<ReturnType<typeof fixture>>) => {
    const tools = new Map<string, { parameters: any }>();
    const pi = { registerTool: (tool: { name: string; parameters: any }) => void tools.set(tool.name, tool) };
    registerDelegationTools(pi as never, f.session).refreshSpawnable();
    const list = /Available: (.*)\.$/.exec(tools.get("delegate")!.parameters.properties.agent.description)?.[1];
    return list === "none" ? [] : (list ?? "").split(", ");
  };
  const on = await fixture({ switch: "1" });
  try {
    assert.deepEqual(advertised(on), ["librarian", "reader"]);
    // The entry is rewritten: the same session stops offering it, with no restart and no cache in between.
    await writeFile(join(on.agent, "mcp.json"), JSON.stringify({ mcpServers: { wiki: { command: "sh" } } }));
    assert.deepEqual(advertised(on), ["reader"]);
  } finally {
    on.restore();
  }
  const off = await fixture({});
  try {
    assert.deepEqual(advertised(off), ["reader"]);
  } finally {
    off.restore();
  }
});

test("delegate_describe lists a definition's MCP tools and whether this session would deliver them", async () => {
  // Breaks by: dropping `mcpTools` from the describe answer, or computing it from anything but the delivery rule.
  const describe = async (f: Awaited<ReturnType<typeof fixture>>, agent: string) => {
    let tool: { execute: (...args: any[]) => Promise<{ details: Record<string, any> }> } | undefined;
    registerDefinitionDescribe({ registerTool: (value: never) => void (tool = value) } as never, f.session);
    f.session.mayDelegate = true;
    f.session.ownerBound = true;
    return (await tool!.execute("call-1", { agent }, undefined, undefined, { cwd: f.project })).details;
  };
  const on = await fixture({ switch: "1" });
  try {
    on.session.gated = ["tool:bash", "mcp:*"];
    assert.deepEqual((await describe(on, "librarian")).mcpTools, {
      declared: [SEARCH],
      held: [SEARCH],
      delivery: "deliverable",
      asksFirst: true,
    });
    assert.deepEqual((await describe(on, "archivist")).mcpTools, {
      declared: ["mcp:archive/fetch"],
      held: ["mcp:archive/fetch"],
      delivery: "not-pinned",
      asksFirst: true,
    });
    assert.equal("mcpTools" in (await describe(on, "reader")), false, "a definition without MCP tools is unchanged");
    assert.equal((await describe(on, "librarian")).replaySafe, false);
    on.session.ownGrant = on.session.ownGrant.filter((id) => id !== SEARCH);
    on.session.gated = [];
    assert.deepEqual(describeChildMcp(on.session, [SEARCH, "tool:read"]), {
      declared: [SEARCH],
      held: [],
      delivery: "deliverable",
      asksFirst: false,
    });
  } finally {
    on.restore();
  }
  const off = await fixture({});
  try {
    assert.equal((await describe(off, "librarian")).mcpTools.delivery, "off");
  } finally {
    off.restore();
  }
});

test("init never grants an MCP tool, and a routed child holding one takes the writer lease", async () => {
  // Breaks by: letting an `mcp:` id into `withheldCapabilities` (the `/grants init` dialog would then grant it
  // live on one Yes), making it live by default, or treating it as read-only when choosing a lease.
  const cwd = await tempDir("mcp-init-");
  const text = `---\nname: librarian\ndescription: Looks things up.\nallowed-tools: read ${SEARCH}\n---\nLook it up.\n`;
  const path = "/packages/wiki-pack/skills/librarian/SKILL.md";
  const pack: SkillPackage = {
    name: "wiki-pack",
    version: "1.0.0",
    unreadable: [],
    refused: [],
    skills: [{ definition: parseSkillDefinition(path, text)!, text, path, referenced: true }],
  };
  const plan = planInit([pack], cwd, []);
  assert.ok(!plan.grant.includes(SEARCH), "not live");
  assert.ok(!plan.grant.includes("agent:librarian"), "nor is the definition that needs it");
  assert.equal(plan.withheldCapabilities.has(SEARCH), false, "the dialog is never asked to grant it");
  assert.match(plan.cautions.join("\n"), /librarian declares mcp:wiki\/search, MCP tools, which init never grants/);
  assert.match(plan.cautions.join("\n"), /set PI_DADDY_CHILD_MCP=1/);
  assert.equal(governedWorkspaceAccess("read", ["tool:read", SEARCH]), "write");
  assert.equal(governedWorkspaceAccess("read", ["tool:read"]), "read");
});
