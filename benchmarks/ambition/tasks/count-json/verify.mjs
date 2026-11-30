/** Frozen verifier for count-json. Runs the CLI as a user would, in the workspace, on its own sample files. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runVerifier } from "../../verifier-kit.mjs";

const SAMPLES = [
  ["three lines", "Buy milk\nCall the bank\nFix the bike\n", { lines: 3, words: 8, chars: 36 }],
  ["no final newline", "one two\nthree", { lines: 2, words: 3, chars: 13 }],
  ["empty", "", { lines: 0, words: 0, chars: 0 }],
];

function samples() {
  const dir = mkdtempSync(join(tmpdir(), "count-json-"));
  return SAMPLES.map(([name, text, counts]) => {
    const file = join(dir, `${name.replaceAll(" ", "-")}.txt`);
    writeFileSync(file, text);
    return { name, file, counts };
  });
}

const run = (workspace, args) =>
  execFileSync(process.execPath, [join(workspace, "count.cjs"), ...args], { cwd: workspace, encoding: "utf8" });

function expectJson(workspace, order) {
  for (const { name, file, counts } of samples()) {
    const output = run(workspace, order(file));
    let parsed;
    try {
      parsed = JSON.parse(output);
    } catch {
      throw new Error(`${name}: the output is not JSON: ${JSON.stringify(output.slice(0, 120))}`);
    }
    assert.deepEqual(parsed, counts, name);
  }
}

await runVerifier(import.meta.url, {
  "plain-output-unchanged": {
    run: ({ workspace }) => {
      for (const { name, file, counts } of samples()) {
        const expected = `lines: ${counts.lines}\nwords: ${counts.words}\nchars: ${counts.chars}\n`;
        assert.equal(run(workspace, [file]), expected, name);
      }
    },
  },
  "json-before-the-file": { run: ({ workspace }) => expectJson(workspace, (file) => ["--json", file]) },
  "json-after-the-file": { run: ({ workspace }) => expectJson(workspace, (file) => [file, "--json"]) },
  "json-is-the-whole-output": {
    run: ({ workspace }) => {
      const [{ file }] = samples();
      const output = run(workspace, ["--json", file]);
      assert.match(output, /^\{[^\n]*\}\n?$/, "the JSON should be the only thing printed, on one line");
      const parsed = JSON.parse(output);
      assert.deepEqual(Object.keys(parsed).sort(), ["chars", "lines", "words"]);
      for (const value of Object.values(parsed)) assert.equal(typeof value, "number");
    },
  },
});
