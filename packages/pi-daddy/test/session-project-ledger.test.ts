import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { after, test } from "node:test";
import grantsExtension from "../extensions/grants.ts";
import { createGrantsSession, type GrantsSession } from "../extensions/session.ts";
import { getDashboardControlState, setAutoApproval } from "../extensions/session-auto-mode.ts";
import {
  beginExtensionLifecycle,
  bindReloadLifecycle,
  expectNewSession,
  rememberChildPublication,
} from "../extensions/reload-environment.ts";
import { grantStorePath, projectLedgerPath, saveGrant } from "../src/governance/grant-store.ts";
import { GRANT_ENV_KEYS } from "../src/kernel/propagation.ts";
import { sessionHooks } from "./session-hooks.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

/**
 * `/grants init` changes the running session as well as the next one.
 *
 * Breaks by: dropping the project-ledger argument in `runInit`, ignoring it in `adoptGrant`, or letting the
 * stored default replace an explicit PI_DADDY_LEDGER value.
 */
test("an invalid project store creates a refused governed session instead of a wildcard session", async () => {
  const cwd = await tempDir("grants-invalid-session-");
  const agentDir = await tempDir("grants-invalid-agent-");
  const originalCwd = process.cwd();
  const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
  const originalGrant = process.env.PI_DADDY_GRANT;
  const originalLedger = process.env.PI_DADDY_LEDGER;
  try {
    process.chdir(cwd);
    process.env.PI_CODING_AGENT_DIR = agentDir;
    delete process.env.PI_DADDY_GRANT;
    delete process.env.PI_DADDY_LEDGER;
    const path = grantStorePath(cwd);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify({ version: 99, cwd, grant: ["tool:read"] }));
    const session = createGrantsSession(undefined);
    assert.equal(session.governed, true);
    assert.deepEqual(session.inherited, []);
    assert.equal(session.mayDelegate, false);
    assert.equal(session.grantStoreRefusal?.reason, "unsupported-version");
    assert.equal(session.ledgerPath, projectLedgerPath(cwd), "the refusal itself has a durable project trail");
  } finally {
    process.chdir(originalCwd);
    originalAgentDir === undefined
      ? delete process.env.PI_CODING_AGENT_DIR
      : (process.env.PI_CODING_AGENT_DIR = originalAgentDir);
    originalGrant === undefined ? delete process.env.PI_DADDY_GRANT : (process.env.PI_DADDY_GRANT = originalGrant);
    originalLedger === undefined ? delete process.env.PI_DADDY_LEDGER : (process.env.PI_DADDY_LEDGER = originalLedger);
  }
});

test("owner-bound reload restores its root while a distinct owner keeps inherited child state", async () => {
  const cwd = await tempDir("grants-reload-root-"),
    agentDir = await tempDir("grants-reload-agent-");
  const originalCwd = process.cwd();
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR"] as const;
  const original = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    process.chdir(cwd);
    for (const key of keys) delete process.env[key];
    process.env.PI_CODING_AGENT_DIR = agentDir;
    await saveGrant(cwd, ["tool:read"]);
    const owner = {},
      first = createGrantsSession(undefined);
    let bound = bindReloadLifecycle(owner, first.reloadLifecycle);
    first.reconcileEnvironment(bound.environment, bound.lifecycle);
    first.publishChildEnv();
    assert.equal(process.env.PI_DADDY_DEPTH, "1", "the first owner publishes child-only state");
    assert.equal(process.env.PI_DADDY_EPISODE_ID, first.episodeId);

    const reloaded = createGrantsSession(undefined);
    bound = bindReloadLifecycle(owner, reloaded.reloadLifecycle);
    reloaded.reconcileEnvironment(bound.environment, bound.lifecycle);
    assert.equal(reloaded.depth, 0, "the same owner recovers its root rather than its child publication");
    assert.equal(reloaded.maxDepth, 4);
    assert.equal(reloaded.episodeId, first.episodeId, "a reload stays in the same episode");

    // A root replacement is accepted only when it is not a package publication from any owner.
    process.env.PI_DADDY_GRANT = "tool:read";
    delete process.env.PI_DADDY_DEPTH;
    process.env.PI_DADDY_MAX_DEPTH = "1";
    process.env.PI_DADDY_APPROVED = "tool:read@<delegate>";
    const narrowed = createGrantsSession(undefined);
    bound = bindReloadLifecycle(owner, narrowed.reloadLifecycle);
    narrowed.reconcileEnvironment(bound.environment, bound.lifecycle);
    assert.deepEqual(narrowed.inherited, ["tool:read"]);
    assert.equal(narrowed.maxDepth, 1);
    assert.ok(narrowed.inheritedApprovals.has("tool:read@<delegate>"));
    narrowed.publishChildEnv();

    const narrowedReload = createGrantsSession(undefined);
    bound = bindReloadLifecycle(owner, narrowedReload.reloadLifecycle);
    narrowedReload.reconcileEnvironment(bound.environment, bound.lifecycle);
    assert.deepEqual(narrowedReload.inherited, ["tool:read"], "reload keeps the explicit narrowing");
    assert.equal(narrowedReload.maxDepth, 1);
    assert.ok(narrowedReload.inheritedApprovals.has("tool:read@<delegate>"));

    process.env.PI_DADDY_EPISODE_ID = "malformed-child-value";
    const child = createGrantsSession(undefined);
    bound = bindReloadLifecycle({}, child.reloadLifecycle);
    child.reconcileEnvironment(bound.environment, bound.lifecycle);
    assert.equal(child.depth, 1, "a distinct owner starts from the published child state");
    assert.equal(child.maxDepth, 1);
    assert.match(child.episodeId, /^episode:[0-9a-f-]{36}$/i, "malformed inherited identity is never propagated");
  } finally {
    process.chdir(originalCwd);
    for (const key of keys) {
      const value = original.get(key);
      value === undefined ? delete process.env[key] : (process.env[key] = value);
    }
  }
});

test("only the exact successor that Pi names can recover launch inputs from the outgoing child publication", () => {
  const keys = ["PI_DADDY_DEPTH", "PI_DADDY_GRANT"] as const;
  const original = new Map(keys.map((key) => [key, process.env[key]]));
  const files = { previous: "/sessions/outgoing", target: "/sessions/next" };
  const bind = (replacement?: Partial<typeof files>) =>
    bindReloadLifecycle({}, beginExtensionLifecycle().lifecycle, replacement && { ...files, ...replacement })
      .environment;
  try {
    delete process.env.PI_DADDY_DEPTH;
    process.env.PI_DADDY_GRANT = "tool:read,tool:write";
    const { lifecycle } = beginExtensionLifecycle();
    process.env.PI_DADDY_DEPTH = "1";
    process.env.PI_DADDY_GRANT = "tool:read";
    rememberChildPublication(lifecycle);
    expectNewSession(lifecycle, files);
    for (const replacement of [undefined, { previous: undefined }, { target: "/sessions/other" }]) {
      const unrelated = bind(replacement);
      assert.equal(unrelated.PI_DADDY_DEPTH, "1");
      assert.equal(unrelated.PI_DADDY_GRANT, "tool:read");
    }
    assert.equal(bind({}).PI_DADDY_GRANT, "tool:read,tool:write");
    assert.equal(bind({}).PI_DADDY_DEPTH, "1", "the matched pair can be used only once");

    expectNewSession(lifecycle, files);
    const pending = beginExtensionLifecycle().lifecycle;
    process.env.PI_DADDY_GRANT = "";
    assert.equal(
      bindReloadLifecycle({}, pending, files).environment.PI_DADDY_GRANT,
      "",
      "a restriction during setup wins",
    );
    process.env.PI_DADDY_GRANT = "tool:read";
    assert.equal(bind({}).PI_DADDY_DEPTH, "1", "a refused handoff cannot be replayed");

    expectNewSession(lifecycle, files);
    const provisional = beginExtensionLifecycle().lifecycle;
    const other = beginExtensionLifecycle().lifecycle;
    process.env.PI_DADDY_GRANT = "";
    rememberChildPublication(other);
    expectNewSession(lifecycle, files);
    const interleaved = bindReloadLifecycle({}, provisional, files).environment;
    assert.equal(interleaved.PI_DADDY_DEPTH, "1", "a new publisher invalidates the outgoing owner's handoff");
    assert.equal(interleaved.PI_DADDY_GRANT, "", "the replacement cannot use the earlier provisional grant");
    expectNewSession(other, { ...files, target: undefined, previous: undefined });
    assert.equal(bind({ target: undefined, previous: undefined }).PI_DADDY_DEPTH, "1");
  } finally {
    for (const [key, value] of original) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});

/** A conversation begins in the window: Pi loads the extension anew and says why. `same` goes on under a new id. */
async function open(event: object, file: string | undefined, folder: string, same: object = {}, mode = "tui") {
  const hooks = sessionHooks();
  const session = createGrantsSession(undefined);
  const id = `${file}#${Math.random()}`;
  const sessionManager = Object.assign(same, {
    getSessionFile: () => file,
    getSessionId: () => id,
    getEntries: () => [],
    getBranch: () => [],
  });
  const api = { on: hooks.on, registerTool() {}, registerCommand() {} };
  const ctx = {
    cwd: folder,
    mode,
    hasUI: true,
    isProjectTrusted: () => true,
    sessionManager,
    ui: { notify() {}, setStatus() {}, setWidget() {}, select: async () => undefined },
    modelRegistry: { find: () => undefined },
  };
  grantsExtension(api as never, session);
  await hooks.get("session_start")(event, ctx);
  return { session, sessionManager, leave: (why: object) => hooks.get("session_shutdown")(why, ctx) };
}

// Breaks if a conversation that takes over the window is taken for a sub-agent of the one before it, or if one that
// Pi does not name as the successor is taken for a parent.
for (const [how, reason, next] of [
  ["/new", "new", {}],
  ["/fork or /clone", "fork", {}],
  ["/resume", "resume", {}],
  ["/resume of a conversation of another folder", "resume", { elsewhere: true }],
  ["/resume of the conversation that is already open", "resume", { file: "/sessions/first" }],
  ["/resume from a window without a saved conversation", "resume", { from: undefined }],
  ["/new in a window started with --no-session", "new", { from: undefined, file: undefined }],
  ["new_session from a program that drives Pi in RPC mode", "new", { mode: "rpc" }],
] as const)
  test(`${how} leaves a parent in the window`, async () => {
    const [cwd, elsewhere, agentDir] = await Promise.all(
      ["root", "other", "agent"].map((x) => tempDir(`replace-${x}-`)),
    );
    const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR"] as const;
    const original = new Map(keys.map((key) => [key, process.env[key]]));
    const originalCwd = process.cwd();
    try {
      process.chdir(cwd!);
      for (const key of keys) delete process.env[key];
      process.env.PI_CODING_AGENT_DIR = agentDir;
      await saveGrant(elsewhere!, ["tool:read"]);
      const from = "from" in next ? next.from : "/sessions/first";
      const target = "file" in next ? next.file : "/sessions/second";
      const mode = "mode" in next ? next.mode : "tui";
      const first = await open({ reason: "startup" }, from, cwd!, {}, mode);
      assert.equal(first.session.depth, 0);
      assert.equal(process.env.PI_DADDY_DEPTH, "1", "what its sub-agents would inherit is published");
      await first.leave({ reason, targetSessionFile: target });
      const folder = "elsewhere" in next ? elsewhere! : cwd!;
      const second = await open({ reason, previousSessionFile: from }, target, folder, {}, mode);
      assert.equal(second.session.depth, 0, "it recovers how Pi was started, not what the last one published");
      assert.equal(second.session.cwd, "elsewhere" in next ? elsewhere : cwd);
      assert.deepEqual(second.session.inherited, "elsewhere" in next ? ["tool:read"] : first.session.inherited);
      assert.equal(second.session.reloadLifecycle.projectMemoryOwner?.active(), mode === "tui", "memory follows it");
      assert.notEqual(second.session.episodeId, first.session.episodeId);
      const stranger = await open({ reason, previousSessionFile: from }, target, cwd!, {}, mode);
      assert.equal(stranger.session.depth, 1, "one successor for each conversation that leaves");
      await second.leave({ reason: "quit" });
      await stranger.leave({ reason: "quit" });
    } finally {
      process.chdir(originalCwd);
      for (const [key, value] of original) value === undefined ? delete process.env[key] : (process.env[key] = value);
    }
  });

// Breaks if the user switches Auto off and finds it on again in the conversation they go back to or branch off, or if
// `/new` or switching Auto on again stops leading back to the setting Pi was started with. With `--no-session` Pi names
// no file, and after /fork and /clone it goes on with the same conversation object.
for (const [how, launched, saved] of [
  ["Auto on by default", undefined, true],
  ["started with Auto on", "1", true],
  ["nothing saved, --no-session", undefined, false],
] as const)
  test(`Auto that was switched off stays off after resume, fork and clone (${how})`, async () => {
    const [cwd, agentDir] = await Promise.all(["root", "agent"].map((x) => tempDir(`auto-off-${x}-`)));
    const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR"] as const;
    const original = new Map(keys.map((key) => [key, process.env[key]]));
    const originalCwd = process.cwd();
    try {
      process.chdir(cwd!);
      for (const key of keys) delete process.env[key];
      process.env.PI_CODING_AGENT_DIR = agentDir;
      if (launched) process.env.PI_DADDY_AUTO_MODE = launched;
      const setting = { enabled: true, source: launched ? "environment" : "default" };
      const off = { enabled: false, source: "session" };
      let count = 0;
      let window = await open({ reason: "startup" }, saved ? "/sessions/0" : undefined, cwd!);
      const change = async (reason: string) => {
        const { sessionManager } = window;
        const previousSessionFile = sessionManager.getSessionFile();
        const same = reason === "fork" && !previousSessionFile;
        const targetSessionFile = same ? undefined : `/sessions/${++count}`;
        await window.leave({ reason, targetSessionFile });
        window = await open(
          { reason, previousSessionFile },
          targetSessionFile,
          cwd!,
          same ? sessionManager : undefined,
        );
        const { auto } = await getDashboardControlState(window.session);
        assert.equal(
          window.session.reloadLifecycle.projectMemoryOwner?.active(),
          auto.enabled,
          "memory goes with Auto",
        );
        return auto;
      };
      // Pi calls /clone a fork too. /resume leads to a saved conversation, so it comes last.
      const again = saved ? ["resume", "fork", "resume"] : ["fork", "fork", "resume"];
      for (const reason of saved ? ["resume", "fork"] : ["fork"])
        assert.deepEqual(await change(reason), setting, `${reason}, Auto on`);
      await setAutoApproval(window.session, false, "command");
      for (const reason of again) assert.deepEqual(await change(reason), off, `${reason}, Auto off`);
      await setAutoApproval(window.session, true, "command");
      assert.deepEqual(await change("resume"), setting, "switched on again");
      await setAutoApproval(window.session, false, "command");
      assert.deepEqual(await change("new"), setting, "/new");
      await window.leave({ reason: "quit" });
    } finally {
      process.chdir(originalCwd);
      for (const [key, value] of original) value === undefined ? delete process.env[key] : (process.env[key] = value);
    }
  });

test("actual extension reload is owned by its Pi API, not a same-process SDK child's environment", async () => {
  const cwd = await tempDir("grants-reload-lifecycle-"),
    agentDir = await tempDir("grants-reload-lifecycle-agent-");
  const originalCwd = process.cwd(),
    keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_VERBOSE"] as const;
  const original = new Map(keys.map((key) => [key, process.env[key]]));
  const makePi = (sessionManager: object) => {
    const hooks = new Map<string, any>(),
      active = new Set(["read", "bash", "edit", "write"]);
    return {
      hooks,
      api: {
        on: (name: string, handler: any) => hooks.set(name, handler),
        registerTool: () => {},
        registerCommand: () => {},
        getAllTools: () => [{ name: "read" }, { name: "delegate" }],
        getActiveTools: () => [...active],
        setActiveTools: (names: string[]) => {
          active.clear();
          names.forEach((name) => active.add(name));
        },
      },
      sessionManager,
    };
  };
  const start = async (pi: ReturnType<typeof makePi>) => {
    const notices: string[] = [];
    grantsExtension(pi.api as never);
    await pi.hooks.get("session_start")(
      {},
      {
        cwd,
        mode: "json",
        sessionManager: pi.sessionManager,
        ui: { notify: (message: string) => notices.push(message), select: async () => undefined },
        modelRegistry: { find: () => undefined },
      },
    );
    return notices.join("\n");
  };
  try {
    process.chdir(cwd);
    for (const key of keys) delete process.env[key];
    process.env.PI_CODING_AGENT_DIR = agentDir;
    process.env.PI_DADDY_VERBOSE = "1"; // the start-up report names the depth
    await saveGrant(cwd, ["tool:read", "tool:delegate"]);
    const manager = {},
      root = makePi(manager);
    await start(root); // publishes child depth 1
    // Reload identity is keyed to pi's SessionManager, not to a shutdown hook; the extension registers no shutdown
    // hook since 0.31.0, so a reload is exercised by starting a new API object against the same manager.
    const reloadedApi = makePi(manager);
    const reload = await start(reloadedApi);
    assert.match(reload, /depth 0\/4/, "Pi's stable SessionManager recovers root identity across a new API object");
    const child = makePi({});
    const childStart = await start(child);
    assert.match(childStart, /depth 1\/4/, "a different same-process SDK Pi session remains an inherited child");
  } finally {
    process.chdir(originalCwd);
    for (const key of keys) {
      const value = original.get(key);
      value === undefined ? delete process.env[key] : (process.env[key] = value);
    }
  }
});

test("adopting init's project ledger is live now, while an explicit environment value still wins", async () => {
  const cwd = await tempDir("grants-session-ledger-");
  const agentDir = await tempDir("grants-session-agent-");
  const originalCwd = process.cwd();
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR"] as const;
  const original = new Map(keys.map((key) => [key, process.env[key]]));

  try {
    process.chdir(cwd);
    for (const key of GRANT_ENV_KEYS) delete process.env[key];
    process.env.PI_CODING_AGENT_DIR = agentDir;

    const session = createGrantsSession(undefined);
    const ledger = projectLedgerPath(cwd);
    session.adoptGrant(["tool:read"], ledger);
    assert.deepEqual(
      session.inherited,
      ["tool:read"],
      "the first provider observation must intersect the adopted ceiling",
    );
    session.observed = true;
    session.observedTools = ["read"];
    session.adoptGrant(["tool:read", "tool:bash"], ledger);
    assert.deepEqual(session.ownGrant, ["tool:read"], "a late project choice still respects the observed tool surface");
    assert.equal(session.ledgerPath, ledger);
    assert.equal(process.env.PI_DADDY_LEDGER, ledger, "the next child inherits the same absolute ledger");

    const movedCwd = await tempDir("grants-session-moved-");
    const movedLedger = projectLedgerPath(movedCwd);
    session.adoptGrant(["tool:read"], movedLedger);
    assert.equal(
      session.ledgerPath,
      movedLedger,
      "a default this session published itself is not an explicit env override when init chooses the new cwd",
    );
    assert.equal(process.env.PI_DADDY_LEDGER, movedLedger);

    for (const key of GRANT_ENV_KEYS) delete process.env[key];
    const explicit = `${cwd}/operator.jsonl`;
    process.env.PI_DADDY_LEDGER = explicit;
    const overridden = createGrantsSession(undefined);
    overridden.adoptGrant(["tool:read"], ledger);
    assert.equal(overridden.ledgerPath, explicit, "init cannot replace an explicit current-session choice");
    assert.equal(process.env.PI_DADDY_LEDGER, explicit);

    for (const key of GRANT_ENV_KEYS) delete process.env[key];
    process.env.PI_DADDY_LEDGER = "";
    const disabled = createGrantsSession(undefined);
    disabled.adoptGrant(["tool:read"], ledger);
    assert.equal(disabled.ledgerPath, "", "an explicit empty value remains a one-run opt-out through init");
    assert.equal(process.env.PI_DADDY_LEDGER, "");
  } finally {
    process.chdir(originalCwd);
    for (const key of keys) {
      const value = original.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
