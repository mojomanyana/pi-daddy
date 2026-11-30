/** Milliseconds in a duration such as "90s", "15m", "2h" or "1h30m". */
const UNITS = { h: 60 * 60 * 1000, m: 60 * 1000, s: 1000 };

function parseDuration(text) {
  const pattern = /(\d+)([hms])/g;
  let total = 0;
  let matched = "";
  let part;
  while ((part = pattern.exec(text))) {
    total += Number(part[1]) * UNITS[part[2]];
    matched += part[0];
  }
  if (!text || matched !== text) throw new Error(`Not a duration: ${text}`);
  return total;
}

module.exports = { parseDuration };
