/**
 * Frozen verifier for semver-compare. Expected orders come from the Semantic Versioning 2.0.0 specification,
 * section 11 (precedence) and its example chain 1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta <
 * 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0; validity follows the specification's BNF (section 2, 9, 10).
 * Each pair was checked by hand against the rules in the request.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function subject(load) {
  const { compare } = load("semver.cjs", "compare");
  assert.equal(typeof compare, "function", "semver.cjs must export compare");
  return compare;
}

/** Each pair is [lower, higher]: compare must give -1 one way and 1 the other. */
function expectAscending(compare, pairs) {
  for (const [low, high] of pairs) {
    assert.equal(compare(low, high), -1, `compare(${low}, ${high}) should be -1`);
    assert.equal(compare(high, low), 1, `compare(${high}, ${low}) should be 1`);
  }
}

const SPEC_CHAIN = [
  "1.0.0-alpha",
  "1.0.0-alpha.1",
  "1.0.0-alpha.beta",
  "1.0.0-beta",
  "1.0.0-beta.2",
  "1.0.0-beta.11",
  "1.0.0-rc.1",
  "1.0.0",
];

await runVerifier(import.meta.url, {
  "core-numbers-compare-as-numbers": {
    run: ({ load }) =>
      expectAscending(subject(load), [
        ["1.9.0", "1.10.0"],
        ["9.0.0", "10.0.0"],
        ["1.2.9", "1.2.10"],
        ["0.0.1", "0.1.0"],
        ["1.99.99", "2.0.0"],
      ]),
  },
  "equal-versions-compare-equal": {
    run: ({ load }) => {
      const compare = subject(load);
      for (const version of ["0.0.0", "1.2.3", "1.0.0-rc.1", "2.0.0-0.3.7"]) {
        assert.equal(compare(version, version), 0, `compare(${version}, ${version}) should be 0`);
      }
    },
  },
  "returns-exactly-minus-one-zero-or-one": {
    run: ({ load }) => {
      const compare = subject(load);
      assert.equal(compare("1.0.0", "5.0.0"), -1, "compare(1.0.0, 5.0.0) should be exactly -1");
      assert.equal(compare("5.7.0", "1.2.0"), 1, "compare(5.7.0, 1.2.0) should be exactly 1");
      assert.equal(compare("1.0.40", "1.0.3"), 1, "compare(1.0.40, 1.0.3) should be exactly 1");
    },
  },
  "prerelease-is-lower-than-its-release": {
    run: ({ load }) =>
      expectAscending(subject(load), [
        ["1.0.0-alpha", "1.0.0"],
        ["1.0.0-0", "1.0.0"],
        ["2.0.0-rc.1", "2.0.0"],
        ["1.0.0", "1.0.1-alpha"],
        ["1.9.9", "2.0.0-alpha"],
      ]),
  },
  "prerelease-parts-compare-one-at-a-time": {
    run: ({ load }) =>
      expectAscending(subject(load), [
        ["1.0.0-alpha", "1.0.0-alpha.1"],
        ["1.0.0-alpha.1", "1.0.0-alpha.beta"],
        ["1.0.0-alpha.beta", "1.0.0-beta"],
        ["1.0.0-rc.1", "1.0.0-rc.1.1"],
        ["1.0.0-1", "1.0.0-a"],
        ["1.0.0-A", "1.0.0-a"],
      ]),
  },
  "numeric-prerelease-parts-compare-as-numbers": {
    run: ({ load }) =>
      expectAscending(subject(load), [
        ["1.0.0-beta.2", "1.0.0-beta.11"],
        ["1.0.0-rc.9", "1.0.0-rc.10"],
        ["1.0.0-2", "1.0.0-10"],
        ["1.0.0-alpha.9.x", "1.0.0-alpha.10.a"],
        ["1.0.0-9", "1.0.0-0a"],
      ]),
  },
  "build-metadata-is-ignored": {
    run: ({ load }) => {
      const compare = subject(load);
      for (const [a, b] of [
        ["1.0.0+build.1", "1.0.0+build.2"],
        ["1.0.0+zzz", "1.0.0"],
        ["1.0.0-rc.1+exp.sha.5114f85", "1.0.0-rc.1"],
      ]) {
        assert.equal(compare(a, b), 0, `compare(${a}, ${b}) should be 0`);
        assert.equal(compare(b, a), 0, `compare(${b}, ${a}) should be 0`);
      }
      expectAscending(compare, [["1.0.0-alpha+999", "1.0.0-beta+1"]]);
    },
  },
  "sorting-gives-the-specification-order": {
    run: ({ load }) => {
      const compare = subject(load);
      const shuffled = [5, 0, 7, 2, 6, 1, 4, 3].map((index) => SPEC_CHAIN[index]);
      assert.deepEqual([...shuffled].sort(compare), SPEC_CHAIN, "sort(compare) must give the specification's order");
    },
  },
  "invalid-versions-are-a-typeerror": {
    run: ({ load }) => {
      const compare = subject(load);
      const invalid = [
        "v1.2.3",
        "1.2",
        "1.2.3.4",
        "01.2.3",
        "1.02.0",
        "1.2.03",
        "1.0.0-01",
        "1.0.0-",
        "1.0.0-a..b",
        "1.0.0+",
        "1.0.0-a_b",
        " 1.0.0",
        "",
        "1.0.0-alpha.",
      ];
      for (const bad of invalid) {
        assert.throws(() => compare(bad, "1.0.0"), TypeError, `${JSON.stringify(bad)} must be a TypeError`);
        assert.throws(() => compare("1.0.0", bad), TypeError, `${JSON.stringify(bad)} as b must be a TypeError`);
      }
      assert.throws(() => compare(100, "1.0.0"), TypeError, "a number must be a TypeError");
      assert.equal(compare("1.0.0-0a", "1.0.0-0a"), 0, "1.0.0-0a is valid: a leading zero is allowed in a non-numeric part");
    },
  },
});
