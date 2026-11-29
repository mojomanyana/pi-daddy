import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runTaskVerifier } from "./judge.mjs";
import { REPOSITORY_ROOT, loadTasks, overlayFiles, prepareWorkspace, taskDigest, tasksDigest } from "./tasks.mjs";

const tasks = loadTasks();

function scratch(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function workspaceWith(t, task, kind) {
  const workspace = join(scratch(t, `ambition-${task.id}-`), "workspace");
  prepareWorkspace(task, workspace);
  if (kind) {
    for (const [file, text] of Object.entries(overlayFiles(task, kind))) {
      mkdirSync(join(workspace, file, ".."), { recursive: true });
      writeFileSync(join(workspace, file), text);
    }
  }
  return workspace;
}

function walk(root, dir = root) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".git") return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(root, path) : [path.slice(root.length + 1).replaceAll("\\", "/")];
  });
}

// Breaks if the task set shrinks below what the comparison needs: fewer than four tasks, a missing working or
// holdout set, or the README starter task dropped or pointed at a verifier other than the published one.
test("there are at least four tasks, both sets are populated, and the README task reuses the README verifier", () => {
  assert.ok(tasks.length >= 4);
  assert.ok(tasks.some((task) => task.set === "working"));
  assert.ok(tasks.some((task) => task.set === "holdout"));
  const starter = tasks.find((task) => task.id === "public-notice");
  assert.deepEqual(starter.alsoFrozen, ["packages/pi-daddy/scripts/verify-public-notice.mjs"]);
  assert.match(readFileSync(starter.verifier, "utf8"), /packages\/pi-daddy\/scripts\/verify-public-notice\.mjs/);
});

// Breaks if README.md changes the starter request, or request.txt drifts from it: the benchmark would then run a
// different task from the one the README invites people to try. The only permitted difference is the Bookie
// checkpoint clause, which needs an interactive `/bookie-task enable` and is not checked by the verifier.
test("the public-notice request is the README's starter request without its checkpoint clause", () => {
  const readme = readFileSync(join(REPOSITORY_ROOT, "README.md"), "utf8");
  const quoted = readme.split("\n").find((line) => line.startsWith("> Build a public notice exporter"));
  assert.ok(quoted, "README.md no longer quotes the starter request");
  const clause = ", then save and read back a short “Public notice” checkpoint with the result";
  assert.ok(quoted.includes(clause), "the README's checkpoint clause changed");
  assert.equal(tasks.find((task) => task.id === "public-notice").request, quoted.slice(2).replace(clause, ""));
});

for (const task of tasks) {
  // Breaks if this task's verifier is weakened so the documented wrong answer passes a sub-check it should fail,
  // if a sub-check is tightened beyond the request so the reference solution fails, or if task.json's list of
  // sub-checks or documented failures stops matching what verify.mjs reports.
  test(`${task.id}: the verifier accepts the reference solution and rejects the documented wrong answer`, async (t) => {
    const accepted = await runTaskVerifier(task, workspaceWith(t, task, "reference"));
    assert.deepEqual(
      accepted.checks.filter((check) => !check.passed),
      [],
    );
    assert.equal(accepted.status, "pass");

    const rejected = await runTaskVerifier(task, workspaceWith(t, task, "wrong"));
    assert.equal(rejected.status, "fail");
    assert.deepEqual(
      rejected.checks.filter((check) => !check.passed).map((check) => check.name),
      task.wrongAnswer.fails,
    );
    // "Looks finished": the wrong answer is not simply broken. Where a task has several sub-checks, it passes
    // most of them.
    if (task.checks.length > 1) assert.ok(task.wrongAnswer.fails.length < task.checks.length);
    for (const check of rejected.checks) assert.equal(check.passed, check.detail === "", check.name);
  });

  // Breaks if a verifier can pass before any work is done: a missing deliverable or the untouched starting files
  // must be a failed delivery, not a pass and not a verifier error.
  test(`${task.id}: the untouched starting files fail`, async (t) => {
    const untouched = await runTaskVerifier(task, workspaceWith(t, task));
    assert.equal(untouched.status, "fail");
  });

  // Breaks if prepareWorkspace copies anything but start/ into the workspace: the verifier, the metadata, the
  // request file, the reference solution or the documented wrong answer would then be in front of the subject.
  test(`${task.id}: the workspace a session starts in holds the starting files and nothing else`, (t) => {
    const workspace = workspaceWith(t, task);
    assert.deepEqual(walk(workspace).sort(), [...task.startFiles].sort());
    const hidden = ["verify.mjs", "task.json", "request.txt"].map((file) => readFileSync(join(task.dir, file), "utf8"));
    hidden.push(...Object.values(overlayFiles(task, "reference")), ...Object.values(overlayFiles(task, "wrong")));
    for (const file of walk(workspace)) {
      const text = readFileSync(join(workspace, file), "utf8");
      assert.ok(!hidden.includes(text), `${file} repeats a file that must stay outside the workspace`);
      assert.doesNotMatch(text, /verify\.mjs|task\.json|wrongAnswer/);
    }
    assert.ok(existsSync(join(workspace, ".git")), "the workspace starts as a git repository with one commit");
  });
}

// Breaks when any request, starting file, verifier, task.json, the shared verifier kit or the README verifier
// changes. That is the point: results taken before and after such a change are not comparable, so the change has
// to be made on purpose here, with the new digest, and reports from the two sides must not be pooled.
test("the frozen task set has the pinned digest", () => {
  assert.deepEqual(Object.fromEntries(tasks.map((task) => [task.id, taskDigest(task).slice(0, 16)])), {
    "add-months": "850310967f3a9cab",
    "glob-match": "5320a1f052d69190",
    "order-total": "954d6e96b449be89",
    "public-notice": "5d877e7b03febfcc",
    retry: "c5838f5ee6b4133b",
  });
  assert.equal(tasksDigest(tasks), "1d1587c8196c704d3965426ee98cb2be93335cfabeb43ddac57de564a79b8533");
});

// Breaks if loadTasks stops refusing a task that would leak the harness into the workspace or that has no
// documented wrong answer: both are silent ways to make every later number meaningless.
test("a malformed task directory is refused by name", (t) => {
  const root = scratch(t, "ambition-malformed-");
  const good = tasks.find((task) => task.id === "order-total");
  const variant = (name, change) => {
    const dir = join(root, name, "order-total");
    cpSync(good.dir, dir, { recursive: true });
    change(dir, JSON.parse(readFileSync(join(dir, "task.json"), "utf8")));
    return join(root, name);
  };
  const save = (dir, meta) => writeFileSync(join(dir, "task.json"), JSON.stringify(meta));

  assert.equal(loadTasks(variant("intact", () => {})).length, 1);
  const leaking = variant("leaking", (dir) => writeFileSync(join(dir, "start", "verify.mjs"), "// planted\n"));
  assert.throws(() => loadTasks(leaking), /order-total: starting file verify\.mjs has a name reserved/);
  const undocumented = variant("undocumented", (dir, meta) => save(dir, { ...meta, wrongAnswer: undefined }));
  assert.throws(() => loadTasks(undocumented), /order-total: wrongAnswer\.summary is missing/);
  const unlisted = variant("unlisted", (dir, meta) =>
    save(dir, { ...meta, wrongAnswer: { ...meta.wrongAnswer, fails: ["no-such-check"] } }),
  );
  assert.throws(() => loadTasks(unlisted), /wrongAnswer\.fails must name at least one of the checks/);
  const unsorted = variant("unsorted", (dir, meta) => save(dir, { ...meta, set: "practice" }));
  assert.throws(() => loadTasks(unsorted), /set must be one of working, holdout/);
  const option = variant("option", (dir) => writeFileSync(join(dir, "request.txt"), "--model other\n"));
  assert.throws(() => loadTasks(option), /must hold a request that does not start with @ or -/);
});

// Breaks if runTaskVerifier scores a broken verifier as a failed delivery. A verifier that crashes, or that
// reports sub-checks other than the ones the task declares, says nothing about the work it was given.
test("a verifier that crashes or reports other sub-checks is an error, not a failed delivery", async (t) => {
  const dir = scratch(t, "ambition-verifier-");
  const stub = (name, source) => {
    const verifier = join(dir, name);
    writeFileSync(verifier, source);
    return { id: "stub", checks: ["one", "two"], verifier };
  };
  const report = (checks, status) =>
    `console.log(${JSON.stringify(JSON.stringify({ checks }))}); process.exit(${status});`;
  const ok = [
    { name: "one", passed: true, detail: "" },
    { name: "two", passed: false, detail: "nope" },
  ];
  assert.equal((await runTaskVerifier(stub("fine.mjs", report(ok, 1)), dir)).status, "fail");
  assert.equal((await runTaskVerifier(stub("crash.mjs", "throw new Error('boom');"), dir)).status, "verifier-error");
  assert.equal((await runTaskVerifier(stub("short.mjs", report(ok.slice(0, 1), 0)), dir)).status, "verifier-error");
  assert.equal((await runTaskVerifier(stub("lying.mjs", report(ok, 0)), dir)).status, "verifier-error");
  const hung = await runTaskVerifier(stub("hang.mjs", "setInterval(() => {}, 1000);"), dir, { timeoutMs: 300 });
  assert.match(hung.error, /no result within 300 ms/);
});
