import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chmod, mkdir, readFile, writeFile, rename, symlink } from "node:fs/promises";
import { join } from "node:path";
import { ChildFinalCapture, capturedFinalSession } from "../src/executors/child-final.ts";
import { installPiScript } from "./pi-fixture.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
after(cleanupTempDirs);
import {
  readNativeSession,
  parseNativeSessionBytes,
  ENV_NATIVE_SESSION_ROOT,
  MAX_NATIVE_SESSION_BYTES,
} from "../src/governance/native-session.ts";
import {
  beginExecutionRetention,
  drainExecutionRetention,
  parseExecutionRetentionManifest,
} from "../src/governance/execution-retention.ts";
import { executePlannedChild } from "../extensions/execute-child.ts";
import { planDelegation } from "../src/kernel/delegate.ts";
import { pathToFileURL } from "node:url";
// Optional exact installed package path qualifies native file formats without loading a model.
const nativeModule = process.env.PI_DADDY_NATIVE_SESSION_PACKAGE
  ? pathToFileURL(join(process.env.PI_DADDY_NATIVE_SESSION_PACKAGE, "dist/core/session-manager.js")).href
  : new URL("core/session-manager.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
const identity = {
  executionId: "exec:fixture",
  parentExecutionId: "exec:parent",
  childId: "reused",
  toolCallId: "call:exact",
  executor: "process" as const,
  taskDigest: "a".repeat(64),
  definitionDigest: null,
  configurationDigest: "b".repeat(64),
  workspaceId: null,
};
const outcome = { code: 0, signal: null, timedOut: false, aborted: false, truncated: false, failed: false };
function assistant() {
  return {
    role: "assistant" as const,
    content: [{ type: "text" as const, text: "native fixture; no model called" }],
    api: "openai-responses" as const,
    provider: "fixture",
    model: "fixture",
    stopReason: "stop" as const,
    timestamp: 1788888888000,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}
async function native() {
  const root = await tempDir("native-session-");
  await chmod(root, 0o700);
  const { SessionManager } = await import(nativeModule);
  const manager = SessionManager.create(root, root);
  const first = manager.appendMessage({ role: "user", content: "fixture", timestamp: 1788888888000 });
  const last = manager.appendMessage(assistant());
  return { root, manager, path: manager.getSessionFile()!, first, last };
}

test("installed SessionManager creates real header and parent linkage without any model runtime", async () => {
  const f = await native();
  const raw = await readFile(f.path);
  const header = JSON.parse(raw.toString().split("\n")[0]);
  assert.deepEqual(header, JSON.parse(JSON.stringify(f.manager.getHeader())));
  const parsed = await readNativeSession({ path: f.path, source: "pi-session-file", allowedRoot: f.root });
  assert.equal(parsed.observation.status, "verified");
  assert.equal(parsed.observation.sessionId, f.manager.getSessionId());
  assert.deepEqual(parsed.bytes, raw);
  assert.equal(parsed.observation.lastPersistedEntryId, f.last);
  assert.equal(parsed.observation.branchState, "unknown");
  assert.equal(parsed.observation.branchLeafId, null);
  f.manager.newSession({ parentSession: f.path });
  f.manager.appendMessage(assistant());
  const child = await readNativeSession({
    path: f.manager.getSessionFile()!,
    source: "pi-session-manager",
    manager: f.manager,
    allowedRoot: f.root,
  });
  assert.equal(child.observation.parentSessionPath, f.path);
  assert.notEqual(child.observation.sessionId, parsed.observation.sessionId);
});

test("a live native branch can differ from the identical persisted session bytes", async () => {
  const f = await native(),
    raw = await readFile(f.path);
  f.manager.branch(f.first);
  assert.deepEqual(await readFile(f.path), raw, "native branch() does not persist the leaf pointer");
  const unknown = await readNativeSession({ path: f.path, source: "pi-session-file", allowedRoot: f.root });
  assert.equal(unknown.observation.branchLeafId, null);
  const live = await readNativeSession({
    path: f.path,
    source: "pi-session-manager",
    manager: f.manager,
    allowedRoot: f.root,
  });
  assert.equal(live.observation.branchState, "observed");
  assert.equal(live.observation.branchLeafId, f.first);
  assert.equal(live.observation.lastPersistedEntryId, f.last);
  f.manager.resetLeaf();
  const reset = await readNativeSession({
    path: f.path,
    source: "pi-session-manager",
    manager: f.manager,
    allowedRoot: f.root,
  });
  assert.equal(reset.observation.branchState, "observed");
  assert.equal(reset.observation.branchLeafId, null);
});

test("missing, partial, invalid-parent and duplicate native bytes stay explicitly incomplete", async () => {
  const f = await native(),
    raw = await readFile(f.path);
  const missing = await readNativeSession({
    path: join(f.root, "absent.jsonl"),
    source: "pi-session-file",
    allowedRoot: f.root,
  });
  assert.equal(missing.observation.status, "missing");
  assert.equal(missing.bytes, undefined);
  const interruptedUtf8 = Buffer.concat([raw, Buffer.from('{"type":"message","text":"'), Buffer.from([0xe4, 0xbd])]);
  const interrupted = parseNativeSessionBytes(interruptedUtf8, { path: f.path, source: "pi-session-file" });
  assert.deepEqual(
    interrupted.bytes,
    interruptedUtf8,
    "a valid native header admits the interrupted raw bytes without lossy decoding",
  );
  assert.equal(interrupted.observation.status, "truncated");
  const partial = parseNativeSessionBytes(raw.subarray(0, -2), { path: f.path, source: "pi-session-file" });
  assert.equal(partial.observation.status, "truncated");
  assert.equal(partial.observation.branchLeafId, null);
  assert.ok(partial.bytes);
  const bad = Buffer.from(
    raw.toString() +
      JSON.stringify({ type: "message", id: "new", parentId: "absent", timestamp: new Date().toISOString() }) +
      "\n",
  );
  assert.equal(parseNativeSessionBytes(bad, { path: f.path, source: "pi-session-file" }).observation.status, "invalid");
  const duplicate = raw.toString().replace('"version":3', '"version":2,"version":3');
  assert.equal(
    parseNativeSessionBytes(Buffer.from(duplicate), { path: f.path, source: "pi-session-file" }).bytes,
    undefined,
  );
  assert.equal(
    parseNativeSessionBytes(raw, { path: f.path, source: "pi-session-file", expectedSessionId: "other" }).observation
      .status,
    "changed",
  );
});

test("private-root restrictions reject session aliases and do not harvest arbitrary files", async () => {
  const f = await native();
  const outside = await tempDir("outside-session-");
  assert.equal(
    (await readNativeSession({ path: f.path, source: "pi-session-file", allowedRoot: outside })).observation.status,
    "unsupported",
  );
  const alias = join(f.root, "alias.jsonl");
  await symlink(f.path, alias);
  assert.equal(
    (await readNativeSession({ path: alias, source: "pi-session-file", allowedRoot: f.root })).observation.status,
    "unsupported",
  );
  const auth = join(f.root, "not-a-session.jsonl");
  await writeFile(auth, '{"access_token":"fixture-not-a-real-credential"}\n');
  assert.equal(
    (await readNativeSession({ path: auth, source: "pi-session-file", allowedRoot: f.root })).bytes,
    undefined,
  );
  await chmod(f.root, 0o755);
  assert.equal(
    (await readNativeSession({ path: f.path, source: "pi-session-file", allowedRoot: f.root })).observation.status,
    "unsupported",
  );
});

test("replaced native files quarantine the current reference while retaining previous blob bytes", async () => {
  const f = await native();
  const archive = await tempDir("native-archive-");
  const prior = process.env[ENV_NATIVE_SESSION_ROOT];
  process.env[ENV_NATIVE_SESSION_ROOT] = f.root;
  try {
    const h = beginExecutionRetention(identity, archive);
    h.observeSession({ source: "pi-session-file", value: f.path });
    const firstPath = (await h.flush()).manifestPath!;
    const first = parseExecutionRetentionManifest(await readFile(firstPath, "utf8"));
    assert.equal(first.nativeSession.status, "verified");
    const bytes = await readFile(f.path);
    await rename(f.path, f.path + ".historical");
    await writeFile(f.path, bytes);
    h.observeSession({ source: "pi-session-file", value: f.path });
    h.finish(outcome);
    await h.flush();
    const second = parseExecutionRetentionManifest(await readFile(firstPath, "utf8"));
    assert.equal(second.nativeSession.status, "changed");
    assert.equal(second.content.session.status, "missing");
    assert.equal(second.native.sessionId, null);
    assert.equal(first.nativeSession.status, "verified");
    assert.deepEqual(await readFile(join(firstPath, "..", first.content.session.path!)), bytes);
  } finally {
    prior === undefined ? delete process.env[ENV_NATIVE_SESSION_ROOT] : (process.env[ENV_NATIVE_SESSION_ROOT] = prior);
  }
});

test("native observation detaches queued references and explicitly records coalesced reference loss", async () => {
  const f = await native(),
    archive = await tempDir("queued-native-archive-");
  const prior = process.env[ENV_NATIVE_SESSION_ROOT];
  process.env[ENV_NATIVE_SESSION_ROOT] = f.root;
  try {
    const h = beginExecutionRetention(identity, archive),
      reference = { source: "pi-session-file" as const, value: f.path };
    h.observeSession(reference);
    reference.value = join(f.root, "absent.jsonl");
    h.finish(outcome);
    const path = (await h.flush()).manifestPath!;
    const m = parseExecutionRetentionManifest(await readFile(path, "utf8"));
    assert.equal(
      m.nativeSession.status,
      "verified",
      "later caller mutation cannot redirect an already-observed reference",
    );
    const dropped = beginExecutionRetention(identity, archive);
    dropped.observeSession({ source: "pi-session-file", value: join(f.root, "absent.jsonl") });
    dropped.observeSession({ source: "pi-session-file", value: f.path });
    dropped.finish(outcome);
    const d = parseExecutionRetentionManifest(await readFile((await dropped.flush()).manifestPath!, "utf8"));
    assert.ok(d.coverage.losses.includes("native-session-reference-coalesced"));
  } finally {
    prior === undefined ? delete process.env[ENV_NATIVE_SESSION_ROOT] : (process.env[ENV_NATIVE_SESSION_ROOT] = prior);
  }
});

test("the governed process seam retains actual private SessionManager bytes from an explicit host target", async () => {
  const f = await native(),
    archive = await tempDir("process-native-archive-");
  const bin = join(f.root, "bin");
  await mkdir(bin);
  const module = nativeModule;
  await installPiScript(
    bin,
    `#!${process.execPath}\n(async()=>{const {SessionManager}=await import(${JSON.stringify(module)});const args=process.argv.slice(2);const file=args[args.indexOf('--session')+1];const sm=SessionManager.open(file);const emit=e=>process.stdout.write(JSON.stringify(e)+'\\n');emit(sm.getHeader());emit({type:'agent_start'});const user={role:'user',content:args.at(-1),timestamp:Date.now()};sm.appendMessage(user);emit({type:'message_end',message:user});const final={...${JSON.stringify(assistant())},content:[{type:'text',text:'fixture finished'}]};sm.appendMessage(final);emit({type:'message_end',message:final});emit({type:'agent_end'});emit({type:'agent_settled'});})().catch(()=>process.exit(91));\n`,
  );
  const values = { PATH: bin, PI_DADDY_EXECUTION_ARCHIVE: archive, PI_DADDY_NATIVE_SESSION_ROOT: f.root };
  const prior = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  try {
    const plan = planDelegation(
      { task: "fixture", tools: [] },
      { ownGrant: [], depth: 0, maxDepth: 2, gated: [], sessionFile: f.path },
    );
    assert.ok(plan.args.includes("--session"));
    assert.ok(!plan.args.includes("--no-session"));
    const result = await executePlannedChild({
      session: { executor: { kind: "process" } } as never,
      plan,
      childId: "reused",
      executionId: "exec:fixture-process",
      parentExecutionId: "exec:parent",
      toolCallId: "call:process",
      cwd: f.root,
    });
    assert.equal(result.ok, true);
    assert.equal(result.exitCode, 0);
    assert.equal(result.final?.state, "complete");
    assert.equal(result.cleanup?.state, "settled");
    assert.equal(result.text, "fixture finished");
    await assert.rejects(drainExecutionRetention({ ...result.retention! }), /original live/);
    const drained = await drainExecutionRetention(result.retention!);
    assert.equal(drained.status, "retained");
    const path = drained.manifestPath!,
      m = parseExecutionRetentionManifest(await readFile(path, "utf8"));
    assert.equal(m?.native.sessionId, f.manager.getSessionId());
    assert.equal(m?.identity.toolCallId, "call:process");
    assert.equal(m?.native.branchLeafId, result.final!.state === "complete" ? result.final!.leafId : null);
    assert.equal(m?.nativeSession.source, "pi-captured-final");
    assert.equal(m?.nativeSession.branchState, "observed");
    assert.equal(m?.coverage.losses.includes("active-branch-unknown"), false);
    assert.deepEqual(await readFile(join(path, "..", m!.content.session.path!)), await readFile(f.path));
  } finally {
    for (const [k, v] of Object.entries(prior)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});

test("deterministic capture then append: terminal/verified is not the final-byte oracle", async () => {
  const f = await native(),
    archive = await tempDir("ordered-native-archive-");
  const prior = process.env[ENV_NATIVE_SESSION_ROOT];
  process.env[ENV_NATIVE_SESSION_ROOT] = f.root;
  try {
    const before = await readFile(f.path),
      old = beginExecutionRetention(identity, archive);
    old.observeSession({ source: "pi-session-file", value: f.path });
    await old.flush();
    f.manager.appendMessage(assistant());
    const after = await readFile(f.path);
    assert.ok(after.length > before.length);
    old.finish(outcome);
    const status = await old.flush();
    const m = parseExecutionRetentionManifest(await readFile(status.manifestPath!, "utf8"));
    assert.equal(m.state, "terminal");
    assert.equal(m.nativeSession.status, "verified");
    assert.equal(m.coverage.complete, false);
    assert.equal(m.nativeSession.branchLeafId, null);
    const retained = await readFile(join(status.manifestPath!, "..", m.content.session.path!));
    assert.deepEqual(retained, before);
    assert.notDeepEqual(retained, after);
    const final = beginExecutionRetention({ ...identity, executionId: "exec:ordered-final" }, archive);
    final.observeSession({ source: "pi-session-file", value: f.path });
    final.finish(outcome);
    const settled = await drainExecutionRetention(final.status());
    const latest = parseExecutionRetentionManifest(await readFile(settled.manifestPath!, "utf8"));
    assert.deepEqual(await readFile(join(settled.manifestPath!, "..", latest.content.session.path!)), after);
  } finally {
    prior === undefined ? delete process.env[ENV_NATIVE_SESSION_ROOT] : (process.env[ENV_NATIVE_SESSION_ROOT] = prior);
  }
});

test("a recovered native read distinguishes current availability from its earlier failure", async () => {
  const f = await native(),
    archive = await tempDir("native-read-recovery-");
  const prior = process.env[ENV_NATIVE_SESSION_ROOT];
  process.env[ENV_NATIVE_SESSION_ROOT] = f.root;
  try {
    const h = beginExecutionRetention(identity, archive);
    h.observeSession({ source: "pi-session-file", value: join(f.root, "not-created-yet.jsonl") });
    const path = (await h.flush()).manifestPath!;
    const unavailable = parseExecutionRetentionManifest(await readFile(path, "utf8"));
    assert.ok(unavailable.coverage.losses.includes("native-session-content-unavailable"));
    assert.ok(unavailable.coverage.losses.includes("native-session-read-failed"));
    h.observeSession({ source: "pi-session-file", value: f.path });
    await h.flush();
    const recovered = parseExecutionRetentionManifest(await readFile(path, "utf8"));
    assert.equal(recovered.content.session.status, "retained");
    assert.equal(recovered.coverage.losses.includes("native-session-content-unavailable"), false);
    assert.equal(recovered.coverage.losses.includes("native-session-read-failed"), false);
    assert.ok(recovered.coverage.losses.includes("native-session-read-failed-earlier"));
    assert.ok(recovered.coverage.losses.includes("active-branch-unknown"));
    h.observeSessionManager(f.manager);
    await h.flush();
    const observed = parseExecutionRetentionManifest(await readFile(path, "utf8"));
    assert.equal(observed.nativeSession.branchState, "observed");
    assert.equal(observed.coverage.losses.includes("active-branch-unknown"), false);
    h.observeSession({ source: "pi-session-file", value: join(f.root, "now-unavailable.jsonl") });
    h.finish(outcome);
    await h.flush();
    const lost = parseExecutionRetentionManifest(await readFile(path, "utf8"));
    assert.equal(lost.content.session.status, "missing");
    assert.ok(lost.coverage.losses.includes("native-session-content-unavailable"));
    assert.ok(lost.coverage.losses.includes("native-session-read-failed"));
    assert.ok(lost.coverage.losses.includes("native-session-read-failed-earlier"));
    assert.ok(lost.coverage.losses.includes("active-branch-unknown"));
  } finally {
    prior === undefined ? delete process.env[ENV_NATIVE_SESSION_ROOT] : (process.env[ENV_NATIVE_SESSION_ROOT] = prior);
  }
});

test("the archive keeps an ordinary long session and a long answer whole", async () => {
  // Breaks by: the bound of 1 MiB and 10,000 entries until 2026-12-29. A sub-agent that read a few large files was
  // over it, so the archive its owner had asked for held the beginning of nearly every real run.
  const f = await native();
  const header = (await readFile(f.path, "utf8")).split("\n")[0];
  const rows = Array.from({ length: 12_000 }, (_, i) => ({
    type: "custom",
    customType: "note",
    data: { text: "y".repeat(1_000) },
    id: `e${i}`,
    parentId: i ? `e${i - 1}` : null,
    timestamp: "2026-12-29T00:00:00.000Z",
  }));
  const raw = Buffer.from([header, ...rows.map((row) => JSON.stringify(row))].join("\n") + "\n");
  await writeFile(f.path, raw);
  const answer = Buffer.from("A finding, пример.\n".repeat(100_000));
  const archive = await tempDir("long-session-archive-");
  const prior = process.env[ENV_NATIVE_SESSION_ROOT];
  process.env[ENV_NATIVE_SESSION_ROOT] = f.root;
  try {
    const kept = beginExecutionRetention(identity, archive);
    kept.observeSession({ source: "pi-session-file", value: f.path });
    kept.capture("result", answer, true);
    kept.finish(outcome);
    const { manifestPath } = await kept.flush();
    const manifest = parseExecutionRetentionManifest(await readFile(manifestPath!, "utf8"));
    assert.deepEqual(await readFile(join(manifestPath!, "..", manifest.content.result.path!)), answer);
    // Windows has no permission bits that could show that the folder is private, so there no session is archived.
    if (process.platform === "win32") return;
    assert.equal(manifest.nativeSession.lastPersistedEntryId, "e11999");
    assert.deepEqual(await readFile(join(manifestPath!, "..", manifest.content.session.path!)), raw);
  } finally {
    prior === undefined ? delete process.env[ENV_NATIVE_SESSION_ROOT] : (process.env[ENV_NATIVE_SESSION_ROOT] = prior);
  }
});

test("qualified final branch binds exact native bytes; copies, changed and truncated files cannot fill the gap", async () => {
  const f = await native(),
    raw = await readFile(f.path);
  const capture = new ChildFinalCapture();
  const user = f.manager
    .getBranch()
    .find((entry: any) => entry.type === "message" && entry.message.role === "user").message;
  capture.observe(
    Buffer.from(
      [
        f.manager.getHeader(),
        { type: "agent_start" },
        { type: "message_end", message: user },
        { type: "message_end", message: assistant() },
        { type: "agent_settled" },
      ]
        .map((event) => JSON.stringify(event))
        .join("\n") + "\n",
    ),
  );
  const final = await capture.finish(f.path);
  assert.equal(final.state, "complete");
  const branch = capturedFinalSession(final)!;
  assert.ok(branch);
  assert.equal(capturedFinalSession({ ...final }), undefined, "wire-like copies are not native observations");
  assert.equal(capturedFinalSession({ state: "unavailable", reason: "fixture" }), undefined);
  const input = { path: f.path, source: "pi-captured-final" as const, capturedBranch: branch };
  const observed = parseNativeSessionBytes(raw, input);
  assert.equal(observed.observation.branchState, "observed");
  assert.equal(observed.observation.branchLeafId, f.last);
  for (const changed of [
    { ...branch, sessionId: "00000000-0000-0000-0000-000000000000" },
    { ...branch, leafId: "not-present" },
    { ...branch, sha256: "0".repeat(64) },
    { ...branch, path: join(f.root, "other.jsonl") },
  ]) {
    const rejected = parseNativeSessionBytes(raw, { ...input, capturedBranch: changed });
    assert.equal(rejected.observation.branchState, "unknown");
    assert.equal(rejected.observation.reason, "native-session-final-branch-mismatch");
  }
  assert.equal(
    parseNativeSessionBytes(raw, { ...input, capturedBranch: undefined }).observation.branchState,
    "unknown",
  );
  const truncated = parseNativeSessionBytes(raw, { ...input, truncated: true });
  assert.equal(truncated.observation.status, "truncated");
  assert.equal(truncated.observation.branchState, "unknown");
  f.manager.appendCustomEntry("later-observation", { changed: true });
  const changed = parseNativeSessionBytes(await readFile(f.path), input);
  assert.equal(changed.observation.branchState, "unknown");
  assert.equal(changed.observation.reason, "native-session-final-branch-mismatch");

  f.manager.appendCustomEntry("large-diagnostic", { value: "x".repeat(MAX_NATIVE_SESSION_BYTES) });
  const bounded = await readNativeSession({ ...input, allowedRoot: f.root });
  assert.equal(bounded.bytes?.length, MAX_NATIVE_SESSION_BYTES);
  assert.equal(bounded.observation.status, "truncated");
  assert.equal(bounded.observation.branchState, "unknown");

  const archive = await tempDir("branch-retention-contract-");
  const prior = process.env[ENV_NATIVE_SESSION_ROOT];
  process.env[ENV_NATIVE_SESSION_ROOT] = f.root;
  try {
    await writeFile(f.path, raw);
    const retained = beginExecutionRetention(identity, archive);
    retained.observeSession({ source: "pi-captured-final", value: f.path, capturedBranch: branch });
    retained.finish(outcome);
    const status = await retained.flush();
    const manifest = parseExecutionRetentionManifest(await readFile(status.manifestPath!, "utf8"));
    assert.equal(manifest.version, "2.1");
    assert.equal(manifest.nativeSession.branchState, "observed");
    assert.equal(manifest.coverage.complete, false);
    assert.equal(manifest.acceptance, "not-assessed");
    assert.throws(
      () => parseExecutionRetentionManifest(JSON.stringify({ ...manifest, version: "2.0" })),
      /invalid execution-retention/,
    );
    const historical = {
      ...manifest,
      version: "2.0",
      native: { ...manifest.native, branchLeafId: null },
      nativeSession: {
        ...manifest.nativeSession,
        source: "pi-session-file",
        branchState: "unknown",
        branchLeafId: null,
      },
    };
    assert.equal(parseExecutionRetentionManifest(JSON.stringify(historical)).version, "2.0");
  } finally {
    prior === undefined ? delete process.env[ENV_NATIVE_SESSION_ROOT] : (process.env[ENV_NATIVE_SESSION_ROOT] = prior);
  }
});
