/**
 * A real Pi window started with `--no-session`, with a real sub-agent and the setting that keeps words switched on
 * (AGENTS.md, decision of 2026-12-29). Afterwards the words of the conversation are nowhere: not in Pi's profile, not
 * in the temp folder and not in the project's Git, but for the person's own file. `test/private-session.test.ts` holds
 * the rules one by one. Model-free: every process uses the scripted local provider.
 *
 * Breaks if: anything the window or its sub-agent writes misses the private folder; Pi no longer ends the window in a
 * way that lets Daddy delete it; or the next start leaves the folder of a killed window.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { OWN_FILE, whereIsTheWord, WORD } from "../../test/kept-words-harness.ts";
import { cleanupTempDirs } from "../../test/tmp.ts";
import { computer, openWindow } from "./window-harness.ts";

after(cleanupTempDirs);

const provider = fileURLToPath(new URL("./private-window-extension.ts", import.meta.url));
const QUESTION = `Question ${WORD}`;

async function until(what: () => boolean, failed: string): Promise<void> {
  for (const end = Date.now() + 30_000; !what(); await new Promise((done) => setTimeout(done, 50)))
    assert.ok(Date.now() < end, failed);
}
const folders = (root: string) =>
  readdirSync(join(root, "temp")).filter((name) => name.startsWith("pi-daddy-private-"));

test("a private window with a sub-agent leaves no word behind when it closes", { timeout: 120_000 }, async () => {
  const root = await computer(provider);
  const window = await openWindow(root, provider);
  window.ask(QUESTION);
  await window.answered();
  const [folder] = folders(root);
  assert.ok(folder, "a private window has a folder of its own");
  const open = whereIsTheWord(root).filter((path) => !OWN_FILE.includes(path));
  assert.ok(
    open.some((path) => path.endsWith("final.txt")),
    `the sub-agent's report is kept while the window is open: ${open}`,
  );
  const inside = relative(root, join(root, "temp", folder));
  assert.deepEqual(
    open.filter((path) => !path.startsWith(inside)),
    [],
  );
  await window.close();
  assert.deepEqual(folders(root), []);
  assert.deepEqual(whereIsTheWord(root), OWN_FILE);
});

test("the next start clears what a window left that was killed during a job", { timeout: 120_000 }, async () => {
  const root = await computer(provider),
    works = join(root, "works");
  const window = await openWindow(root, provider, { DADDY_TEST_HANGS: works });
  window.ask(QUESTION);
  await until(() => existsSync(works) && readFileSync(works, "utf8") !== "", "the sub-agent did not start");
  await window.kill();
  const [left] = folders(root);
  assert.ok(left, "a killed window cannot tidy up");
  const next = await openWindow(root, provider);
  await until(() => !folders(root).includes(left), "the next start left the folder of the killed window");
  await next.close();
  // The sub-agent may outlive its window. It has nowhere left to write.
  try {
    process.kill(Number(readFileSync(works, "utf8")), "SIGKILL");
  } catch {
    // It ended with its window.
  }
  assert.deepEqual(whereIsTheWord(root), OWN_FILE);
});
