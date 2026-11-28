/** Actual Pi CLI + packaged owner + persisted final, entirely model-free. */
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCapturedExecution } from "../../src/executors/captured-execution.ts";
import { FINAL, MODEL, PROVIDER } from "./scripted-provider.ts";
for (const scenario of ["success", "nested", "retry", "error", "stop-then-error", "sibling-mutations"])
  test(`actual owned CLI current final: ${scenario}`, async () => {
    const root = await mkdtemp(join(tmpdir(), "pi-captured-final-"));
    try {
      const agent = join(root, "agent");
      await mkdir(agent);
      await writeFile(
        join(agent, "settings.json"),
        JSON.stringify({
          defaultProjectTrust: "always",
          enableAnalytics: false,
          enableInstallTelemetry: false,
          retry: { enabled: scenario === "retry", maxRetries: 1, baseDelayMs: 1, maxDelayMs: 10 },
          compaction: { enabled: false },
          cacheWarming: "off",
        }),
      );
      const path = join(root, "session.jsonl");
      const siblings = scenario === "sibling-mutations";
      const output = await runCapturedExecution({
        executionId: "exec-final-" + scenario,
        sessionPath: path,
        cwd: root,
        command: process.execPath,
        args: [
          fileURLToPath(new URL("./cli.js", import.meta.resolve("@earendil-works/pi-coding-agent"))),
          "--session",
          path,
          "--no-extensions",
          "-e",
          fileURLToPath(new URL("./cli-extension.ts", import.meta.url)),
          "--no-mcp",
          "--no-skills",
          "--no-prompt-templates",
          ...(siblings
            ? [
                "--tools",
                "bash,read",
                "-e",
                fileURLToPath(new URL("../../extensions/activity-timeline.ts", import.meta.url)),
              ]
            : ["--no-tools"]),
          "--provider",
          PROVIDER,
          "--model",
          MODEL,
          "--thinking",
          "high",
          "local final fixture",
        ],
        env: {
          PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
          HOME: root,
          PI_CODING_AGENT_DIR: agent,
          PI_OFFLINE: "1",
          P01_SCENARIO: scenario,
          ...(siblings ? { PI_DADDY_DEPTH: "1" } : {}),
          NO_COLOR: "1",
          TERM: "dumb",
        },
        timeoutMs: 10000,
        killGraceMs: 100,
      });
      assert.equal(output.code, 0, JSON.stringify(output));
      assert.equal(output.cleanup.state, "settled");
      if (["success", "nested", "retry", "sibling-mutations"].includes(scenario)) {
        assert.equal(output.final.state, "complete", JSON.stringify(output));
        assert.equal(output.text, FINAL);
        if (siblings) {
          assert.equal(await readFile(join(root, "markers"), "utf8"), "first\nsecond\n");
          const messages = (await readFile(path, "utf8"))
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line).message)
            .filter(Boolean);
          assert.deepEqual(
            messages
              .filter((message) => message.role === "toolResult")
              .map((message) => [message.toolCallId, message.isError]),
            [
              ["bash-first", false],
              ["read", false],
              ["bash-second", true],
              ["bash-reissued", false],
            ],
          );
        }
        assert.equal("providerError" in output.final, false);
      } else {
        assert.equal(output.final.state, "unavailable");
        assert.notEqual(output.text, FINAL);
        // Pi's JSON mode exits 0 after a failed model request; this flag is the only record of it (2026-11-17).
        assert.equal("providerError" in output.final && output.final.providerError, true);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
