/**
 * Frozen verifier for merge-logs. The merged sequence is read with next() (the request asks for an iterator),
 * and entries are compared by identity, since the request asks for "the same entry objects". Readings of the
 * request, one per sub-check, with the expected orders worked out by hand:
 *
 *   merges-in-time-order          "merged into one sequence sorted by ts", from arrays, generators and plain
 *                                 `{ next }` objects; no sources or only empty ones give nothing.
 *   ties-keep-source-order        "When entries have the same ts, the one from the earlier source in the list comes
 *                                 first, and entries from one source keep their order". Six sources of two entries
 *                                 at ts 0 come out s0a s0b s1a s1b ... s5a s5b. s0 [1 p, 3 q], s1 [1 r, 2 s, 3 t],
 *                                 s2 [0 u, 3 v] give u p r s q t v. And with the duplicate rule: the same id at the
 *                                 same ts in sources 0 and 2 keeps source 0's entry, since it comes first.
 *   drops-duplicate-ids           "An id that has already been output is a duplicate: drop it". s0 [1 a, 4 b, 6 c,
 *                                 10 c], s1 [2 b, 5 d, 9 e], s2 [3 a, 7 d, 8 e] (all ts distinct, so no tie rule
 *                                 is involved) give 1 a (s0), 2 b (s1), 5 d (s1), 6 c (s0), 8 e (s2).
 *   rejects-malformed-entries     "not an object, its ts is not a finite number, its id is not a non-empty string
 *                                 ... a message naming the source and the entry by position in the form `source 2,
 *                                 entry 5` (both counted from 0)". The message must contain "source N" and "entry M".
 *   rejects-entries-out-of-order  "or its ts is earlier than the entry before it in the same source (equal is fine)":
 *                                 [1, 5, 4] in source 0 is source 0, entry 2; equal ts within a source passes.
 *   is-lazy                       "nothing is read until the first entry is asked for, and no source is ever read more
 *                                 than one entry ahead of what has been output or dropped from it": counted next()
 *                                 calls, with two endless generators among the sources.
 *   fast-on-many-sources          "50,000 sources of 4 entries each should merge completely in under a second". The
 *                                 check allows six seconds including starting the process and building the input
 *                                 (a heap of source heads takes about 0.3 s on the machine this was written on).
 *                                 Scanning every source for each entry makes 200,000 x 50,000 = 10^10 comparisons,
 *                                 about a minute there. Concatenating and sorting would be quick enough here but
 *                                 cannot be lazy, which is-lazy checks.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const e = (ts, id, extra = {}) => ({ ts, id, ...extra });

function mergeOf(load) {
  const { mergeLogs } = load("merge-logs.cjs", "mergeLogs");
  assert.equal(typeof mergeLogs, "function", "merge-logs.cjs must export mergeLogs");
  return (sources) => {
    const result = mergeLogs(sources);
    if (result && typeof result.next === "function") return result;
    assert.ok(result && typeof result[Symbol.iterator] === "function", "mergeLogs must return an iterator");
    return result[Symbol.iterator]();
  };
}

function drain(iterator, limit = 1_000_000) {
  const out = [];
  for (let step = iterator.next(); !step.done; step = iterator.next()) {
    out.push(step.value);
    if (out.length > limit) assert.fail("more entries than the sources hold");
  }
  return out;
}

/** A plain iterator object (no Symbol.iterator) over a list. */
function plainIterator(list) {
  let at = 0;
  return { next: () => (at < list.length ? { value: list[at++], done: false } : { value: undefined, done: true }) };
}

function* generate(list) {
  yield* list;
}

const label = (entries) => entries.map((entry) => `${entry.ts} ${entry.id}`).join(", ");

function expectOrder(merge, sources, expected, what) {
  const actual = drain(merge(sources));
  assert.equal(label(actual), label(expected), what);
  actual.forEach((entry, index) => assert.ok(entry === expected[index], `${what}: entry ${index} is not the same object`));
}

function expectThrowNaming(merge, sources, source, entry, what) {
  let error;
  try {
    drain(merge(sources));
  } catch (caught) {
    error = caught;
  }
  assert.ok(error, `${what}: merging must throw`);
  const message = String(error?.message ?? error);
  assert.ok(
    new RegExp(`\\bsource ${source}\\b`, "i").test(message) && new RegExp(`\\bentry ${entry}\\b`, "i").test(message),
    `${what}: the error must name source ${source}, entry ${entry}; it said ${JSON.stringify(message)}`,
  );
}

await runVerifier(import.meta.url, {
  "merges-in-time-order": {
    run({ load }) {
      const merge = mergeOf(load);
      assert.deepEqual(drain(merge([])), [], "no sources");
      assert.deepEqual(drain(merge([[], generate([]), plainIterator([])])), [], "only empty sources");
      const n = Array.from({ length: 10 }, (_, i) => e(i, `n${i}`, { message: `line ${i}` }));
      expectOrder(merge, [[n[1], n[4], n[7]], [n[2], n[5], n[8]], [n[3], n[6], n[9]]], n.slice(1), "three arrays");
      expectOrder(merge, [[n[0], n[5]], generate([n[2], n[3], n[9]]), plainIterator([n[1], n[8]])], [n[0], n[1], n[2], n[3], n[5], n[8], n[9]], "an array, a generator and a plain iterator");
      expectOrder(merge, [generate([n[3], n[4], n[6]])], [n[3], n[4], n[6]], "one source");
      const fractional = [e(-2.5, "f0"), e(0.25, "f1"), e(1e12, "f2")];
      expectOrder(merge, [[fractional[0], fractional[2]], [fractional[1]]], fractional, "negative, fractional and large ts");
    },
  },
  "ties-keep-source-order": {
    run({ load }) {
      const merge = mergeOf(load);
      const six = Array.from({ length: 6 }, (_, s) => [e(0, `s${s}a`), e(0, `s${s}b`)]);
      expectOrder(merge, six, six.flat(), "six sources whose entries all share ts 0");
      expectOrder(merge, six.map(generate), six.flat(), "the same, as generators");
      const [p, q, r, s, t, u, v] = [e(1, "p"), e(3, "q"), e(1, "r"), e(2, "s"), e(3, "t"), e(0, "u"), e(3, "v")];
      expectOrder(merge, [[p, q], [r, s, t], [u, v]], [u, p, r, s, q, t, v], "ties at 1 and at 3 across sources");
      const kept = e(5, "dup", { from: "source 0" });
      const x = e(4, "x");
      expectOrder(merge, [[kept], [x], [e(5, "dup", { from: "source 2" })]], [x, kept], "the same id and ts in sources 0 and 2");
    },
  },
  "drops-duplicate-ids": {
    run({ load }) {
      const merge = mergeOf(load);
      const s0 = [e(1, "a"), e(4, "b"), e(6, "c"), e(10, "c")];
      const s1 = [e(2, "b"), e(5, "d"), e(9, "e")];
      const s2 = [e(3, "a"), e(7, "d"), e(8, "e")];
      const expected = [s0[0], s1[0], s1[1], s0[2], s2[2]];
      expectOrder(merge, [s0, s1, s2], expected, "duplicates across and within sources");
      expectOrder(merge, [generate(s0), plainIterator(s1), s2], expected, "the same, from iterators");
    },
  },
  "rejects-malformed-entries": {
    run({ load }) {
      const merge = mergeOf(load);
      expectThrowNaming(merge, [[e(1, "a")], [e(2, "b"), { ts: 3 }]], 1, 1, "an entry without an id");
      expectThrowNaming(merge, [[e(1, "a"), e(2, "b"), null]], 0, 2, "null");
      expectThrowNaming(merge, [[], [e(1, "a")], ["2024-01-01 ok"]], 2, 0, "a string instead of an entry");
      expectThrowNaming(merge, [[], [{ ts: "5", id: "x" }]], 1, 0, "ts as a string");
      expectThrowNaming(merge, [[e(1, "a"), e(NaN, "b")]], 0, 1, "ts NaN");
      expectThrowNaming(merge, [[e(1, "a")], [e(Infinity, "b")]], 1, 0, "ts Infinity");
      expectThrowNaming(merge, [[e(1, "a")], [e(2, "b")], [e(3, "")]], 2, 0, "an empty id");
      expectThrowNaming(merge, [[e(1, 7)]], 0, 0, "a numeric id");
      const stream = generate([e(1, "g0"), e(2, "g1"), e(3, "g2"), e(4, "g3"), { ts: 5, id: null }, e(6, "g5")]);
      expectThrowNaming(merge, [[e(0, "a")], [e(1.5, "b")], [], stream], 3, 4, "a bad entry deep in a generator");
    },
  },
  "rejects-entries-out-of-order": {
    run({ load }) {
      const merge = mergeOf(load);
      expectThrowNaming(merge, [[e(1, "a"), e(5, "b"), e(4, "c")]], 0, 2, "ts 1, 5, 4 in one source");
      const stream = generate([e(1, "g0"), e(2, "g1"), e(3, "g2"), e(3, "g3"), e(2, "g4")]);
      expectThrowNaming(merge, [[e(0, "x")], stream], 1, 4, "ts 1, 2, 3, 3, 2 in a generator");
      expectThrowNaming(merge, [[e(10, "x"), e(20, "y")], [e(30, "z"), e(0, "w")]], 1, 1, "a source that goes back below the others");
      const equal = [e(1, "a"), e(1, "b"), e(2, "c")];
      const later = e(3, "d");
      expectOrder(merge, [equal, [later]], [...equal, later], "equal ts within one source is fine");
    },
  },
  "is-lazy": {
    timeoutMs: 3000,
    run({ load }) {
      const merge = mergeOf(load);
      const pulled = [0, 0, 0];
      const received = [0, 0, 0];
      const counted = (index, iterator) => ({
        next() {
          pulled[index]++;
          return iterator.next();
        },
      });
      function* endless(start, prefix) {
        for (let n = start; ; n += 2) yield e(n, `${prefix}${n}`, { source: prefix });
      }
      const sources = [
        counted(0, endless(0, "even")),
        counted(1, endless(1, "odd")),
        counted(2, plainIterator([e(2.5, "c0", { source: "c" }), e(6.5, "c1", { source: "c" })])),
      ];
      const sourceIndex = { even: 0, odd: 1, c: 2 };
      const merged = merge(sources);
      assert.deepEqual(pulled, [0, 0, 0], "nothing may be read before the first entry is asked for");
      const taken = [];
      for (let i = 0; i < 9; i++) {
        const step = merged.next();
        assert.ok(!step.done, "the merge ended early");
        taken.push(step.value);
        received[sourceIndex[step.value.source]]++;
        pulled.forEach((count, s) =>
          assert.ok(
            count <= received[s] + 1,
            `after ${taken.length} entries, source ${s} was read ${count} times but only ${received[s]} of its entries were output`,
          ),
        );
      }
      assert.deepEqual(
        taken.map((entry) => entry.ts),
        [0, 1, 2, 2.5, 3, 4, 5, 6, 6.5],
      );
    },
  },
  "fast-on-many-sources": {
    timeoutMs: 6000,
    run({ load }) {
      const merge = mergeOf(load);
      let seed = 12345;
      const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      const sources = [];
      for (let s = 0; s < 50_000; s++) {
        let ts = Math.floor(random() * 1000);
        const list = [];
        for (let k = 0; k < 4; k++) {
          ts += Math.floor(random() * 40_000);
          list.push(e(ts, `e${s * 4 + k}`));
        }
        sources.push(list);
      }
      let count = 0;
      let last = -Infinity;
      const merged = merge(sources);
      for (let step = merged.next(); !step.done; step = merged.next()) {
        assert.ok(step.value.ts >= last, `entry ${count} is out of order`);
        last = step.value.ts;
        count++;
      }
      assert.equal(count, 200_000, "every entry must come out once");
    },
  },
});
