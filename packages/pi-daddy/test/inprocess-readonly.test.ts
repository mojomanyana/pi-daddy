/** Unit tests for Tier-1 fast in-process read-only subagent runner. */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { registerTournamentTools } from "../extensions/tournament.ts";
import { resolveTierModel, runInProcessReadOnly } from "../src/executors/inprocess-readonly.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

test("resolveTierModel routes review/architect to STRONG and investigate to FAST when configured", async () => {
  const profile = { PI_CODING_AGENT_DIR: await tempDir("inproc-tier-profile-") };
  const registry = {
    find: (provider: string, id: string) => ({ provider, id }),
  };
  const fallback = { provider: "google", id: "gemini-3.8-flash" };
  const env = {
    ...profile,
    PI_ECO_MODEL_STRONG: "fireworks/qwen3.8-max",
    PI_ECO_MODEL_FAST: "fireworks/glm-5.3-flash",
  };
  assert.equal(resolveTierModel(registry, "review", fallback, undefined, env).label, "fireworks/qwen3.8-max");
  assert.equal(resolveTierModel(registry, "architect", fallback, undefined, env).label, "fireworks/qwen3.8-max");
  assert.equal(resolveTierModel(registry, "investigate", fallback, undefined, env).label, "fireworks/glm-5.3-flash");
  assert.equal(resolveTierModel(registry, "review", fallback, undefined, profile).label, "google/gemini-3.8-flash");
});

test("runInProcessReadOnly reads bounded workspace files, blocks traversal/binaries, and streams result", async () => {
  const cwd = await tempDir("inproc-ro-");
  await writeFile(join(cwd, "app.mjs"), "export const x = 42;\n");
  await writeFile(join(cwd, "bin.dat"), Buffer.from([0, 1, 2, 0, 3]));
  let capturedPrompt = "";
  const res = await runInProcessReadOnly({
    role: "review",
    question: "Check app.mjs",
    cwd,
    files: ["app.mjs", "bin.dat", "../outside.txt"],
    defaultModel: { provider: "google", id: "gemini-3.8-flash" },
    registry: {
      streamSimple: (_model, context) => {
        capturedPrompt = context.messages[0].content[0].text;
        return {
          result: async () => ({ content: [{ type: "text", text: "VERDICT: PASS" }] }),
        };
      },
    },
  });

  assert.equal(res.text, "VERDICT: PASS");
  assert.deepEqual(res.filesRead, ["app.mjs"]);
  assert.deepEqual(res.skippedFiles, ["bin.dat (not text)", "../outside.txt (outside the workspace)"]);
  assert.match(capturedPrompt, /export const x = 42;/);
  // A reviewer that was not told would pass what it never saw.
  assert.match(
    capturedPrompt,
    /=== FILES YOU DO NOT SEE \(say so in your answer\) ===\nbin\.dat \(not text\)\n\.\.\/outside\.txt \(outside the workspace\)$/,
  );
});

// Breaks if: the question is cut at 6,000 characters again or the extra context at 16,000, or the tool keeps the files
// it left out for itself. The model then takes a review of half the files for a review of all.
test("quick_review passes a long question on whole, and its answer names the files it did not see", async () => {
  const cwd = await tempDir("inproc-long-");
  await writeFile(join(cwd, "app.mjs"), "export const x = 42;\n");
  await writeFile(join(cwd, "huge.txt"), "a".repeat(400 * 1024 + 1));
  const long = (name: string) => `${name} starts ${"and goes on ".repeat(8000)}${name} ends`;
  const tools = new Map<string, any>();
  registerTournamentTools(
    {
      registerTool: (tool: any) => tools.set(tool.name, tool),
      appendEntry: () => {},
      events: {
        emit: (name: string, ask: { reply(text: string): void }) => {
          if (name === "principal:verification-context:v1") ask.reply(long("Open checks"));
        },
      },
    } as never,
    { ownerBound: true, mayDelegate: true, ownGrant: ["tool:*"] } as never,
  );
  let prompt = "";
  const answer = { content: [{ type: "text", text: "VERDICT: PASS" }] };
  const result = await tools
    .get("quick_review")
    .execute(
      "call",
      { role: "review", question: long("Question"), extraContext: long("Context"), files: ["app.mjs", "huge.txt"] },
      undefined,
      undefined,
      {
        cwd,
        model: { provider: "fixture", id: "active" },
        modelRegistry: {
          streamSimple: (_model: unknown, context: any) => {
            prompt = context.messages[0].content[0].text;
            return { result: async () => answer };
          },
        },
      },
    );
  for (const name of ["Question", "Context", "Open checks"]) assert.ok(prompt.includes(long(name)), name);
  assert.equal(
    result.content[0].text,
    "VERDICT: PASS\n\nNot looked at: huge.txt (409601 bytes; one request holds 409600 bytes, and 409579 were left). " +
      "Look at them yourself or give them to a sub-agent.",
  );
});

// Breaks if: every model gets the files that only a large one can hold. A model of 64,000 tokens then refuses the whole
// request, and until 2026-12-30 the answer was "(no output returned)" with no reason. Or if an answer that broke off
// is handed on as a whole one.
test("a small model gets fewer files, and a model that refuses or stops early says so", async () => {
  const cwd = await tempDir("inproc-small-");
  for (const name of ["a.txt", "b.txt", "c.txt"]) await writeFile(join(cwd, name), "a".repeat(50_000));
  const ask = (answer: object, contextWindow?: number) =>
    runInProcessReadOnly({
      role: "review",
      question: "Check the files",
      cwd,
      files: ["a.txt", "b.txt", "c.txt"],
      defaultModel: { provider: "local", id: "small", contextWindow },
      registry: { streamSimple: () => ({ result: async () => answer }) },
    });
  const said = (text: string) => [{ type: "text", text }];
  const small = await ask({ content: said("VERDICT: PASS"), stopReason: "stop" }, 64_000);
  assert.equal(small.text, "VERDICT: PASS");
  assert.deepEqual(small.filesRead, ["a.txt", "b.txt"]);
  assert.deepEqual(small.skippedFiles, ["c.txt (50000 bytes; one request holds 128000 bytes, and 28000 were left)"]);
  assert.equal((await ask({ content: said("VERDICT: PASS") }, 1_000_000)).filesRead.length, 3);
  const tooLong = "prompt is too long: 210000 tokens > 200000 maximum";
  await assert.rejects(ask({ content: [], stopReason: "error", errorMessage: tooLong }), {
    message: `local/small gave no answer: ${tooLong}. If the request was too long for this model, name fewer files.`,
  });
  const partial = await ask({ content: said("[BLOCKER] a.txt:1"), stopReason: "length" });
  assert.equal(
    partial.text,
    "[BLOCKER] a.txt:1\n[The answer stops here: it reached the greatest length of this model.]",
  );
  const broken = await ask({ content: said("[BLOCKER] a.txt:1"), stopReason: "error", errorMessage: "overloaded" });
  assert.equal(broken.text, "[BLOCKER] a.txt:1\n[The answer stops here: overloaded]");
});
