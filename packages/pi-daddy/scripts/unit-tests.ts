import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
 * The environment of the tests. Without the developer's sign-in and keys: a test that starts the installed Pi by
 * mistake cannot make a paid request then.
 */
export function unitTestEnv(from: NodeJS.ProcessEnv, agentDir: string): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(from).filter(([key]) => !KEYS.test(key)));
  delete env.NODE_TEST_CONTEXT;
  // Features come from the environment alone in tests, so the developer's own saved settings (the dashboard's
  // Quality features) cannot turn one on underneath a suite. A test that wants one names it itself.
  env.PI_DADDY_FEATURES ??= "";
  env.PI_CODING_AGENT_DIR = agentDir;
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
  const agentDir = mkdtempSync(join(tmpdir(), "pi-daddy-unit-agent-"));
  const env = unitTestEnv(process.env, agentDir);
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
  rmSync(agentDir, { recursive: true, force: true, maxRetries: 5 });
  return failed ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = runUnitTests();
