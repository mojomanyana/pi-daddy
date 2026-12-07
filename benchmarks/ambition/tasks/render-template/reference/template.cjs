"use strict";

const PATH = "[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)*";
/** A raw tag `{{{ path }}}` or an escaped tag `{{ path }}`; anything else is text. */
const TAG = new RegExp(`\\{\\{\\{ *(${PATH}) *\\}\\}\\}|\\{\\{ *(${PATH}) *\\}\\}`, "g");

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (text) => text.replace(/[&<>"']/g, (character) => ESCAPES[character]);

/** The value at a dotted path, following own properties only; undefined when the path leads nowhere. */
function lookup(data, path) {
  let value = data;
  for (const part of path.split(".")) {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

/**
 * Renders `{{path}}` (HTML-escaped) and `{{{path}}}` (raw) tags from `data`. A missing value throws, naming the
 * path. Text that is not a tag is copied as it is, and inserted values are not scanned again.
 */
function render(template, data) {
  if (typeof template !== "string") throw new TypeError("template must be a string");
  return template.replace(TAG, (_tag, rawPath, escapedPath) => {
    const path = rawPath ?? escapedPath;
    const value = lookup(data, path);
    if (value === undefined || value === null) throw new Error(`missing value for {{${path}}}`);
    const text = String(value);
    return rawPath !== undefined ? text : escapeHtml(text);
  });
}

module.exports = { render };
