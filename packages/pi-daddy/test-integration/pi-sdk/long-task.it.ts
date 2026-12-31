/**
 * A real Pi gives a real sub-agent a task of 200,000 characters. Windows allows 32,767 for a whole command line, and
 * Linux 131,072 bytes for one argument, so the task and the context go through files. The sub-agent's model must get
 * them letter for letter, and the window's model its report of 300,000 characters. Afterwards the files are gone.
 * `test/long-texts.test.ts` holds the rules one by one.
 *
 * Breaks if: a long text goes over the command line again, Pi no longer reads a file named after
 * `--append-system-prompt`, a text is cut or changed on its way, or a file stays.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runPiCandidate } from "../../extensions/tournament-candidate.ts";
import { livesIn, OWN_FILE, whereIsTheWord } from "../../test/kept-words-harness.ts";
import { cleanupTempDirs, tempDir } from "../../test/tmp.ts";
import { CONTEXT, REPORT, TASK } from "./long-task-extension.ts";
import { MODEL, PROVIDER } from "./scripted-provider.ts";
import { computer, openWindow } from "./window-harness.ts";

after(cleanupTempDirs);

const provider = fileURLToPath(new URL("./long-task-extension.ts", import.meta.url));

/** What the model of the window, of its sub-agent or of a candidate was given, and how long its command line was. */
function given(folder: string, who: string) {
  const { messages, argv } = JSON.parse(readFileSync(join(folder, `${who}.json`), "utf8")) as {
    messages: unknown[];
    argv: number;
  };
  const texts = messages.map((message) => JSON.stringify(message));
  return { argv, has: (text: string) => texts.some((one) => one.includes(JSON.stringify(text).slice(1, -1))) };
}
const textFiles = (root: string) =>
  readdirSync(join(root, "temp")).filter((name) => name.startsWith("pi-daddy-texts-"));

async function giveTheTask(session: string[]) {
  const root = await computer(provider),
    got = await tempDir("long-task-got-");
  const window = await openWindow(root, provider, { DADDY_TEST_GOT: got }, session);
  window.ask("Give the long task away.");
  await window.answered();
  const subAgent = given(got, "sub-agent");
  assert.ok(subAgent.has(TASK), "the task arrived whole");
  assert.ok(subAgent.has(CONTEXT), "the context arrived whole");
  assert.ok(subAgent.argv < 10_000, `the command line stays short: ${subAgent.argv}`);
  assert.ok(given(got, "window").has(REPORT), "the report came back whole");
  return { root, window };
}

test(
  "a sub-agent of a private window gets a task of 200,000 characters, and nothing of it stays",
  { timeout: 120_000 },
  async () => {
    const { root, window } = await giveTheTask(["--no-session"]);
    await window.close();
    assert.deepEqual(whereIsTheWord(root), OWN_FILE);
  },
);

test("a sub-agent of a normal window gets it too, and the files are gone", { timeout: 120_000 }, async () => {
  const { root, window } = await giveTheTask([]);
  assert.deepEqual(textFiles(root), []);
  await window.close();
});

test("a candidate of a tournament gets it too, and its report comes back whole", { timeout: 120_000 }, async () => {
  const root = await computer(provider),
    got = await tempDir("long-task-got-");
  const before = { ...process.env };
  Object.assign(process.env, livesIn(root), {
    DADDY_TEST_GOT: got,
    PATH: [join(root, "bin"), dirname(process.execPath), before.PATH].join(delimiter),
    PI_OFFLINE: "1",
    PI_SKIP_VERSION_CHECK: "1",
  });
  try {
    const result = await runPiCandidate({
      task: TASK,
      approach: "the short way",
      worktree: join(root, "project"),
      model: `${PROVIDER}/${MODEL}`,
      thinking: "off",
      timeoutMs: 60_000,
    });
    assert.deepEqual({ ...result, summary: result.summary === REPORT.trim() }, { ok: true, summary: true });
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
  const candidate = given(got, "candidate");
  assert.ok(candidate.has(TASK), "the task arrived whole");
  assert.ok(candidate.argv < 10_000, `the command line stays short: ${candidate.argv}`);
  assert.deepEqual(textFiles(root), []);
});
