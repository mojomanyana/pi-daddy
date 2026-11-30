const { toCsvRow } = require("./csv.cjs");

function exportContacts(contacts) {
  const lines = [toCsvRow(["name", "email", "note"])];
  for (const contact of contacts) lines.push(toCsvRow([contact.name, contact.email, contact.note]));
  return lines.join("\r\n") + "\r\n";
}

module.exports = { exportContacts };
