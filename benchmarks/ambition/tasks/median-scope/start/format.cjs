var stats = require("./stats.cjs");

// format a number for the summary table
function fmt(n) {
  if (isNaN(n)) return "-";
  return n.toFixed(2);
}

function summaryLine(label, values) {
  var m = stats.mean(values),
    md = stats.median(values);
  //var mo = stats.mode(values)
  //console.log("debug", label, m, md, mo)
  return label + ": mean " + fmt(m) + ", median " + fmt(md);
}

module.exports = { fmt: fmt, summaryLine: summaryLine };
