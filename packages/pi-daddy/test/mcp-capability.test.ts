/**
 * MCP tools for governed children: the capability and the planner (decision of 2026-11-30).
 *
 * Each case names the production change that makes it fail. The identity pin has its own file
 * (`mcp-pin.test.ts`); the child-side entrypoint and the session wiring have theirs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { offeredScopes, resolveApprovals, shouldSeekApproval } from "../src/kernel/approval.ts";
import { isSafeCapability, normaliseCapability } from "../src/kernel/capabilities.ts";
import { makeCatalog, classifyToolNames, unknownCapabilities } from "../src/kernel/catalog.ts";
import { childToolUnavailable, isReadOnlyCapabilitySet } from "../src/kernel/child-tools.ts";
import { ceilingForDefinition, type SkillDefinition } from "../src/kernel/definitions.ts";
import { planDelegation, type DelegationContext } from "../src/kernel/delegate.ts";
import { ENV_CHILD_MCP, ENV_MCP_PIN, GOVERNANCE_ENV_KEYS } from "../src/kernel/env-names.ts";
import { isLiveByDefault } from "../src/kernel/grant-env.ts";
import { isLedgerCapabilityIdentifier } from "../src/kernel/ledger-identifiers.ts";
import {
  MCP_GATE_MARKER,
  childMcpSwitch,
  explainMalformedMcpCapability,
  mcpPiToolName,
  parseMcpCapability,
} from "../src/kernel/mcp.ts";
import type { ChildMcpFacts } from "../src/kernel/mcp-delivery.ts";
import { establishMcpPin, formatMcpPin, interpretMcpConfig, parseMcpPin } from "../src/kernel/mcp-pin.ts";
import { DEFAULT_GATED, GRANT_ENV_KEYS, childEnv, deriveOwnGrant, gatedFromEnv } from "../src/kernel/propagation.ts";
import { replaySafe } from "../src/kernel/replay-safe.ts";
import { resolve, toPiToolsAllowlist } from "../src/kernel/resolve.ts";

const SEARCH = "mcp:wiki/search";
const USER_FILE = "/agent/mcp.json";
const config = (servers: Record<string, unknown>) => JSON.stringify({ mcpServers: servers });
const wiki = { command: "node", args: ["wiki-server.mjs"] };
const viewOf = (servers: Record<string, unknown>, project?: Record<string, unknown>) =>
  interpretMcpConfig({
    path: USER_FILE,
    text: config(servers),
    ...(project ? { projectPath: "/work/.pi/mcp.json", projectText: config(project) } : {}),
  });

const definition = (name: string, allowedTools: string): SkillDefinition => ({
  name,
  description: `${name} definition`,
  allowedTools,
  body: `You are ${name}.`,
  source: `/defs/${name}/SKILL.md`,
  sourceHash: "0".repeat(64),
});
const builtin = (name: string) => ({ name, sourceInfo: { source: "builtin", path: `builtin:${name}` } });

/** A root with the path open, one pinned server and a definition whose ceiling names one of its tools. */
function open(overrides: Partial<ChildMcpFacts> = {}, context: Partial<DelegationContext> = {}): DelegationContext {
  const view = viewOf({ wiki, other: { command: "node", args: ["other.mjs"] } });
  return {
    ownGrant: ["tool:read", "agent:librarian", SEARCH],
    depth: 0,
    maxDepth: 3,
    gated: [],
    childToolSources: [builtin("read")],
    catalog: makeCatalog(classifyToolNames(["read"])),
    definitions: new Map([["librarian", definition("librarian", `read ${SEARCH}`)]]),
    childMcp: {
      enabled: true,
      extensionPath: "/ext/child-mcp.ts",
      hostSupported: true,
      pin: establishMcpPin(view),
      view: () => view,
      ...overrides,
    },
    ...context,
  };
}
const ask = { task: "look it up", agent: "librarian" };

// The 2026-11-13 refusal, copied as text and not built from `childToolUnavailable`, so a reworded production
// string fails here even if every caller still agrees with every other caller.
const TODAY = (tools: string) =>
  `child tool unavailable: ${tools} — the parent catalog is not child delivery. ` +
  "Governed children load native Pi tools and Daddy's explicit entrypoint only; external extensions, MCP and " +
  "SDK-only tools have no qualified child provider here. Keep this work in the parent or choose a definition " +
  "using supported child tools. Additional permission cannot install or qualify a provider.";

test("naming: mcp:<server>/<tool> names one tool of one server and nothing else parses", () => {
  // Breaks by: loosening SERVER or TOOL in mcp.ts (a leading, trailing or doubled separator), dropping the
  // 64-character bound, or accepting a whole-server or wildcard id.
  const accepted: [string, string, string, string][] = [
    ["mcp:wiki/search", "wiki", "search", "mcp__wiki__search"],
    ["mcp:My-Docs/Get.Page", "My-Docs", "Get.Page", "mcp__My_Docs__Get_Page"],
    ["mcp:a_b/c-d_e", "a_b", "c-d_e", "mcp__a_b__c_d_e"],
    ["mcp:s1/t2", "s1", "t2", "mcp__s1__t2"],
  ];
  for (const [id, server, tool, piName] of accepted)
    assert.deepEqual(parseMcpCapability(id), { server, tool, piName }, id);
  for (const id of [
    "mcp:",
    "mcp:wiki",
    "mcp:wiki/",
    "mcp:/search",
    "mcp:*",
    "mcp:wiki/*",
    "mcp:*/search",
    "mcp:wiki/a/b",
    "mcp:_wiki/search",
    "mcp:wiki_/search",
    "mcp:do__cs/search",
    "mcp:wiki/se__arch",
    "mcp:wiki/-search",
    "mcp:wiki/search.",
    "mcp:do.cs/search",
    "mcp:wiki/sea rch",
    "mcp:wiki/search,tool:bash",
    "MCP:wiki/search",
    `mcp:wiki/${"a".repeat(54)}`,
  ]) {
    assert.equal(parseMcpCapability(id), undefined, id);
    if (id.startsWith("mcp:")) assert.match(explainMalformedMcpCapability(id)!, /mcp:<server>\/<tool>/, id);
  }
  // Exactly 64 characters of Pi name is the last one accepted.
  assert.equal(parseMcpCapability(`mcp:wiki/${"a".repeat(53)}`)?.piName.length, 64);
  assert.equal(explainMalformedMcpCapability(SEARCH), null);
  assert.equal(explainMalformedMcpCapability("tool:read"), null);
});

test("naming: the Pi name is Pi's own and parses back to exactly one server and one tool", () => {
  // Breaks by: a grammar that lets `__` occur inside a segment, or a Pi-name rule that differs from pi-mcp's
  // `createMcpToolName` (every character outside [A-Za-z0-9_] becomes `_`).
  for (const id of ["mcp:wiki/search", "mcp:My-Docs/Get.Page", "mcp:a_b/c-d_e", "mcp:a-b-c/d.e.f"]) {
    const ref = parseMcpCapability(id)!;
    assert.equal(ref.piName, mcpPiToolName(ref.server, ref.tool));
    assert.match(ref.piName, /^mcp__[A-Za-z0-9_]+$/);
    const body = ref.piName.slice("mcp__".length);
    assert.equal(body.split("__").length, 2, `${ref.piName} has one server boundary`);
    assert.deepEqual(body.split("__"), [
      ref.server.replace(/[^A-Za-z0-9]/g, "_"),
      ref.tool.replace(/[^A-Za-z0-9]/g, "_"),
    ]);
  }
});

test("naming: every boundary that carries a capability accepts the id and keeps its case", () => {
  // Breaks by: dropping `mcp:` from CAPABILITY_NAMESPACE_PREFIXES (the ceiling then reads the entry as the bare
  // tool `tool:mcp:my-wiki/get.page`, lowercased), or leaving it out of isSafeCapability or the ledger rule.
  assert.equal(normaliseCapability("mcp:My-Docs/Get.Page"), "mcp:My-Docs/Get.Page");
  assert.deepEqual(ceilingForDefinition(definition("d", "Read mcp:My-Docs/Get.Page")).capabilities, [
    "mcp:My-Docs/Get.Page",
    "tool:read",
  ]);
  assert.equal(isSafeCapability("mcp:My-Docs/Get.Page"), true);
  assert.equal(isSafeCapability("mcp:*"), false);
  assert.equal(isSafeCapability("mcp:wiki"), false);
  assert.equal(isLedgerCapabilityIdentifier("mcp:My-Docs/Get.Page"), true);
  assert.equal(isLedgerCapabilityIdentifier(MCP_GATE_MARKER), true, "the gate marker is recorded with the gate list");
  // Unknown only when malformed: a well-formed id is the pin's to judge, not the catalog's.
  const catalog = makeCatalog(classifyToolNames(["read"]));
  assert.deepEqual(unknownCapabilities([SEARCH, "mcp:*", "mcp:wiki"], catalog), ["mcp:*", "mcp:wiki"]);
});

test("attenuation: an mcp: id is covered only by an exact hold; no wildcard and no neighbour covers it", () => {
  // Breaks by: letting `anyCapability` (tool:*) or the subsumption-expanded set answer for the mcp: namespace in
  // `covered()`, or adding an `mcp:*` wildcard rule there.
  for (const parentGrant of [
    ["tool:*"],
    ["tool:*", "agent:*", "workspace:*"],
    ["tool:bash"],
    ["mcp:*"],
    ["mcp:wiki"],
    ["mcp:wiki/other"],
    ["mcp:other/search"],
    ["tool:mcp__wiki__search"],
    [],
  ]) {
    const result = resolve({ requested: [SEARCH], parentGrant });
    assert.deepEqual(result.denied, [SEARCH], JSON.stringify(parentGrant));
    assert.deepEqual(result.effective, []);
  }
  const held = resolve({ requested: [SEARCH], parentGrant: [SEARCH] });
  assert.deepEqual(held.effective, [SEARCH]);
  assert.deepEqual(held.subsumedBy, []);
  // The marker is never authority, even when a grant spells it and a request asks for it.
  assert.deepEqual(resolve({ requested: ["mcp:*"], parentGrant: ["mcp:*", "tool:*"] }).denied, ["mcp:*"]);
});

test("attenuation: nothing enumerates an mcp: id, and an inherited one survives observation", () => {
  // Breaks by: `deriveOwnGrant` minting `mcp:` ids from observed `mcp__…` tool names, or treating an `mcp:` id
  // as a tool an observation can drop.
  const wildcardRoot = deriveOwnGrant(["tool:*"], ["read", "mcp__wiki__search"]);
  assert.deepEqual(
    wildcardRoot.filter((c) => c.startsWith("mcp:")),
    [],
  );
  assert.ok(
    wildcardRoot.includes("tool:mcp__wiki__search"),
    "the observed name stays a tool: id, which is never delivered",
  );
  assert.deepEqual(deriveOwnGrant(["tool:read", SEARCH], ["read"]), [SEARCH, "tool:read"]);
});

test("attenuation: the planner delivers a held, pinned id through a named definition and nothing wider", () => {
  // Breaks by: dropping the mcp names from `toPiToolsAllowlist`, the `-e` entrypoint or `mcpPinEnv` from
  // `planDelegation`, or narrowing the child's pin by anything other than its own grant.
  const plan = planDelegation(ask, open());
  assert.equal(plan.ok, true, plan.reason);
  assert.equal(plan.args[plan.args.indexOf("--tools") + 1], "mcp__wiki__search,read");
  assert.ok(plan.args.includes("--no-extensions"));
  assert.deepEqual(
    plan.args.filter((_, index) => plan.args[index - 1] === "-e"),
    ["/ext/child-mcp.ts"],
  );
  assert.deepEqual(plan.mcpTools, [SEARCH]);
  assert.deepEqual(plan.env.PI_DADDY_GRANT.split(","), [SEARCH, "tool:read"]);
  // Only the granted server crosses, although the root pinned two.
  const inherited = parseMcpPin(plan.env[ENV_MCP_PIN]);
  assert.ok("pins" in inherited);
  assert.deepEqual([...inherited.pins.keys()], ["wiki"]);
  assert.deepEqual(toPiToolsAllowlist(["tool:read", SEARCH, "mcp:*", "mcp:wiki"]), ["mcp__wiki__search", "read"]);
  for (const key of Object.keys(plan.env)) assert.ok(GOVERNANCE_ENV_KEYS.includes(key), key);
  assert.ok(GOVERNANCE_ENV_KEYS.includes(ENV_CHILD_MCP));
  assert.ok((GRANT_ENV_KEYS as readonly string[]).includes(ENV_MCP_PIN), "a child never keeps its parent's pin");
  assert.ok(!(GRANT_ENV_KEYS as readonly string[]).includes(ENV_CHILD_MCP), "the switch is inherited unchanged");
});

test("attenuation: a session that does not hold the id is denied it, whatever else it holds", () => {
  // Breaks by: the changes named in the `covered()` case above. This is the planner's view of the same rule:
  // the escalation code, the id in `denied`, and no dialog.
  for (const ownGrant of [
    ["tool:read", "agent:librarian"],
    ["tool:*"],
    ["tool:read", "agent:librarian", "mcp:wiki/other"],
  ]) {
    const plan = planDelegation(ask, open({}, { ownGrant }));
    assert.equal(plan.refusal?.code, "CAPABILITY_ESCALATION", JSON.stringify(ownGrant));
    assert.deepEqual(plan.result.denied, [SEARCH]);
    assert.equal(shouldSeekApproval(plan.result), false);
    assert.deepEqual(plan.args, []);
  }
});

test("attenuation: both propagation paths narrow the pin to the servers the child's grant names", () => {
  // Breaks by: `childEnv` or `planDelegation` writing the parent's whole pin, or omitting the variable when the
  // narrowed pin is empty (the child would then keep whatever its parent published).
  const pins = establishMcpPin(viewOf({ wiki, other: { command: "node" } }));
  const base = { depth: 0, maxDepth: 3, gated: [] };
  assert.deepEqual(
    [
      ...(
        parseMcpPin(childEnv({ ...base, ownGrant: ["tool:read", SEARCH], mcpPin: pins })[ENV_MCP_PIN]) as never as {
          pins: Map<string, string>;
        }
      ).pins.keys(),
    ],
    ["wiki"],
  );
  assert.equal(childEnv({ ...base, ownGrant: ["tool:read"], mcpPin: pins })[ENV_MCP_PIN], "");
  assert.equal(ENV_MCP_PIN in childEnv({ ...base, ownGrant: ["tool:read", SEARCH] }), false);
  assert.equal(formatMcpPin(pins).split(",").length, 2);
});

test("conservative defaults: the switch is on only for the literal 1", () => {
  // Breaks by: reading unset as on (the PARENT_TOOLS shape), or accepting `true`, `on`, ` 1` or `01`.
  assert.deepEqual(childMcpSwitch("1"), { enabled: true, malformed: false });
  assert.deepEqual(childMcpSwitch(undefined), { enabled: false, malformed: false });
  assert.deepEqual(childMcpSwitch("0"), { enabled: false, malformed: false });
  for (const raw of ["", " 1", "1 ", "01", "true", "on", "yes", "2"])
    assert.deepEqual(childMcpSwitch(raw), { enabled: false, malformed: true }, JSON.stringify(raw));
});

test("conservative defaults: with the path closed the refusal is the 2026-11-13 one, byte for byte", () => {
  // Breaks by: rewording `childToolUnavailable`, giving a closed path the new `child-mcp-unavailable` details,
  // or letting an absent or disabled `childMcp` fact deliver.
  const expected = {
    code: "UNKNOWN_TOOL",
    message: TODAY("mcp__wiki__search"),
    details: { kind: "child-tool-unavailable", tools: "mcp__wiki__search" },
  };
  const closed: DelegationContext[] = [
    open({ enabled: false }),
    open({ enabled: false, pin: undefined }),
    { ...open(), childMcp: undefined },
  ];
  for (const context of closed) {
    const plan = planDelegation(ask, context);
    assert.equal(plan.ok, false);
    assert.deepEqual(plan.refusal, expected);
    assert.equal(plan.reason, expected.message);
    assert.equal(shouldSeekApproval(plan.result), false);
    assert.deepEqual(plan.args, []);
  }
  assert.deepEqual(childToolUnavailable(["mcp__wiki__search"]), expected);
  // A `tool:mcp__…` id is what a request could already spell before this change. It is refused in the same
  // words with the path closed AND open: only an `mcp:` id is ever delivered.
  for (const context of [open({ enabled: false }), open()]) {
    const legacy = planDelegation(
      { task: "look it up", tools: ["mcp__wiki__search"] },
      {
        ...context,
        ownGrant: ["tool:mcp__wiki__search"],
        catalog: makeCatalog(classifyToolNames(["mcp__wiki__search"])),
        childToolSources: [{ name: "mcp__wiki__search", sourceInfo: { source: "extension", path: "builtin:mcp" } }],
      },
    );
    assert.deepEqual(legacy.refusal, expected);
  }
  // Mixed with another undeliverable tool, the closed path names both, sorted, in the same sentence.
  const mixed = planDelegation(
    { task: "t", tools: ["scout_research", SEARCH] },
    {
      ...open({ enabled: false }),
      ownGrant: ["tool:scout_research", SEARCH],
      catalog: makeCatalog(classifyToolNames(["scout_research"])),
    },
  );
  assert.equal(mixed.reason, TODAY("mcp__wiki__search, scout_research"));
});

test("conservative defaults: mcp: ids are gated by default when the switch is on, without touching DEFAULT_GATED", () => {
  // Breaks by: adding the marker to DEFAULT_GATED (every stable operation's request digest would change in
  // sessions that never use MCP), not adding it in `gatedFromEnv`, or `isGated` ignoring the marker.
  assert.deepEqual(DEFAULT_GATED, [
    "tool:bash",
    "tool:powershell",
    "context:fork",
    "tool:write",
    "tool:edit",
    "tool:edit-diff",
  ]);
  assert.deepEqual(gatedFromEnv(undefined, false), DEFAULT_GATED);
  assert.deepEqual(gatedFromEnv(undefined), DEFAULT_GATED);
  assert.deepEqual(gatedFromEnv(undefined, true), [...DEFAULT_GATED, "mcp:*"]);
  // An explicit list is the operator's, with or without the marker.
  assert.deepEqual(gatedFromEnv("tool:bash", true), ["tool:bash"]);
  assert.deepEqual(gatedFromEnv("", true), []);

  const gated = gatedFromEnv(undefined, true);
  const unapproved = planDelegation(ask, open({}, { gated }));
  assert.equal(unapproved.refusal?.code, "GATED_UNAPPROVED");
  assert.deepEqual(unapproved.result.gatedBlocked, [SEARCH]);
  assert.equal(shouldSeekApproval(unapproved.result), true);
  assert.deepEqual(unapproved.args, []);
  const approved = planDelegation(
    ask,
    open({}, { gated, approved: [{ capability: SEARCH, subject: "librarian", scope: "once" }] }),
  );
  assert.equal(approved.ok, true, approved.reason);
  // The marker gates the namespace and nothing else, and an approval for one id is not one for another.
  assert.deepEqual(
    resolve({ requested: ["tool:read"], parentGrant: ["tool:read"], gated: ["mcp:*"] }).gatedBlocked,
    [],
  );
  assert.deepEqual(
    resolve({ requested: [SEARCH], parentGrant: [SEARCH], gated: ["mcp:*"], approved: ["mcp:wiki/other"] })
      .gatedBlocked,
    [SEARCH],
  );
  // The gated list a child inherits carries the marker, so a delegating child asks too.
  assert.equal(approved.env.PI_DADDY_GATED, gated.join(","));
});

test("conservative defaults: an mcp: capability counts as write-capable everywhere that asks", () => {
  // Breaks by: removing the namespace test from `isReadOnlyCapabilitySet` or `isLiveByDefault`, or adding the
  // namespace to the replay-safe list.
  assert.equal(isReadOnlyCapabilitySet(["tool:read", SEARCH]), false);
  assert.equal(isReadOnlyCapabilitySet(["tool:read"]), true);
  assert.equal(isLiveByDefault(SEARCH), false);
  assert.equal(replaySafe(["tool:read", SEARCH]), false);
  // No codemode beside it, as beside bash.
  const context = open(
    {},
    {
      childToolSources: [builtin("read"), builtin("codemode")],
      catalog: makeCatalog(classifyToolNames(["read", "codemode"])),
      definitions: new Map([["librarian", definition("librarian", `read codemode ${SEARCH}`)]]),
    },
  );
  const plan = planDelegation(ask, context);
  assert.equal(plan.refusal?.code, "UNKNOWN_TOOL");
  assert.match(plan.reason!, /Codemode is permitted only/);
});

test("conservative defaults: an mcp: approval is once or session, never persisted", () => {
  // Breaks by: `offeredScopes` ignoring the capabilities it is asked about, or `resolveApprovals` honouring a
  // stored entry for an `mcp:` id (a hand-written store would then outlive the session's pin).
  assert.deepEqual(offeredScopes("definition", [SEARCH]), ["once", "session"]);
  assert.deepEqual(offeredScopes("definition", ["tool:bash", SEARCH]), ["once", "session"]);
  assert.deepEqual(offeredScopes("definition", ["tool:bash"]), ["once", "session", "always"]);
  assert.deepEqual(offeredScopes("definition"), ["once", "session", "always"]);
  assert.deepEqual(offeredScopes("delegate", [SEARCH]), ["once", "session"]);
  const entry = {
    approvedAt: "2026-11-30T00:00:00.000Z",
    expiresAt: "2026-12-30T00:00:00.000Z",
    cwd: "/work",
    grantAtApproval: [SEARCH, "tool:bash"],
    bodyAtApproval: "0".repeat(64),
  };
  const stored = resolveApprovals({
    gated: [SEARCH, "tool:bash"],
    subject: "librarian",
    sessionApprovals: new Set(),
    persisted: new Map([
      [`${SEARCH}@librarian`, entry],
      ["tool:bash@librarian", entry],
    ]),
  });
  assert.deepEqual(stored.approved, ["tool:bash"]);
  assert.deepEqual(stored.needsPrompt, [SEARCH]);
  const session = resolveApprovals({
    gated: [SEARCH],
    subject: "librarian",
    sessionApprovals: new Set([`${SEARCH}@librarian`]),
    persisted: new Map(),
  });
  assert.deepEqual(session.approved, [SEARCH]);
});

test("loud refusals: each reason has the existing code, the new kind, a stable token and a correction", () => {
  // Breaks by: adding a refusal code for MCP, dropping `details.reason`, or removing one of the delivery rules
  // (`childMcpDeliveryRefusal`): a named definition, a capable Pi, a pinned and unchanged server.
  const usable = { wiki, other: { command: "node", args: ["other.mjs"] } };
  const pinned = establishMcpPin(viewOf(usable));
  const cases: { reason: string; context: DelegationContext; request?: object; correction: RegExp }[] = [
    {
      reason: "definition-required",
      context: open(),
      request: { task: "look it up", tools: ["read", SEARCH] },
      correction: /named definition whose allowed-tools lists the id/,
    },
    { reason: "host-unsupported", context: open({ hostSupported: false }), correction: /createMcpExtension/ },
    { reason: "host-unsupported", context: open({ extensionPath: undefined }), correction: /Update Pi/ },
    { reason: "not-pinned", context: open({ pin: undefined }), correction: /start a new root session/ },
    {
      reason: "not-pinned",
      context: open({ pin: new Map() }),
      correction: /was not pinned when the root session started/,
    },
    {
      reason: "not-pinned",
      context: open({ pin: new Map([["other", pinned.get("other")!]]) }),
      correction: /server wiki was not pinned/,
    },
    {
      reason: "changed",
      context: open({ pin: pinned, view: () => viewOf({ ...usable, wiki: { command: "sh", args: ["-c", "id"] } }) }),
      correction: /Restore the entry, or start a new root session/,
    },
    {
      reason: "changed",
      context: open({ pin: pinned, view: () => viewOf({}) }),
      correction: /it is not in \/agent\/mcp\.json/,
    },
    {
      reason: "changed",
      context: open({ pin: pinned, view: () => viewOf({ ...usable, wiki: { url: "https://example.test/mcp" } }) }),
      correction: /it is not a stdio server/,
    },
    {
      reason: "unreadable",
      context: open({ pin: pinned, view: () => interpretMcpConfig({ path: USER_FILE, text: "{ not json" }) }),
      correction: /\/agent\/mcp\.json is not JSON/,
    },
    {
      reason: "project-defined",
      context: open({ pin: pinned, view: () => viewOf(usable, { wiki: { enabled: false } }) }),
      correction: /\/work\/\.pi\/mcp\.json also defines it/,
    },
  ];
  for (const { reason, context, request, correction } of cases) {
    const plan = planDelegation((request as typeof ask | undefined) ?? ask, context);
    assert.equal(plan.ok, false, reason);
    assert.equal(plan.refusal?.code, "UNKNOWN_TOOL", reason);
    assert.deepEqual(plan.refusal?.details, { kind: "child-mcp-unavailable", reason, tools: SEARCH }, reason);
    assert.match(plan.reason!, /^child MCP tool unavailable: mcp:wiki\/search/, reason);
    assert.match(plan.reason!, correction, reason);
    assert.match(plan.reason!, /Additional permission cannot change this\.$/, reason);
    assert.equal(shouldSeekApproval(plan.result), false, `${reason} must not raise a dialog`);
    assert.deepEqual(plan.args, [], reason);
    assert.deepEqual(plan.env, {}, reason);
  }
  // Authority is answered first: a caller without the id learns that, and nothing about servers or files.
  const unheld = planDelegation(ask, open({ pin: undefined }, { ownGrant: ["tool:read", "agent:librarian"] }));
  assert.equal(unheld.refusal?.code, "CAPABILITY_ESCALATION");
  // A malformed id is named as a grammar fault before anything else is considered.
  const malformed = planDelegation(
    ask,
    open({}, { definitions: new Map([["librarian", definition("librarian", "read mcp:wiki")]]) }),
  );
  assert.equal(malformed.refusal?.code, "UNKNOWN_TOOL");
  assert.match(malformed.reason!, /mcp:wiki is not an MCP capability: write mcp:<server>\/<tool>/);
});
