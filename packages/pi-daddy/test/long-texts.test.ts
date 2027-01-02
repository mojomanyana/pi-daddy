/**
 * Windows allows 32,767 characters for a whole command line, Linux 131,072 bytes for one argument. A longer task or
 * longer instructions reach a sub-agent through files that only the owner can open and that are gone afterwards.
 * `test-integration/pi-sdk/long-task.it.ts` shows it with a real Pi.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { runCapturedExecution } from "../src/executors/captured-execution.ts";
import type { OwnedChildRunRequest, OwnedChildRunResult } from "../src/executors/owned-worker.ts";
import takeTask from "../src/executors/long-texts.ts";
import { inspectWindowsWorkerEntry } from "../src/governance/operation-artifact-windows.ts";
import { ENV_PRIVATE_DIR, ENV_TASK_FILE } from "../src/kernel/env-names.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

/** What a command line is worst at: quotes, backslashes, line breaks, and characters outside Latin. */
const LINE = 'He said "go" \\ and %PATH% $HOME `now`\r\n\tпривет 漢字 🙂 it\'s & done | <b> ^ \\\\"\n';
const TASK = ` ${LINE.repeat(Math.ceil(200_000 / LINE.length))}`;
const ROLE = `Role ${LINE.repeat(500)}`;
const CONTEXT = `Context ${LINE.repeat(500)}`;

const ENDED: OwnedChildRunResult = {
  code: 0,
  text: "",
  truncated: false,
  timedOut: false,
  aborted: false,
  cleanup: { state: "not-started", reason: "nothing was started in this test" },
};

/** Starts nothing: `look` sees what the program would have been started with. */
async function start(args: string[], look: (request: OwnedChildRunRequest) => void) {
  const cwd = await tempDir("long-texts-");
  return runCapturedExecution(
    { command: "pi", args, sessionPath: join(cwd, "session.jsonl"), executionId: "exec-long", cwd, env: { KEPT: "1" } },
    async (request) => {
      look(request);
      return ENDED;
    },
  );
}
const valueOf = (args: string[], flag: string) => args.flatMap((arg, i) => (arg === flag ? [args[i + 1]] : []));

/** Gives this test a temp folder of its own, or a private one. */
async function folder(t: test.TestContext, names: string[]): Promise<string> {
  const path = realpathSync.native(await tempDir("long-texts-temp-"));
  const saved = names.map((name) => process.env[name]);
  t.after(() =>
    names.forEach((name, i) => (saved[i] === undefined ? delete process.env[name] : (process.env[name] = saved[i]))),
  );
  for (const name of names) process.env[name] = path;
  return path;
}
/** Without the folder this test works in and the receipt of the start, which holds no text. */
const leftIn = (temp: string) => readdirSync(temp).filter((name) => !/^(long-texts|pi-daddy-owner)-/.test(name));
function onlyOwnerCanOpen(path: string): void {
  if (process.platform === "win32") inspectWindowsWorkerEntry(dirname(path), true);
  else for (const entry of [path, dirname(path)]) assert.equal(statSync(entry).mode & 0o077, 0, entry);
}

test("a long task and long instructions go through files that only the owner can open and that are gone afterwards", async (t) => {
  const temp = await folder(t, ["TMPDIR", "TEMP", "TMP"]);
  let files: string[] = [];
  await start(
    ["--print", "--no-extensions", "--append-system-prompt", ROLE, "--append-system-prompt", CONTEXT, TASK],
    ({ args, env }) => {
      assert.ok(args.join(" ").length < 4_000, "the command line stays short");
      const task = env![ENV_TASK_FILE]!;
      files = [...valueOf(args, "--append-system-prompt"), task];
      assert.deepEqual(
        files.map((file) => readFileSync(file, "utf8")),
        [ROLE, CONTEXT, TASK],
      );
      for (const file of files) onlyOwnerCanOpen(file);
      assert.equal(env!.KEPT, "1");
      // The sub-agent loads what puts the task in its place before any other extension.
      const first = args.indexOf("-e");
      assert.match(args[first + 1], /long-texts\.[jt]s$/);
      assert.ok(first < args.indexOf("--no-extensions"));
      assert.match(args.at(-1)!, /^The task /);
    },
  );
  assert.equal(files.length, 3);
  assert.deepEqual(files.filter(existsSync), []);
  assert.deepEqual(leftIn(temp), []);
});

test("the files are also gone when the start fails", async (t) => {
  const temp = await folder(t, ["TMPDIR", "TEMP", "TMP"]);
  let task = "";
  await assert.rejects(
    start([TASK], ({ env }) => {
      task = env![ENV_TASK_FILE]!;
      assert.ok(existsSync(task));
      throw new Error("no start");
    }),
    /no start/,
  );
  assert.equal(existsSync(task), false);
  assert.deepEqual(leftIn(temp), []);
});

test("in a private window the files lie in the folder of that window", async (t) => {
  const own = await folder(t, [ENV_PRIVATE_DIR]);
  await start(["--append-system-prompt", ROLE, TASK], ({ args, env }) => {
    for (const file of [...valueOf(args, "--append-system-prompt"), env![ENV_TASK_FILE]!])
      assert.equal(dirname(dirname(file)), own);
  });
  assert.deepEqual(readdirSync(own), []);
});

test("what fits on a command line goes there as before", async () => {
  await start(["--print", "--append-system-prompt", "role", "--system-prompt", "", " short task"], ({ args, env }) => {
    const before = [
      "--print",
      "--append-system-prompt",
      "role",
      "--system-prompt",
      "",
      "--mode",
      "json",
      " short task",
    ];
    assert.deepEqual(args, before);
    assert.deepEqual(env, { KEPT: "1" });
  });
});

test("an empty instruction stays empty when the others go through files", async () => {
  await start(["--system-prompt", "", "--append-system-prompt", ROLE, TASK], ({ args }) =>
    assert.equal(valueOf(args, "--system-prompt")[0], ""),
  );
});

/** What the sub-agent does with it: the extension as Pi loads it, with the text Pi was started with. */
function child() {
  const handlers: ((event: { text: string }) => unknown)[] = [];
  takeTask({ on: (_name: string, handler: (event: { text: string }) => unknown) => handlers.push(handler) } as never);
  return (text: string) =>
    handlers.reduce((now, handler) => (handler({ text: now }) as { text?: string } | undefined)?.text ?? now, text);
}

test("the sub-agent gets the task word for word, once, and deletes the file at once", async (t) => {
  t.after(() => delete process.env[ENV_TASK_FILE]);
  await start([TASK], ({ args, env }) => {
    process.env[ENV_TASK_FILE] = env![ENV_TASK_FILE];
    const says = child();
    assert.equal(existsSync(env![ENV_TASK_FILE]!), false);
    assert.equal(process.env[ENV_TASK_FILE], undefined, "nothing it starts sees the file");
    assert.equal(says(args.at(-1)!), TASK);
    assert.equal(says(args.at(-1)!), args.at(-1), "a later message with these words is not the task");
  });
});

test("a sub-agent that cannot read its task does not start to work", (t) => {
  t.after(() => delete process.env[ENV_TASK_FILE]);
  process.env[ENV_TASK_FILE] = join(import.meta.dirname, "missing", "task.md");
  assert.throws(() => child(), /task.*could not be read/i);
  delete process.env[ENV_TASK_FILE];
  // After /reload the task is long done.
  assert.equal(child()("hello"), "hello");
});
