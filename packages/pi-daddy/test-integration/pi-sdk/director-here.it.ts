/**
 * Daddy beside a stand-in for the package Director, in a real Pi window with real sub-agents (AGENTS.md, decision of
 * 2026-12-30). `test/director-here.test.ts` and `test/director-jobs.test.ts` hold the rules one by one; this shows what
 * only the real Pi can: its event bus while a window starts, two calls of `delegate` from another tool side by side, and
 * its closed context when a job ends. Model-free: every process uses the scripted local
 * provider.
 *
 * Breaks if: Daddy asks before Pi can carry the question, or refuses Director's tool; the second job finds no place; a job opens a question; or the
 * answer of a job is thrown away because the window has gone on to another conversation.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { openOperationArtifacts } from "../../src/governance/operation-artifacts.ts";
import { cleanupTempDirs } from "../../test/tmp.ts";
import { computer, openWindow } from "./window-harness.ts";

after(cleanupTempDirs);

const provider = fileURLToPath(new URL("./director-here-extension.ts", import.meta.url));

async function until(what: () => boolean, failed: () => string): Promise<void> {
  for (const end = Date.now() + 40_000; !what(); await new Promise((done) => setTimeout(done, 50)))
    assert.ok(Date.now() < end, failed());
}
type Said = { type?: string; method?: string; message?: string; statusKey?: string; statusText?: string; id?: string };
const lines = (output: string): Said[] =>
  output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));

async function open(leads: boolean) {
  const root = await computer(provider),
    folder = join(root, "jobs");
  mkdirSync(folder);
  const env = { DADDY_TEST_JOBS: folder, ...(leads ? { DADDY_TEST_LEADS: "1" } : {}) };
  const window = await openWindow(root, provider, env, [], "read,delegate,steps,subagent");
  window.ask("Go");
  await window.answered();
  return {
    root,
    window,
    folder,
    file: (name: string) => (existsSync(join(folder, name)) ? readFileSync(join(folder, name), "utf8") : ""),
    asked: () => lines(window.sent()).filter((line) => line.type === "extension_ui_request"),
  };
}

test(
  "Director's jobs run side by side, ask nothing and come back after a new conversation",
  { timeout: 120_000 },
  async () => {
    const { root, window, folder, file, asked } = await open(true);
    await until(
      () => file("started").length === 2,
      () => `both jobs work side by side: ${file("started")} ${file("back")}`,
    );
    assert.deepEqual(
      asked().filter((line) => line.method !== "setStatus" || line.statusText),
      [],
      "not a word of Daddy",
    );
    // Nothing is said about the lines from here on. Only in a terminal does Daddy hand a window over to the next
    // conversation; in this mode the window then takes itself for a sub-agent, where Director is not asked.
    window.send({ id: "new", type: "new_session" });
    await window.says(/"id":"new"[^\n]*"success":true/);
    writeFileSync(join(folder, "release"), "");
    await until(
      () => file("back").split("\n").length === 3,
      () => `both jobs come back: ${file("back")}`,
    );
    await window.close();
    for (const line of file("back").trim().split("\n")) {
      const { details } = JSON.parse(line).result;
      assert.equal(details.final?.state, "complete", line);
      assert.equal(details.final.text, "The report.");
      const { operationId, artifact } = details.operation;
      const kept = openOperationArtifacts(join(root, "agent"), artifact.owner).history(operationId, true);
      assert.equal(kept?.final?.text, "The report.");
    }
  },
);

test("without Director Daddy speaks and refuses as before", { timeout: 120_000 }, async () => {
  const { window, file, asked } = await open(false);
  const messages = asked()
    .filter((line) => line.method === "notify")
    .map((line) => line.message);
  assert.deepEqual(messages, [
    "pi-daddy activity: local observation on (private prompt/final content); governance is unchanged.",
    "Pi Daddy is on. /grants shows permissions and sub-agents.",
  ]);
  assert.ok(asked().some((line) => line.statusKey === "pi-daddy" && /^Daddy · Standard/.test(line.statusText ?? "")));
  assert.match(window.sent(), /spawns sub-agents outside this session's governance/);
  assert.equal(file("started"), "");
  await window.close();
});
