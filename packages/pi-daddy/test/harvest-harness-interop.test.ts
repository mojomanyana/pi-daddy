/** Real Skill Harness parser, writer and linter in a disposable installation. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, linkSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { exerciseChecks, exerciseRunner } from "../src/products/exercise-checks.ts";
import { exerciseFor, saveHarvestedEval, harness, type TurnHarvestSignals } from "../src/products/session-harvest.ts";
after(cleanupTempDirs);
const sibling = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../skill-harness");
const core = join(sibling, "packages/core");
const hasBuild = existsSync(join(core, "dist/index.js"));

test(
  "real Harness only receives invented exercises and deduplicates across unrelated tasks",
  { skip: !hasBuild && "requires a built sibling skill-harness checkout" },
  async (t) => {
    const root = await tempDir("harvest with spaces ");
    const prior = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    t.after(() => {
      if (prior === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = prior;
    });
    const modules = join(root, "npm", "node_modules");
    const local = join(modules, "@skill-harness", "core");
    mkdirSync(local, { recursive: true });
    for (const part of ["dist", "package.json"]) cpSync(join(core, part), join(local, part), { recursive: true });
    for (const dep of ["js-yaml", "argparse"]) {
      cpSync(join(sibling, "node_modules", dep), join(modules, dep), { recursive: true });
    }
    const engine = harness();
    assert.equal(engine.harvestSessionToSpec, undefined);
    const token = randomUUID();
    const ids = new Set<string>();
    for (const field of [
      "thrashDetected",
      "reviewBlocker",
      "userSteered",
      "toolFailedAndEdited",
      "lessonHandoff",
    ] as const) {
      const signals: TurnHarvestSignals = {
        thrashDetected: false,
        reviewBlocker: false,
        userSteered: false,
        toolFailedAndEdited: false,
        [field]: true,
      };
      const ex = exerciseFor(signals)!;
      const input = {
        ...signals,
        prompt: "--secret " + token,
        failureSummary: token,
        editedFiles: [token],
        verifyCommands: [token],
        cwd: root,
      };
      const receipt = saveHarvestedEval(input);
      assert.equal(receipt.reused, false);
      assert.equal(receipt.scenarioId, ex.id);
      ids.add(ex.id);
      const scenario = dirname(dirname(receipt.path));
      const spec = readFileSync(receipt.path, "utf8");
      assert.equal(existsSync(join(scenario, "SKILL.md")), false);
      for (const needle of [token, root, process.cwd(), "--secret"]) {
        assert.ok(!spec.includes(needle));
      }
      const parsed = engine.parseSpec(spec, receipt.path).scenarios;
      assert.equal(parsed.length, 1);
      assert.equal(parsed[0].turns.length, 1);
      assert.equal(parsed[0].id, ex.id);
      assert.equal(parsed[0].critical, true);
      assert.deepEqual(parsed[0], engine.readHarvestExercise(ex.id, receipt.path));
      assert.equal(engine.lintSkill(scenario).filter((e: { severity: string }) => e.severity !== "info").length, 0);
      const signal = ["thrashDetected", "reviewBlocker", "userSteered", "toolFailedAndEdited", "lessonHandoff"].indexOf(
        field,
      );
      const decision = Array.from({ length: 6 }, (_, i) => i === signal);
      const accepted = exerciseChecks(receipt, decision);
      assert.ok(accepted.readyForReview && !accepted.adopted && accepted.controls === 6);
      assert.ok(exerciseChecks(receipt, decision).reused);
      const offers: string[] = [];
      const accept = (id: string) => offers.push(id);
      const answer = (v: unknown) => (v as { reply(values: boolean[]): void }).reply(decision);
      const run = exerciseRunner();
      exerciseRunner()(
        receipt,
        () => true,
        (v) => {
          answer(v);
          answer(v);
        },
        accept,
      );
      exerciseRunner()(
        receipt,
        () => true,
        (v) => (v as { reply(values: boolean[]): void }).reply(Array(6).fill(false)),
        accept,
      );
      exerciseRunner()(receipt, () => false, answer, accept);
      assert.deepEqual(offers, []);
      run(receipt, () => true, answer, accept);
      run(receipt, () => true, answer, accept);
      assert.deepEqual(offers, [ex.id]);
      const regression = exerciseChecks(receipt, Array(6).fill(false));
      assert.ok(!regression.readyForReview && !regression.adopted && regression.failed === 1);
      const again = saveHarvestedEval(signals);
      assert.equal(again.path, receipt.path);
      assert.equal(again.reused, true);
      assert.equal(readFileSync(receipt.path, "utf8"), spec);
      const alias = join(root, "copy");
      linkSync(receipt.path, alias);
      assert.throws(() => saveHarvestedEval(signals), /Unexpected test file/);
      unlinkSync(alias);
      writeFileSync(receipt.path, spec + "# " + token);
      assert.throws(() => saveHarvestedEval(signals));
      assert.throws(() => engine.readHarvestExercise(ex.id, receipt.path));
      assert.throws(() => exerciseChecks(receipt, decision));
      writeFileSync(receipt.path, "scenarios: []\n");
      assert.throws(() => saveHarvestedEval(signals));
      assert.equal(readFileSync(receipt.path, "utf8"), "scenarios: []\n");
    }
    assert.equal(ids.size, 5);
    assert.deepEqual(readdirSync(join(root, "pi-daddy", "harvested-evals", "synthetic-v2")).sort(), [...ids].sort());
  },
);
