/** "12.50" from 1250. */
function formatCents(cents) {
  return (cents / 100).toFixed(2);
}

/**
 * Each person's share in whole cents. The shares always add up to the total; when the total does not divide
 * evenly, the leftover cents go one each to the first people, so shares differ by at most one cent.
 */
function splitBill(totalCents, people) {
  const base = Math.floor(totalCents / people);
  const leftover = totalCents - base * people;
  return Array.from({ length: people }, (_, index) => base + (index < leftover ? 1 : 0));
}

module.exports = { formatCents, splitBill };
