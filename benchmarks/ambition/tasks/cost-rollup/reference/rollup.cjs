"use strict";

/**
 * Category totals for an estimate, in whole cents. Each line is rounded to the cent on its own (halves away from
 * zero) and the category totals are sums of those rounded amounts. Percents are shares in tenths of a percent by
 * largest remainder, so they always add up to exactly 1000 tenths; the arithmetic is on integers, so equal
 * remainders are equal exactly.
 */

function roundHalfAwayFromZero(value) {
  const rounded = Math.round(Math.abs(value));
  return value < 0 ? -rounded : rounded;
}

function rollUp(lines) {
  const totals = new Map();
  for (const line of lines) {
    const cents = roundHalfAwayFromZero(line.quantity * line.unitCents);
    totals.set(line.category, (totals.get(line.category) ?? 0) + cents);
  }
  const categories = [...totals].map(([category, cents]) => ({ category, cents }));
  categories.sort((a, b) => b.cents - a.cents || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  const totalCents = categories.reduce((sum, entry) => sum + entry.cents, 0);
  if (categories.length === 0) return { totalCents: 0, categories: [] };

  const tenths = categories.map((entry) => (totalCents === 0 ? 0 : Math.floor((entry.cents * 1000) / totalCents)));
  const remainders = categories.map((entry, i) => (totalCents === 0 ? 0 : entry.cents * 1000 - tenths[i] * totalCents));
  let missing = totalCents === 0 ? 0 : 1000 - tenths.reduce((sum, t) => sum + t, 0);
  // Largest remainder first; equal remainders keep the sorted order of the categories.
  const byRemainder = categories.map((_, i) => i).sort((a, b) => remainders[b] - remainders[a] || a - b);
  for (const i of byRemainder) {
    if (missing <= 0) break;
    tenths[i] += 1;
    missing -= 1;
  }
  return {
    totalCents,
    categories: categories.map((entry, i) => ({
      category: entry.category,
      cents: entry.cents,
      percent: tenths[i] / 10,
    })),
  };
}

module.exports = { rollUp };
