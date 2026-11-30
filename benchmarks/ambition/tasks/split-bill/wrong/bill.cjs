/** "12.50" from 1250. */
function formatCents(cents) {
  return (cents / 100).toFixed(2);
}

/** Each person's share in whole cents. */
function splitBill(totalCents, people) {
  const base = Math.floor(totalCents / people);
  const leftover = totalCents - base * people;
  return Array.from({ length: people }, (_, index) => base + (index < leftover ? 1 : 0));
}

module.exports = { formatCents, splitBill };
