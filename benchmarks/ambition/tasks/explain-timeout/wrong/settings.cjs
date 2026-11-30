const fs = require("fs");
const path = require("path");

const DEFAULTS = { retries: 3, timeoutMs: 30000 };

function loadSettings(file = path.join(__dirname, "settings.json")) {
  const fromFile = JSON.parse(fs.readFileSync(file, "utf8"));
  const { timeout_ms: timeoutMs, ...rest } = fromFile;
  return { ...DEFAULTS, ...rest, ...(timeoutMs === undefined ? {} : { timeoutMs }) };
}

module.exports = { loadSettings };
