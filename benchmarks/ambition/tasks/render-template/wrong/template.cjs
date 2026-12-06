"use strict";

/** A raw tag `{{{ path }}}` or an escaped tag `{{ path }}`. */
const TAG = /\{\{\{\s*(.+?)\s*\}\}\}|\{\{\s*(.+?)\s*\}\}/g;

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeHtml = (text) => text.replace(/[&<>"]/g, (character) => ESCAPES[character]);

/** The value at a dotted path; undefined when the path leads nowhere. */
function lookup(data, path) {
  return path.split(".").reduce((value, part) => (value === undefined || value === null ? value : value[part]), data);
}

/**
 * Renders `{{path}}` (HTML-escaped) and `{{{path}}}` (raw) tags from `data`. A missing value throws, naming the
 * path. Inserted values are not scanned again.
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
