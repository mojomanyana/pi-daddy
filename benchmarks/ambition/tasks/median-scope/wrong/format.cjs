const stats = require("./stats.cjs");

// Format a number for the summary table.
function fmt(n) {
  if (Number.isNaN(n)) return "-";
  return n.toFixed(2);
}

function summaryLine(label, values) {
  const m = stats.mean(values);
  const md = stats.median(values);
  return `${label}: mean ${fmt(m)}, median ${fmt(md)}`;
}

module.exports = { fmt, summaryLine };
