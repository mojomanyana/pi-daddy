/** Real Pi hooks and scripted inference only: no HTTP, credentials or hosted model calls. */
import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { createBashToolDefinition } from "@earendil-works/pi-coding-agent";
import { createFixture } from "./fixture-harness.ts";
import grants from "../../extensions/grants.ts";
import { createGrantsSession, type GrantsSession } from "../../extensions/session.ts";
import { GRANT_ENV_KEYS } from "../../src/kernel/propagation.ts";
import { closeSessionAutoMode } from "../../extensions/session-auto-mode.ts";
import { textStep, toolStep } from "./scripted-provider.ts";

// Breaks if a shell command that names no timeout can again run without limit in a real Pi session (decision
// 2026-12-07: four benchmark sessions sat for 900 seconds on a hung `npm test`), if Pi stops honouring an argument
// changed in its tool_call hook, if the worker is not told that the limit was the default, or if a command that
// names its own timeout is touched.
test("a command without a timeout is stopped at the default limit by real Pi, and the worker is told why", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE", "PI_DADDY_FEATURES"];
  const saved = new Map([...keys, "PI_DADDY_COMMAND_TIMEOUT"].map((key) => [key, process.env[key]]));
  const run = async (limit: string | undefined, args: Record<string, unknown>) => {
    for (const key of saved.keys()) delete process.env[key];
    process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
    process.env.PI_DADDY_FEATURES = "";
    process.env.PI_DADDY_GRANT = "tool:read,tool:bash";
    if (limit !== undefined) process.env.PI_DADDY_COMMAND_TIMEOUT = limit;
    let current: GrantsSession | undefined;
    const fixture = await createFixture({
      prepare: async (root) => {
        process.env.PI_CODING_AGENT_DIR = join(root, "agent");
      },
      extension: (root) => (pi) => {
        // The harness starts Pi without its built-in tools; this is Pi's own bash tool, registered by hand.
        pi.registerTool(createBashToolDefinition(root));
        current = createGrantsSession(undefined);
        grants(pi, current);
      },
      next: (_request, index) => (index === 0 ? toolStep("bash", args, "b1") : textStep("Done.")),
    });
    const started = Date.now();
    try {
      await fixture.session.prompt("Run it.");
      assert.deepEqual(fixture.errors, []);
      return { said: JSON.stringify(fixture.requests[1]?.context.messages ?? []), ms: Date.now() - started };
    } finally {
      if (current) await closeSessionAutoMode(current);
      await fixture.close();
    }
  };
  try {
    const hung = await run("1", { command: "sleep 20" });
    assert.match(hung.said, /timed out after 1 seconds/);
    assert.match(
      hung.said,
      /\[pi-daddy\] This command named no timeout, so it was stopped at the default limit of 1 seconds/,
    );
    assert.ok(hung.ms < 15_000, `stopped after ${hung.ms} ms, not after the command's 20 seconds`);

    const own = await run("30", { command: "sleep 20", timeout: 1 });
    assert.match(own.said, /timed out after 1 seconds/);
    assert.doesNotMatch(own.said, /\[pi-daddy\] This command named no timeout/);

    const quick = await run(undefined, { command: "echo finished-in-time" });
    assert.match(quick.said, /finished-in-time/);
    assert.doesNotMatch(quick.said, /timed out|\[pi-daddy\] This command/);

    const off = await run("off", { command: "sleep 2 && echo slept" });
    assert.match(off.said, /slept/);

    // A timeout that can only be milliseconds (decision 2026-12-10): real Pi stops the command after ten seconds,
    // not after ten thousand, and the worker is told how its number was read.
    const millis = await run(undefined, { command: "sleep 40", timeout: 10000 });
    assert.match(millis.said, /timed out after 10 seconds/);
    assert.match(millis.said, /\[pi-daddy\] This command named a timeout of 10000\. Pi counts a timeout in seconds/);
    assert.ok(millis.ms < 30_000, `stopped after ${millis.ms} ms, not after the command's 40 seconds`);
  } finally {
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});
