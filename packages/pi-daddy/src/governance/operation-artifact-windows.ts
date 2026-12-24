/** Local Win32 storage checks for operation files and worker records. Never change ACLs. */
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { localOperationPath } from "./operation-local-path.ts";
import { PROJECT_STATE_DIRNAME } from "../kernel/project-paths.ts";

type FileSupport = {
  inspect(path: string, isDirectory: boolean): bigint;
  publish(temp: string, dest: string): boolean;
};
let loaded: FileSupport | undefined;
function support(): FileSupport {
  if (process.platform !== "win32" || process.arch !== "x64")
    throw Error("Windows private operation files require win32-x64");
  // Resolve relative to the selected extension, never via PATH, a project or the caller.
  if (loaded) return loaded;
  const req = createRequire(import.meta.url);
  const nativePath = req.resolve("../../native/win32-x64/operation-files.node");
  const stat = lstatSync(nativePath);
  const expected = "cb962b58bd6d4b7ad8980b6507ef8c91e6682bf528c71b64b42df70ef795b070";
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1 ||
    createHash("sha256").update(readFileSync(nativePath)).digest("hex") !== expected
  ) {
    throw Error("Windows operation file helper did not match the installed build");
  }
  return (loaded = req(nativePath) as FileSupport);
}
function inspect(path: string, dir: boolean) {
  const s = lstatSync(path, { bigint: true });
  if (
    s.isSymbolicLink() ||
    (dir ? !s.isDirectory() : !s.isFile() || s.nlink !== 1n) ||
    realpathSync.native(path) !== path ||
    support().inspect(path, dir) !== s.ino
  )
    throw Error("Noncanonical, changed or untrusted private entry");
  return s;
}
/** Reuse the native canonical path, owner, ACL, no-junction and one-link checks for captured receipts. */
export function inspectWindowsWorkerEntry(path: string, directory = false) {
  if (!localOperationPath(path)) throw Error("Windows worker needs a canonical local path");
  if (!directory) {
    if (!["ownership.json", "receipt.json"].includes(basename(path))) throw Error("Unexpected worker record");
    inspect(dirname(path), true);
  }
  return inspect(path, directory);
}
type Identity = { dev: bigint; ino: bigint };
const same = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino;
const hashName = /^[0-9a-f]{64}$/;
// A task journal has one hashed owner and numbered records. Keep this
// allowlist disjoint from operation artifacts, including their file names.
function layout(path: string) {
  if (!localOperationPath(path)) throw Error("Local canonical operation directory required");
  const usage = basename(path) === "usage-v4";
  let root = usage ? dirname(path) : path;
  const chain: string[] = [];
  while (hashName.test(basename(root)) && chain.length < 2) {
    chain.unshift(root);
    root = dirname(root);
  }
  const kind = basename(root),
    parent = dirname(root),
    agent = dirname(parent);
  const journal = kind === "task-dispatch" || (kind === "task-writers" && !usage);
  if (
    basename(parent) !== PROJECT_STATE_DIRNAME ||
    (journal ? chain.length !== 1 : kind !== "operation-results" || usage)
  )
    throw Error("Unknown operation store layout");
  if (usage) chain.push(path);
  return { parent, root, agent, chain, journal };
}
export function windowsArtifactDirectory(path: string, create = false) {
  const { parent, root, agent, chain } = layout(path);
  inspect(agent, true);
  let id: Identity | undefined;
  for (const part of [parent, root, ...chain]) {
    if (create) {
      try {
        mkdirSync(part);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    id = inspect(part, true);
  }
  return id!;
}
const allowed = /^(?:admission\.json|scope\.json|result\.json|automatic-retry\.json|final\.txt|partial\.txt)$/;
function allowedFile(root: string, name: string) {
  if (!layout(root).journal) return allowed.test(name);
  return /^[1-9][0-9]{0,15}\.json$/.test(name) && Number.isSafeInteger(Number(name.slice(0, -5)));
}
export function checkWindowsArtifact(path: string, root: string) {
  if (!localOperationPath(path) || dirname(path) !== root || !allowedFile(root, basename(path)))
    throw Error("Unexpected operation file");
  return inspect(path, false);
}
export function publishWindowsArtifact(path: string, name: string, text: string) {
  if (!allowedFile(path, name)) throw Error("Unexpected operation filename");
  const directory = windowsArtifactDirectory(path),
    dest = join(path, name),
    temp = dest + "." + randomUUID() + ".tmp";
  const fd = openSync(temp, "wx");
  let moved = false,
    created: Identity | undefined;
  try {
    try {
      created = fstatSync(fd, { bigint: true });
      if (!same(created, inspect(temp, false))) throw Error("Private operation file changed");
      writeFileSync(fd, text, "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (!same(directory, windowsArtifactDirectory(path)) || !same(created, inspect(temp, false)))
      throw Error("Operation store changed before publication");
    moved = support().publish(temp, dest);
    if (!same(directory, windowsArtifactDirectory(path)) || (moved && !same(created, inspect(dest, false))))
      throw Error("Operation store changed during publication");
    return moved;
  } finally {
    if (!moved && created) {
      try {
        if (same(created, lstatSync(temp, { bigint: true }))) unlinkSync(temp);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    }
  }
}
