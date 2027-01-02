/**
 * A window started with `--no-session` keeps nothing of Daddy's (AGENTS.md, decision of 2026-12-29). The windows here
 * are real processes that write through the modules the extension uses (private-window-fixture.ts), because closing,
 * killing and starting again is what the rule is about. `test-integration/pi-sdk/private-window.it.ts` does the same
 * with the real Pi.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter, once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative, sep } from "node:path";
import { createInterface, type Interface } from "node:readline";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { OPERATION_ARTIFACTS_EVENT } from "../extensions/artifact-bridge.ts";
import { deliveryDiff, finalReviewFiles } from "../extensions/final-review-files.ts";
import {
  captureRequestSnapshot,
  changeSinceSnapshot,
  diffSinceSnapshot,
  preexistingWorkNotice,
} from "../extensions/request-snapshot.ts";
import { registerRuntimeSnapshot } from "../extensions/runtime-snapshot.ts";
import { createGrantsSession, type GrantsSession } from "../extensions/session.ts";
import { registerWebDashboard } from "../extensions/web-dashboard.ts";
import { openExplore } from "../src/executors/tournament-explore.ts";
import { createDetachedWorktree, removeDetachedWorktree } from "../src/executors/worktree-tournament.ts";
import {
  clearLeftFolders,
  closePrivateFolder,
  openPrivateFolder,
  privateFolder,
} from "../src/kernel/private-session.ts";
import { contentAllowed } from "../src/products/activity-summary.ts";
import { ActivityTimelineRecorder } from "../src/products/activity-timeline.ts";
import { git, livesIn, NOTES, OWN_FILE, repository, whereIsTheWord, WORD, world } from "./kept-words-harness.ts";
import { sessionHooks } from "./session-hooks.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

const started: ChildProcess[] = [];
after(() => {
  for (const child of started) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
});
after(cleanupTempDirs);

const fixture = fileURLToPath(new URL("./private-window-fixture.ts", import.meta.url));
async function openWindow(root: string, ...args: string[]) {
  const child = spawn(process.execPath, [fixture, ...args], {
    cwd: join(root, "project"),
    env: { ...process.env, ...livesIn(root), PI_DADDY_ACTIVITY_CONTENT: "on", FIXTURE_WORD: WORD },
    stdio: ["pipe", "pipe", "pipe"],
  });
  started.push(child);
  let errors = "";
  child.stderr!.setEncoding("utf8").on("data", (text: string) => (errors += text));
  const lines: Interface = createInterface({ input: child.stdout! });
  const answer = async (): Promise<{ folder?: string }> => {
    const line = await Promise.race([once(lines, "line"), once(child, "close")]);
    assert.equal(typeof line[0], "string", `the window ended early\n${errors}`);
    return JSON.parse(line[0]);
  };
  const { folder } = await answer();
  const ended = once(child, "close");
  return {
    folder,
    async work() {
      child.stdin!.write("work\n");
      return answer();
    },
    async close() {
      child.stdin!.write("close\n");
      await ended;
      assert.equal(child.exitCode, 0, errors);
    },
    async kill() {
      child.kill("SIGKILL");
      await ended;
    },
  };
}

// Breaks if anything that holds words is written to the profile, the project or the plain temp folder while a window
// is private, or if a start no longer deletes the folder of a window that was killed.
test("a private window leaves none of its words outside its folder, also after a kill in the middle of a job", async () => {
  const root = await world();
  const closed = await openWindow(root, "--no-session");
  assert.ok(closed.folder);
  const inside = relative(root, closed.folder);
  const open = whereIsTheWord(root).filter((path) => !OWN_FILE.includes(path));
  assert.ok(
    open.some((path) => path.includes("operation-results")),
    "the report is written while the window is open",
  );
  assert.ok(
    open.some((path) => path.endsWith("session.jsonl")),
    "and so is the conversation of the running job",
  );
  assert.ok(
    open.some((path) => path.includes(join(inside, "objects"))),
    "and the picture of the project",
  );
  assert.deepEqual(
    open.filter((path) => !path.startsWith(inside + sep)),
    [],
  );
  await closed.close();
  assert.deepEqual(whereIsTheWord(root), OWN_FILE);
  assert.deepEqual(readdirSync(join(root, "temp")), []);

  const killed = await openWindow(root, "--no-session");
  await killed.kill();
  assert.ok(whereIsTheWord(root).length > 1, "a killed window cannot tidy up");
  const next = await openWindow(root, "--no-session");
  await next.close();
  assert.deepEqual(whereIsTheWord(root), OWN_FILE);
  assert.deepEqual(readdirSync(join(root, "temp")), []);
});

// The control for the test above: what is private there is kept here, and an ordinary start tidies up as well.
test("an ordinary window keeps its reports in the profile, and deletes what a killed private window left", async () => {
  const root = await world();
  const killed = await openWindow(root, "--no-session");
  await killed.kill();
  const ordinary = await openWindow(root);
  assert.equal(ordinary.folder, undefined);
  assert.equal(existsSync(killed.folder!), false);
  await ordinary.close();
  const kept = whereIsTheWord(root).filter((path) => path.startsWith("agent" + sep));
  assert.ok(kept.some((path) => path.includes("operation-results")));
});

// Breaks if a start judges a folder by anything but its own window: the second window would lose its reports.
test("two private windows, one killed: the other keeps its folder", async () => {
  const root = await world();
  const [first, second] = [await openWindow(root, "--no-session"), await openWindow(root, "--no-session")];
  assert.notEqual(first.folder, second.folder);
  assert.ok(existsSync(first.folder!), "a second window leaves the first one alone");
  await first.kill();
  const third = await openWindow(root, "--no-session");
  assert.equal(existsSync(first.folder!), false, "the words of the killed one are gone after the next start");
  assert.ok(existsSync(second.folder!));
  await third.close();
  await second.work();
  assert.ok(whereIsTheWord(root).some((path) => path.startsWith(relative(root, second.folder!) + sep)));
  await second.close();
  assert.deepEqual(whereIsTheWord(root), OWN_FILE);
});

/** Makes `folder` the temp folder of this process until the end of the test. */
function useTemp(t: test.TestContext, folder: string): void {
  const keys = ["TMPDIR", "TEMP", "TMP"];
  const saved = keys.map((key) => process.env[key]);
  t.after(() =>
    keys.forEach((key, i) => (saved[i] === undefined ? delete process.env[key] : (process.env[key] = saved[i]))),
  );
  for (const key of keys) process.env[key] = folder;
}

// Breaks if the process id alone tells whether a window still runs. In a container Pi gets the same id at every start,
// and the words of a killed window would stay for ever.
test(
  "the folder of a killed window goes, also when another program has its process id by then",
  { skip: ["linux", "win32"].includes(process.platform) ? false : "Nothing else tells such a program apart here" },
  async (t) => {
    const root = await world();
    const killed = await openWindow(root, "--no-session");
    await killed.kill();
    const left = killed.folder!.replace(/-private-\d+-/, `-private-${process.pid}-`);
    assert.notEqual(left, killed.folder);
    renameSync(killed.folder!, left);
    useTemp(t, join(root, "temp"));
    const own = beAPrivateWindow(t);
    await clearLeftFolders();
    assert.equal(existsSync(left), false);
    assert.ok(existsSync(own), "the window that has the id now keeps its own");
  },
);

// Breaks if a start judges the window of another container or sandbox by a process id that means nothing here: with a
// shared temp folder, the folder of a window that is still open would go. Or if such a folder stays for ever.
test(
  "the folder of a window in another container stays for a day after its last use",
  { skip: process.platform === "linux" ? false : "Only Linux gives a part of its programs process ids of their own" },
  async (t) => {
    const temp = await tempDir("private-container-");
    useTemp(t, temp);
    const days = (count: number) => new Date(Date.now() - count * 24 * 3600_000);
    const left = (name: string, age: number) => {
      const folder = join(temp, name);
      mkdirSync(join(folder, "objects"), { recursive: true });
      utimesSync(folder, days(age), days(age));
      return folder;
    };
    const own = beAPrivateWindow(t);
    const [, start, place] = /-private-\d+-([0-9a-f]+)-(\d+)-\w+$/.exec(own)!;
    assert.equal(readlinkSync("/proc/self/ns/pid"), `pid:[${place}]`, "the name says where this window runs");
    const inUse = left(`pi-daddy-private-999999999-${start}-1-abcdef`, 0.9);
    const forgotten = left(`pi-daddy-private-999999999-${start}-1-ghijkl`, 1.1);
    const beforeRestart = left("pi-daddy-private-999999999-0-1-mnopqr", 0);
    await clearLeftFolders();
    assert.deepEqual([existsSync(inUse), existsSync(forgotten), existsSync(own)], [true, false, true]);
    assert.equal(existsSync(beforeRestart), false, "no window outlives a restart of the computer");
    utimesSync(own, days(3), days(3));
    privateFolder();
    assert.ok(statSync(own).mtime > days(0.1), "a window that works says so");
  },
);

/** Makes this process a private window until the end of the test. */
function beAPrivateWindow(t: test.TestContext): string {
  const folder = openPrivateFolder(["node", "pi", "--no-session"]);
  t.after(closePrivateFolder);
  assert.ok(folder);
  assert.equal(privateFolder(), folder);
  return folder;
}

// Breaks if words are kept without being asked for, or if the setting wins over a private window.
test("content on is ignored in a private window", async (t) => {
  assert.equal(contentAllowed({ PI_DADDY_ACTIVITY_CONTENT: "on" }), true);
  for (const value of [undefined, "", "metadata-only", "off", "1", "ON"])
    assert.equal(contentAllowed({ PI_DADDY_ACTIVITY_CONTENT: value }), false, String(value));
  const folder = beAPrivateWindow(t);
  const env = { ...process.env, PI_DADDY_ACTIVITY_CONTENT: "on" };
  assert.equal(contentAllowed(env), false);
  const recorder = new ActivityTimelineRecorder(await tempDir("private-content-"), env);
  await recorder.start(`Question ${WORD}`);
  await recorder.childStarted("child", undefined, "investigate", `Task ${WORD}`, undefined, undefined, WORD);
  assert.ok(recorder.path.startsWith(folder + sep), "its activity list goes with the folder");
  assert.deepEqual(whereIsTheWord(folder), []);
});

// Breaks if a call that writes the picture misses the private folder (the project's own store then grows), if one
// that reads it does (the review then counts the person's changes as the agent's), or if Git's settings for the
// picture reach any other call (the commit below would then lack an object after the window closed).
test("a review in a private window still counts only the agent's changes", async (t) => {
  const cwd = realpathSync.native(await tempDir("private-picture-"));
  repository(cwd);
  const folder = beAPrivateWindow(t);
  writeFileSync(join(cwd, "app.txt"), "one\ntwo\nmine, not committed\n");
  writeFileSync(join(cwd, NOTES), `${WORD}\n`);
  const objects = () => readdirSync(join(cwd, ".git", "objects"), { recursive: true }).sort();
  const before = objects();

  const start = await captureRequestSnapshot(cwd);
  assert.ok(start, "the project is pictured");
  writeFileSync(join(cwd, "agent.txt"), "from the agent\n");
  assert.deepEqual(changeSinceSnapshot(start, cwd), { files: 1, lines: 1 });
  for (const diff of [diffSinceSnapshot(start, cwd, true), deliveryDiff(cwd, start.tree)]) {
    assert.match(diff!, /from the agent/);
    assert.doesNotMatch(diff!, new RegExp(`mine, not committed|${WORD}`));
  }
  assert.deepEqual(finalReviewFiles(cwd, start.tree)?.present, ["agent.txt"]);
  assert.match(preexistingWorkNotice(start), /app\.txt, draft-notes\.txt/);
  writeFileSync(join(cwd, "app.txt"), "one\ntwo\n");
  assert.match(preexistingWorkNotice(start), /mine, not committed/, "removed work of the person is still noticed");
  rmSync(join(cwd, NOTES));
  const { material } = finalReviewFiles(cwd, start.tree)!;
  assert.match(material, new RegExp(WORD), "the reviewer reads what was in a file that is deleted now");
  writeFileSync(join(cwd, NOTES), `${WORD}\n`);
  assert.deepEqual(objects(), before, "the project's own store is untouched");
  assert.ok(readdirSync(join(folder, "objects")).length > 0);

  git(cwd, "add", NOTES);
  git(cwd, "commit", "-q", "-m", "the person's own commit");
  closePrivateFolder();
  assert.equal(existsSync(folder), false);
  git(cwd, "fsck", "--full", "--strict");
  assert.equal(git(cwd, "show", `HEAD:${NOTES}`), `${WORD}\n`);
});

// Breaks if one of these copies is made anywhere else. They hold a whole conversation or the person's own files, and
// after a kill nobody would delete them.
test("what is copied for sub-agents and candidates lies in the private folder", async (t) => {
  const cwd = realpathSync.native(await tempDir("private-copies-"));
  repository(cwd);
  const folder = beAPrivateWindow(t);
  const session = createGrantsSession(undefined);
  // A private window that opened a saved conversation with /resume has one to hand over.
  session.parentSession = { getSessionFile: () => join(cwd, "app.txt"), getEntries: () => [] } as never;
  const copy = (await session.delegationContext()).stageHandoff!({ mode: "fork" } as never, {});
  assert.ok("forkFrom" in copy && copy.forkFrom!.sessionDir.startsWith(folder + sep), JSON.stringify(copy));
  const worktree = await createDetachedWorktree(cwd, 0);
  assert.ok(worktree.startsWith(folder + sep), worktree);
  const explore = await openExplore(worktree);
  assert.ok(readdirSync(folder).some((name) => name.startsWith("pi-daddy-explore-")));
  await explore.close();
  await removeDetachedWorktree(cwd, worktree);
});

// Breaks if reports are looked up in the profile: whoever asks for one, as Bookie does, would hear that there is none.
test("the report of a job in a private window is found by who asks for it", async (t) => {
  const cwd = realpathSync.native(await tempDir("private-report-"));
  beAPrivateWindow(t);
  const bus = new EventEmitter();
  const events = {
    on: (name: string, listener: (value: unknown) => void) => {
      bus.on(name, listener);
      return () => bus.off(name, listener);
    },
    emit: (name: string, value: unknown) => bus.emit(name, value),
  };
  const session = { depth: 0, reloadLifecycle: { root: {} }, executor: { kind: "process" }, capacity: { reserved: 0 } };
  const runtime = registerRuntimeSnapshot({ events } as never, session as never);
  await runtime.bind({ cwd, sessionManager: { getSessionId: () => "window" } } as never);
  const operation = { operationId: "look-1", executionId: "exec:look-1", cwd, workspaceId: null };
  const request = { ...operation, requestDigest: "a".repeat(64) };
  const reports = (session as unknown as GrantsSession).reloadLifecycle.operationFinals!.artifacts!;
  reports.admit(request);
  const at = new Date().toISOString();
  reports.finish(request, {
    operation: { ...operation, state: "uncertain", startedAt: at, updatedAt: at, runtime: { work: "failed" } },
    partial: `Report ${WORD}`,
  });
  const found = await new Promise<{ references?: { operationId: string }[] }>((reply) =>
    events.emit(OPERATION_ARTIFACTS_EVENT, {
      version: 1,
      requestId: "test",
      sessionId: "window",
      cwd,
      action: "list",
      reply,
    }),
  );
  assert.deepEqual(
    found.references?.map((reference) => reference.operationId),
    ["look-1"],
  );
});

// Breaks if Git takes such a path for two: it then finds no picture, and a review counts the person's changes again.
test("paths may hold the sign that Git puts between two folders", async (t) => {
  const root = realpathSync.native(await tempDir("private-sign-"));
  const [cwd, temp] = [join(root, `project${delimiter}1`), join(root, `temp${delimiter}1`)];
  for (const folder of [cwd, temp]) mkdirSync(folder);
  repository(cwd);
  useTemp(t, temp);
  assert.ok(beAPrivateWindow(t).startsWith(temp));
  writeFileSync(join(cwd, NOTES), `${WORD}\n`);
  const start = await captureRequestSnapshot(cwd);
  assert.ok(start, "the project is pictured");
  writeFileSync(join(cwd, "agent.txt"), "from the agent\n");
  assert.deepEqual(changeSinceSnapshot(start, cwd), { files: 1, lines: 1 });
  assert.match(preexistingWorkNotice(start), /draft-notes\.txt/);
});

// Breaks if the picture needs a folder that a cleaner of the temp folder took away while the window was open for days.
test("the picture is taken again after a cleaner emptied the temp folder", async (t) => {
  const cwd = realpathSync.native(await tempDir("private-cleaned-"));
  repository(cwd);
  const folder = beAPrivateWindow(t);
  // On Windows the window holds a file open in its folder, so only the rest can go.
  rmSync(process.platform === "win32" ? join(folder, "objects") : folder, { recursive: true });
  const start = await captureRequestSnapshot(cwd);
  assert.ok(start, "the project is pictured");
  writeFileSync(join(cwd, "agent.txt"), "from the agent\n");
  assert.deepEqual(changeSinceSnapshot(start, cwd), { files: 1, lines: 1 });
  if (process.getuid) assert.equal(statSync(folder).mode & 0o777, 0o700, "still closed to other accounts");
});

// Breaks if a sub-agent, or any other Pi, acts as the owner of a folder it did not make.
test("only the window makes and deletes its folder: sub-agents use it, other windows decide for themselves", (t) => {
  t.after(() => delete process.env.PI_DADDY_EXECUTION);
  assert.equal(openPrivateFolder(["node", "pi"]), undefined);
  assert.equal(openPrivateFolder(["node", "pi", "-p", "--", "--no-session"]), undefined, "a message is no option");
  const folder = beAPrivateWindow(t);
  assert.equal(openPrivateFolder(["node", "pi", "--no-session"]), folder, "/reload and /new keep the folder");

  const other = join(tmpdir(), "pi-daddy-private-1-1-abcdef");
  process.env.PI_DADDY_PRIVATE_DIR = other;
  process.env.PI_DADDY_EXECUTION = "exec:child";
  assert.equal(openPrivateFolder(["node", "pi", "--no-session"]), other);
  delete process.env.PI_DADDY_EXECUTION;
  assert.equal(openPrivateFolder(["node", "pi"]), undefined, "an ordinary window forgets a folder it was handed");
  assert.equal(privateFolder(), undefined);
});

// Breaks if a start deletes in a temp folder that all accounts share by the name alone.
test(
  "a start leaves the folders of other accounts alone",
  { skip: process.getuid ? false : "On Windows such a folder is closed to other accounts" },
  async (t) => {
    const before = process.env.TMPDIR;
    t.after(() => (before === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = before)));
    const temp = await tempDir("private-owner-");
    const left = join(temp, "pi-daddy-private-999999999-0-abcdef");
    mkdirSync(join(left, "objects"), { recursive: true });
    process.env.TMPDIR = temp;
    const { getuid } = process;
    t.after(() => (process.getuid = getuid));
    process.getuid = () => 4711;
    await clearLeftFolders();
    assert.ok(existsSync(left));
    process.getuid = getuid;
    await clearLeftFolders();
    assert.equal(existsSync(left), false);
  },
);

// Breaks if a private window saves an exercise in the profile: nobody may tell afterwards what went wrong there.
test("a private window proposes no exercises", async (t) => {
  const hooks = sessionHooks();
  let asked = 0;
  const events = {
    on() {},
    emit(name: string, question: { allow(): void }) {
      if (name !== "principal:observation-check:v1") return;
      asked++;
      question.allow();
    },
  };
  registerWebDashboard({ on: hooks.on, events, registerCommand() {} } as never, { depth: 0 } as never);
  const ui = { setStatus() {}, notify() {} };
  const ctx = { cwd: tmpdir(), mode: "tui", hasUI: true, isProjectTrusted: () => true, ui };
  const turn = async () => {
    await hooks.get("session_start")({ reason: "startup" }, ctx);
    await hooks.get("before_agent_start")({}, ctx);
  };
  await turn();
  assert.equal(asked, 1, "an ordinary window may");
  beAPrivateWindow(t);
  await turn();
  assert.equal(asked, 1);
});

// Breaks if a setting for extra copies survives in a private window: /grants, sub-agents and the archives read it.
test("a private window has no archives", (t) => {
  const names = [
    "PI_DADDY_EXECUTION_ARCHIVE",
    "PI_DADDY_RETAIN_NATIVE_SESSIONS",
    "PI_DADDY_NATIVE_SESSION_ROOT",
    "PI_DADDY_PUBLIC_EVIDENCE_DIR",
  ];
  t.after(() => names.forEach((name) => delete process.env[name]));
  for (const name of names) process.env[name] = "/somewhere";
  beAPrivateWindow(t);
  for (const name of names) assert.equal(process.env[name], undefined, name);
});
