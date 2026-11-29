/**
 * Shared by every frozen task verifier. Part of the frozen acceptance set: changing this file changes the
 * tasks digest pinned in tasks.test.mjs.
 *
 * A verifier runs after a session, never during one, as `node tasks/<id>/verify.mjs <workspace>`. It prints one
 * JSON document, `{ "checks": [{ "name", "passed", "detail" }] }`, and exits 0 only when every named sub-check
 * passed (1 when one failed, 2 when it was called wrongly).
 *
 * Every sub-check runs in its own child process with the workspace as its working directory, a fixed minimal
 * environment (TZ=UTC unless the check asks for another) and a time limit. The child reports success over
 * Node's IPC channel, so a deliverable that prints to stdout, calls process.exit(0) or never returns cannot
 * pass a check it did not finish.
 */
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_TIMEOUT_MS = 10_000;
const DETAIL_LIMIT = 300;
const KEPT_ENVIRONMENT = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR"];

const firstLine = (text) =>
  String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) ?? "";
const clip = (text) => (text.length > DETAIL_LIMIT ? text.slice(0, DETAIL_LIMIT - 1) + "…" : text);

function checkEnvironment(overlay) {
  const env = { TZ: "UTC" };
  for (const key of KEPT_ENVIRONMENT) if (process.env[key] !== undefined) env[key] = process.env[key];
  return { ...env, ...overlay };
}

function runCheckProcess(verifierPath, name, workspace, overlay, timeoutMs) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [verifierPath, "--check", name, workspace], {
      cwd: workspace,
      env: checkEnvironment(overlay),
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let report;
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 4000) stderr += chunk;
    });
    child.on("message", (message) => {
      if (!report) report = message;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      done({ passed: false, detail: `the check could not start: ${error.message}` });
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      if (timedOut) return done({ passed: false, detail: `no result within ${timeoutMs} ms` });
      if (report?.passed === true && status === 0) return done({ passed: true, detail: "" });
      if (report && report.passed === false) return done({ passed: false, detail: String(report.detail ?? "") });
      const reason = firstLine(stderr.split("\n").reverse().join("\n"));
      done({
        passed: false,
        detail: `the process ended with status ${status} before the check finished${reason ? `: ${reason}` : ""}`,
      });
    });
  });
}

async function runAll(verifierPath, checks, workspace) {
  const results = [];
  for (const [name, check] of Object.entries(checks)) {
    const variants = check.env?.length ? check.env : [{}];
    let outcome = { passed: true, detail: "" };
    for (const overlay of variants) {
      const result = await runCheckProcess(
        verifierPath,
        name,
        workspace,
        overlay,
        check.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      if (result.passed) continue;
      const label = Object.entries(overlay)
        .map(([key, value]) => `${key}=${value}`)
        .join(" ");
      outcome = { passed: false, detail: clip(label ? `${label}: ${result.detail}` : result.detail) };
      break;
    }
    results.push({ name, ...outcome });
  }
  return results;
}

async function runOne(check, workspace) {
  const context = {
    workspace,
    /** Load a CommonJS deliverable the way a script sitting next to it in the workspace would. */
    load(file) {
      const path = join(workspace, file);
      if (!existsSync(path)) throw new Error(`${file} is missing from the workspace`);
      return createRequire(join(workspace, "verifier-entry.cjs"))(path);
    },
  };
  try {
    await check.run(context);
  } catch (error) {
    const detail = clip(firstLine(error?.message ?? error) || "the check threw without a message");
    process.send({ passed: false, detail }, () => process.exit(1));
    return;
  }
  process.send({ passed: true }, () => process.exit(0));
}

/**
 * `checks` maps a sub-check name to `{ run(context), timeoutMs?, env? }`. `run` throws (usually an assertion) to
 * fail. `env` is a list of environment overlays; the sub-check passes only if it passes under every one.
 */
export async function runVerifier(verifierUrl, checks) {
  const verifierPath = fileURLToPath(verifierUrl);
  const [first, second, third] = process.argv.slice(2);
  if (first === "--check") {
    if (!Object.hasOwn(checks, second) || !third || typeof process.send !== "function") process.exit(2);
    await runOne(checks[second], resolve(third));
    return;
  }
  const workspace = first ? resolve(first) : "";
  if (!workspace || second !== undefined || !existsSync(workspace) || !statSync(workspace).isDirectory()) {
    console.error("Usage: node verify.mjs <workspace directory>");
    process.exit(2);
  }
  const results = await runAll(verifierPath, checks, workspace);
  console.log(JSON.stringify({ checks: results }, null, 2));
  process.exit(results.every((result) => result.passed) ? 0 : 1);
}
