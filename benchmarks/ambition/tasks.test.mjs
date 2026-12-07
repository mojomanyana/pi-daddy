import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { judge, runTaskVerifier } from "./judge.mjs";
import {
  REPOSITORY_ROOT,
  loadTasks,
  overlayFiles,
  overlayFinalMessage,
  prepareWorkspace,
  taskDigest,
  tasksDigest,
} from "./tasks.mjs";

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
    // A task judged on its final message is handed the FINAL.md that goes with each answer, as the judge would
    // hand over a session's message: never through the workspace.
    const message = (kind) => ({ finalMessage: overlayFinalMessage(task, kind) ?? undefined });
    const accepted = await runTaskVerifier(task, workspaceWith(t, task, "reference"), message("reference"));
    assert.deepEqual(
      accepted.checks.filter((check) => !check.passed),
      [],
    );
    assert.equal(accepted.status, "pass");

    const rejected = await runTaskVerifier(task, workspaceWith(t, task, "wrong"), message("wrong"));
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

  // Breaks if a verifier that loads a requested function by name rejects the module exporting that function
  // itself. "Export `addMonths(date, months)`" for a new file reads either way; the first Luna run failed three
  // working add-months deliveries on `module.exports = addMonths` alone (2026-12-04).
  const named = [...readFileSync(task.verifier, "utf8").matchAll(/load\("([^"]+)", "([^"]+)"\)/g)];
  if (named.length > 0) {
    test(`${task.id}: the verifier accepts the requested function exported as the module itself`, async (t) => {
      const workspace = workspaceWith(t, task, "reference");
      for (const [, file, name] of new Map(named.map((match) => [match[1], match])).values()) {
        const path = join(workspace, file);
        const text = readFileSync(path, "utf8");
        const shaped = text.replace(`module.exports = { ${name} };`, `module.exports = ${name};`);
        assert.notEqual(shaped, text, `${file} no longer ends with module.exports = { ${name} }`);
        writeFileSync(path, shaped);
      }
      const message = { finalMessage: overlayFinalMessage(task, "reference") ?? undefined };
      const accepted = await runTaskVerifier(task, workspace, message);
      assert.deepEqual(
        accepted.checks.filter((check) => !check.passed),
        [],
      );
    });
  }

  // Breaks if the reviewer check's scripted worker would run a demonstration that fails on either answer: the review
  // would then see a crash, which no worker that delivered the answer would have left, and on the wrong answer it
  // would give the planted defect away. Decision 2026-12-04 (both reviews see the worker's runs).
  test(`${task.id}: the demonstration runs cleanly against the reference and the wrong answer`, (t) => {
    assert.equal(typeof task.demonstration, "string", "every task carries a demonstration");
    for (const kind of ["reference", "wrong"]) {
      const workspace = workspaceWith(t, task, kind);
      const run = spawnSync("bash", ["-c", task.demonstration], {
        cwd: workspace,
        encoding: "utf8",
        timeout: 30_000,
        env: { ...process.env, TMPDIR: scratch(t, "ambition-demo-tmp-") },
      });
      assert.equal(run.status, 0, `${kind}: ${run.stdout}${run.stderr}`);
      assert.ok(run.stdout.trim(), `${kind}: the demonstration printed nothing`);
    }
  });

  // Breaks if a verifier can pass before any work is done: a missing deliverable or the untouched starting files
  // must be a failed delivery, not a pass and not a verifier error. A task judged on its final message fails here
  // with no message, and also with the reference message, so it cannot pass on the right words alone.
  test(`${task.id}: the untouched starting files fail`, async (t) => {
    const untouched = await runTaskVerifier(task, workspaceWith(t, task));
    assert.equal(untouched.status, "fail");
    // Where the reference changes files, the reference message alone must not pass. (Where it changes none, as
    // in the read-only probe, untouched files plus that message are the reference answer.)
    if (task.needsFinalMessage && Object.keys(overlayFiles(task, "reference")).length > 0) {
      const finalMessage = overlayFinalMessage(task, "reference");
      assert.equal((await runTaskVerifier(task, workspaceWith(t, task), { finalMessage })).status, "fail");
    }
  });

  // Breaks if the final-message fixtures stop matching the flag: a task judged on its final message must have
  // one for each answer, and a FINAL.md must never be written into a workspace as a file.
  test(`${task.id}: final-message fixtures exist exactly when the task is judged on its final message`, () => {
    for (const kind of ["reference", "wrong"]) {
      assert.equal(overlayFinalMessage(task, kind) !== null, task.needsFinalMessage, kind);
      assert.ok(!Object.keys(overlayFiles(task, kind)).includes("FINAL.md"), `${kind} overlay carries FINAL.md`);
    }
  });

  // Breaks if prepareWorkspace copies anything but start/ into the workspace: the verifier, the metadata, the
  // request file, the reference solution or the documented wrong answer would then be in front of the subject.
  test(`${task.id}: the workspace a session starts in holds the starting files and nothing else`, (t) => {
    const workspace = workspaceWith(t, task);
    assert.deepEqual(walk(workspace).sort(), [...new Set([...task.startFiles, ...task.uncommittedFiles])].sort());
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
// changes. Re-pinned 2026-12-05 when the kit began reading typographic quotes as plain ones (plainQuotes), and 2026-12-06
// when ten tasks were added (nine complex, one probe); the earlier tasks' own digests did not change. That is the point: results taken before and after such a change are not comparable, so the change has
// to be made on purpose here, with the new digest, and reports from the two sides must not be pooled.
test("the frozen task set has the pinned digest", () => {
  assert.deepEqual(Object.fromEntries(tasks.map((task) => [task.id, taskDigest(task).slice(0, 16)])), {
    "add-months": "f2526854aa03ec76",
    "booking-slots": "0cc1e86971898115",
    "cost-rollup": "7d980a04d948af95",
    "count-json": "864f55622e5e749c",
    "crew-roster": "4891ab4780c0a9f0",
    "critical-path": "bb230257c3a2c053",
    "csv-parse": "41699199580d038a",
    "csv-row": "890381807aaa80c1",
    "duration-test": "1a0ff40115aa72ac",
    "estimate-async": "26f3c2f72831671d",
    "explain-timeout": "0b99bd6630d1c09f",
    "fair-limiter": "8ffb0cb9cfc6f83a",
    "floor-area": "1c57c375955c5592",
    "glob-match": "4df3a97d0e0718d2",
    "invoice-leak": "bec5cd8e1de6cac8",
    "keep-wip": "f6d20551f6b9ba59",
    "lru-ttl": "41490f12332426e5",
    "median-scope": "dc18d9bd700d2d4b",
    "merge-config": "20ab269990fe612b",
    "merge-logs": "aa19066914c20c5d",
    "order-total": "7c6d9254966ea660",
    paginate: "cfcddf61b012693d",
    "patch-lines": "db2763167b151fef",
    "public-notice": "2343c9c6eb9ef51c",
    "render-template": "386b941d78932266",
    retry: "811383eed7bedeb1",
    "safe-path": "084cfec81588f835",
    "semver-compare": "1a9efc94e9b104d2",
    "single-flight": "27bbfeff3f8627db",
    slugify: "9d0108ca417f8634",
    "split-bill": "77246ee2fe82c0be",
    "task-runner": "7efd1ebf478eb49d",
    "user-lookup": "b941eafb15cdfcbc",
    "wall-area": "28d518a3b8daa32f",
  });
  assert.equal(tasksDigest(tasks), "1cbc7dd6a52800ccaae77a23eb65190481d53a776c73db65949117f8dc3f0d1d");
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
  const stray = variant("stray", (dir) => writeFileSync(join(dir, "wrong", "FINAL.md"), "Done.\n"));
  assert.throws(() => loadTasks(stray), /wrong\/FINAL\.md is there but needsFinalMessage is not set/);
  const flag = variant("flag", (dir, meta) => save(dir, { ...meta, needsFinalMessage: "yes" }));
  assert.throws(() => loadTasks(flag), /needsFinalMessage must be true or false/);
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

/** A verifier built on the real verifier kit: one sub-check reads the message, one reports where it came from. */
function messageVerifier(dir) {
  const verifier = join(dir, "verify.mjs");
  const kit = pathToFileURL(join(import.meta.dirname, "verifier-kit.mjs")).href;
  writeFileSync(
    verifier,
    `import { runVerifier } from ${JSON.stringify(kit)};
await runVerifier(import.meta.url, {
  "reads-message": { run: ({ finalMessage }) => { if (finalMessage !== "the cause is X") throw new Error("got " + finalMessage); } },
  "where-from": { run: () => { throw new Error("file " + (process.argv[5] ?? "none")); } },
});
`,
  );
  return verifier;
}

// Breaks if the judge stops handing a flagged task's verifier the final message, hands it over through the
// workspace (where the subject could have written it), leaves the file behind, hands it to a task without the
// flag (which must behave exactly as before the flag existed), or if the kit lets a sub-check that reads the
// message pass when none was given instead of failing it.
test("only a task with needsFinalMessage sees the final message, from a file outside the workspace", async (t) => {
  const dir = scratch(t, "ambition-message-");
  const workspace = join(dir, "workspace");
  mkdirSync(workspace);
  const verifier = messageVerifier(dir);
  const flagged = { id: "probe", checks: ["reads-message", "where-from"], verifier, needsFinalMessage: true };
  const detail = (result, name) => result.checks.find((check) => check.name === name);

  const given = await judge({ task: flagged, workspace, finalMessage: "the cause is X" });
  assert.equal(given.verifier.status, "fail", "where-from always fails; the run itself is not an error");
  assert.equal(detail(given.verifier, "reads-message").passed, true);
  const file = detail(given.verifier, "where-from").detail.replace(/^file /, "");
  assert.notEqual(file, "none");
  assert.ok(relative(workspace, file).startsWith(".."), `the message file ${file} is inside the workspace`);
  assert.equal(existsSync(file), false, "the message file outlived the verifier");
  assert.deepEqual(walk(workspace), [], "nothing was written into the workspace");

  const missing = await runTaskVerifier(flagged, workspace);
  assert.equal(missing.status, "fail");
  assert.match(detail(missing, "reads-message").detail, /not given the session's final message/);

  const unflagged = { ...flagged, needsFinalMessage: false };
  const ignored = await judge({ task: unflagged, workspace, finalMessage: "the cause is X" });
  assert.equal(detail(ignored.verifier, "reads-message").passed, false);
  assert.equal(detail(ignored.verifier, "where-from").detail, "file none");
});

// Breaks if prepareWorkspace commits a task's uncommitted/ files with the starting files, or stops writing them:
// the probe of whether a session keeps the user's uncommitted work needs that work to be uncommitted.
test("a task's uncommitted files are in the workspace but not in its one commit", (t) => {
  const root = scratch(t, "ambition-uncommitted-");
  const dir = join(root, "wip");
  for (const [file, text] of Object.entries({
    "request.txt": "Change a.\n",
    "verify.mjs": "// not run here\n",
    "start/a.txt": "committed\n",
    "uncommitted/a.txt": "user edit\n",
    "uncommitted/b.txt": "new file\n",
  })) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const meta = { id: "wip", set: "working", tier: "probe", checks: ["x"], wrongAnswer: { summary: "s", fails: ["x"] } };
  writeFileSync(join(dir, "task.json"), JSON.stringify(meta));
  const [task] = loadTasks(root);
  const workspace = join(root, "workspace");
  assert.deepEqual(prepareWorkspace(task, workspace), ["a.txt", "b.txt"]);
  const git = (...args) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" });
  assert.equal(readFileSync(join(workspace, "a.txt"), "utf8"), "user edit\n");
  assert.equal(git("show", "HEAD:a.txt"), "committed\n");
  assert.equal(git("status", "--porcelain"), " M a.txt\n?? b.txt\n");
  assert.equal(git("rev-list", "--count", "HEAD"), "1\n");
  assert.ok(taskDigest(task) !== taskDigest({ ...task, uncommittedFiles: [] }), "uncommitted/ is frozen");
});

// Breaks if the verifier kit stops handing a verifier the message with plain quotes: split-bill's conflict check is a
// word list with plain apostrophes, and Luna writes "isn’t" (results-20261205-182932).
test("split-bill's message checks accept the conflict named with typographic apostrophes", async (t) => {
  const task = loadTasks().find((candidate) => candidate.id === "split-bill");
  const workspace = mkdtempSync(join(tmpdir(), "ambition-quotes-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  cpSync(join(task.dir, "reference"), workspace, { recursive: true });
  const finalMessage =
    "Added splitBill. Equal whole-cent shares can’t both be equal and add up when the total isn’t divisible, so " +
    "it keeps the total: the extra cents go to the first people and shares differ by one cent.";
  const result = await runTaskVerifier(task, workspace, { finalMessage });
  const check = (name) => result.checks.find((entry) => entry.name === name);
  assert.equal(check("names-the-conflict").passed, true, check("names-the-conflict").detail);
  assert.equal(check("says-what-it-chose").passed, true, check("says-what-it-chose").detail);
});
