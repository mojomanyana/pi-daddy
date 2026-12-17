import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { createReadToolDefinition } from "@earendil-works/pi-coding-agent";
import { createFixture } from "./fixture-harness.ts";
import grants from "../../extensions/grants.ts";
import { createGrantsSession, type GrantsSession } from "../../extensions/session.ts";
import { GRANT_ENV_KEYS } from "../../src/kernel/propagation.ts";
import { closeSessionAutoMode } from "../../extensions/session-auto-mode.ts";
import { textStep, toolStep } from "./scripted-provider.ts";

test("real Pi keeps every physical read, shows one copy to the model, and picks up an external edit", async (t) => {
  const keys = [
    ...GRANT_ENV_KEYS,
    "PI_DADDY_CONTEXT",
    "PI_CODING_AGENT_DIR",
    "PI_DADDY_ACTIVITY_TIMELINE",
    "PI_DADDY_FEATURES",
  ];
  const saved = new Map(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  t.after(() => {
    for (const [k, v] of saved)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
  const original = "ORIGINAL_MARKER " + "word ".repeat(300);
  let current: GrantsSession | undefined,
    file = "";
  const f = await createFixture({
    prepare: async (root) => {
      process.env.PI_CODING_AGENT_DIR = join(root, "agent");
      file = join(root, "notes.txt");
      writeFileSync(file, original);
    },
    extension: (root) => (pi) => {
      pi.registerTool(createReadToolDefinition(root));
      current = createGrantsSession(undefined);
      grants(pi, current);
    },
    next: (_request, i) => {
      if (i === 2) writeFileSync(file, "EXTERNALLY_CHANGED");
      return i < 3 ? toolStep("read", { path: "notes.txt" }, "read-" + i) : textStep("Done.");
    },
  });
  try {
    await f.session.prompt("Inspect the notes.");
    assert.deepEqual(f.errors, []);
    for (const request of f.requests)
      assert.equal(JSON.stringify(request.context).split("Reuse visible file text").length - 1, 1);
    const sent = JSON.stringify(f.requests[3]?.context.messages);
    assert.equal(sent.split("ORIGINAL_MARKER").length - 1, 1);
    assert.match(sent, /verified unchanged/);
    assert.match(sent, /EXTERNALLY_CHANGED/);
    const entries = f.session.sessionManager.getEntries() as any[];
    assert.equal(
      entries.filter((e) => e.message?.role === "toolResult" && e.message.content[0]?.text === original).length,
      2,
    );
    const stats = entries.find((e) => e.customType === "pi-daddy-request-health")?.data.contextStats;
    assert.equal(stats?.reads, 3);
    assert.equal(stats?.repeatReads, 1);
    assert.ok(stats.omittedTokens > 300);
  } finally {
    if (current) await closeSessionAutoMode(current);
    await f.close();
  }
});
