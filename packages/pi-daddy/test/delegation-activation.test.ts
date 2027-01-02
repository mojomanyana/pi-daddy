/**
 * Which delegation tools the owning parent is offered (extensions/delegation-activation.ts; AGENTS.md decisions of
 * 2026-12-05 and 2026-12-11). `delegate_describe` and `delegate_tournament` are offered only when asked for; the
 * tournament by the `tournament` feature in the dashboard's settings, or by name. `delegate_chain` is gone.
 * Where Pi's tool_search is on, the model loads `delegate`, `delegate_all` and `quick_review` with it.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { offerDelegateForReview, reconcileActiveDelegationTools } from "../extensions/delegation-activation.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { ENV_GRANT } from "../src/kernel/propagation.ts";
import { harness, restoreEnv } from "./delegation-harness.ts";
import { cleanupTempDirs } from "./tmp.ts";

after(cleanupTempDirs);
afterEach(restoreEnv);

const offered = async (env: Record<string, string>) => {
  const { activeTools, tools } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate", ...env });
  assert.equal(tools.has("delegate_chain"), false, "delegate_chain is no longer registered");
  return [...activeTools].filter((name) => name.startsWith("delegate")).sort();
};

// Breaks if delegate_tournament is offered by default again, if the `tournament` feature or PI_DADDY_OFFER_TOOLS
// stops offering it, or if delegate_describe stops being offered only on request.
test("the tournament tool is offered by its feature or by name, and is off by default", async () => {
  assert.deepEqual(await offered({ PI_DADDY_FEATURES: "" }), ["delegate", "delegate_all"]);
  assert.deepEqual(await offered({ PI_DADDY_FEATURES: "tournament" }), [
    "delegate",
    "delegate_all",
    "delegate_tournament",
  ]);
  assert.deepEqual(await offered({ PI_DADDY_FEATURES: "", PI_DADDY_OFFER_TOOLS: "delegate_tournament" }), [
    "delegate",
    "delegate_all",
    "delegate_tournament",
  ]);
  assert.deepEqual(await offered({ PI_DADDY_FEATURES: "", PI_DADDY_OFFER_TOOLS: "delegate_describe" }), [
    "delegate",
    "delegate_all",
    "delegate_describe",
  ]);
});

// Breaks if a model that searches for a sub-agent or a reviewer no longer finds `delegate`: tool_search matches words of
// the name and the description.
test("tool_search can find `delegate` by the words a model uses for it", async () => {
  const { tools } = await harness({ [ENV_GRANT]: "tool:read,tool:delegate", PI_DADDY_FEATURES: "" });
  const { description } = tools.get("delegate") as unknown as { description: string };
  for (const words of ["sub-agent", "subagent", "reviewer", "code review"])
    assert.ok(description.includes(words), `${words}: ${description}`);
  for (const name of ["delegate", "delegate_all", "quick_review"])
    assert.equal((tools.get(name) as unknown as { exposure?: string }).exposure, "deferred", name);
});

const DELEGATION = ["delegate", "delegate_all", "quick_review"];
/** Pi's tool list with these tools active and every delegation tool registered. */
function surface(...active: string[]) {
  let names = active;
  const pi = {
    getActiveTools: () => [...names],
    setActiveTools: (next: string[]) => (names = next),
    getAllTools: () => ["read", "tool_search", ...DELEGATION].map((name) => ({ name })),
  } as unknown as ExtensionAPI;
  return { pi, delegation: () => names.filter((name) => DELEGATION.includes(name)) };
}
const root = { mayDelegate: true, depth: 0 } as GrantsSession;

// Breaks if the three tools cost every request their text again where tool_search is on, if one that a search loaded is
// taken away by the next reconcile, if one the operator named has to be searched for, or if anything changes without
// tool_search, in a sub-agent or for a session that may not delegate.
test("with tool_search on, the owning parent's delegation tools are loaded when they are needed", async () => {
  // The harness saves these variables and `restoreEnv` puts them back after this test.
  await harness({ [ENV_GRANT]: "tool:read,tool:delegate", PI_DADDY_FEATURES: "" });
  const offers = (session: GrantsSession, ...active: string[]) => {
    const host = surface(...active);
    reconcileActiveDelegationTools(host.pi, session);
    return host.delegation();
  };
  assert.deepEqual(offers(root, "read"), DELEGATION, "no tool_search: offered as before");
  assert.deepEqual(offers(root, "read", "tool_search"), []);
  assert.deepEqual(offers(root, "read", "tool_search", "delegate"), ["delegate"], "what a search loaded stays");
  assert.deepEqual(offers({ ...root, mayDelegate: false } as GrantsSession, "tool_search", "delegate"), []);
  const child = { mayDelegate: true, depth: 1, ownExecutionId: "exec:child" } as GrantsSession;
  assert.ok(offers(child, "read", "tool_search").includes("delegate"), "a sub-agent that was given it has it");
  process.env.PI_DADDY_OFFER_TOOLS = "delegate";
  assert.deepEqual(offers(root, "read", "tool_search"), ["delegate"], "named by the operator: offered at once");
});

test("the request that may owe a review gets `delegate`, and only where it may be called", () => {
  const offers = (session: GrantsSession, ...active: string[]) => {
    const host = surface(...active);
    offerDelegateForReview(host.pi, session);
    return host.delegation();
  };
  assert.deepEqual(offers(root, "read", "tool_search"), ["delegate"]);
  assert.deepEqual(offers(root, "read"), [], "without tool_search the active list is the operator's choice");
  assert.deepEqual(offers({ ...root, mayDelegate: false } as GrantsSession, "tool_search"), []);
  assert.deepEqual(offers({ ...root, ownExecutionId: "exec:child" } as GrantsSession, "tool_search"), []);
  assert.deepEqual(offers({ ...root, depth: 1 } as GrantsSession, "tool_search"), []);
});
