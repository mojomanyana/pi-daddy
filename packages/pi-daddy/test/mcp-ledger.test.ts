/**
 * MCP tools for governed children: the record (decision of 2026-11-30).
 *
 * The published ledger contract's capability pattern gained `mcp:` as its LAST namespace. Records that were valid
 * stay valid, a decision carrying an `mcp:` id validates, and the writer puts such an id in a ledger only when the
 * operator's switch is exactly `1`.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appendRecord, buildRecord, mcpIdsInLedgerEvent } from "../src/governance/ledger.ts";
import { validateLedgerV3Event } from "../src/governance/ledger-v3-validation.ts";
import { CAPABILITY_NAMESPACE_PREFIXES } from "../src/kernel/capabilities.ts";
import { childMcpUnavailable } from "../src/kernel/mcp-delivery.ts";
import { REFUSAL_CODES } from "../src/kernel/refusals.ts";
import { resolve } from "../src/kernel/resolve.ts";

const contract = join(import.meta.dirname, "..", "contracts", "ledger-record", "v1");
const SEARCH = "mcp:wiki/search";

function decision(overrides: { requested?: string[]; parentGrant?: string[]; refused?: boolean } = {}) {
  const requested = overrides.requested ?? ["tool:read", SEARCH];
  const parentGrant = overrides.parentGrant ?? ["tool:read", SEARCH, "agent:librarian"];
  const result = resolve({ requested, parentGrant, gated: ["mcp:*"], approved: [SEARCH] });
  return buildRecord({
    episodeId: "episode:00000000-0000-4000-8000-000000000001",
    executionId: "exec:00000000-0000-4000-8000-000000000002",
    parentExecutionId: null,
    parentId: "d0",
    childId: "d0.1",
    depth: 1,
    agentType: "librarian",
    executor: "process",
    requested,
    parentGrant,
    result,
    blocked: overrides.refused === true,
    ...(overrides.refused
      ? { reason: "refused", refusal: childMcpUnavailable([SEARCH], "changed", "the entry changed") }
      : requested.includes(SEARCH)
        ? {
            approved: [SEARCH],
            approvalSources: { [SEARCH]: "prompt" as const },
            approvalScopes: { [SEARCH]: "once" as const },
          }
        : {}),
    taskDigest: "0".repeat(64),
    now: new Date("2026-11-30T12:00:00.000Z"),
  });
}

test("record: the published pattern ends with mcp: and keeps every earlier namespace where it was", () => {
  // Breaks by: inserting `mcp:` anywhere but last in CAPABILITY_NAMESPACE_PREFIXES (the skill-harness reader
  // carries the same alternation in this order), or regenerating the contract without it.
  assert.deepEqual(
    [...CAPABILITY_NAMESPACE_PREFIXES],
    ["tool:", "ext:", "skill:", "agent:", "workspace:", "context:", "mcp:"],
  );
  const schema = JSON.parse(readFileSync(join(contract, "governance-event.schema.json"), "utf8"));
  assert.equal(
    schema.$defs.ledgerCapabilityIdentifier.pattern,
    "^(?:tool:|ext:|skill:|agent:|workspace:|context:|mcp:)[A-Za-z0-9@*][A-Za-z0-9@*._/-]{0,255}$",
  );
  const pattern = new RegExp(schema.$defs.ledgerCapabilityIdentifier.pattern);
  for (const id of [SEARCH, "mcp:My-Docs/Get.Page", "tool:read", "ext:pkg/tool", "context:fork", "workspace:feature/x"])
    assert.ok(pattern.test(id), id);
  for (const id of ["mcp:", "mcp:wiki search", "mcpx:wiki/search", "MCP:wiki/search"]) assert.ok(!pattern.test(id), id);
});

test("record: every published fixture is still a valid record, and no refusal code was added", () => {
  // Breaks by: narrowing the pattern or a field while widening the namespace, or adding a refusal code for MCP
  // (the owner's decision is the existing code with details).
  const fixtures = readdirSync(join(contract, "fixtures")).filter((name) => name.endsWith(".json"));
  assert.ok(fixtures.length >= 5);
  for (const name of fixtures) {
    const event = JSON.parse(readFileSync(join(contract, "fixtures", name), "utf8"));
    assert.equal(validateLedgerV3Event(event), null, name);
  }
  assert.ok(!REFUSAL_CODES.some((code) => /MCP/.test(code)));
  assert.ok((REFUSAL_CODES as readonly string[]).includes("UNKNOWN_TOOL"));
});

test("record: a decision carrying mcp: ids validates, granted or refused", () => {
  // Breaks by: the runtime validator keeping its own namespace list without `mcp:`, or a refusal whose details
  // the validator rejects.
  // As a reader meets a record: through JSON, where a field that was never set is absent.
  const wire = (record: object) => JSON.parse(JSON.stringify(record));
  const granted = decision();
  assert.deepEqual(granted.effective, [SEARCH, "tool:read"]);
  assert.equal(validateLedgerV3Event(wire(granted)), null);
  const refused = wire(decision({ refused: true }));
  assert.equal(validateLedgerV3Event(refused), null);
  assert.deepEqual((refused as { refusal?: { details?: unknown } }).refusal?.details, {
    kind: "child-mcp-unavailable",
    reason: "changed",
    tools: SEARCH,
  });
  assert.deepEqual(mcpIdsInLedgerEvent(granted), [SEARCH]);
  assert.deepEqual(mcpIdsInLedgerEvent(decision({ requested: ["tool:read"], parentGrant: ["tool:read"] })), []);
});

test("record: an mcp: id reaches a ledger only when PI_DADDY_CHILD_MCP is exactly 1", async () => {
  // Breaks by: removing `assertMcpIdsMayBeRecorded` from `appendLedgerEvent`, or reading anything but the
  // literal 1 as on. A model can spell an `mcp:` id in a `tools:` request in any session; without this guard a
  // default ledger would hold it as requested and denied, and a reader pinned to the earlier contract would
  // reject the file.
  const dir = mkdtempSync(join(tmpdir(), "pi-daddy-mcp-ledger-"));
  try {
    const path = join(dir, "grants.jsonl");
    const denied = decision({ requested: [SEARCH], parentGrant: ["tool:*"] });
    assert.deepEqual(denied.denied, [SEARCH]);
    for (const env of [{}, { PI_DADDY_CHILD_MCP: "0" }, { PI_DADDY_CHILD_MCP: "true" }]) {
      for (const record of [denied, decision(), decision({ requested: ["tool:read"] })])
        await assert.rejects(
          appendRecord({ path, strict: true }, record, env),
          /PI_DADDY_CHILD_MCP is not 1, so mcp:wiki\/search is not written to the ledger/,
        );
      assert.equal(existsSync(path), false, "a refused append leaves no file behind");
    }
    // Records without the namespace are written as they always were, switch or no switch.
    await appendRecord({ path, strict: true }, decision({ requested: ["tool:read"], parentGrant: ["tool:read"] }), {});
    assert.equal(readFileSync(path, "utf8").trim().split("\n").length, 1);
    assert.ok(!readFileSync(path, "utf8").includes("mcp:"));
    await appendRecord({ path, strict: true }, decision(), { PI_DADDY_CHILD_MCP: "1" });
    const lines = readFileSync(path, "utf8").trim().split("\n");
    assert.equal(lines.length, 2);
    assert.deepEqual(JSON.parse(lines[1]!).body.effective, [SEARCH, "tool:read"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
