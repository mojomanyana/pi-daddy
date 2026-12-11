/**
 * Which delegation tools the owning parent is offered (extensions/delegation-activation.ts; AGENTS.md decisions of
 * 2026-12-05 and 2026-12-11). `delegate_describe` and `delegate_tournament` are offered only when asked for; the
 * tournament by the `tournament` feature in the dashboard's settings, or by name. `delegate_chain` is gone.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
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
