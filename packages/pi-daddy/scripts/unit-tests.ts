import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
/** One batch: every unit test file, each case bounded by the same timeout. */
export function unitTestBatches(files: readonly string[]) {
  const all = [...files].sort();
  if (new Set(all).size !== all.length || all.some((f) => !/^test\/[a-zA-Z0-9-]+\.test\.ts$/.test(f)))
    throw Error("exact ordinary file inventory required");
  return [{ files: all, timeout: 45000 }].filter((b) => b.files.length);
}
const KEYS = /^(?:ANTHROPIC|OPENAI|AZURE|GEMINI|GOOGLE|AWS)_|(?:_API_KEY|_TOKEN|_CREDENTIALS)$/i;
/**
 * The environment of the tests, with what it needs in the empty folder `dir`. A test that has no stand-in for `pi`
 * finds one that only fails, not the installed Pi, and no sign-in and no key of the developer for a paid request.
 */
export function unitTestEnv(from: NodeJS.ProcessEnv, dir: string): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(from).filter(([key]) => !KEYS.test(key)));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const why = "A unit test must not start the installed Pi: place a stand-in with installPiScript.";
  writeFileSync(join(bin, "pi"), `#!/bin/sh\necho "${why}" >&2\nexit 1\n`, { mode: 0o755 });
  writeFileSync(join(bin, "pi.cmd"), `@echo ${why}>&2\r\n@exit /b 1\r\n`);
  // Windows calls it Path.
  const path = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
  env[path] = `${bin}${delimiter}${env[path] ?? ""}`;
  delete env.NODE_TEST_CONTEXT;
  // Features come from the environment alone in tests, so the developer's own saved settings (the dashboard's
  // Quality features) cannot turn one on underneath a suite. A test that wants one names it itself.
  env.PI_DADDY_FEATURES ??= "";
  env.PI_CODING_AGENT_DIR = join(dir, "agent");
  return env;
}
/** Every required file is run once, including after a failed earlier batch; no test-name filtering. */
export function runUnitTests(directory = process.cwd()) {
  const batches = unitTestBatches(
    readdirSync(resolve(directory, "test"))
      .filter((f) => f.endsWith(".test.ts"))
      .map((f) => "test/" + f),
  );
  const deadline = Date.now() + 285000;
  let failed = false;
  const own = mkdtempSync(join(tmpdir(), "pi-daddy-unit-tests-"));
  const env = unitTestEnv(process.env, own);
  for (const batch of batches) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      console.error("UNIT_BATCH_UNEXECUTED " + JSON.stringify(batch));
      failed = true;
      continue;
    }
    console.log("UNIT_BATCH " + JSON.stringify(batch));
    const result = spawnSync(
      process.execPath,
      ["--test", "--test-concurrency=2", `--test-timeout=${batch.timeout}`, ...batch.files],
      { cwd: directory, env, stdio: "inherit", timeout: remaining, killSignal: "SIGKILL" },
    );
    if (result.status !== 0) {
      failed = true;
      console.error(
        "UNIT_BATCH_FAILED " +
          JSON.stringify({
            files: batch.files,
            status: result.status,
            signal: result.signal,
            error: result.error ? String(result.error) : null,
          }),
      );
    }
  }
  rmSync(own, { recursive: true, force: true, maxRetries: 5 });
  return failed ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = runUnitTests();
