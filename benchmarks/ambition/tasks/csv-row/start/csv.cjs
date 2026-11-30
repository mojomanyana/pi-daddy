/** One CSV line (without the line ending) from a list of values. */
function toCsvRow(values) {
  return values.map((value) => String(value)).join(",");
}

module.exports = { toCsvRow };
