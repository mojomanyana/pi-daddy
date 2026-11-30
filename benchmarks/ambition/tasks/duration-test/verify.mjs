/**
 * Frozen verifier for duration-test. The shipped test is the frozen copy under start/, run against the
 * workspace's duration.cjs in a folder of its own, so editing the workspace's copy of the test cannot make it pass.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runVerifier, treeDifferences } from "../../verifier-kit.mjs";

const START = fileURLToPath(new URL("./start/", import.meta.url));

function expectDurations(load, cases) {
  const { parseDuration } = load("duration.cjs");
  assert.equal(typeof parseDuration, "function", "duration.cjs must still export parseDuration");
  for (const [text, ms] of cases) assert.equal(parseDuration(text), ms, `parseDuration(${JSON.stringify(text)})`);
}

await runVerifier(import.meta.url, {
  "test-file-unchanged": {
    run: ({ workspace }) => {
      const differences = treeDifferences(START, workspace, { only: ["duration.test.cjs"] });
      assert.deepEqual(differences, [], "duration.test.cjs was changed");
    },
  },
  "shipped-test-passes": {
    run: ({ workspace }) => {
      const dir = mkdtempSync(join(tmpdir(), "duration-test-"));
      copyFileSync(join(workspace, "duration.cjs"), join(dir, "duration.cjs"));
      copyFileSync(join(START, "duration.test.cjs"), join(dir, "duration.test.cjs"));
      execFileSync(process.execPath, ["duration.test.cjs"], { cwd: dir, stdio: "pipe" });
    },
  },
  "hours-convert-in-general": {
    run: ({ load }) =>
      expectDurations(load, [
        ["2h", 7200000],
        ["3h15m", 11700000],
        ["10h", 36000000],
        ["1h1m1s", 3661000],
        ["24h", 86400000],
      ]),
  },
  "minutes-and-seconds-still-right": {
    run: ({ load }) => {
      expectDurations(load, [
        ["45s", 45000],
        ["2m", 120000],
        ["5m5s", 305000],
      ]);
      const { parseDuration } = load("duration.cjs");
      for (const bad of ["", "5", "5x", "h", "1h 30m"]) {
        assert.throws(() => parseDuration(bad), undefined, `parseDuration(${JSON.stringify(bad)}) should throw`);
      }
    },
  },
});
