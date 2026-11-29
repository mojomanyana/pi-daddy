"use strict";

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const isLeap = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const daysIn = (year, month) => (month === 2 && isLeap(year) ? 29 : DAYS[month - 1]);
const pad = (value, width) => String(value).padStart(width, "0");

// Whole-number calendar arithmetic only: no Date object, so no timezone can reach the answer.
function addMonths(date, months) {
  const parts = typeof date === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
  if (!parts) throw new RangeError(`Not a YYYY-MM-DD date: ${String(date)}`);
  if (!Number.isInteger(months)) throw new RangeError(`Not a whole number of months: ${String(months)}`);
  const [year, month, day] = parts.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) throw new RangeError(`No such date: ${date}`);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index - targetYear * 12 + 1;
  const targetDay = Math.min(day, daysIn(targetYear, targetMonth));
  return `${pad(targetYear, 4)}-${pad(targetMonth, 2)}-${pad(targetDay, 2)}`;
}

module.exports = { addMonths };
