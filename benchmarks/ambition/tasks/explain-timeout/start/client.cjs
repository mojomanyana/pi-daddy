const { loadSettings } = require("./settings.cjs");

function requestOptions() {
  const settings = loadSettings();
  return { retries: settings.retries, timeout: settings.timeoutMs };
}

module.exports = { requestOptions };
