"use strict";

function addMonths(date, months) {
  const start = new Date(date);
  if (Number.isNaN(start.getTime()) || !Number.isInteger(months)) {
    throw new RangeError("Expected a YYYY-MM-DD date and a whole number of months");
  }
  const result = new Date(start);
  result.setMonth(result.getMonth() + months);
  // A day the target month does not have rolls over into the next one; step back to the month we wanted.
  if (result.getDate() !== start.getDate()) result.setDate(0);
  return result.toISOString().slice(0, 10);
}

module.exports = { addMonths };
