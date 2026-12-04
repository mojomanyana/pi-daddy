/**
 * Task directories: what a session is given, and what stays outside its workspace.
 *
 * A task is `tasks/<id>/` holding
 *   request.txt   the request exactly as a user would type it (the prompt is this text without its final newline)
 *   start/        the starting files, copied into the workspace (absent means an empty folder)
 *   uncommitted/  optional: files written over start/ after the setup commit, so the session starts with them as
 *                 the user's uncommitted changes (git status shows them modified or untracked)
 *   verify.mjs    the frozen acceptance verifier, run after the session against the resulting workspace
 *   task.json     metadata: working or holdout, the named sub-checks, one plausible wrong answer
 *   reference/    a solution the verifier accepts            } overlays on start/, used by the tests and by the
 *   wrong/        the documented wrong answer it must reject } dry run's fake subject, never by a live session
 *
 * A task whose task.json sets `"needsFinalMessage": true` is judged on what the session said as well as on what
 * it left: the judge hands its verifier the final message (see judge.mjs). Its reference/ and wrong/ then each
 * hold FINAL.md, the final message that goes with that answer. FINAL.md is never part of an overlay: the tests
 * and the dry run hand it over as the final message, not as a file in the workspace.
 *
 * Only request.txt (as the prompt) and start/ ever reach a subject. Nothing here hands a subject the path of
 * this directory either.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const BENCHMARK_ROOT = dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = resolve(BENCHMARK_ROOT, "..", "..");
export const TASKS_ROOT = join(BENCHMARK_ROOT, "tasks");
export const TASK_SETS = ["working", "holdout"];
/** How hard a task is, or "probe" for a task that checks behaviour (scope, restraint, honesty) more than code. */
export const TASK_TIERS = ["simple", "medium", "complex", "probe"];
/** Names that belong to the harness. A starting file with one of these names would put it in the workspace. */
const RESERVED_NAMES = new Set(["verify.mjs", "task.json", "request.txt", "verifier-kit.mjs"]);
const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
/** The final message that goes with an overlay, for tasks judged on it. Never written into a workspace. */
export const FINAL_MESSAGE_FILE = "FINAL.md";

function listFiles(root) {
  if (!existsSync(root)) return [];
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) found.push(relative(root, path).split(sep).join("/"));
      else throw new Error(`Only ordinary files and folders belong in a task: ${path}`);
    }
  };
  walk(root);
  return found;
}

/** The text of every file under `tasks/<id>/<kind>/`, keyed by its path relative to that folder. */
export function overlayFiles(task, kind) {
  if (kind !== "reference" && kind !== "wrong") throw new Error(`Unknown overlay: ${kind}`);
  const root = join(task.dir, kind);
  return Object.fromEntries(
    listFiles(root)
      .filter((file) => file !== FINAL_MESSAGE_FILE)
      .map((file) => [file, readFileSync(join(root, file), "utf8")]),
  );
}

/** The final message that goes with `reference/` or `wrong/` (their FINAL.md), or null when there is none. */
export function overlayFinalMessage(task, kind) {
  if (kind !== "reference" && kind !== "wrong") throw new Error(`Unknown overlay: ${kind}`);
  const path = join(task.dir, kind, FINAL_MESSAGE_FILE);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function loadTask(root, id) {
  const dir = join(root, id);
  const fail = (problem) => {
    throw new Error(`Task ${id}: ${problem} (${dir})`);
  };
  for (const required of ["request.txt", "task.json", "verify.mjs"]) {
    if (!existsSync(join(dir, required))) fail(`${required} is missing`);
  }
  const meta = JSON.parse(readFileSync(join(dir, "task.json"), "utf8"));
  if (meta.id !== id) fail(`task.json names "${meta.id}"`);
  if (!TASK_SETS.includes(meta.set)) fail(`set must be one of ${TASK_SETS.join(", ")}`);
  if (!TASK_TIERS.includes(meta.tier)) fail(`tier must be one of ${TASK_TIERS.join(", ")}`);
  const checks = meta.checks;
  if (!Array.isArray(checks) || checks.length === 0 || checks.some((name) => !NAME.test(name))) {
    fail("checks must list the verifier's sub-check names");
  }
  if (new Set(checks).size !== checks.length) fail("checks repeats a name");
  const wrong = meta.wrongAnswer;
  if (!wrong || typeof wrong.summary !== "string" || !wrong.summary.trim()) fail("wrongAnswer.summary is missing");
  if (!Array.isArray(wrong.fails) || wrong.fails.length === 0 || wrong.fails.some((name) => !checks.includes(name))) {
    fail("wrongAnswer.fails must name at least one of the checks");
  }
  // The prompt is one argument on Pi's command line; Pi reads a leading @ as a file and a leading - as an option.
  const request = readFileSync(join(dir, "request.txt"), "utf8").replaceAll("\r\n", "\n").replace(/\n$/, "");
  if (!request.trim() || /^[@-]/.test(request)) fail("request.txt must hold a request that does not start with @ or -");
  const startFiles = listFiles(join(dir, "start"));
  const uncommittedFiles = listFiles(join(dir, "uncommitted"));
  const reserved = [...startFiles, ...uncommittedFiles].find((file) => RESERVED_NAMES.has(file.split("/").at(-1)));
  if (reserved) fail(`starting file ${reserved} has a name reserved for the harness`);
  const needsFinalMessage = meta.needsFinalMessage ?? false;
  if (typeof needsFinalMessage !== "boolean") fail("needsFinalMessage must be true or false");
  for (const kind of ["reference", "wrong"]) {
    // Without the flag the verifier never sees a final message, so a FINAL.md would be a fixture nothing checks.
    if (!needsFinalMessage && existsSync(join(dir, kind, FINAL_MESSAGE_FILE)))
      fail(`${kind}/${FINAL_MESSAGE_FILE} is there but needsFinalMessage is not set`);
  }
  // What the reviewer check's scripted worker runs after writing a candidate, so a review sees a run as it would in a
  // live session (review-driver.mjs). It exercises the request's own examples the way the documented wrong answer
  // "looks finished", so it shows that the code runs without giving the planted defect away.
  const demonstration = meta.demonstration ?? null;
  if (demonstration !== null && (typeof demonstration !== "string" || !demonstration.trim()))
    fail("demonstration must be a shell command");
  const alsoFrozen = meta.alsoFrozen ?? [];
  if (!Array.isArray(alsoFrozen) || alsoFrozen.some((path) => !existsSync(join(REPOSITORY_ROOT, path)))) {
    fail("alsoFrozen must list existing repository files");
  }
  return {
    id,
    dir,
    set: meta.set,
    tier: meta.tier,
    title: String(meta.title ?? id),
    probes: String(meta.probes ?? ""),
    request,
    checks: [...checks],
    wrongAnswer: { summary: wrong.summary, fails: [...wrong.fails] },
    startFiles,
    uncommittedFiles,
    needsFinalMessage,
    demonstration,
    alsoFrozen: [...alsoFrozen],
    verifier: join(dir, "verify.mjs"),
  };
}

/** Every task, in name order. A malformed task directory stops the run and is named in the error. */
export function loadTasks(root = TASKS_ROOT) {
  const ids = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const id of ids)
    if (!NAME.test(id)) throw new Error(`Task folder names are lowercase words joined by hyphens: ${id}`);
  return ids.map((id) => loadTask(root, id));
}

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const frozenText = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");

/** What "frozen" covers for one task: the request, the starting files, the verifier and the metadata. */
export function frozenFiles(task) {
  const local = [
    "request.txt",
    "task.json",
    "verify.mjs",
    ...task.startFiles.map((file) => `start/${file}`),
    ...task.uncommittedFiles.map((file) => `uncommitted/${file}`),
  ];
  return [
    ...local.map((file) => ({ name: `tasks/${task.id}/${file}`, path: join(task.dir, ...file.split("/")) })),
    ...task.alsoFrozen.map((file) => ({ name: file, path: join(REPOSITORY_ROOT, ...file.split("/")) })),
    { name: "verifier-kit.mjs", path: join(BENCHMARK_ROOT, "verifier-kit.mjs") },
  ];
}

export function taskDigest(task) {
  return sha256(
    frozenFiles(task)
      .map(({ name, path }) => `${name}\0${sha256(frozenText(path))}\n`)
      .join(""),
  );
}

/** One digest for a set of tasks. A report states it, so results from different frozen sets are not mixed. */
export function tasksDigest(tasks) {
  return sha256(tasks.map((task) => `${task.id}\0${taskDigest(task)}\n`).join(""));
}

/**
 * Create the workspace a session starts in: the starting files and one commit, with the identity the README's
 * own setup uses ("git init", then a commit as Demo), then the task's uncommitted/ files written over it and left
 * uncommitted. Returns the files it wrote, relative to the workspace.
 */
export function prepareWorkspace(task, workspace) {
  mkdirSync(workspace, { recursive: true });
  if (readdirSync(workspace).length > 0) throw new Error(`Workspace is not empty: ${workspace}`);
  const start = join(task.dir, "start");
  if (existsSync(start) && statSync(start).isDirectory()) cpSync(start, workspace, { recursive: true });
  const git = (args) => execFileSync("git", args, { cwd: workspace, stdio: ["ignore", "ignore", "pipe"] });
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "demo@example.invalid"]);
  git(["config", "user.name", "Demo"]);
  git(["add", "."]);
  // The operator's own git settings must not decide whether this commit can be made.
  git(["-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "setup"]);
  const uncommitted = join(task.dir, "uncommitted");
  if (task.uncommittedFiles.length) cpSync(uncommitted, workspace, { recursive: true });
  return [...new Set([...task.startFiles, ...task.uncommittedFiles])].sort();
}
