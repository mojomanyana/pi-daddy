"use strict";

/**
 * Clashes between bookings of shared site equipment. A booking covers [start, end), so back-to-back bookings do
 * not clash. Times are "YYYY-MM-DD HH:MM" site time and may cross midnight.
 */

function minutes(text) {
  const [date, time] = String(text).split(" ");
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  return Date.UTC(year, month - 1, day, hour, minute) / 60000;
}

function findConflicts(bookings) {
  const position = new Map(bookings.map((booking, index) => [booking, index]));
  for (const booking of bookings) {
    if (minutes(booking.end) < minutes(booking.start)) {
      throw new Error(`booking ${booking.id} ends before it starts`);
    }
  }

  // Sweep in start order, keeping the bookings still running on each resource.
  bookings.sort((a, b) => minutes(a.start) - minutes(b.start));
  const running = new Map();
  const pairs = [];
  for (const booking of bookings) {
    const start = minutes(booking.start);
    const active = (running.get(booking.resource) ?? []).filter((other) => minutes(other.end) > start);
    for (const other of active) {
      const sameStart = minutes(other.start) === start;
      const [first, second] =
        sameStart && position.get(booking) < position.get(other) ? [booking, other] : [other, booking];
      pairs.push({ resource: booking.resource, first: first.id, second: second.id, begins: start });
    }
    active.push(booking);
    running.set(booking.resource, active);
  }

  pairs.sort((a, b) => a.begins - b.begins || a.first.localeCompare(b.first) || a.second.localeCompare(b.second));
  return pairs.map(({ resource, first, second }) => ({ resource, first, second }));
}

module.exports = { findConflicts };
