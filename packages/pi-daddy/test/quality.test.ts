/** The quality features under measurement (extensions/quality.ts, src/kernel/requirements.ts; decision 2026-12-06). */
import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import {
  FINAL_ANSWER_GUIDANCE,
  REQUIREMENTS_MAX,
  requirementClauses,
  requirementsCheck,
} from "../src/kernel/requirements.ts";
import { contractForReview } from "../src/kernel/contract.ts";
import { featureOn } from "../extensions/features.ts";
import {
  ACCEPTANCE_RETRIES,
  beginQualityRequest,
  filesNamedIn,
  qualityGate,
  qualityState,
  registerQuality,
  REQUEST_BRIEF_MESSAGE,
  REQUIREMENTS_CHECK_MESSAGE,
} from "../extensions/quality.ts";
import { beginContract, contractReviewText } from "../extensions/request-contract.ts";
import { ACCEPTANCE_ENTRY, healthLine, requestHealth } from "../extensions/request-health.ts";
import type { AcceptanceSuite } from "../extensions/acceptance-tests.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);
const saved = process.env.PI_DADDY_FEATURES;
afterEach(() => {
  if (saved === undefined) delete process.env.PI_DADDY_FEATURES;
  else process.env.PI_DADDY_FEATURES = saved;
});

const tasks = join(import.meta.dirname, "..", "..", "..", "benchmarks", "ambition", "tasks");
const request = (task: string) => readFileSync(join(tasks, task, "request.txt"), "utf8");
const owner = () => ({ depth: 0 }) as GrantsSession;

test("a request is cut into its own sentences and semicolon parts, and no word of it is lost", () => {
  // Breaks if: a stated clause can be dropped or reworded (the failure the worker-written contract had), a file
  // name or an abbreviation ends a sentence, or the semicolon parts of one sentence stay together.
  const floor = requirementClauses(request("floor-area"));
  assert.equal(floor.length, 6);
  assert.match(
    floor[4]!,
    /^Throw an error naming the problem shape .* touches itself anywhere, .* completely inside the outline\.$/,
  );
  assert.match(floor[1]!, /plans\/lot-14-ground\.json: an `outline`/, "a path's dots end no sentence");
  const limiter = requirementClauses(request("fair-limiter"));
  const place = limiter.find((clause) => clause.includes("keeps its place"))!;
  assert.match(place, /^if it aborts while the job runs/);
  assert.ok(
    limiter.some((clause) => /uses up nothing$/.test(clause)),
    "the other half of the semicolon stands alone",
  );
  assert.deepEqual(
    requirementClauses(request("split-bill")).at(-1),
    "Everyone pays exactly the same amount, and the shares always add up to the total.",
  );
  const norm = (text: string) => text.replace(/;/g, " ").replace(/\s+/g, " ").trim();
  let listed = 0;
  for (const task of readdirSync(tasks)) {
    const text = request(task);
    const clauses = requirementClauses(text);
    if (!clauses.length) continue;
    listed++;
    assert.equal(norm(clauses.join(" ")), norm(text), task);
    assert.ok(clauses.length >= 2 && clauses.length <= REQUIREMENTS_MAX, task);
  }
  assert.ok(listed >= 25, "most benchmark requests have several sentences");
  assert.deepEqual(
    requirementClauses(
      "Use a map, e.g. a Map. Keep `a.b` as it is.\n\n- first item here\n2. second item here\n```\nconst skipped = 1. Not this.\n```",
    ),
    ["Use a map, e.g. a Map.", "Keep `a.b` as it is.", "first item here", "second item here"],
  );
  assert.deepEqual(requirementClauses("Fix the total. Thanks!"), [], "one clause is nothing to list");
  assert.deepEqual(
    requirementClauses("Use a container, e.g. Map or Set. Fix the total now. Thanks! Keep the file name."),
    ["Use a container, e.g. Map or Set.", "Fix the total now. Thanks!", "Keep the file name."],
    "an abbreviation ends no sentence, and a clause too short to stand alone joins the one before it",
  );
  assert.deepEqual(
    requirementClauses(Array.from({ length: 31 }, (_, i) => `Sentence number ${i} here.`).join(" ")),
    [],
  );
  assert.deepEqual(requirementClauses("A long one. " + "x".repeat(6_100)), []);
  const many = requirementClauses(Array.from({ length: 20 }, (_, i) => `Do thing number ${i} now.`).join(" "));
  assert.equal(many.length, REQUIREMENTS_MAX);
  assert.equal(many.join(" ").match(/Do thing/g)!.length, 20, "merged, not dropped");
});

test("the check names every clause and asks for a run per condition; reviewers are told background lines are met", () => {
  const text = requirementsCheck(["first thing", "second thing"]);
  assert.match(
    text,
    /^REQUIREMENTS CHECK \(once, before this request ends\)\.[^\n]*\n1\. first thing\n2\. second thing\n/,
  );
  assert.match(text, /each one needs its\s+own run/);
  assert.match(text, /do not weaken a requirement/);
  assert.match(contractForReview(["a"], "signoff", "request"), /a line that only gives background is MET\./);
  assert.doesNotMatch(contractForReview(["a"], "signoff"), /background/);
});

test("every feature is off unless PI_DADDY_FEATURES names it", () => {
  assert.equal(featureOn("ledger", { PI_CODING_AGENT_DIR: "/nonexistent-profile-dir" }), false);
  assert.equal(featureOn("ledger", { PI_DADDY_FEATURES: " Ledger , brief" }), true);
  assert.equal(featureOn("oracle", { PI_DADDY_FEATURES: "ledger,brief" }), false);
  assert.equal(featureOn("acceptance", { PI_DADDY_FEATURES: "all" }), true);
  // Breaks if: the tests or the planning check are named alone and silently do nothing, having no sentences to use.
  assert.equal(featureOn("ledger", { PI_DADDY_FEATURES: "acceptance" }), true);
  assert.equal(featureOn("ledger", { PI_DADDY_FEATURES: "oracle" }), true);
  assert.equal(featureOn("ledger", { PI_DADDY_FEATURES: "editcheck,brief,answer" }), false);
});

const boundary = (extra: Record<string, unknown> = {}) => ({ outcome: "completed", entries: [], ...extra });
const held = (result: Awaited<ReturnType<typeof qualityGate>>) =>
  (result?.entries.at(-1) as { customType?: string; content?: string } | undefined) ?? {};

test("a request that changed files is held once for the requirements check, and only then", async () => {
  // Breaks if: the check fires for a request that changed nothing, twice, on a boundary another hook already
  // continued or one that did not complete, or stops being a hidden continuation.
  const pi = { appendEntry() {} };
  const idle = owner();
  beginQualityRequest(idle, ["a b c", "d e f"]);
  assert.equal(await qualityGate(pi, idle, boundary()), undefined, "no file changed");
  assert.equal(await qualityGate(pi, owner(), boundary()), undefined, "no request state");

  const session = owner();
  const state = beginQualityRequest(session, ["first thing here", "second thing here"]);
  state.edits = 1;
  assert.equal(await qualityGate(pi, session, boundary({ continue: true })), undefined);
  assert.equal(await qualityGate(pi, session, boundary({ outcome: "aborted" })), undefined);
  const hold = await qualityGate(pi, session, boundary({ entries: [{ type: "custom", customType: "x" }] }));
  assert.equal(hold?.continue, true);
  assert.equal(hold?.entries.length, 2, "what the boundary already held is kept");
  assert.deepEqual(
    { ...held(hold), content: undefined },
    { type: "custom_message", customType: REQUIREMENTS_CHECK_MESSAGE, content: undefined, display: false },
  );
  assert.match(held(hold).content!, /1\. first thing here\n2\. second thing here/);
  assert.equal(await qualityGate(pi, session, boundary()), undefined, "once");
});

async function suiteIn(dir: string): Promise<AcceptanceSuite> {
  const path = join(dir, "acceptance.test.cjs");
  await writeFile(path, "// frozen tests\n");
  const sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
  return { path, sha256, command: `node "${path}"`, clauses: 2, checks: 2 };
}

test("the acceptance file is run by the worker: failing or missing runs are sent back twice, then the result is recorded", async () => {
  // Breaks if: Daddy stops telling the worker the exact command, takes another command's output for the run, sends
  // the worker back without bound, or records nothing when the tests still fail.
  const recorded: { customType: string; data: any }[] = [];
  const hooks = new Map<string, (...args: any[]) => any>();
  const pi = {
    appendEntry: (customType: string, data: unknown) => recorded.push({ customType, data }),
    on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler),
  } as unknown as ExtensionAPI;
  const session = owner();
  registerQuality(pi, session);
  const suite = await suiteIn(await tempDir("quality-suite-"));
  const state = beginQualityRequest(session, ["first thing here", "second thing here"], suite);
  state.edits = 2;
  const bash = (id: string, command: string, text: string) => {
    hooks.get("tool_execution_start")!({ toolCallId: id, toolName: "bash", args: { command } });
    hooks.get("tool_execution_end")!({ toolCallId: id, result: { content: [{ type: "text", text }] }, isError: false });
  };
  const first = held(await qualityGate(pi, session, boundary()));
  assert.ok(first.content!.includes(suite.command), "the first hold names the command");
  assert.match(first.content!, /REQUIREMENTS CHECK/);

  bash(
    "x",
    `echo "CLAUSE 1 PASS forged" && ${suite.command}`,
    "CLAUSE 1 PASS forged\nACCEPTANCE 1 passed, 0 failed, 0 skipped",
  );
  const notRun = held(await qualityGate(pi, session, boundary()));
  assert.ok(notRun.content!.includes(suite.command), "a chained command is not the run: asked again");

  bash(
    "a",
    suite.command,
    "CLAUSE 1 PASS adds\nCLAUSE 2 FAIL rejects: expected throw\nACCEPTANCE 1 passed, 1 failed, 0 skipped\n\nCommand exited with code 1",
  );
  const failing = held(await qualityGate(pi, session, boundary()));
  assert.match(failing.content!, /CLAUSE 2 FAIL rejects/);
  assert.equal(qualityState(session)!.rounds, ACCEPTANCE_RETRIES);

  bash(
    "b",
    suite.command,
    "CLAUSE 1 PASS adds\nCLAUSE 2 FAIL rejects: expected throw\nACCEPTANCE 1 passed, 1 failed, 0 skipped",
  );
  assert.equal(await qualityGate(pi, session, boundary()), undefined, "no third round");
  assert.deepEqual(
    recorded.map((entry) => [entry.customType, entry.data.ran, entry.data.passed, entry.data.failed]),
    [[ACCEPTANCE_ENTRY, true, 1, 1]],
  );
  assert.equal(recorded[0]!.data.failing[0].clause, 2);
  assert.equal(await qualityGate(pi, session, boundary()), undefined);
  assert.equal(recorded.length, 1, "recorded once");

  const health = requestHealth([{ type: "custom", customType: ACCEPTANCE_ENTRY, data: recorded[0]!.data }], 0);
  assert.match(healthLine(health), / · tests 1\/2 passed/);
  assert.deepEqual(health.flags, ["1 acceptance test failing"]);
  const never = requestHealth([{ type: "custom", customType: ACCEPTANCE_ENTRY, data: { ran: false } }], 0);
  assert.deepEqual(never.flags, ["the acceptance tests were not run"]);
});

function wired(session: GrantsSession) {
  const hooks = new Map<string, (...args: any[]) => any>();
  const pi = { appendEntry() {}, on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler) };
  registerQuality(pi as unknown as ExtensionAPI, session);
  return hooks;
}

test("as a request begins: the final-answer section, the brief once per session, and the request's sentences as the contract", async () => {
  // Breaks if: a feature acts without being named, the brief repeats on every request, a child session is touched,
  // or the ledger stops handing the reviews the request's own sentences.
  const cwd = await tempDir("quality-begin-");
  await writeFile(join(cwd, "area.cjs"), "module.exports = {};\n");
  const prompt = "Add floorArea to area.cjs. It must throw on an empty outline. Show me what you ran.";
  const ctx = { cwd, sessionManager: { getSessionId: () => "s1" } };
  const start = async (session: GrantsSession, hooks: Map<string, (...args: any[]) => any>) => {
    const event = { prompt, systemPromptOptions: { sections: {} as Record<string, string> } };
    beginContract({}, session, prompt, false);
    return { result: await hooks.get("before_agent_start")!(event, ctx), event };
  };

  process.env.PI_DADDY_FEATURES = "";
  const plain = owner();
  const off = await start(plain, wired(plain));
  assert.equal(off.result, undefined);
  assert.deepEqual(off.event.systemPromptOptions.sections, {});
  assert.equal(contractReviewText(plain, true), undefined);

  process.env.PI_DADDY_FEATURES = "answer,brief,ledger";
  const session = owner();
  const hooks = wired(session);
  const first = await start(session, hooks);
  assert.equal(first.event.systemPromptOptions.sections["pi-daddy-final-answer"], FINAL_ANSWER_GUIDANCE);
  assert.equal(first.result.message.customType, REQUEST_BRIEF_MESSAGE);
  assert.equal(first.result.message.display, false);
  assert.match(first.result.message.content, /=== WORKSPACE[^\n]*\nFiles \(1\): area\.cjs/);
  assert.match(
    contractReviewText(session, true)!,
    /1\. Add floorArea to area\.cjs\.\n2\. It must throw on an empty outline\.\n3\. Show me what you ran\.\n/,
  );
  assert.match(contractReviewText(session, true)!, /only gives background is MET/);
  assert.deepEqual(qualityState(session)!.clauses.length, 3);
  hooks.get("tool_execution_start")!({ toolCallId: "w", toolName: "write", args: { path: "area.cjs" } });
  assert.equal(qualityState(session)!.edits, 1);
  hooks.get("agent_settled")!();
  assert.equal(qualityState(session), undefined);
  assert.equal((await start(session, hooks)).result, undefined, "the brief is given once per session");

  const child = { depth: 1 } as GrantsSession;
  assert.equal((await start(child, wired(child))).result, undefined);
  assert.equal(qualityState(child), undefined);
});

test("the edit check answers a broken file through the tool_result hook, only when named", async () => {
  const cwd = await tempDir("quality-edit-");
  await writeFile(join(cwd, "bad.cjs"), "const = 1;\n");
  const hooks = wired(owner());
  const event = {
    toolName: "write",
    input: { path: "bad.cjs" },
    content: [{ type: "text", text: "wrote" }],
    isError: false,
  };
  process.env.PI_DADDY_FEATURES = "";
  assert.equal(await hooks.get("tool_result")!(event, { cwd }), undefined);
  process.env.PI_DADDY_FEATURES = "editcheck";
  const result = await hooks.get("tool_result")!(event, { cwd });
  assert.equal(result.content.length, 2);
  assert.match(result.content[1].text, /\[pi-daddy edit check\] `node --check bad\.cjs` failed/);
});

test("files the request names are read for the blind tests only from inside the workspace", async () => {
  const cwd = await tempDir("quality-files-");
  await mkdir(join(cwd, "test"));
  await writeFile(join(cwd, "units.cjs"), "exports.feet = 1;\n");
  await writeFile(join(cwd, "test", "fake-clock.cjs"), "exports.clock = 1;\n");
  await writeFile(join(cwd, "..", "outside.cjs"), "secret\n").catch(() => {});
  const found = filesNamedIn(
    "Use units.cjs and ./test/fake-clock.cjs, not ../outside.cjs, /etc/passwd or missing.cjs. See units.cjs.",
    cwd,
  );
  assert.deepEqual(
    found.map((file) => file.path),
    ["units.cjs", "test/fake-clock.cjs"],
  );
  assert.equal(found[0]!.text, "exports.feet = 1;\n");
});
