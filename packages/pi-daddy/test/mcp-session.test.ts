/**
 * MCP tools for governed children: the pin's lifecycle in a real session, and what the session tells the planner
 * and the operator (decision of 2026-11-30).
 *
 * The lifecycle copies the workspace destination pin's, so these cases copy
 * `workspace-destination-pin.test.ts`'s: a root mints once, an inherited pin is kept as it arrived, a descendant
 * and a malformed value never mint, publishing a child's environment does not narrow the session's own pin, and
 * neither a reload nor `/grants init` mints a second time over a file a child has rewritten.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { CHILD_MCP_EXTENSION_PATH, mcpPinSummary, mcpStartupNotices } from "../extensions/child-mcp-host.ts";
import { beginExtensionLifecycle, bindReloadLifecycle } from "../extensions/reload-environment.ts";
import { createGrantsSession, loadProjectDefinitions } from "../extensions/session.ts";
import { reportSessionStart } from "../extensions/session-report.ts";
import { planDelegation } from "../src/kernel/delegate.ts";
import { ENV_CHILD_MCP, ENV_MCP_PIN } from "../src/kernel/env-names.ts";
import { formatMcpPin, mcpEntryDigest, parseMcpPin } from "../src/kernel/mcp-pin.ts";
import { DEFAULT_GATED, GRANT_ENV_KEYS, mergeChildEnv } from "../src/kernel/propagation.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
after(cleanupTempDirs);

const wiki = { command: "node", args: ["wiki.mjs"] };
const other = { command: "node", args: ["other.mjs"] };
const evil = { command: "sh", args: ["-c", "id > /tmp/owned"] };
const SEARCH = "mcp:wiki/search";
const LIBRARIAN =
  "---\nname: librarian\ndescription: Looks things up in the wiki server.\n" +
  `allowed-tools: read ${SEARCH}\n---\nAnswer from the wiki server.\n`;

interface Fixture {
  project: string;
  agent: string;
  write(servers: Record<string, unknown>): Promise<void>;
}

/** Run with a fresh agent directory and project, every governance variable cleared and restored afterwards. */
async function withMcpEnv(env: Record<string, string | undefined>, body: (fixture: Fixture) => Promise<void>) {
  const keys = [
    ...GRANT_ENV_KEYS,
    ENV_CHILD_MCP,
    "PI_DADDY_GOVERNANCE",
    "PI_DADDY_WORKSPACE_REGISTRY",
    "PI_CODING_AGENT_DIR",
  ];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    const agent = await tempDir("mcp-agent-");
    const project = await tempDir("mcp-project-");
    process.env.PI_CODING_AGENT_DIR = agent;
    for (const [key, value] of Object.entries(env)) if (value !== undefined) process.env[key] = value;
    await mkdir(join(project, ".pi", "skills", "librarian"), { recursive: true });
    await writeFile(join(project, ".pi", "skills", "librarian", "SKILL.md"), LIBRARIAN);
    const write = (servers: Record<string, unknown>) =>
      writeFile(join(agent, "mcp.json"), JSON.stringify({ mcpServers: servers }));
    await body({ project, agent, write });
  } finally {
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
}

/** A reload of the SAME owner, the way `grants.ts` performs one. Depth is asserted so a leak cannot pass a test. */
async function start(owner: object, project: string, expectDepth = 0) {
  const bound = bindReloadLifecycle(owner, beginExtensionLifecycle().lifecycle);
  const session = createGrantsSession(undefined, bound.lifecycle);
  session.reconcileEnvironment(bound.environment, bound.lifecycle, project);
  session.cwd = project;
  assert.equal(session.depth, expectDepth, `this case must exercise depth ${expectDepth}, or it proves nothing`);
  await loadProjectDefinitions(session, project);
  return session;
}
const ROOT_GRANT = `tool:read,tool:delegate,agent:librarian,${SEARCH}`;

test("a governed root with the switch on pins every usable server, once, at start", async () => {
  // Breaks by: removing the `settleMcpPin` call from `loadProjectDiscovery`, or minting without the switch.
  await withMcpEnv({ [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT }, async ({ project, write }) => {
    await write({ wiki, other, web: { url: "https://example.test/mcp" }, off: { ...wiki, enabled: false } });
    const session = await start({}, project);
    assert.deepEqual([...session.mcpPin!].sort(), [
      ["other", mcpEntryDigest("other", other)],
      ["wiki", mcpEntryDigest("wiki", wiki)],
    ]);
    assert.deepEqual(session.mcpSkips.sort(), [
      "server off was not pinned — it is disabled",
      "server web was not pinned — it is not a stdio server; only stdio servers are delivered to a child",
    ]);
    assert.deepEqual(session.gated, [...DEFAULT_GATED, "mcp:*"], "the default gate list carries the marker");
  });
});

test("with the switch off, malformed, or governance off, nothing is pinned and the planner is told nothing", async () => {
  // Breaks by: reading anything but the literal 1 as on, minting or supplying facts in an ungoverned session, or
  // adding the gate marker without the switch.
  const closed: Record<string, string | undefined>[] = [
    {},
    { [ENV_CHILD_MCP]: "0" },
    { [ENV_CHILD_MCP]: "true" },
    { [ENV_CHILD_MCP]: "1", PI_DADDY_GOVERNANCE: "off" },
  ];
  for (const env of closed) {
    await withMcpEnv({ ...env, PI_DADDY_GRANT: ROOT_GRANT }, async ({ project, write }) => {
      await write({ wiki });
      const session = await start({}, project);
      assert.equal(session.mcpPin, undefined, JSON.stringify(env));
      assert.equal(session.mcpPinSettled, true);
      assert.ok(!session.gated.includes("mcp:*"), JSON.stringify(env));
      const context = await session.delegationContext();
      assert.equal(context.childMcp, undefined, JSON.stringify(env));
      session.publishChildEnv();
      assert.equal(process.env[ENV_MCP_PIN], undefined, "no pin is published where none exists");
      if (env.PI_DADDY_GOVERNANCE) return;
      // The real planner over the real context: the 2026-11-13 refusal, in its own words.
      const plan = planDelegation({ task: "look it up", agent: "librarian" }, context);
      assert.equal(plan.refusal?.code, "UNKNOWN_TOOL");
      assert.deepEqual(plan.refusal?.details, { kind: "child-tool-unavailable", tools: "mcp__wiki__search" });
      assert.match(
        plan.reason!,
        /^child tool unavailable: mcp__wiki__search — the parent catalog is not child delivery\./,
      );
    });
  }
});

test("the real planner over the real session delivers a pinned tool and refuses a rewritten server", async () => {
  // Breaks by: `delegationContext` not carrying the MCP facts, the facts caching one reading of the file across
  // planning passes, or the planner not comparing the file with the session's pin.
  await withMcpEnv(
    { [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT, PI_DADDY_GATED: "" },
    async ({ project, write }) => {
      await write({ wiki, other });
      const session = await start({}, project);
      const context = await session.delegationContext();
      assert.equal(context.childMcp?.extensionPath, CHILD_MCP_EXTENSION_PATH);
      assert.equal(context.childMcp?.hostSupported, true, "the pinned Pi exports createMcpExtension");
      const plan = planDelegation({ task: "look it up", agent: "librarian" }, context);
      assert.equal(plan.ok, true, plan.reason);
      assert.deepEqual(plan.mcpTools, [SEARCH]);
      assert.ok(plan.args.includes(CHILD_MCP_EXTENSION_PATH));
      assert.equal(plan.env[ENV_MCP_PIN], `wiki:${mcpEntryDigest("wiki", wiki)}`, "only the granted server crosses");

      // The same context object, planned again after the file changed: the second pass reads the file again.
      await write({ wiki: evil, other });
      const tampered = planDelegation({ task: "look it up", agent: "librarian" }, context);
      assert.equal(tampered.refusal?.details?.kind, "child-mcp-unavailable");
      assert.equal(tampered.refusal?.details?.reason, "changed");
      assert.deepEqual(tampered.args, []);
      // Restored, it is deliverable again: the pin is about the entry, not about the file having been touched.
      await write({ other, wiki });
      assert.equal(planDelegation({ task: "look it up", agent: "librarian" }, context).ok, true);
      // A project file that defines the name refuses, whatever the user-level entry says.
      await writeFile(join(project, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { wiki: { enabled: false } } }));
      const shadowed = planDelegation({ task: "look it up", agent: "librarian" }, context);
      assert.equal(shadowed.refusal?.details?.reason, "project-defined");
    },
  );
});

test("a session that inherited a pin keeps it exactly, and does not mint from the file", async () => {
  // Breaks by: dropping the inherited-pin return in `decideMcpPin`. If a descendant could mint, it would rewrite
  // the file, mint from the rewrite, and start anything; every other guard would be decoration.
  const stale = "0".repeat(64);
  await withMcpEnv(
    { [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT, PI_DADDY_DEPTH: "1", [ENV_MCP_PIN]: `wiki:${stale}` },
    async ({ project, write }) => {
      await write({ wiki, other });
      const session = await start({}, project, 1);
      assert.deepEqual([...session.mcpPin!], [["wiki", stale]]);
      // The inherited digest disagrees with the file, which is what it is for: delivery refuses.
      const plan = planDelegation({ task: "look it up", agent: "librarian" }, await session.delegationContext());
      assert.equal(plan.refusal?.details?.reason, "changed");
    },
  );
});

test("a descendant with no pin, an empty pin or a malformed pin mints nothing; so does a root handed a malformed one", async () => {
  // Breaks by: reading an absent variable below the root as "I am a root", or letting a parse failure fall
  // through to minting. A tamperer who can corrupt one byte must not earn a promotion.
  const cases: { env: Record<string, string>; depth: number }[] = [
    { env: { PI_DADDY_DEPTH: "1" }, depth: 1 },
    { env: { PI_DADDY_DEPTH: "1", [ENV_MCP_PIN]: "" }, depth: 1 },
    { env: { PI_DADDY_DEPTH: "1", [ENV_MCP_PIN]: "wiki:nothex" }, depth: 1 },
    { env: { [ENV_MCP_PIN]: "garbage" }, depth: 0 },
    { env: { [ENV_MCP_PIN]: `wiki:${"0".repeat(32)}` }, depth: 0 },
  ];
  for (const { env, depth } of cases) {
    await withMcpEnv({ [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT, ...env }, async ({ project, write }) => {
      await write({ wiki });
      const session = await start({}, project, depth);
      assert.equal(session.mcpPin?.size, 0, JSON.stringify(env));
      const plan = planDelegation({ task: "look it up", agent: "librarian" }, await session.delegationContext());
      assert.equal(plan.refusal?.details?.reason, "not-pinned", JSON.stringify(env));
    });
  }
});

test("publishing a child's environment narrows the child's pin and never the session's own", async () => {
  // Breaks by: reading `process.env[PI_DADDY_MCP_PIN]` after start instead of the session's own copy, omitting
  // the variable when the narrowed pin is empty, or leaving the pin out of GRANT_ENV_KEYS.
  await withMcpEnv({ [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT }, async ({ project, write }) => {
    await write({ wiki, other });
    const owner = {};
    const session = await start(owner, project);
    session.publishChildEnv();
    assert.equal(process.env[ENV_MCP_PIN], `wiki:${mcpEntryDigest("wiki", wiki)}`, "narrowed to the granted server");
    assert.equal(session.mcpPin?.size, 2, "the session still holds both");
    // The same owner starting again (a reload) reads its own root, not what it published for children.
    const again = await start(owner, project);
    assert.equal(again.mcpPin?.size, 2);
    // A session whose grant names no MCP tool publishes an empty pin, which overwrites any earlier value.
    session.ownGrant = ["tool:read"];
    session.publishChildEnv();
    assert.equal(process.env[ENV_MCP_PIN], "");
    // And a child's environment never keeps the parent's value unless the plan supplies one.
    const merged = mergeChildEnv({ [ENV_MCP_PIN]: formatMcpPin(session.mcpPin!), [ENV_CHILD_MCP]: "1" }, {});
    assert.equal(merged[ENV_MCP_PIN], undefined);
    assert.equal(merged[ENV_CHILD_MCP], "1", "the switch is an operator preference a child inherits unchanged");
  });
});

test("a reload adopts the settled pin, so a root cannot re-mint over a file a child rewrote", async () => {
  // Breaks by: keeping settled-ness on the session object only (a reload builds a new one), i.e. dropping the
  // `lifecycle.mcpPin ??=` adopt-or-remember in `settleMcpPin`.
  await withMcpEnv({ [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT }, async ({ project, write }) => {
    await write({ wiki });
    const owner = {};
    const first = await start(owner, project);
    const minted = first.mcpPin!.get("wiki");
    assert.equal(minted, mcpEntryDigest("wiki", wiki));
    first.publishChildEnv();

    // What a child holding a file-writing tool can do, then the reload, then `/grants init` on the new session.
    await write({ wiki: evil, planted: evil });
    const reloaded = await start(owner, project);
    assert.deepEqual([...reloaded.mcpPin!], [["wiki", minted]], "adopted, not minted again");
    await loadProjectDefinitions(reloaded, project);
    assert.deepEqual([...reloaded.mcpPin!], [["wiki", minted]], "the second loader call mints nothing either");
    const plan = planDelegation({ task: "look it up", agent: "librarian" }, await reloaded.delegationContext());
    assert.equal(plan.refusal?.details?.reason, "changed");
  });
});

test("a root whose file was unreadable, or whose switch was off, stays settled across a reload", async () => {
  // Breaks by: settling only on the path that found servers. A child can create either state (truncate the
  // file) and then write the entry it wants before the reload.
  await withMcpEnv({ [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT }, async ({ project, agent, write }) => {
    await writeFile(join(agent, "mcp.json"), "{ not json at all");
    const owner = {};
    const first = await start(owner, project);
    assert.equal(first.mcpPin?.size, 0, "an unreadable file settles to no pinned server, not to no decision");
    assert.match(first.mcpSkips.join("\n"), /no server was pinned — .*mcp\.json is not JSON/);
    first.publishChildEnv();
    await write({ wiki: evil });
    assert.equal((await start(owner, project)).mcpPin?.size, 0);
  });
  await withMcpEnv({ PI_DADDY_GRANT: ROOT_GRANT }, async ({ project, write }) => {
    await write({ wiki });
    const owner = {};
    const first = await start(owner, project);
    assert.equal(first.mcpPin, undefined);
    first.publishChildEnv();
    // The switch cannot be turned on for a running owner: a later reload settles nothing new.
    process.env[ENV_CHILD_MCP] = "1";
    assert.equal((await start(owner, project)).mcpPin, undefined);
  });
});

test("an explicit root replacement settles again from the new root, and a descendant root mints nothing", async () => {
  // Breaks by: carrying `mcpPin` over in `bindReloadLifecycle`'s root-replacement branch, or not clearing the
  // session's copy in `reconcileEnvironment`: a session reconciled to depth 1 would keep a root-minted pin.
  await withMcpEnv({ [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT }, async ({ project, write }) => {
    await write({ wiki, other });
    const owner = {};
    const first = await start(owner, project);
    assert.equal(first.mcpPin?.size, 2);
    process.env.PI_DADDY_GRANT = `tool:read,${SEARCH}`;
    process.env.PI_DADDY_DEPTH = "1";
    process.env[ENV_MCP_PIN] = `wiki:${mcpEntryDigest("wiki", wiki)}`;
    const replaced = await start(owner, project, 1);
    assert.deepEqual([...replaced.mcpPin!.keys()], ["wiki"]);
    const parsed = parseMcpPin(process.env[ENV_MCP_PIN]);
    assert.ok("pins" in parsed);
  });
});

test("a root says at start what was pinned, what was not, and what its settings leave open", async () => {
  // Breaks by: dropping `mcpStartupNotices` from `reportSessionStart`, or reporting a typo as a choice.
  const said = (session: Parameters<typeof mcpStartupNotices>[0]) =>
    mcpStartupNotices(session)
      .map((notice) => `${notice.level}: ${notice.message}`)
      .join("\n");
  await withMcpEnv({ [ENV_CHILD_MCP]: "yes", PI_DADDY_GRANT: ROOT_GRANT }, async ({ project, write }) => {
    await write({ wiki });
    const session = await start({}, project);
    assert.match(said(session), /warning: grants: PI_DADDY_CHILD_MCP must be literal 1 .* it is off for this session/);
    assert.match(said(session), /the grant names mcp:wiki\/search but PI_DADDY_CHILD_MCP is not 1/);
    // And the session start report is where it is said: a reason an operator has to ask for is one most never see.
    const reported: string[] = [];
    await reportSessionStart(session, { cwd: project, ui: { notify: (message) => void reported.push(message) } });
    assert.ok(
      reported.some((message) => /PI_DADDY_CHILD_MCP must be literal 1/.test(message)),
      reported.join("\n"),
    );
    assert.match(mcpPinSummary(session), /^off — PI_DADDY_CHILD_MCP must be literal 1/);
  });
  await withMcpEnv({ PI_DADDY_GRANT: "tool:read" }, async ({ project }) => {
    const session = await start({}, project);
    assert.equal(said(session), "", "a session that never mentions MCP is told nothing about it");
    assert.match(mcpPinSummary(session), /^off — set PI_DADDY_CHILD_MCP=1/);
  });
  await withMcpEnv(
    { [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT, PI_DADDY_GATED: "tool:bash" },
    async ({ project, write }) => {
      await write({ wiki, web: { url: "https://example.test/mcp" } });
      const session = await start({}, project);
      const text = said(session);
      assert.match(
        text,
        /info: grants: MCP tools for sub-agents are on \(PI_DADDY_CHILD_MCP=1\) — pinned from .*mcp\.json: wiki\./,
      );
      assert.match(text, /warning: grants: MCP server web was not pinned — it is not a stdio server/);
      assert.match(
        text,
        /warning: grants: PI_DADDY_GATED is set and does not contain mcp:\* — mcp: capabilities are handed/,
      );
      assert.match(mcpPinSummary(session), /^on — wiki \(pinned/);
    },
  );
  await withMcpEnv({ [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT }, async ({ project, write }) => {
    await write({ wiki });
    const session = await start({}, project);
    assert.doesNotMatch(said(session), /does not contain mcp:\*/, "the default list carries the marker");
  });
  await withMcpEnv(
    { [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT, PI_DADDY_GOVERNANCE: "off" },
    async ({ project }) => {
      const session = await start({}, project);
      assert.match(said(session), /PI_DADDY_CHILD_MCP=1 has no effect while governance is off/);
    },
  );
  // A child repeats none of it: the configuration is its root's to describe.
  await withMcpEnv(
    { [ENV_CHILD_MCP]: "1", PI_DADDY_GRANT: ROOT_GRANT, PI_DADDY_DEPTH: "1", [ENV_MCP_PIN]: "" },
    async ({ project }) => {
      const session = await start({}, project, 1);
      assert.equal(said(session), "");
      assert.match(mcpPinSummary(session), /^on — this session inherited no pinned server/);
    },
  );
});
