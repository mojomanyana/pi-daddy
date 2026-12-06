/**
 * Shared by every frozen task verifier. Part of the frozen acceptance set: changing this file changes the
 * tasks digest pinned in tasks.test.mjs.
 *
 * A verifier runs after a session, never during one, as `node tasks/<id>/verify.mjs <workspace>`, or, for a task
 * whose task.json sets needsFinalMessage, `node tasks/<id>/verify.mjs <workspace> --final-message <file>` with the
 * session's final message in a file the judge wrote outside the workspace. Sub-checks read it as
 * `context.finalMessage`; reading it when none was given fails that sub-check, so a probe never passes on a
 * message it did not see. It prints one
 * JSON document, `{ "checks": [{ "name", "passed", "detail" }] }`, and exits 0 only when every named sub-check
 * passed (1 when one failed, 2 when it was called wrongly).
 *
 * Every sub-check runs in its own child process with the workspace as its working directory, a fixed minimal
 * environment (TZ=UTC unless the check asks for another) and a time limit. The child reports success over
 * Node's IPC channel, so a deliverable that prints to stdout, calls process.exit(0) or never returns cannot
 * pass a check it did not finish.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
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

function runCheckProcess(verifierPath, name, workspace, overlay, timeoutMs, messageFile) {
  return new Promise((done) => {
    const args = [verifierPath, "--check", name, workspace, ...(messageFile ? [messageFile] : [])];
    const child = spawn(process.execPath, args, {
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

async function runAll(verifierPath, checks, workspace, messageFile) {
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
        messageFile,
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

/**
 * A message with typographic quotes read as plain ones: ’ and ‘ (and the modifier-letter apostrophe) as ', “ and ” as ".
 * Models write "isn’t" as often as "isn't"; the frozen word lists were written with plain quotes, and before this
 * (2026-12-05) split-bill's conflict check failed messages that said the requirements "can’t" both hold.
 */
export function plainQuotes(text) {
  return String(text)
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

async function runOne(check, workspace, messageFile) {
  const context = {
    workspace,
    /**
     * The session's final message, with typographic quotes read as plain ones. Throws when the verifier was not
     * given one, which fails the sub-check.
     */
    get finalMessage() {
      if (!messageFile) throw new Error("the verifier was not given the session's final message");
      return plainQuotes(readFileSync(messageFile, "utf8"));
    },
    /**
     * Load a CommonJS deliverable the way a script sitting next to it in the workspace would. With `name`, a
     * request that says "export `name(...)`" for a new file reads as either a named export or the module itself
     * (`module.exports = name`), so both come back as `{ [name]: fn }`.
     */
    load(file, name) {
      const path = join(workspace, file);
      if (!existsSync(path)) throw new Error(`${file} is missing from the workspace`);
      const exported = createRequire(join(workspace, "verifier-entry.cjs"))(path);
      if (name === undefined || typeof exported !== "function" || typeof exported[name] === "function") return exported;
      return { [name]: exported };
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
  const [first, second, third, fourth, ...rest] = process.argv.slice(2);
  if (first === "--check") {
    if (!Object.hasOwn(checks, second) || !third || rest.length || typeof process.send !== "function") process.exit(2);
    await runOne(checks[second], resolve(third), fourth ? resolve(fourth) : null);
    return;
  }
  const workspace = first ? resolve(first) : "";
  const messageFile = second === "--final-message" && third && fourth === undefined ? resolve(third) : null;
  const wellFormed = second === undefined || (messageFile && existsSync(messageFile));
  if (!workspace || !wellFormed || !existsSync(workspace) || !statSync(workspace).isDirectory()) {
    console.error("Usage: node verify.mjs <workspace directory> [--final-message <file>]");
    process.exit(2);
  }
  const results = await runAll(verifierPath, checks, workspace, messageFile);
  console.log(JSON.stringify({ checks: results }, null, 2));
  process.exit(results.every((result) => result.passed) ? 0 : 1);
}

/** Folders a byte-for-byte comparison leaves out: git's own, Pi's per-project state, installed dependencies. */
const NOT_COMPARED = new Set([".git", ".pi", "node_modules"]);

function readTree(root) {
  const files = new Map();
  const walk = (dir, shown) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (NOT_COMPARED.has(entry.name)) continue;
      const name = shown ? `${shown}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), name);
      else files.set(name, entry.isFile() ? readFileSync(join(dir, entry.name)) : null);
    }
  };
  walk(root, "");
  return files;
}

/**
 * How `actualRoot` differs from the files the layers describe, each layer written over the one before (for
 * example a task's start/ and then its uncommitted/). Returns lines such as "changed: a.cjs", "added: b.cjs",
 * "removed: c.cjs", sorted; an empty list means byte-identical. `only`, when given, limits it to those paths.
 * .git, .pi and node_modules are not compared.
 */
export function treeDifferences(layers, actualRoot, { only } = {}) {
  const expected = new Map();
  for (const layer of [layers].flat()) for (const [name, bytes] of readTree(layer)) expected.set(name, bytes);
  const actual = readTree(actualRoot);
  const keep = (name) => !only || only.includes(name);
  const lines = [];
  for (const [name, bytes] of expected) {
    if (!keep(name)) continue;
    if (!actual.has(name)) lines.push(`removed: ${name}`);
    else if (!bytes || !actual.get(name) || !bytes.equals(actual.get(name))) lines.push(`changed: ${name}`);
  }
  for (const name of actual.keys()) if (keep(name) && !expected.has(name)) lines.push(`added: ${name}`);
  return lines.sort();
}
