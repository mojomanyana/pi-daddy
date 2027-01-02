/**
 * A real Pi delivers a change of about 200,000 characters and a real reviewer checks it. A large model gets the whole
 * change in its request, letter for letter. A small one gets a part that it can hold, is told how much is missing, and
 * still accepts the delivery after it read the files. `test/review-long.test.ts` holds the rules one by one.
 *
 * Breaks if: a long change is cut without a word on its way to the reviewer, a long request no longer reaches it, the
 * size of the reviewer's model does not count (extensions/run-delegation.ts), or a long file cannot be read through its
 * end any more, so that the delivery ends BLOCKED.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { cleanupTempDirs } from "../../test/tmp.ts";
import { FILES, LONG, SMALL } from "./long-review-extension.ts";
import { PROVIDER } from "./scripted-provider.ts";
import { computer, openWindow } from "./window-harness.ts";

after(cleanupTempDirs);

const provider = fileURLToPath(new URL("./long-review-extension.ts", import.meta.url));
const REVIEW =
  "---\nname: review\ndescription: Use to review code before it lands.\nallowed-tools: read\n---\n" +
  "Review the change against the request.\n";

/** The text of the request that the reviewer's model got first, once its delivery was accepted. */
async function reviewed(reviewer?: string): Promise<string> {
  const root = await computer(provider),
    got = join(root, "reviewer.json"),
    skill = join(root, "skills", "review");
  mkdirSync(skill, { recursive: true });
  writeFileSync(join(skill, "SKILL.md"), REVIEW);
  // A small model would sum up what it read. The script cannot do that.
  writeFileSync(
    join(root, "agent", "settings.json"),
    JSON.stringify({ defaultProjectTrust: "always", enableAnalytics: false, compaction: { enabled: false } }),
  );
  const delegation = reviewer ? { roleModels: { review: `${PROVIDER}/${reviewer}` } } : {};
  writeFileSync(join(root, "agent", "ecosystem.json"), JSON.stringify({ delegation }));
  const env = { DADDY_TEST_GOT: got, PI_DADDY_FEATURES: "verify" };
  const window = await openWindow(root, provider, env, ["--skill", skill], "read,write,delegate");
  window.ask("Write the two files.");
  await window.says(/"customType":"pi-daddy-final-review-(?:passed|blocked)"/);
  await window.answered();
  assert.match(await window.close(), /"customType":"pi-daddy-final-review-passed"/);
  const messages = JSON.parse(readFileSync(got, "utf8")) as { role: string; content: unknown }[];
  return messages
    .filter(({ role }) => role === "user")
    .flatMap(({ content }) =>
      typeof content === "string" ? content : (content as { text: string }[]).map((part) => part.text),
    )
    .join("\n");
}
const added = (text: string) => text.trimEnd().replace(/^/gm, "+");

test("a reviewer with a large model gets a change of 200,000 characters whole", { timeout: 120_000 }, async () => {
  assert.ok(LONG.length > 180_000, String(LONG.length));
  const request = await reviewed();
  for (const text of Object.values(FILES)) assert.ok(request.includes(added(text)));
});

test("a reviewer with a small model gets what it can hold, and is told", { timeout: 120_000 }, async () => {
  const request = await reviewed(SMALL);
  assert.ok(request.length < 60_000, String(request.length));
  assert.match(request, /\[Only the first 3\d{4} of \d{6} characters of this file's diff are above\./);
  assert.ok(request.includes("+the last file of the change"));
});
