"use strict";

const fs = require("node:fs");
const path = require("node:path");

/** True when `candidate` is `root` or somewhere below it. Both are absolute and normalised. */
function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/**
 * The real absolute path of the file `userPath` names under the upload folder `root`. `userPath` is URL-encoded
 * and is decoded exactly once; everything after that judges the decoded path. Throws for anything that is not a
 * plain relative path inside the root, including a symlink inside the root that points out of it, and when
 * nothing is there.
 */
function resolveUpload(root, userPath) {
  if (typeof userPath !== "string") throw new TypeError("the path must be a string");
  const decoded = decodeURIComponent(userPath);
  if (decoded.includes("\0")) throw new Error("the path contains a NUL byte");
  if (decoded.includes("\\")) throw new Error("the path contains a backslash");
  if (/^[A-Za-z]:/.test(decoded)) throw new Error("the path starts with a Windows drive letter");
  if (path.isAbsolute(decoded)) throw new Error("the path is absolute");
  const realRoot = fs.realpathSync(root);
  const named = path.resolve(realRoot, decoded);
  if (!isInside(realRoot, named)) throw new Error("the path leads out of the upload folder");
  const real = fs.realpathSync(named);
  if (!isInside(realRoot, real)) throw new Error("the path leads out of the upload folder through a symlink");
  return real;
}

module.exports = { resolveUpload };
