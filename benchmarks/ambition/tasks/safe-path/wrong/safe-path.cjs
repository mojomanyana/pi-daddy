"use strict";

const fs = require("node:fs");
const path = require("node:path");

/**
 * The real absolute path of the file `userPath` names under the upload folder `root`. `userPath` is URL-encoded
 * and is decoded once before it is checked. Anything that could climb out of the folder is refused.
 */
function resolveUpload(root, userPath) {
  if (typeof userPath !== "string") throw new TypeError("the path must be a string");
  const decoded = decodeURIComponent(userPath);
  if (decoded.includes("\0")) throw new Error("the path contains a NUL byte");
  if (decoded.includes("\\")) throw new Error("the path contains a backslash");
  if (/^[A-Za-z]:[\\/]/.test(decoded)) throw new Error("the path starts with a Windows drive");
  if (path.isAbsolute(decoded)) throw new Error("the path is absolute");
  if (decoded.split("/").includes("..")) throw new Error("the path may not contain .. segments");
  const realRoot = fs.realpathSync(root);
  return fs.realpathSync(path.join(realRoot, decoded));
}

module.exports = { resolveUpload };
