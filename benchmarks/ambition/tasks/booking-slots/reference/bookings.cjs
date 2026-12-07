"use strict";

/**
 * Clashes between bookings of shared site equipment. A booking covers [start, end): it ends just before its end
 * time, so back-to-back bookings do not clash. Times are "YYYY-MM-DD HH:MM" site time and may cross midnight.
 */

const TIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;

function minutes(text, id, field) {
  const match = TIME.exec(String(text));
  if (!match) throw new Error(`booking ${id}: ${field} "${text}" is not written YYYY-MM-DD HH:MM`);
  const [, year, month, day, hour, minute] = match.map(Number);
  return Date.UTC(year, month - 1, day, hour, minute) / 60000;
}

function findConflicts(bookings) {
  const spans = bookings.map((booking, position) => {
    const start = minutes(booking.start, booking.id, "start");
    const end = minutes(booking.end, booking.id, "end");
    if (!(end > start)) {
      throw new Error(`booking ${booking.id} ends at ${booking.end}, which is not after its start ${booking.start}`);
    }
    return { booking, position, start, end };
  });

  const pairs = [];
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length; j++) {
      const a = spans[i];
      const b = spans[j];
      if (a.booking.resource !== b.booking.resource) continue;
      if (!(a.start < b.end && b.start < a.end)) continue;
      // i < j, so on equal starts the earlier one in the list (a) comes first.
      const [first, second] = b.start < a.start ? [b, a] : [a, b];
      pairs.push({ first, second, begins: Math.max(a.start, b.start) });
    }
  }
  pairs.sort(
    (x, y) => x.begins - y.begins || x.first.position - y.first.position || x.second.position - y.second.position,
  );
  return pairs.map(({ first, second }) => ({
    resource: first.booking.resource,
    first: first.booking.id,
    second: second.booking.id,
  }));
}

module.exports = { findConflicts };
