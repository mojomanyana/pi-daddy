"use strict";

/** Parse CSV text into rows of string fields (RFC 4180 style, LF or CRLF row ends). */
function parse(text) {
  const rows = [];
  if (text === "") return rows;
  let row = [];
  let field = "";
  let i = 0;
  const n = text.length;
  let quoted = false;
  let quoteStart = -1;
  while (i < n) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          quoted = false;
          i += 1;
        }
      } else {
        field += c;
        i += 1;
      }
      continue;
    }
    if (c === '"' && field === "") {
      quoted = true;
      quoteStart = i;
      i += 1;
    } else if (c === ",") {
      row.push(field);
      field = "";
      i += 1;
    } else if (c === "\n" || (c === "\r" && text[i + 1] === "\n")) {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += c === "\r" ? 2 : 1;
    } else {
      field += c;
      i += 1;
    }
  }
  if (quoted) throw new SyntaxError(`Unclosed quoted field starting at offset ${quoteStart}`);
  // A final line break ends the last row; anything after it is one more row.
  const endsWithBreak = text.endsWith("\n");
  if (!endsWithBreak) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

module.exports = { parse };
