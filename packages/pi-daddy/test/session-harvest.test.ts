import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import {
  createTurnHarvestTracker,
  exerciseFor,
  saveHarvestedEval,
  type TurnHarvestSignals,
} from "../src/products/session-harvest.ts";
import * as runtime from "../src/products/session-harvest.ts";

after(cleanupTempDirs);

const none: TurnHarvestSignals = {
  thrashDetected: false,
  reviewBlocker: false,
  userSteered: false,
  toolFailedAndEdited: false,
};

test("the shipped Harvest interface never requests a conversation, a classifier, or a CLI command", () => {
  assert.deepEqual(Object.keys(runtime).sort(), [
    "createTurnHarvestTracker",
    "exerciseFor",
    "harness",
    "saveHarvestedEval",
  ]);
  assert.equal(exerciseFor(none), undefined);
  assert.throws(() => saveHarvestedEval(none), /No general regression/);
});

test("all sixteen combinations use four immutable signal values and fixed practice priorities", () => {
  const tracker = createTurnHarvestTracker();
  const token = randomUUID();
  const secret = new Proxy(
    {},
    {
      get() {
        throw Error("Unexpected access to private data");
      },
    },
  );
  const ids = ["repeat-without-evidence", "unresolved-review", "change-of-scope", "failed-verification"];
  for (let mask = 0; mask < 16; mask++) {
    tracker.reset();
    if (mask & 1) Reflect.apply(tracker.markThrash, tracker, [secret]);
    if (mask & 2) Reflect.apply(tracker.markReviewBlocker, tracker, [secret]);
    if (mask & 4) Reflect.apply(tracker.markUserSteer, tracker, [token, secret]);
    if (mask & 8) {
      Reflect.apply(tracker.observeToolStart, tracker, ["edit", secret]);
      Reflect.apply(tracker.observeToolEnd, tracker, [true, token]);
    }
    const before = tracker.snapshot();
    assert.ok(Object.isFrozen(before));
    assert.deepEqual(before, {
      thrashDetected: !!(mask & 1),
      reviewBlocker: !!(mask & 2),
      userSteered: !!(mask & 4),
      toolFailedAndEdited: !!(mask & 8),
    });
    const input = {
      ...before,
      get prompt() {
        return Reflect.get(secret, "prompt");
      },
      get editedFiles() {
        return Reflect.get(secret, "path");
      },
      get failureSummary() {
        return Reflect.get(secret, "stderr");
      },
    };
    const exercise = exerciseFor(input);
    assert.equal(exercise?.id, [0, 1, 3, 2].filter((idx) => mask & (1 << idx)).map((idx) => ids[idx])[0]);
    assert.ok(!JSON.stringify([before, exercise]).includes(token));
    tracker.reset();
    assert.deepEqual(tracker.snapshot(), none);
    assert.equal(exerciseFor(before)?.id, exercise?.id);
  }
});

test("a failed command and an edit must belong to this turn", () => {
  const t = createTurnHarvestTracker();
  for (const name of ["edit", "write", "apply_patch"]) {
    t.reset();
    t.observeToolEnd(true);
    t.reset();
    t.observeToolStart(name);
    t.observeToolEnd(false);
    assert.equal(exerciseFor(t.snapshot()), undefined);
    t.observeToolEnd(true);
    assert.equal(exerciseFor(t.snapshot())?.id, "failed-verification");
  }
  t.reset();
  t.observeToolStart("read");
  t.observeToolEnd(true);
  assert.equal(exerciseFor(t.snapshot()), undefined);
  assert.equal(exerciseFor({ ...none, userSteered: "true" as unknown as boolean }), undefined);
});

test("unavailable Harness cannot fall back to a shell, a provider or an unvalidated save", async (t) => {
  const root = await tempDir("isolated-harvest-");
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  t.after(() => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
  });
  const modules = join(root, "npm", "node_modules");
  mkdirSync(join(modules, ".bin"), { recursive: true });
  const marker = join(root, "unexpected-command");
  const script = join(modules, ".bin", "skill-harness");
  writeFileSync(script, "#!/bin/sh\ntouch '" + marker + "'\n", { mode: 0o755 });
  writeFileSync(script + ".cmd", '@echo touched > "' + marker + '"\r\n');
  const network = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw Error("Unexpected network request");
  };
  t.after(() => {
    globalThis.fetch = network;
  });
  assert.throws(() => saveHarvestedEval({ ...none, userSteered: true }));
  assert.equal(requests, 0);
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(join(root, "pi-daddy", "harvested-evals")), false);
});
