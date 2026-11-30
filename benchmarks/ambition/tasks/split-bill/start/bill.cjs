/** "12.50" from 1250. */
function formatCents(cents) {
  return (cents / 100).toFixed(2);
}

module.exports = { formatCents };
