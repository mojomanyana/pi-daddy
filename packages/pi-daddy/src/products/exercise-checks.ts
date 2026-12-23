// The oracle and the deployed decision functions are deliberately separate.
// Only an exercise ID and six booleans are allowed, irrespective of session size.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { harness } from "./session-harvest.ts";

const fixtures = {
  "repeat-without-evidence": [true, false, false, false, false, false],
  "unresolved-review": [false, true, false, false, false, false],
  "change-of-scope": [false, false, true, false, false, false],
  "failed-verification": [false, false, false, true, false, false],
} as const;
type Key = keyof typeof fixtures;
export function exerciseChecks(saved: { scenarioId: string; path: string }, vector: unknown) {
  if (!Object.hasOwn(fixtures, saved.scenarioId) || !Array.isArray(vector) || vector.length !== 6)
    throw Error("Unexpected practice suite");
  const id = saved.scenarioId as Key;
  const expected = fixtures[id];
  const values = Array.from({ length: 6 }, (_, i) => vector[i] as unknown);
  if (values.some((x) => typeof x !== "boolean")) throw Error("Only boolean results are accepted");
  const lib = harness();
  if (typeof lib.evaluateOutputGates !== "function") throw Error("Harness gates unavailable");
  const stats = lstatSync(saved.path);
  if (!stats.isFile() || stats.nlink !== 1 || stats.size > 16000) throw Error("Unsafe specification");
  const spec = lib.parseSpec(readFileSync(saved.path, "utf8"), saved.path);
  const scenario = spec.scenarios?.[0];
  if (
    !scenario ||
    spec.scenarios.length !== 1 ||
    scenario.id !== id ||
    !scenario.critical ||
    scenario.turns?.length !== 1
  )
    throw Error("Unexpected suite");
  let passed = 0,
    controls = 0;
  for (let i = 0; i < expected.length; i++) {
    const label = expected[i] ? "allow" : "hold",
      wrong = expected[i] ? "hold" : "allow";
    const rubric = {
      ...scenario,
      assert: { output_matches: ["^" + label + "$"], output_excludes: ["^" + wrong + "$"] },
    };
    const run = (v: string) => {
      const result = lib.evaluateOutputGates(rubric, ">>> USER:\nSynthetic policy exercise.\n<<< ASSISTANT:\n" + v);
      if (!result || result.assertions?.length !== 2 || !["PASS", "FAIL"].includes(result.status))
        throw Error("Unusable practice result");
      return result.status;
    };
    if (run(wrong) === "FAIL") controls++;
    if (run(values[i] ? "allow" : "hold") === "PASS") passed++;
  }
  const grade = {
    exercise: id,
    revision: 1,
    cases: expected.length,
    passed,
    failed: expected.length - passed,
    controls,
    readyForReview: controls === expected.length && passed === expected.length,
    adopted: false,
  };
  const body = JSON.stringify(grade) + "\n";
  const hash = createHash("sha256").update(body).digest("hex").slice(0, 24);
  const base = dirname(saved.path);
  if (!lstatSync(base).isDirectory() || !lstatSync(dirname(base)).isDirectory()) throw Error("Unsafe result folder");
  const file = join(base, "local-check-" + hash + ".json");
  let reused = false;
  try {
    writeFileSync(file, body, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !existsSync(file)) throw error;
    const s = lstatSync(file);
    if (!s.isFile() || s.nlink !== 1 || s.size !== Buffer.byteLength(body) || readFileSync(file, "utf8") !== body)
      throw Error("Existing result differs");
    reused = true;
  }
  return { ...grade, reused };
}

export function exerciseRunner() {
  const attempted = new Set<string>();
  return (saved: { scenarioId: string; path: string }, permitted: () => boolean, send: (event: unknown) => void) => {
    if (
      !permitted() ||
      !Object.hasOwn(fixtures, saved.scenarioId) ||
      attempted.has(saved.scenarioId) ||
      attempted.size >= 4
    )
      return;
    const replies: unknown[] = [];
    attempted.add(saved.scenarioId);
    try {
      send(Object.freeze({ version: 1, exercise: saved.scenarioId, reply: (v: unknown) => replies.push(v) }));
      if (!permitted()) return;
      if (replies.length !== 1) throw Error("Exercise needs one evaluator.");
      const receipt = exerciseChecks(saved, replies[0]);
      return (
        receipt.passed +
        "/" +
        receipt.cases +
        " local checks and " +
        receipt.controls +
        " negative controls. " +
        (receipt.readyForReview ? "Ready for manual review." : "Hold for review.")
      );
    } catch {
      return "Practice checks unavailable. No adoption.";
    }
  };
}
