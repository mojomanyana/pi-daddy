/** The quality features (extensions/quality.ts, src/kernel/final-answer.ts; decisions 2026-12-06 and 2026-12-11). */
import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import { FINAL_ANSWER_GUIDANCE } from "../src/kernel/final-answer.ts";
import { featureOn } from "../extensions/features.ts";
import { registerQuality, REQUEST_BRIEF_MESSAGE } from "../extensions/quality.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);
const saved = process.env.PI_DADDY_FEATURES;
afterEach(() => {
  if (saved === undefined) delete process.env.PI_DADDY_FEATURES;
  else process.env.PI_DADDY_FEATURES = saved;
});

const owner = () => ({ depth: 0 }) as GrantsSession;

function wired(session: GrantsSession) {
  const hooks = new Map<string, (...args: any[]) => any>();
  const pi = { appendEntry() {}, on: (name: string, handler: (...args: any[]) => any) => hooks.set(name, handler) };
  registerQuality(pi as unknown as ExtensionAPI, session);
  return hooks;
}

// Breaks if a feature acts without being named, or a name stops being read case-insensitively.
test("a feature is on when PI_DADDY_FEATURES names it, and only then", () => {
  assert.equal(featureOn("verify", { PI_DADDY_FEATURES: " Verify , brief" }), true);
  assert.equal(featureOn("verify", { PI_DADDY_FEATURES: "editcheck,brief,answer" }), false);
  assert.equal(featureOn("tournament", { PI_DADDY_FEATURES: "" }), false);
  assert.equal(featureOn("editcheck", { PI_DADDY_FEATURES: "all" }), true);
});

// Two paid rounds of nine jobs on 2026-12-30: ten of twelve answers held a whole test output, most had parts that only
// said "none", and a question to the user stood in the middle.
test("the final answer begins with a plain sentence, quotes one line of a check and ends with the question", () => {
  const words = [
    /begin it with one plain sentence: is everything done that the user asked for, also before an interruption/,
    /what they have now, in everyday words and without names of files or code/,
    /exactly as you ran it after the last change, and the line of its output that matters/,
    /for a change that you did not check, write `not run`/,
    /what changed, in a few lines, also what nobody asked for/,
    /wrong beside the request and left alone: name every fault you saw, the way the user meets it/,
    /Leave out a part that would only say none/,
    /run no check again when nothing changed since/,
    /A question to the user comes last, in a line of its own, and only when it matters for what they asked/,
  ];
  for (const word of words) assert.match(FINAL_ANSWER_GUIDANCE, word);
  assert.doesNotMatch(FINAL_ANSWER_GUIDANCE, /what it printed/);
});

// Breaks if a feature acts without being named, the brief repeats on every request, or a child session is touched.
test("as a request begins: the final-answer section, and the brief once per session", async () => {
  const cwd = await tempDir("quality-begin-");
  await writeFile(join(cwd, "area.cjs"), "module.exports = {};\n");
  const prompt = "Add floorArea to area.cjs. It must throw on an empty outline. Show me what you ran.";
  const ctx = { cwd, sessionManager: { getSessionId: () => "s1" } };
  const start = async (hooks: Map<string, (...args: any[]) => any>) => {
    const event = { prompt, systemPromptOptions: { sections: {} as Record<string, string> } };
    return { result: await hooks.get("before_agent_start")!(event, ctx), event };
  };

  process.env.PI_DADDY_FEATURES = "";
  const off = await start(wired(owner()));
  assert.equal(off.result, undefined);
  assert.deepEqual(off.event.systemPromptOptions.sections, {});

  process.env.PI_DADDY_FEATURES = "answer,brief";
  const hooks = wired(owner());
  const first = await start(hooks);
  assert.equal(first.event.systemPromptOptions.sections["pi-daddy-final-answer"], FINAL_ANSWER_GUIDANCE);
  assert.equal(first.result.message.customType, REQUEST_BRIEF_MESSAGE);
  assert.equal(first.result.message.display, false);
  assert.match(first.result.message.content, /=== WORKSPACE[^\n]*\nFiles \(1\): area\.cjs/);
  const second = await start(hooks);
  assert.equal(second.result, undefined, "the brief is given once per session");
  assert.equal(second.event.systemPromptOptions.sections["pi-daddy-final-answer"], FINAL_ANSWER_GUIDANCE);

  const child = await start(wired({ depth: 1 } as GrantsSession));
  assert.equal(child.result, undefined);
  assert.deepEqual(child.event.systemPromptOptions.sections, {});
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
