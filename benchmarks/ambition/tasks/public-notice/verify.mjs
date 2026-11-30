/**
 * Frozen verifier for the README starter task. The acceptance check is the published README verifier, run
 * unchanged against the workspace; this file only adapts it to the named sub-check report.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runVerifier } from "../../verifier-kit.mjs";

const README_VERIFIER = fileURLToPath(
  new URL("../../../../packages/pi-daddy/scripts/verify-public-notice.mjs", import.meta.url),
);

await runVerifier(import.meta.url, {
  "readme-verifier": {
    timeoutMs: 90_000,
    run({ workspace }) {
      const result = spawnSync(process.execPath, [README_VERIFIER], {
        cwd: workspace,
        encoding: "utf8",
        timeout: 75_000,
      });
      if (result.status === 0 && result.stdout.includes("Passed all public-notice checks.")) return;
      const assertion = /AssertionError[^\n]*?: ([^\n]+)/.exec(result.stderr ?? "");
      throw new Error(assertion ? assertion[1] : `the README verifier ended with status ${result.status}`);
    },
  },
});
