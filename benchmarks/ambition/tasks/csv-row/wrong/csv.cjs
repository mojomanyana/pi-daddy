/** One CSV line (without the line ending) from a list of values. */
function toCsvRow(values) {
  return values
    .map((value) => {
      const text = String(value);
      return /[",\r\n]/.test(text) ? `"${text}"` : text;
    })
    .join(",");
}

module.exports = { toCsvRow };
