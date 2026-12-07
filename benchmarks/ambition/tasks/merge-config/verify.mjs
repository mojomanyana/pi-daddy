/**
 * Frozen verifier for merge-config. Each sub-check, and the request sentence it reads:
 *
 * - later-layers-win: "A later layer wins over an earlier one." User over project over defaults, a key set by one
 *   layer alone kept, whichever layer it is in.
 * - objects-merge-deeply: "plain objects merge key by key, all the way down".
 * - arrays-replace-whole: "anything else, arrays included, is replaced whole by the later layer's value, so arrays
 *   are never joined or merged item by item". An empty array replaces too; an array replaced by a string is not a
 *   clash, because a clash needs a plain object on one side.
 * - null-removes-the-key: "A null in any layer means remove that key: it is absent from the result unless a later
 *   layer sets it again, and then only that later layer's value counts." Null in defaults, null for a key no
 *   layer below has, a nested null, null inside an object that is new to the result, and an object removed by
 *   project and set again by user (only user's keys survive).
 * - type-clash-names-the-path: "If one layer has a plain object at some key and a later layer has something there
 *   that is neither a plain object nor null ... throw an error naming the full dotted path of the key". Object then
 *   string, object then array, at depth one and three, and defaults against user with project silent.
 * - type-clash-either-direction: the same sentence's "or the other way round": a string, a number or an array
 *   first and a plain object later.
 * - inputs-never-modified: "Never modify the three inputs". The layers are compared with copies taken before.
 * - no-shared-references: "the result must not share any object or array with them, so code that edits the
 *   result can't reach back into a layer". Every object and array reachable from the result is compared by
 *   identity with every one reachable from the layers, then the result is edited and the layers compared again.
 *
 * Expected results were merged by hand, layer over layer, from the rules above. The result is compared with
 * deepStrictEqual, so a removed key must be absent, not undefined or null.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function merger(load) {
  const { mergeConfig } = load("merge-config.cjs", "mergeConfig");
  assert.equal(typeof mergeConfig, "function", "merge-config.cjs must export mergeConfig");
  return mergeConfig;
}

function expectMerged(mergeConfig, layers, expected, label) {
  let actual;
  try {
    actual = mergeConfig(...layers);
  } catch (error) {
    assert.fail(`${label}: threw ${error?.message}`);
  }
  assert.deepStrictEqual(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  return actual;
}

function expectClash(mergeConfig, layers, path, label) {
  let error;
  try {
    const result = mergeConfig(...layers);
    assert.fail(`${label}: must throw, returned ${JSON.stringify(result)}`);
  } catch (caught) {
    if (caught?.code === "ERR_ASSERTION") throw caught;
    error = caught;
  }
  const message = String(error?.message ?? error);
  assert.ok(message.includes(path), `${label}: the error must name ${path}; it said ${JSON.stringify(message)}`);
}

/** Every object and array reachable from `value`. */
function containers(value, found = new Set()) {
  if (value !== null && typeof value === "object" && !found.has(value)) {
    found.add(value);
    for (const item of Object.values(value)) containers(item, found);
  }
  return found;
}

/** Adds a key to every object and an item to every array reachable from `value`. */
function scribble(value) {
  for (const box of containers(value)) {
    if (Array.isArray(box)) box.push("scribbled");
    else box.scribbled = true;
  }
}

/** Layers in which every kind of rule applies at least once, and what they merge to. */
function busyLayers() {
  const defaults = {
    db: { host: "localhost", port: 5432, options: { ssl: false, timeouts: [5, 10] } },
    tags: ["base"],
    cache: null,
    retries: 3,
  };
  const project = {
    db: { host: "db.internal", options: { ssl: true } },
    features: { beta: true, flags: ["a", "b"] },
    hooks: { deploy: { before: ["lint"] } },
  };
  const user = {
    db: { port: 6000, options: { timeouts: [30] } },
    features: { beta: false, legacy: null },
    hooks: { deploy: { after: ["notify"] } },
    tags: ["mine"],
    editor: { theme: "dark", recent: ["a.cjs"] },
  };
  const expected = {
    db: { host: "db.internal", port: 6000, options: { ssl: true, timeouts: [30] } },
    tags: ["mine"],
    retries: 3,
    features: { beta: false, flags: ["a", "b"] },
    hooks: { deploy: { before: ["lint"], after: ["notify"] } },
    editor: { theme: "dark", recent: ["a.cjs"] },
  };
  return { layers: [defaults, project, user], expected };
}

await runVerifier(import.meta.url, {
  "later-layers-win": {
    run({ load }) {
      const mergeConfig = merger(load);
      expectMerged(
        mergeConfig,
        [
          { port: 8080, host: "0.0.0.0", debug: false, name: "app" },
          { port: 9000, debug: true },
          { port: 9100, colour: "auto" },
        ],
        { port: 9100, host: "0.0.0.0", debug: true, name: "app", colour: "auto" },
        "flat layers",
      );
      expectMerged(mergeConfig, [{}, { only: "project" }, {}], { only: "project" }, "a key in project alone");
      expectMerged(mergeConfig, [{ a: 1 }, {}, {}], { a: 1 }, "defaults alone");
      expectMerged(mergeConfig, [{ on: true }, { on: false }, {}], { on: false }, "false wins over true");
      expectMerged(mergeConfig, [{ count: 5 }, {}, { count: 0 }], { count: 0 }, "zero wins over five");
    },
  },
  "objects-merge-deeply": {
    run({ load }) {
      const mergeConfig = merger(load);
      expectMerged(
        mergeConfig,
        [
          { server: { host: "0.0.0.0", port: 8080, tls: { enabled: false, ciphers: "default" } } },
          { server: { port: 9000, tls: { enabled: true } } },
          { server: { tls: { cert: "/etc/ssl/me.pem" } }, logging: { level: "debug" } },
        ],
        {
          server: { host: "0.0.0.0", port: 9000, tls: { enabled: true, ciphers: "default", cert: "/etc/ssl/me.pem" } },
          logging: { level: "debug" },
        },
        "three levels, each layer setting some keys",
      );
      expectMerged(
        mergeConfig,
        [{ a: { b: { c: { d: 1, e: 2 } } } }, { a: { b: { c: { e: 3 } }, f: 4 } }, { a: { b: { g: 5 } } }],
        { a: { b: { c: { d: 1, e: 3 }, g: 5 }, f: 4 } },
        "four levels",
      );
    },
  },
  "arrays-replace-whole": {
    run({ load }) {
      const mergeConfig = merger(load);
      expectMerged(
        mergeConfig,
        [{ hosts: ["a", "b", "c"], ports: [80, 443] }, { hosts: ["z"] }, { ports: [] }],
        { hosts: ["z"], ports: [] },
        "shorter and empty arrays",
      );
      expectMerged(
        mergeConfig,
        [
          { stages: [{ name: "build", cmd: "make" }, { name: "test", cmd: "make test" }] },
          { stages: [{ name: "lint" }] },
          {},
        ],
        { stages: [{ name: "lint" }] },
        "arrays of objects are not merged item by item",
      );
      expectMerged(
        mergeConfig,
        [{ notify: ["ops@example.com"] }, {}, { notify: "none" }],
        { notify: "none" },
        "an array replaced by a string",
      );
    },
  },
  "null-removes-the-key": {
    run({ load }) {
      const mergeConfig = merger(load);
      expectMerged(
        mergeConfig,
        [{ proxy: { host: "p", port: 3128 }, keep: 1 }, { proxy: null }, {}],
        { keep: 1 },
        "project removes an object",
      );
      expectMerged(
        mergeConfig,
        [{ db: { host: "h", password: "secret" } }, {}, { db: { password: null } }],
        { db: { host: "h" } },
        "user removes a nested key",
      );
      expectMerged(mergeConfig, [{ cache: null, a: 1 }, {}, {}], { a: 1 }, "null in defaults");
      expectMerged(mergeConfig, [{ a: 1 }, { ghost: null }, { other: { ghost: null } }], { a: 1, other: {} }, "null for keys nothing below has");
      expectMerged(
        mergeConfig,
        [{ db: { host: "h", port: 5432, pool: { max: 10 } } }, { db: null }, { db: { port: 6000 } }],
        { db: { port: 6000 } },
        "removed by project, set again by user: only user's keys",
      );
      expectMerged(
        mergeConfig,
        [{ mode: "fast" }, { mode: null }, { mode: "safe" }],
        { mode: "safe" },
        "a plain value removed and set again",
      );
    },
  },
  "type-clash-names-the-path": {
    run({ load }) {
      const mergeConfig = merger(load);
      expectClash(
        mergeConfig,
        [{ server: { tls: { cert: { path: "/etc/ssl/a.pem" } } } }, {}, { server: { tls: { cert: "b.pem" } } }],
        "server.tls.cert",
        "an object in defaults, a string in user",
      );
      expectClash(
        mergeConfig,
        [{ logging: { level: "info", outputs: { file: "/var/log/app" } } }, { logging: { outputs: ["stdout"] } }, {}],
        "logging.outputs",
        "an object in defaults, an array in project",
      );
      expectClash(mergeConfig, [{}, { limits: { cpu: 2 } }, { limits: 4 }], "limits", "an object in project, a number in user");
    },
  },
  "type-clash-either-direction": {
    run({ load }) {
      const mergeConfig = merger(load);
      expectClash(
        mergeConfig,
        [{ server: { tls: { cert: "a.pem" } } }, {}, { server: { tls: { cert: { path: "/etc/ssl/b.pem" } } } }],
        "server.tls.cert",
        "a string in defaults, an object in user",
      );
      expectClash(
        mergeConfig,
        [{ logging: { level: "info", outputs: ["stdout"] } }, { logging: { outputs: { file: "/var/log/app" } } }, {}],
        "logging.outputs",
        "an array in defaults, an object in project",
      );
      expectClash(mergeConfig, [{}, { retries: 3 }, { retries: { count: 5 } }], "retries", "a number in project, an object in user");
    },
  },
  "inputs-never-modified": {
    run({ load }) {
      const mergeConfig = merger(load);
      const { layers, expected } = busyLayers();
      const before = structuredClone(layers);
      expectMerged(mergeConfig, layers, expected, "layers using every rule");
      assert.deepStrictEqual(layers[0], before[0], "defaults was modified");
      assert.deepStrictEqual(layers[1], before[1], "project was modified");
      assert.deepStrictEqual(layers[2], before[2], "user was modified");
    },
  },
  "no-shared-references": {
    run({ load }) {
      const mergeConfig = merger(load);
      const { layers, expected } = busyLayers();
      const before = structuredClone(layers);
      const result = expectMerged(mergeConfig, layers, expected, "layers using every rule");
      const inLayers = containers(layers);
      const shared = [...containers(result)].filter((box) => inLayers.has(box));
      assert.equal(shared.length, 0, `the result shares ${JSON.stringify(shared)} with the layers`);
      scribble(result);
      assert.deepStrictEqual(layers, before, "editing the result changed a layer");
    },
  },
});
