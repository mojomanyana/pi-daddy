/**
 * No unit test may start the Pi that is installed on the computer: it signs in as the developer and its requests are
 * paid for. On 2026-12-31 several did that on Windows.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { unitTestEnv } from "../scripts/unit-tests.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

test("a test that makes a stand-in for `pi` makes one that is started on every computer", () => {
  // Breaks if: a test writes a file named just "pi" instead of calling a function of pi-fixture.ts, or joins PATH with
  // ":". Windows then finds no stand-in. Or if a test only takes the place of the running Pi (process.argv[1]): Daddy
  // then still starts a developer's own `pi` launcher. Each of them starts the installed Pi.
  const folder = import.meta.dirname;
  const wrong: string[] = [];
  for (const name of readdirSync(folder).filter((file) => /\.(?:ts|mjs)$/.test(file))) {
    if (join(folder, name) === import.meta.filename) continue;
    const text = readFileSync(join(folder, name), "utf8");
    const forWindows = text.includes('"pi.cmd"');
    if (/\bjoin\([^()]*,\s*["'`](?:bin\/)?pi["'`]\s*\)|\bbin\}?\/pi\b/.test(text) && !forWindows)
      wrong.push(`${name}: a stand-in named just "pi"`);
    if (/process\.argv\[1\]!? = /.test(text) && !forWindows) wrong.push(`${name}: a stand-in only for the running Pi`);
    if (/:\$\{process\.env\.PATH\b/.test(text)) wrong.push(`${name}: PATH joined with ":"`);
  }
  assert.deepEqual(wrong, []);
});

test("npm test hides the installed Pi, the developer's sign-in and the keys from the tests", async () => {
  // Breaks if: unit-tests.ts hands on one of them. A test without a stand-in could then make a paid request.
  const dir = await tempDir("pi-unit-env-");
  const installed = join(dir, "installed");
  mkdirSync(installed);
  writeFileSync(join(installed, "pi"), "#!/bin/sh\necho installed\n", { mode: 0o755 });
  writeFileSync(join(installed, "pi.cmd"), "@echo installed\r\n");
  const { PATH, SYSTEMROOT, COMSPEC } = process.env;
  const env = unitTestEnv(
    {
      ...(SYSTEMROOT ? { SYSTEMROOT, COMSPEC } : {}),
      Path: `${installed}${delimiter}${PATH}`,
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
    dir,
  );
  const { Path, SYSTEMROOT: root, COMSPEC: shell, ...rest } = env;
  assert.deepEqual(rest, { PI_CODING_AGENT_DIR: join(dir, "agent"), PI_DADDY_FEATURES: "" });
  const started = spawnSync("pi", ["--version"], { env: { ...env, PATH: Path }, shell: true, encoding: "utf8" });
  assert.equal(started.stdout.trim(), "");
  assert.match(started.stderr, /A unit test must not start the installed Pi/);
});
