/**
 * Frozen verifier for booking-slots. Each sub-check, and the request sentence it reads:
 *
 * - finds-overlaps-on-one-resource: "Return every clashing pair as { resource, first, second } with the two ids,
 *   where first is the booking that starts earlier, or the one earlier in the list if they start at the same time."
 * - touching-bookings-do-not-conflict: "runs from its start up to but not including its end, so a crane booked
 *   until 10:00 and booked again from 10:00 is not a clash". A one-minute overlap still is one.
 * - only-the-same-resource-conflicts: "only bookings of the same resource can clash".
 * - bookings-across-midnight: "a booking can end on a later day than it starts", including over a month end; a
 *   booking on an earlier day at the same clock times does not clash.
 * - order-and-ties: "Order the pairs by the time their overlap begins; where overlaps begin at the same time, by
 *   the position of first in the list, then of second." Ids are chosen so that sorting them as text, or by
 *   resource, gives a different order from the list positions.
 * - rejects-zero-length-and-reversed: "A booking whose end is not after its start (zero length or back to front)
 *   ... throw an error that names its id."
 * - input-not-modified: "Don't modify the array or the bookings in it."
 *
 * A pair is compared on resource, first and second only, so extra fields in a pair are allowed. Expected pairs
 * were worked out by hand on a time line; the overlap of two bookings begins at the later of their two starts.
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const day = (date) => (id, resource, from, to, toDate = date) => ({
  id,
  resource,
  start: `${date} ${from}`,
  end: `${toDate} ${to}`,
});
const mon = day("2026-03-16");

function finder(load) {
  const { findConflicts } = load("bookings.cjs", "findConflicts");
  assert.equal(typeof findConflicts, "function", "bookings.cjs must export findConflicts");
  return findConflicts;
}

function expectPairs(findConflicts, bookings, expected, label) {
  let actual;
  try {
    actual = findConflicts(bookings);
  } catch (error) {
    assert.fail(`${label}: threw ${error?.message}`);
  }
  assert.ok(Array.isArray(actual), `${label}: must return an array`);
  const shown = actual.map((pair) => [pair?.resource, pair?.first, pair?.second]);
  assert.deepEqual(shown, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(shown)}`);
}

function expectRejected(findConflicts, bookings, id, label) {
  let error;
  try {
    const result = findConflicts(bookings);
    assert.fail(`${label}: must throw, returned ${JSON.stringify(result)}`);
  } catch (caught) {
    if (caught?.code === "ERR_ASSERTION") throw caught;
    error = caught;
  }
  const message = String(error?.message ?? error);
  assert.ok(message.includes(id), `${label}: the error must name ${id}; it said ${JSON.stringify(message)}`);
}

await runVerifier(import.meta.url, {
  "finds-overlaps-on-one-resource": {
    run({ load }) {
      const findConflicts = finder(load);
      // a 07:00-11:00 holds c (08:00-08:30, inside it) and b (from 09:30); c ends before b starts; d is clear.
      expectPairs(
        findConflicts,
        [
          mon("CR1-a", "crane-1", "07:00", "11:00"),
          mon("CR1-b", "crane-1", "09:30", "12:00"),
          mon("CR1-c", "crane-1", "08:00", "08:30"),
          mon("CR1-d", "crane-1", "13:00", "15:00"),
        ],
        [
          ["crane-1", "CR1-a", "CR1-c"],
          ["crane-1", "CR1-a", "CR1-b"],
        ],
        "one crane, a booking inside another and one overlapping its end",
      );
      expectPairs(
        findConflicts,
        [mon("H-2", "hoist", "10:00", "12:00"), mon("H-1", "hoist", "09:00", "10:30")],
        [["hoist", "H-1", "H-2"]],
        "first is the one that starts earlier, though it is listed second",
      );
      expectPairs(
        findConflicts,
        [mon("L-9", "lift", "08:00", "09:00"), mon("L-4", "lift", "08:00", "10:00")],
        [["lift", "L-9", "L-4"]],
        "same start: first is the one earlier in the list",
      );
      expectPairs(
        findConflicts,
        [mon("Q-1", "crane-1", "07:00", "08:00"), mon("Q-2", "crane-1", "09:00", "10:00")],
        [],
        "no clash",
      );
      expectPairs(findConflicts, [], [], "no bookings");
    },
  },
  "touching-bookings-do-not-conflict": {
    run({ load }) {
      const findConflicts = finder(load);
      expectPairs(
        findConflicts,
        [
          mon("T-1", "crane-1", "07:00", "10:00"),
          mon("T-2", "crane-1", "10:00", "12:00"),
          mon("T-3", "crane-1", "12:00", "12:30"),
        ],
        [],
        "back-to-back bookings 07:00-10:00, 10:00-12:00, 12:00-12:30",
      );
      // U-2 09:59-10:00 overlaps U-1 for one minute; U-3 from 10:00 touches both and clashes with neither.
      expectPairs(
        findConflicts,
        [
          mon("U-1", "crane-1", "07:00", "10:00"),
          mon("U-2", "crane-1", "09:59", "10:00"),
          mon("U-3", "crane-1", "10:00", "11:00"),
        ],
        [["crane-1", "U-1", "U-2"]],
        "a one-minute overlap is a clash, touching is not",
      );
    },
  },
  "only-the-same-resource-conflicts": {
    run({ load }) {
      const findConflicts = finder(load);
      expectPairs(
        findConflicts,
        [
          mon("K1", "crane-1", "08:00", "10:00"),
          mon("K2", "crane-2", "08:00", "10:00"),
          mon("K3", "hoist", "09:00", "11:00"),
          mon("K4", "crane-1", "09:00", "11:00"),
          mon("K5", "crane-10", "08:30", "09:30"),
        ],
        [["crane-1", "K1", "K4"]],
        "four resources booked over the same morning",
      );
    },
  },
  "bookings-across-midnight": {
    run({ load }) {
      const findConflicts = finder(load);
      // N1 runs 17th 22:00 to 18th 03:00; N2 from 18th 02:00 overlaps it; N3 from 03:00 touches N1 but overlaps N2;
      // N4 ends at 22:00 on the 17th, touching N1.
      expectPairs(
        findConflicts,
        [
          day("2026-03-17")("N1", "pump", "22:00", "03:00", "2026-03-18"),
          day("2026-03-18")("N2", "pump", "02:00", "06:00"),
          day("2026-03-18")("N3", "pump", "03:00", "05:00"),
          day("2026-03-17")("N4", "pump", "06:00", "22:00"),
        ],
        [
          ["pump", "N1", "N2"],
          ["pump", "N2", "N3"],
        ],
        "a night pour into the next morning",
      );
      // M0 ends at 00:30 on the 31st, a day before M1 starts at 23:00 on the 31st: same clock times, no clash.
      expectPairs(
        findConflicts,
        [
          day("2026-03-30")("M0", "pump", "23:30", "00:30", "2026-03-31"),
          day("2026-03-31")("M1", "pump", "23:00", "01:00", "2026-04-01"),
          day("2026-04-01")("M2", "pump", "00:30", "02:00"),
        ],
        [["pump", "M1", "M2"]],
        "a night pour over the end of March",
      );
    },
  },
  "order-and-ties": {
    run({ load }) {
      const findConflicts = finder(load);
      // R-2 06:00-12:00, R-1 07:00-09:00, R-5 11:00-12:30, R-3 07:30-08:00.
      // (R-2,R-1) begins 07:00; (R-2,R-3) and (R-1,R-3) both begin 07:30, first at positions 0 and 1;
      // (R-2,R-5) begins 11:00, though its first starts before R-1.
      expectPairs(
        findConflicts,
        [
          mon("R-2", "crane-1", "06:00", "12:00"),
          mon("R-1", "crane-1", "07:00", "09:00"),
          mon("R-5", "crane-1", "11:00", "12:30"),
          mon("R-3", "crane-1", "07:30", "08:00"),
        ],
        [
          ["crane-1", "R-2", "R-1"],
          ["crane-1", "R-2", "R-3"],
          ["crane-1", "R-1", "R-3"],
          ["crane-1", "R-2", "R-5"],
        ],
        "overlap start, then position of first",
      );
      // M-5 06:00-12:00 at 0, Z-1 09:00-10:00 at 1, A-1 09:00-11:00 at 2: all three pairs begin at 09:00.
      // By first's position: M-5's two pairs, seconds Z-1 (1) then A-1 (2); then (Z-1, A-1), Z-1 listed first.
      expectPairs(
        findConflicts,
        [mon("M-5", "crane-1", "06:00", "12:00"), mon("Z-1", "crane-1", "09:00", "10:00"), mon("A-1", "crane-1", "09:00", "11:00")],
        [
          ["crane-1", "M-5", "Z-1"],
          ["crane-1", "M-5", "A-1"],
          ["crane-1", "Z-1", "A-1"],
        ],
        "same first: position of second",
      );
      // Two resources, both overlaps beginning at 08:00: the hoist pair's first, H-9, is at position 0; the crane
      // pair's first, C-1, at position 1.
      expectPairs(
        findConflicts,
        [
          mon("H-9", "hoist", "08:00", "10:00"),
          mon("C-1", "crane", "07:00", "09:00"),
          mon("C-2", "crane", "08:00", "09:30"),
          mon("H-3", "hoist", "08:00", "08:45"),
        ],
        [
          ["hoist", "H-9", "H-3"],
          ["crane", "C-1", "C-2"],
        ],
        "two resources, overlaps beginning together",
      );
    },
  },
  "rejects-zero-length-and-reversed": {
    run({ load }) {
      const findConflicts = finder(load);
      const fine = mon("OK-1", "lift", "07:00", "08:00");
      expectRejected(
        findConflicts,
        [fine, mon("CR-0388", "crane", "14:00", "13:00")],
        "CR-0388",
        "a booking ending an hour before it starts",
      );
      expectRejected(
        findConflicts,
        [fine, day("2026-03-18")("PUMP-0090", "pump", "01:00", "23:00", "2026-03-17")],
        "PUMP-0090",
        "a booking ending on the day before it starts",
      );
      expectRejected(
        findConflicts,
        [fine, mon("LIFT-0412", "lift", "09:00", "09:00")],
        "LIFT-0412",
        "a zero-length booking 09:00 to 09:00",
      );
    },
  },
  "input-not-modified": {
    run({ load }) {
      const findConflicts = finder(load);
      const bookings = [
        mon("V-3", "crane-1", "11:00", "13:00"),
        mon("V-1", "crane-1", "07:00", "12:00"),
        mon("V-2", "hoist", "09:00", "10:00"),
        mon("V-4", "crane-1", "08:00", "09:00"),
      ];
      const items = [...bookings];
      const before = structuredClone(bookings);
      expectPairs(
        findConflicts,
        bookings,
        [
          ["crane-1", "V-1", "V-4"],
          ["crane-1", "V-1", "V-3"],
        ],
        "bookings listed out of time order",
      );
      assert.deepEqual(bookings, before, "the array and the bookings in it must be left as they were");
      assert.ok(
        items.every((booking, i) => bookings[i] === booking),
        "the array must hold the same bookings in the same order",
      );
    },
  },
});
