/**
 * What Daddy kept before it stopped keeping a second copy (AGENTS.md, decision of 2026-12-29): one question, nothing
 * deleted without a yes, and an end after 30 days only for what was written since.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  promises,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname, join, relative } from "node:path";
import { after, test } from "node:test";
import grantsExtension from "../extensions/grants.ts";
import { registerOldCopies } from "../extensions/old-copies.ts";
import { createGrantsSession } from "../extensions/session.ts";
import { deleteAged, firstStart, noteFirstStart } from "../src/governance/old-copies.ts";
import { openOperationArtifacts } from "../src/governance/operation-artifacts.ts";
import { ENV_PRIVATE_DIR } from "../src/kernel/env-names.ts";
import {
  activityTimelinePath,
  contextForksDir,
  initiativeStateDir,
  projectStateDir,
} from "../src/kernel/project-paths.ts";
import { GRANT_ENV_KEYS } from "../src/kernel/propagation.ts";
import { directorEvents } from "./director-fixture.ts";
import { sessionHooks } from "./session-hooks.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const DAY = 24 * 60 * 60 * 1_000;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const KEYS = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_CONTENT", ENV_PRIVATE_DIR] as const;

/** A computer with a profile and two projects, for the length of one test. */
async function computer(t: test.TestContext) {
  const root = realpathSync.native(await tempDir("old-copies-"));
  const saved = KEYS.map((key) => process.env[key]);
  t.after(() =>
    KEYS.forEach((key, i) => (saved[i] === undefined ? delete process.env[key] : (process.env[key] = saved[i]))),
  );
  for (const key of KEYS) delete process.env[key];
  const [agent, project, other] = ["agent", "project", "other"].map((name) => join(root, name)) as [
    string,
    string,
    string,
  ];
  for (const folder of [agent, project, other]) mkdirSync(folder);
  process.env.PI_CODING_AGENT_DIR = agent;
  const files = () =>
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
      .filter((path) => !path.startsWith("agent/pi-daddy/old-copies/"))
      .sort();
  return { root, agent, project, other, files };
}

/** One text as an older version kept it, in a file named after its digest. */
function text(folder: string, words: string): string {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, sha(words)), words);
  return join(folder, sha(words));
}
const inProfile = (cwd: string) => join(dirname(activityTimelinePath(cwd)), "content");
const inProject = (cwd: string) => join(projectStateDir(cwd), "content");

/** The folder of a report that was admitted `days` ago. */
function report(agent: string, id: string, days: number, finished = true): string {
  const owner = { sessionId: "conversation", cwd: "/work/app" };
  const cwd = process.platform === "win32" ? "C:\\work\\app" : owner.cwd;
  const store = openOperationArtifacts(agent, { ...owner, cwd });
  const request = {
    operationId: id,
    executionId: `exec:${id}`,
    requestDigest: "a".repeat(64),
    cwd,
    workspaceId: null,
  };
  store.admit(request);
  if (finished) {
    const words = `Report ${id}`;
    const final = {
      state: "complete" as const,
      sessionId: "child",
      messageId: "m",
      leafId: "l",
      sha256: sha(words),
    };
    const at = new Date().toISOString();
    store.finish(request, {
      operation: {
        operationId: id,
        executionId: request.executionId,
        cwd,
        workspaceId: null,
        state: "settled",
        startedAt: at,
        updatedAt: at,
        runtime: { work: "succeeded", final, cleanup: { state: "settled" } },
      },
      final: { ...final, text: words },
    });
  }
  const folder = join(agent, "pi-daddy", "operation-results", sha(JSON.stringify([owner.sessionId, cwd])), sha(id));
  const admission = JSON.parse(readFileSync(join(folder, "admission.json"), "utf8"));
  const then = new Date(Date.now() - days * DAY);
  writeFileSync(
    join(folder, "admission.json"),
    `${JSON.stringify({ ...admission, admittedAt: then.toISOString() })}\n`,
  );
  for (const name of readdirSync(folder)) utimesSync(join(folder, name), then, then);
  utimesSync(folder, then, then);
  return folder;
}

/** A conversation that was copied for a sub-agent `days` ago and left behind by a killed window. */
function copiedConversation(agent: string, id: string, days: number): string {
  const path = join(contextForksDir(agent), `fork-${id}`, "conversation.jsonl");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "everything that was said\n");
  const then = new Date(Date.now() - days * DAY);
  utimesSync(path, then, then);
  utimesSync(dirname(path), then, then);
  return path;
}

const QUIET = 20;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(what: () => boolean): Promise<void> {
  for (const end = Date.now() + 3_000; Date.now() < end && !what();) await sleep(5);
  assert.ok(what(), "it did not happen within three seconds");
}

/** One start of Pi with this package. `answer` is what the person does with a question: it stays open without one. */
async function openWindow(
  cwd: string,
  options: {
    answer?: (choices: string[]) => string | undefined;
    mode?: string;
    session?: object;
    events?: ReturnType<typeof directorEvents>["events"];
  } = {},
) {
  const { mode = "tui", answer } = options;
  const hooks = sessionHooks();
  const commands = new Map<string, { handler(args: string, ctx: unknown): Promise<void> }>();
  const listeners = new Set<(data: string) => { consume?: boolean } | undefined>();
  const asked: string[] = [],
    said: string[] = [];
  const window = { asked, said, editor: "", idle: true, choose: (_choice?: string) => {} };
  const ui = {
    notify: (message: string) => void said.push(message),
    setStatus() {},
    getEditorText: () => window.editor,
    setEditorText: (words: string) => void (window.editor = words),
    onTerminalInput(listener: (data: string) => { consume?: boolean } | undefined) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    select: (title: string, choices: string[]) => {
      asked.push(title);
      if (answer) return Promise.resolve(answer(choices));
      return new Promise<string | undefined>((done) => (window.choose = done));
    },
  };
  const ctx = {
    cwd,
    mode,
    hasUI: mode === "tui" || mode === "rpc",
    ui,
    isIdle: () => window.idle,
    hasPendingMessages: () => false,
  };
  const start = registerOldCopies(
    {
      on: hooks.on,
      registerCommand: (name: string, command: never) => void commands.set(name, command),
      events: options.events,
    } as never,
    { depth: 0, ...options.session } as never,
    QUIET,
  );
  start(ctx as never);
  return Object.assign(window, {
    /** True when the question took the key, so that Pi's box does not see it. */
    key: (data: string) => [...listeners].map((listener) => listener(data)?.consume).includes(true),
    emit: (name: string) => hooks.get(name)({}, ctx),
    command: (name = "daddy-delete-old-copies") => commands.get(name)!.handler("", ctx),
    close: () => hooks.get("session_shutdown")({ reason: "quit" }, ctx),
  });
}
const keep = (choices: string[]) => choices.find((choice) => /^Keep/.test(choice));
const remove = (choices: string[]) => choices.find((choice) => /^Delete/.test(choice));

// Breaks if Daddy opens its question beside Director, says the line at every start, or if anything goes without a yes.
test("when Director leads, it says one line about old copies and Daddy asks nothing", async (t) => {
  const pc = await computer(t);
  text(inProfile(pc.project), "a question");
  text(inProject(pc.other), "an older question");
  report(pc.agent, "old", 3);
  const before = pc.files();
  const told: string[][] = [];
  const events = () =>
    directorEvents(
      () => true,
      (...line) => told.push(line) > 0,
    ).events;
  const start = async (cwd: string, options: Parameters<typeof openWindow>[1]) => {
    const window = await openWindow(cwd, { answer: remove, ...options });
    await sleep(QUIET * 5);
    await window.close();
    assert.deepEqual(window.asked, []);
    assert.deepEqual(window.said, []);
    return told.splice(0);
  };
  const line = (what: string) => [
    `Older versions of Daddy left copies: ${what}. They stay. /daddy-delete-old-copies deletes them.`,
    "info",
  ];
  const both = line("1 text from your conversations and 1 report of a sub-agent (2 KB)");
  assert.deepEqual(await start(pc.project, { events: events() }), [both]);
  assert.deepEqual(await start(pc.project, { events: events() }), [], "not again");
  assert.deepEqual(await start(pc.project, {}), [], "nor does Daddy ask once Director is gone");
  const own = line("1 text from your conversations (1 KB)");
  assert.deepEqual(await start(pc.other, { events: events() }), [own], "once for a project with its own");
  assert.deepEqual(await start(pc.other, { events: events() }), []);
  assert.deepEqual(pc.files(), before);

  for (const answer of [keep, () => undefined, remove]) {
    assert.deepEqual(pc.files(), before);
    const window = await openWindow(pc.project, { answer, events: events() });
    await window.command();
    await window.close();
    assert.equal(window.asked.length, 1, "the command asks for a yes also when Director leads");
  }
  assert.equal(
    pc.files().some((path) => path.startsWith("agent/")),
    false,
    "after the yes they are gone",
  );
});

// Breaks if Daddy asks after all when Director leads but does not take the line, or if that uses up the one question.
test("when Director does not take the line, Daddy is silent and a later window without Director asks", async (t) => {
  const failing = () => {
    throw new Error("not ready");
  };
  for (const tell of [undefined, () => false, () => undefined, failing]) {
    const pc = await computer(t);
    text(inProfile(pc.project), "a question");
    const before = pc.files();
    let leads = false;
    const led = await openWindow(pc.project, { answer: remove, events: directorEvents(() => leads, tell).events });
    leads = true; // Director takes the window over before Daddy has found a pause to speak in.
    await sleep(QUIET * 5);
    await led.close();
    assert.deepEqual([led.asked, led.said], [[], []]);
    assert.deepEqual(pc.files(), before);
    const later = await openWindow(pc.project, {
      answer: keep,
      events: directorEvents(
        () => false,
        () => true,
      ).events,
    });
    await until(() => later.asked.length > 0);
    await later.close();
    assert.deepEqual(pc.files(), before);
  }
});

// Breaks if anything but the word "Delete" deletes, or if a later start asks again.
test("old copies stay after No, Escape and closing", async (t) => {
  for (const [name, answer] of [
    ["No", keep],
    ["Escape", () => undefined],
    ["closing", undefined],
  ] as const) {
    const pc = await computer(t);
    text(inProfile(pc.project), "a question");
    text(inProject(pc.project), "an older question");
    report(pc.agent, "old", 3);
    const before = pc.files();
    const first = await openWindow(pc.project, { answer });
    await until(() => first.asked.length > 0);
    assert.match(first.asked[0]!, /2 texts from your conversations and 1 report of a sub-agent/, name);
    if (answer) await until(() => first.said.some((line) => line.includes("/daddy-delete-old-copies")));
    await first.close();
    const second = await openWindow(pc.project, { answer: remove });
    await sleep(QUIET * 5);
    await second.close();
    assert.deepEqual(second.asked, [], `${name}: it does not ask again`);
    assert.deepEqual(pc.files(), before, name);
  }
});

// Breaks if "Delete" takes more than was counted: another project's folder, files that are no texts, a job that still
// runs, a report another feature needs, something behind a link, or a text that came after the question.
test("Delete takes what the question counted and nothing else", async (t) => {
  const pc = await computer(t);
  const outside = text(join(pc.root, "outside", "content"), "not Daddy's");
  mkdirSync(join(pc.agent, "pi-daddy", "activity"), { recursive: true });
  symlinkSync(join(pc.root, "outside"), join(pc.agent, "pi-daddy", "activity", "link"), "junction");
  const gone = [
    text(inProfile(pc.project), "a question"),
    text(inProfile(pc.other), "a question in another project"),
    text(inProject(pc.project), "an older question"),
    copiedConversation(pc.agent, "old", 3),
    join(report(pc.agent, "old", 3), "final.txt"),
    join(report(pc.agent, "abandoned", 3, false), "admission.json"),
  ];
  const stays = [
    outside,
    text(inProject(pc.other), "in a project that is not open"),
    copiedConversation(pc.agent, "running", 0),
    join(report(pc.agent, "running", 0, false), "admission.json"),
    join(report(pc.agent, "needed", 3), "final.txt"),
  ];
  for (const name of ["activity.jsonl", "content/notes.txt"]) {
    stays.push(join(dirname(inProfile(pc.project)), name));
    writeFileSync(stays.at(-1)!, "not a text of a conversation\n");
  }
  const needed = JSON.parse(readFileSync(join(dirname(stays[4]!), "admission.json"), "utf8"));
  mkdirSync(initiativeStateDir(pc.agent), { recursive: true });
  writeFileSync(
    join(initiativeStateDir(pc.agent), `${sha("initiative")}.json`),
    JSON.stringify({ tasks: [{ attempts: [{ owner: needed.owner, operationId: "needed" }] }] }),
  );

  const window = await openWindow(pc.project);
  await until(() => window.asked.length > 0);
  assert.match(window.asked[0]!, /4 texts from your conversations and 2 reports of sub-agents/);
  const later = text(inProfile(pc.project), "written while the question was open");
  window.choose(remove(["Keep them", "Delete them"]));
  await until(() => window.said.some((line) => /^Deleted/.test(line)));
  await window.close();
  for (const path of gone) assert.equal(existsSync(path), false, path);
  for (const path of [...stays, later]) assert.ok(existsSync(path), path);
  assert.equal(existsSync(dirname(gone[4]!)), false, "no empty folder is left of a report");
});

// Breaks if the date of the first start is ignored: old reports would go without a yes.
test("a report from before the new version is never deleted by age", async (t) => {
  const pc = await computer(t);
  const old = report(pc.agent, "old", 400);
  await deleteAged();
  assert.ok(existsSync(old), "without a noted date nothing goes");
  noteFirstStart();
  const noted = firstStart()!;
  assert.ok(Math.abs(noted - Date.now()) < 60_000);
  await deleteAged(noted + 1_000 * DAY);
  assert.ok(existsSync(join(old, "final.txt")));
  noteFirstStart();
  assert.equal(firstStart(), noted, "the date never moves");
  writeFileSync(join(pc.agent, "pi-daddy", "old-copies", "first-start"), "?\n");
  await deleteAged(noted + 1_000 * DAY);
  assert.ok(existsSync(join(old, "final.txt")), "nor with a date nobody can read");
});

test("a report written since then goes 30 days after its job began", async (t) => {
  const pc = await computer(t);
  noteFirstStart();
  const path = join(pc.agent, "pi-daddy", "old-copies", "first-start");
  writeFileSync(path, `${new Date(Date.now() - 100 * DAY).toISOString()}\n`);
  const stays = [
    join(report(pc.agent, "before", 101), "final.txt"),
    join(report(pc.agent, "under", 29), "final.txt"),
    copiedConversation(pc.agent, "before", 101),
    copiedConversation(pc.agent, "under", 29),
  ];
  const goes = [
    report(pc.agent, "over", 31),
    report(pc.agent, "unfinished", 31, false),
    dirname(copiedConversation(pc.agent, "over", 31)),
  ];
  const window = await openWindow(pc.project);
  await until(() => !goes.some(existsSync));
  await window.close();
  for (const path of stays) assert.ok(existsSync(path), path);
});

// Breaks if the date goes before the words: a window that closes in between would leave a report nobody deletes.
test("a deletion that was cut short is finished by the next start", async (t) => {
  const pc = await computer(t);
  noteFirstStart();
  writeFileSync(
    join(pc.agent, "pi-daddy", "old-copies", "first-start"),
    `${new Date(Date.now() - 100 * DAY).toISOString()}\n`,
  );
  const folder = report(pc.agent, "over", 31);
  const deleted: string[] = [];
  const { unlink } = promises;
  const { mock } = t.mock.method(promises, "unlink", async (path: string) => {
    deleted.push(basename(path));
    if (deleted.length === 1) return unlink(path);
    throw Error("the window was closed here");
  });
  syncBuiltinESMExports();
  await deleteAged();
  mock.restore();
  syncBuiltinESMExports();
  assert.notEqual(deleted[0], "admission.json");
  assert.ok(existsSync(join(folder, "admission.json")));
  await deleteAged();
  assert.equal(existsSync(folder), false);
});

// Breaks if the start is judged before Daddy knows whose it is: after /new the window looks like a sub-agent at first.
test("the next conversation in a window is an ordinary one too", async (t) => {
  const pc = await computer(t);
  noteFirstStart();
  writeFileSync(
    join(pc.agent, "pi-daddy", "old-copies", "first-start"),
    `${new Date(Date.now() - 100 * DAY).toISOString()}\n`,
  );
  const open = async (event: object, file: string) => {
    const hooks = sessionHooks();
    const ctx = {
      cwd: pc.project,
      mode: "tui",
      hasUI: true,
      isProjectTrusted: () => true,
      sessionManager: {
        getSessionFile: () => file,
        getSessionId: () => file,
        getEntries: () => [],
        getBranch: () => [],
      },
      ui: { notify() {}, setStatus() {}, setWidget() {}, select: async () => undefined },
      modelRegistry: { find: () => undefined },
    };
    const api = { on: hooks.on, registerTool() {}, registerCommand() {} };
    grantsExtension(api as never, createGrantsSession(undefined));
    await hooks.get("session_start")(event, ctx);
    return (why: object) => hooks.get("session_shutdown")(why, ctx);
  };
  const one = report(pc.agent, "one", 31);
  const leave = await open({ reason: "startup" }, "/sessions/first");
  await until(() => !existsSync(one));
  const two = report(pc.agent, "two", 31);
  await leave({ reason: "new", targetSessionFile: "/sessions/second" });
  const quit = await open({ reason: "new", previousSessionFile: "/sessions/first" }, "/sessions/second");
  await until(() => !existsSync(two));
  await quit({ reason: "quit" });
});

// Breaks if the question reaches a program, a sub-agent or a private window.
test("only a window with a person is asked, and only an ordinary one", async (t) => {
  const pc = await computer(t);
  const kept = text(inProfile(pc.project), "a question");
  const nobody = async (options: Parameters<typeof openWindow>[1]) => {
    const window = await openWindow(pc.project, { answer: remove, ...options });
    const { mock } = t.mock.method(console, "error", (line: string) => window.said.push(line));
    await sleep(QUIET * 5);
    await window.command();
    mock.restore();
    await window.close();
    assert.deepEqual(window.asked, [], JSON.stringify(options));
    assert.match(window.said.join("\n"), /^(?:pi-daddy: )?Nothing was deleted\..*normal window.*$/);
    assert.ok(existsSync(kept));
  };
  for (const mode of ["print", "json", "rpc"]) await nobody({ mode });
  await nobody({ session: { depth: 1 } });
  await nobody({ session: { ownExecutionId: "exec:child" } });
  process.env[ENV_PRIVATE_DIR] = join(pc.root, "private");
  await nobody({});
  delete process.env[ENV_PRIVATE_DIR];
  const window = await openWindow(pc.project, { answer: keep });
  await until(() => window.asked.length > 0);
  await window.close();
});

// Breaks if a second project asks about the profile again, or does not ask about its own texts.
test("a project opened later that still has some asks once itself", async (t) => {
  const pc = await computer(t);
  const inOther = text(inProject(pc.other), "from version 0.60");
  const first = await openWindow(pc.project, { answer: remove });
  await sleep(QUIET * 5);
  await first.close();
  assert.deepEqual(first.asked, [], "there is nothing to ask about");
  const kept = text(inProfile(pc.project), "kept since, because the setting asks for it");
  const second = await openWindow(pc.other, { answer: remove });
  await until(() => second.said.some((line) => /^Deleted/.test(line)));
  await second.close();
  assert.equal(second.asked.length, 1);
  assert.match(second.asked[0]!, /1 text from your conversations/);
  assert.equal(existsSync(inOther), false);
  assert.ok(existsSync(kept));
  text(inProject(pc.other), "again");
  const third = await openWindow(pc.other, { answer: remove });
  await sleep(QUIET * 5);
  await third.close();
  assert.deepEqual(third.asked, []);
});

// Breaks if a project is told by the way its path is written: a window opened in c:\ would ask about C:\ again.
test("another way to write its path does not make another project", async (t) => {
  const pc = await computer(t);
  const kept = text(inProject(pc.project), "from version 0.60");
  const first = await openWindow(pc.project, { answer: keep });
  await until(() => first.said.some((line) => line.includes("/daddy-delete-old-copies")));
  await first.close();
  const link = join(pc.root, "link");
  symlinkSync(pc.project, link, "junction");
  const other = process.platform === "win32" ? [pc.project.toUpperCase(), pc.project.toLowerCase()] : [];
  for (const cwd of [link, ...other]) {
    const window = await openWindow(cwd, { answer: remove });
    await sleep(QUIET * 5);
    await window.close();
    assert.deepEqual(window.asked, [], cwd);
  }
  assert.ok(existsSync(kept));
});

// Breaks if closing cuts the deletion short: the person said yes, and nobody would ask about the rest again.
test("a window that is closed right after Delete finishes the deletion first", async (t) => {
  const pc = await computer(t);
  for (const words of ["one", "two", "three"]) text(inProfile(pc.project), words);
  const { unlink } = promises;
  const { mock } = t.mock.method(promises, "unlink", async (path: string) => {
    await sleep(QUIET);
    return unlink(path);
  });
  syncBuiltinESMExports();
  t.after(() => {
    mock.restore();
    syncBuiltinESMExports();
  });
  const window = await openWindow(pc.project);
  await until(() => window.asked.length > 0);
  window.choose(remove(["Keep them", "Delete them"]));
  await sleep(QUIET / 2);
  await window.close();
  assert.deepEqual(pc.files(), []);
});

// Breaks if the question opens over what the person is doing, or if its box takes their letters.
test("the question waits for a pause and keeps what is typed into it", async (t) => {
  const pc = await computer(t);
  const kept = text(inProfile(pc.project), "a question");
  const window = await openWindow(pc.project);
  window.idle = false;
  await sleep(QUIET * 3);
  assert.deepEqual(window.asked, [], "Pi is working");
  window.idle = true;
  window.editor = "half a sentence";
  await sleep(QUIET * 3);
  assert.deepEqual(window.asked, [], "a message is being written");
  window.editor = "";
  assert.equal(window.key("x"), false, "while it waits it only listens");
  await sleep(QUIET * 3);
  assert.deepEqual(window.asked, [], "someone is at the keys");
  await window.emit("agent_start");
  await window.emit("agent_settled");
  window.key("\x1b[I"); // The terminal says that it has the focus, which is no key.
  await window.emit("ui_prompt_start");
  await sleep(QUIET * 3);
  assert.deepEqual(window.asked, [], "another question is open");
  window.key("\r");
  await window.emit("ui_prompt_end");
  await until(() => window.asked.length > 0);

  for (const letter of "ok jj") assert.equal(window.key(letter), true);
  assert.equal(window.key("\x7f"), true);
  assert.equal(window.key("\r"), true, "the end of a sentence is no answer");
  assert.equal(window.key("\x1b[B"), false, "arrows belong to the box");
  assert.equal(window.key("\r"), false, "and so does Enter after them");
  window.choose(undefined);
  await until(() => window.editor !== "");
  assert.equal(window.editor, "ok j");
  await window.close();
  assert.ok(existsSync(kept));
});

// Breaks if only plain letters count as typing. xterm, tmux, VS Code and others send a capital letter, "?" or a quote as
// a code: it would be lost, and the Enter after it would answer the question.
test("letters that a terminal sends as codes are typing too", async (t) => {
  const pc = await computer(t);
  text(inProfile(pc.project), "a question");
  const window = await openWindow(pc.project);
  await until(() => window.asked.length > 0);
  const keys = [
    "\x1b[27;2;87~",
    "hy",
    "\x1b[27;2;63~",
    "\x1b[97:65;2u",
    "\x1b[98u",
    "\x1b[8364;1:1u",
    "x",
    "\x1b[127u",
  ];
  for (const key of keys) assert.equal(window.key(key), true, JSON.stringify(key));
  assert.equal(window.key("\x1b[98;1:3u"), false, "a key that is let go types nothing");
  assert.equal(window.key("\r"), true, "the end of a sentence is no answer");
  assert.equal(window.key("\x1b[27;5;99~"), false, "Ctrl+C belongs to the box");
  assert.equal(window.key("\x1b[27u"), false, "and so does Escape");
  window.choose(undefined);
  await until(() => window.editor !== "");
  assert.equal(window.editor, "Why?Ab\u20ac");
  await window.close();
});

// Breaks if the command deletes without asking, or if the question comes on top of it.
test("the command asks again and says what it did", async (t) => {
  const pc = await computer(t);
  const window = await openWindow(pc.project, { answer: undefined });
  await window.command();
  assert.match(window.said.at(-1)!, /no old copies/i);
  const old = text(inProfile(pc.project), "a question");
  const asking = window.command();
  await until(() => window.asked.length > 0);
  window.choose(keep(["Keep them", "Delete them"]));
  await asking;
  assert.ok(existsSync(old));
  const again = window.command();
  await until(() => window.asked.length > 1);
  window.choose(remove(["Keep them", "Delete them"]));
  await again;
  assert.equal(existsSync(old), false);
  assert.match(window.said.at(-1)!, /^Deleted 1 text from your conversations/);
  await window.close();
  assert.equal(window.asked.length, 2);
});

// Breaks if somebody who asked for kept words loses the new ones with the old ones.
test("with the setting on, only copies from before the new version are old", async (t) => {
  const pc = await computer(t);
  process.env.PI_DADDY_ACTIVITY_CONTENT = "on";
  const old = text(inProfile(pc.project), "a question");
  utimesSync(old, new Date(Date.now() - DAY), new Date(Date.now() - DAY));
  const window = await openWindow(pc.project, { answer: remove });
  await until(() => window.said.some((line) => /^Deleted/.test(line)));
  const wanted = text(inProfile(pc.project), "kept on purpose");
  utimesSync(wanted, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
  await window.command();
  assert.match(window.said.at(-1)!, /no old copies/i);
  await window.close();
  assert.equal(existsSync(old), false);
  assert.ok(existsSync(wanted));
  rmSync(wanted);
});
