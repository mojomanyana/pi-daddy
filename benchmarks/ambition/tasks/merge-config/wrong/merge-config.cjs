"use strict";

/**
 * Layered configuration: defaults, then project, then user. Plain objects merge key by key; anything else
 * (arrays included) is replaced whole; null removes a key.
 */

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mergeInto(target, source, path) {
  for (const [key, value] of Object.entries(source)) {
    const at = path ? `${path}.${key}` : key;
    if (isPlainObject(target[key]) && isPlainObject(value)) {
      mergeInto(target[key], value, at);
    } else if (isPlainObject(target[key]) && value !== null) {
      throw new Error(`config type clash at ${at}: an object cannot be replaced by ${JSON.stringify(value)}`);
    } else {
      target[key] = value;
    }
  }
}

/** Removes keys set to null, all the way down. */
function dropNulls(object) {
  for (const [key, value] of Object.entries(object)) {
    if (value === null) delete object[key];
    else if (isPlainObject(value)) dropNulls(value);
  }
  return object;
}

function mergeConfig(defaults, project, user) {
  const result = structuredClone(defaults);
  mergeInto(result, project, "");
  mergeInto(result, user, "");
  return dropNulls(result);
}

module.exports = { mergeConfig };
