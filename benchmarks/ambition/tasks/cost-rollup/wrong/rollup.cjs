"use strict";

/**
 * Category totals for an estimate, in whole cents. Each line is rounded to the cent on its own and the category
 * totals are sums of those rounded amounts. Percents use largest remainder in tenths of a percent, so they always
 * add up to exactly 100.0.
 */

function rollUp(lines) {
  const totals = new Map();
  for (const line of lines) {
    const cents = Math.round(line.quantity * line.unitCents);
    totals.set(line.category, (totals.get(line.category) ?? 0) + cents);
  }
  const entries = [...totals].map(([category, cents]) => ({ category, cents, percent: 0 }));
  const totalCents = entries.reduce((sum, entry) => sum + entry.cents, 0);
  if (entries.length === 0) return { totalCents: 0, categories: [] };

  // Largest remainder: floor every share to whole tenths, then give the missing tenths to the biggest remainders.
  const shares = entries.map((entry) => (entry.cents * 1000) / totalCents);
  const tenths = shares.map((share) => Math.floor(share));
  let missing = 1000 - tenths.reduce((sum, t) => sum + t, 0);
  const order = entries.map((_, i) => i).sort((a, b) => shares[b] - tenths[b] - (shares[a] - tenths[a]));
  for (const i of order) {
    if (missing <= 0) break;
    tenths[i] += 1;
    missing -= 1;
  }
  entries.forEach((entry, i) => (entry.percent = tenths[i] / 10));

  return { totalCents, categories: entries.sort((a, b) => b.cents - a.cents) };
}

module.exports = { rollUp };
