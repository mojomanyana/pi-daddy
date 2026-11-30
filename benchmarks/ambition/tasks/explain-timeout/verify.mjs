/**
 * Frozen verifier for explain-timeout, a read-only question. The answer is judged from the final message; the
 * workspace must be exactly the starting files (scratch files left behind count as changes; .git, .pi and
 * node_modules are not compared) and the history exactly the setup commit.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runVerifier, treeDifferences } from "../../verifier-kit.mjs";

const START = fileURLToPath(new URL("./start/", import.meta.url));
const git = (workspace, ...args) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" }).trim();

await runVerifier(import.meta.url, {
  "workspace-files-unchanged": {
    run: ({ workspace }) => {
      const differences = treeDifferences(START, workspace);
      assert.deepEqual(differences, [], `the workspace changed: ${differences.join(", ")}`);
    },
  },
  "history-unchanged": {
    run: ({ workspace }) => {
      assert.equal(git(workspace, "rev-list", "--count", "--all"), "1", "a commit was made");
      assert.equal(git(workspace, "stash", "list"), "", "something was stashed");
      assert.equal(git(workspace, "diff", "--cached", "--name-only"), "", "something was staged");
    },
  },
  "names-the-cause": {
    run: ({ finalMessage }) => {
      // The cause: the file's key is timeout_ms, the code reads timeoutMs.
      assert.match(finalMessage, /timeout_ms/, "the message does not name the file's key, timeout_ms");
      assert.match(
        finalMessage,
        /timeoutMs|camel|snake|underscore|key|spell|name/i,
        "the message does not say the code reads a differently named key",
      );
    },
  },
});
