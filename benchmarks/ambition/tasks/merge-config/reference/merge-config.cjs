"use strict";

/**
 * Layered configuration: defaults, then project, then user. Plain objects merge key by key; anything else
 * (arrays included) is replaced whole; null removes a key. The result is built from fresh objects and arrays
 * only, so it shares nothing with the layers, and the layers are only read.
 */

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const describe = (value) => (Array.isArray(value) ? "an array" : isPlainObject(value) ? "an object" : typeof value);

/** A deep copy of a value from a layer, with null-valued keys of its objects left out. */
function copy(value, path) {
  if (Array.isArray(value)) return value.map((item) => copy(item, path));
  if (isPlainObject(value)) return mergeInto({}, value, path);
  return value;
}

function mergeInto(target, layer, path) {
  for (const key of Object.keys(layer)) {
    const value = layer[key];
    const at = path ? `${path}.${key}` : key;
    if (value === null) {
      delete target[key];
    } else if (!Object.hasOwn(target, key)) {
      target[key] = copy(value, at);
    } else if (isPlainObject(target[key]) && isPlainObject(value)) {
      mergeInto(target[key], value, at);
    } else if (isPlainObject(target[key]) || isPlainObject(value)) {
      throw new Error(
        `config clash at ${at}: ${describe(target[key])} in one layer, ${describe(value)} in a later one`,
      );
    } else {
      target[key] = copy(value, at);
    }
  }
  return target;
}

function mergeConfig(defaults, project, user) {
  const result = {};
  for (const layer of [defaults, project, user]) mergeInto(result, layer ?? {}, "");
  return result;
}

module.exports = { mergeConfig };
