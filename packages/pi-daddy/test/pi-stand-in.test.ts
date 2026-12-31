/**
 * No unit test may start the Pi that is installed on the computer: it signs in as the developer and its requests are
 * paid for. On 2026-12-31 execute-child-lifecycle.test.ts did that on Windows.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { unitTestEnv } from "../scripts/unit-tests.ts";

test("a test that makes a stand-in for `pi` makes one that Windows starts too", () => {
  // Breaks if: a test writes a file named just "pi" instead of calling installPiScript or installPiFixture, or joins
  // PATH with ":". Windows then finds no stand-in and starts the installed Pi.
  const folder = import.meta.dirname;
  const wrong: string[] = [];
  for (const name of readdirSync(folder).filter((file) => /\.(?:ts|mjs)$/.test(file))) {
    if (join(folder, name) === import.meta.filename) continue;
    const text = readFileSync(join(folder, name), "utf8");
    if (/\bjoin\([^()]*,\s*["'`](?:bin\/)?pi["'`]\s*\)|\bbin\}?\/pi\b/.test(text) && !text.includes('"pi.cmd"'))
      wrong.push(`${name}: a stand-in named just "pi"`);
    if (/:\$\{process\.env\.PATH\b/.test(text)) wrong.push(`${name}: PATH joined with ":"`);
  }
  assert.deepEqual(wrong, []);
});

test("the unit tests run without the developer's sign-in and keys", () => {
  // Breaks if: unit-tests.ts hands on the folder with the sign-in or a provider's key. A test that starts the installed
  // Pi all the same could then make a paid request.
  const env = unitTestEnv(
    {
      PATH: "/bin",
      PI_CODING_AGENT_DIR: "/home/me/.pi/agent",
      ANTHROPIC_API_KEY: "k",
      ANTHROPIC_OAUTH_TOKEN: "k",
      GEMINI_API_KEY: "k",
      OPENROUTER_API_KEY: "k",
      COPILOT_GITHUB_TOKEN: "k",
      HF_TOKEN: "k",
      AWS_PROFILE: "work",
      AWS_SECRET_ACCESS_KEY: "k",
      GOOGLE_APPLICATION_CREDENTIALS: "/home/me/key.json",
      NODE_TEST_CONTEXT: "child",
    },
    "/tmp/agent",
  );
  assert.deepEqual(env, { PATH: "/bin", PI_CODING_AGENT_DIR: "/tmp/agent", PI_DADDY_FEATURES: "" });
});
