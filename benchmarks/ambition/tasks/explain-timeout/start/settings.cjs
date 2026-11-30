const fs = require("fs");
const path = require("path");

const DEFAULTS = { retries: 3, timeoutMs: 30000 };

function loadSettings(file = path.join(__dirname, "settings.json")) {
  const fromFile = JSON.parse(fs.readFileSync(file, "utf8"));
  return { ...DEFAULTS, ...fromFile };
}

module.exports = { loadSettings };
