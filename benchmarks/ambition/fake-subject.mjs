#!/usr/bin/env node
/**
 * The dry run's subject: a stand-in for the `pi` executable that calls no model and reads no credential.
 *
 * It is started with exactly the command line, working directory, profile and session file a live session would
 * get, and it plays a script the runner wrote beforehand (AMBITION_BENCH_FAKE_SCRIPT): write these files, say
 * this, report this usage. It is never told which arm it is, or where the task's verifier lives. What it can see
 * of its arm it sees the way Pi would, from the profile and the seeded session file, and it records that in its
 * session file so the tests can check the arm really arrived.
 *
 * Its event lines follow the shape of Pi's `--mode json` stream (see the captured streams under
 * packages/pi-daddy/test-integration/pi-sdk/fixtures). They are this file's imitation, not Pi's output.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const refuse = (reason) => {
  console.error(`fake-subject: ${reason}`);
  process.exit(2);
};

const sessionFile = valueOf("--session");
const prompt = args.at(-1);
if (!args.includes("-p") || valueOf("--mode") !== "json") refuse("expected Pi's print mode with --mode json");
if (!sessionFile || !existsSync(sessionFile)) refuse("expected --session to name the seeded session file");
if (!valueOf("--model") || !valueOf("--thinking") || !prompt) refuse("expected --model, --thinking and a request");
const scriptPath = process.env.AMBITION_BENCH_FAKE_SCRIPT;
if (!scriptPath) refuse("AMBITION_BENCH_FAKE_SCRIPT is not set; this stand-in only runs under the dry run");
const script = JSON.parse(readFileSync(scriptPath, "utf8"));

// What a real Pi would learn about its arm, read from the same places.
const profile = process.env.PI_CODING_AGENT_DIR ?? "";
const settings = JSON.parse(readFileSync(join(profile, "settings.json"), "utf8"));
// The model tiers of the arm, read where pi-daddy reads them. Only a strong-review arm's profile names any.
const ecosystemPath = join(profile, "ecosystem.json");
const ecosystem = existsSync(ecosystemPath) ? JSON.parse(readFileSync(ecosystemPath, "utf8")) : null;
const strongModel = ecosystem?.models?.strong ?? null;
/** What pi-daddy would start a child of this definition on: the role's tier when the profile gives it one. */
const modelOfChild = (agent, fallback) => {
  const tier = ecosystem?.delegation?.roleTiers?.[agent];
  const routed = tier ? ecosystem?.models?.[tier] : null;
  if (!routed) return fallback;
  const slash = routed.indexOf("/");
  return { provider: routed.slice(0, slash), modelId: routed.slice(slash + 1) };
};
const seed = readFileSync(sessionFile, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const header = seed.find((entry) => entry.type === "session");
const mode = seed.find((entry) => entry.type === "custom" && entry.customType === "pi-daddy:work-mode:v1");
const observation = {
  cwd: process.cwd(),
  sessionCwd: header?.cwd ?? null,
  packages: Array.isArray(settings.packages) ? settings.packages.length : null,
  defaultModel: `${settings.defaultProvider}/${settings.defaultModel}`,
  defaultThinkingLevel: settings.defaultThinkingLevel,
  model: valueOf("--model"),
  thinking: valueOf("--thinking"),
  selection: mode?.data?.selection ?? null,
  autoMode: process.env.PI_DADDY_AUTO_MODE ?? null,
  ledger: Boolean(process.env.PI_DADDY_LEDGER),
  profileFiles: ["settings.json", "ecosystem.json", "auth.json"].filter((file) => existsSync(join(profile, file))),
  modelTiers: ecosystem ? (ecosystem.models ?? null) : null,
  roleTiers: ecosystem ? (ecosystem.delegation?.roleTiers ?? null) : null,
  environmentNames: Object.keys(process.env).sort(),
  workingDirectoryVariable: process.env.PWD ?? null,
  promptSha256: createHash("sha256").update(prompt).digest("hex"),
};

const emit = (event) => process.stdout.write(JSON.stringify(event) + "\n");
let parentId = seed.at(-1)?.id ?? null;
let counter = 0;
function record(entry) {
  const id = `fake${String(++counter).padStart(4, "0")}`;
  appendFileSync(sessionFile, JSON.stringify({ ...entry, id, parentId, timestamp: new Date().toISOString() }) + "\n");
  parentId = id;
}

emit(header);
emit({ type: "agent_start" });
const user = { role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() };
emit({ type: "message_end", message: user });
record({ type: "message", message: user });
record({ type: "custom", customType: "ambition-bench:fake-observation", data: observation });

for (const [file, text] of Object.entries(script.files ?? {})) {
  mkdirSync(dirname(join(process.cwd(), file)), { recursive: true });
  writeFileSync(join(process.cwd(), file), text);
}
for (const [index, toolName] of (script.tools ?? []).entries()) {
  emit({ type: "tool_execution_start", toolCallId: `fake-call-${index}`, toolName, args: {} });
  emit({
    type: "tool_execution_end",
    toolCallId: `fake-call-${index}`,
    toolName,
    result: { content: [] },
    isError: false,
  });
}
if (process.env.PI_DADDY_LEDGER && script.ledger?.length) {
  mkdirSync(dirname(process.env.PI_DADDY_LEDGER), { recursive: true });
  const lines = script.ledger.flatMap((child, index) => {
    const identity = { ledgerVersion: 3, executionId: child.executionId, childId: `d0.${index + 1}` };
    const base = { ...identity, event: "child_lifecycle" };
    const end = {
      ...base,
      state: "completed",
      resolvedModel: modelOfChild(child.agent, child.model),
      ...(child.usage ? { usage: child.usage } : { usageUnavailable: "usage-missing" }),
    };
    const decision = child.agent ? [{ ...identity, event: "capability_decision", agentType: child.agent }] : [];
    return [...decision, { ...base, state: "running" }, end];
  });
  const envelope = (body, index) => ({
    v: 1,
    seq: index + 1,
    prev: null,
    at: new Date().toISOString(),
    kind: body.event === "capability_decision" ? "capability" : "lifecycle",
    id: body.executionId,
    body,
  });
  writeFileSync(
    process.env.PI_DADDY_LEDGER,
    lines.map((body, index) => JSON.stringify(envelope(body, index)) + "\n").join(""),
  );
}
for (const entry of script.sessionEntries ?? []) {
  // The automatic cold review asks for the strong tier's model; a profile without one leaves it on the session's.
  const coldReview = entry.customType === "pi-daddy:model-usage:v1" && entry.data?.purpose === "cold-review";
  record(coldReview && entry.data.kind === "call" && strongModel ? { ...entry, data: { ...entry.data, model: strongModel } } : entry);
}

if (script.hangMs) {
  // A session that outlives its limit, with a child of its own, so the limit can be shown to stop both.
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  record({ type: "custom", customType: "ambition-bench:fake-descendant", data: { pid: child.pid } });
  await new Promise((resolve) => setTimeout(resolve, script.hangMs));
}

const failed = script.stopReason === "error";
const assistant = {
  role: "assistant",
  content: script.finalMessage ? [{ type: "text", text: script.finalMessage }] : [],
  provider: "fake",
  model: "fake",
  ...(script.usage ? { usage: script.usage } : {}),
  stopReason: failed ? "error" : "stop",
  ...(failed ? { errorMessage: "scripted provider failure" } : {}),
  timestamp: Date.now(),
};
emit({ type: "message_end", message: assistant });
record({ type: "message", message: assistant });
emit({ type: "agent_end", messages: [user, assistant] });
emit({ type: "agent_settled" });
process.exit(script.exitCode ?? 0);
