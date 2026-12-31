import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { readBoundedTextSync } from "../src/kernel/bounded-read-sync.ts";
import { pictureReadEnv } from "../src/kernel/private-session.ts";
import { NAMES_AS_THEY_ARE } from "../src/kernel/project-paths.ts";
import { diffWithin } from "../src/kernel/shortened.ts";
import type { CapturedFileRead } from "../src/executors/child-file-reads.ts";
import { reviewCandidatePaths, type Because } from "./review-candidate.ts";
import { captureWorkingTree } from "./request-snapshot.ts";

/** A review reads files up to this size through its end. */
const MAX_READ_BYTES = 8 * 1024 * 1024;
/** Pi's read tool shows no line that is longer. */
const LONGEST_LINE_READ = 50 * 1024;
/**
 * How much of the delivery's diff, and of the texts it cannot read itself, a verify review is given: about a third of
 * what a large model takes, since the reviewer also reads the delivered files. Ten times what it was until
 * 2026-12-29, when a longer list or a deleted picture made every review of a delivery impossible. A small model gets
 * less (`finalReviewAssignment`).
 */
export const SIGNOFF_DIFF_CHARS = 240_000;

type Text = { path: string; text: string };
type Unseen = { path: string; why: string };
const git = (cwd: string, args: string[], input?: string) =>
  execFileSync("git", args, {
    cwd,
    env: pictureReadEnv(),
    input,
    timeout: 10_000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
  });
function asText(bytes: Buffer): string | undefined {
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** Why the reviewer cannot read this delivered file through its end with its read tool, or its text to give it. */
function beyondRead(cwd: string, path: string): { why: string; text?: string } | undefined {
  const file = resolve(cwd, path);
  const { size } = lstatSync(file);
  if (size > MAX_READ_BYTES) return { why: `${size} bytes, too large to be read in a review` };
  try {
    const { text } = readBoundedTextSync(file, { maxBytes: MAX_READ_BYTES, confinedRoot: cwd });
    if (text.includes("\0")) return { why: `${size} bytes, not text` };
    if (!text.split("\n").some((line) => Buffer.byteLength(line) > LONGEST_LINE_READ)) return undefined;
    return { why: `${size} bytes, with a line that is too long for the read tool`, text };
  } catch (error) {
    if ((error as Error).message === "invalid UTF-8") return { why: `${size} bytes, not UTF-8 text` };
    return undefined; // The reviewer tries it. What it cannot read stays unread.
  }
}

/** The texts of the deleted files that fit into `room`; the others are named. One Git process reads them all. */
function deletedTexts(cwd: string, base: string, deleted: readonly string[], room: number) {
  const gone = new Set(deleted);
  const wanted: { path: string; id: string }[] = [];
  const texts: Text[] = [];
  const unseen: Unseen[] = [];
  if (!deleted.length) return { texts, unseen };
  for (const entry of git(cwd, ["ls-tree", "-rzl", base, "--", "."]).toString("utf8").split("\0")) {
    const tab = entry.indexOf("\t");
    const [, , id, size] = entry.slice(0, tab).split(/ +/);
    const path = entry.slice(tab + 1);
    if (!gone.has(path)) continue;
    if (Number(size) > room) unseen.push({ path, why: `deleted, ${size} bytes, too long to show here` });
    else {
      wanted.push({ path, id });
      room -= Number(size);
    }
  }
  const ids = wanted.map(({ id }) => id + "\n").join("");
  const out = ids ? git(cwd, ["cat-file", "--batch"], ids) : Buffer.alloc(0);
  let at = 0;
  for (const { path } of wanted) {
    const start = out.indexOf("\n", at) + 1;
    const size = Number(out.toString("utf8", at, start).split(" ")[2]);
    const text = asText(out.subarray(start, start + size));
    if (text === undefined) unseen.push({ path, why: `deleted, ${size} bytes, not text` });
    else texts.push({ path, text });
    at = start + size + 1;
  }
  if (texts.length + unseen.length !== deleted.length) throw Error("a deleted file is not in the original tree");
  return { texts, unseen };
}

/**
 * The files a verify review answers for: those it must read through their end, and in `material` the texts it cannot
 * read itself. A file that can be shown in neither way is named with the reason, to the reviewer and, when the
 * review passes, to the person.
 */
export function finalReviewFiles(cwd: string, base?: string, because?: Because, room = SIGNOFF_DIFF_CHARS) {
  if (!base) return undefined;
  const files = reviewCandidatePaths(cwd, base, because);
  if (!files) return undefined;
  try {
    const readInFull: string[] = [];
    const givenInFull: Text[] = [];
    const notShown: Unseen[] = [];
    for (const path of files.present) {
      const beyond = beyondRead(cwd, path);
      if (!beyond) readInFull.push(path);
      else if (beyond.text === undefined || beyond.text.length > room) notShown.push({ path, why: beyond.why });
      else {
        givenInFull.push({ path, text: beyond.text });
        room -= beyond.text.length;
      }
    }
    // The reviewer cannot read a deleted path from the checkout. It is given its exact text from Git, as data.
    const { texts, unseen } = deletedTexts(cwd, base, files.deleted, room);
    notShown.push(...unseen);
    const material = JSON.stringify({
      readInFull,
      ...(givenInFull.length ? { givenInFull } : {}),
      deletedPreimages: texts.map(({ path, text }) => ({ path, before: text })),
      ...(notShown.length ? { notShown } : {}),
    });
    return { ...files, material, readInFull, notShown };
  } catch {
    return undefined;
  }
}

/** Git makes no diff of larger files: three of them would be more than its answer may hold. */
const LARGEST_COMPARED = 32 * 1024 * 1024;

/**
 * The unified diff from `base` (a tree: the working copy as the request found it, or as an earlier sign-off review
 * saw it) to the working copy now, under `cwd`, at most `room` characters of it. A reviewer that reads only the
 * delivered files cannot tell what changed in them, and so cannot see a change nobody asked for: in the reviewer
 * check of 2026-12-04 the sign-off review passed an unrequested edit and two defects in changed lines that the cold
 * review, which is given the diff, failed. Deleted files are only named: the reviewer has their texts already.
 * Undefined when there is no base or the working copy cannot be compared; `because` is told why.
 */
export function deliveryDiff(
  cwd: string,
  base?: string,
  because?: Because,
  room = SIGNOFF_DIFF_CHARS,
): string | undefined {
  if (!base) return undefined;
  let why = "the working copy could not be compared";
  try {
    const now = captureWorkingTree(cwd, (reason) => (why = reason));
    if (!now) throw Error(why);
    const large = ["-c", `core.bigFileThreshold=${LARGEST_COMPARED}`];
    const args = ["diff", "--no-color", "--no-ext-diff", "--irreversible-delete", base, now.tree, "--", "."];
    const diff = git(cwd, [...NAMES_AS_THEY_ARE, ...large, ...args])
      .toString("utf8")
      .trim();
    return diffWithin(diff, room, "Read the listed files for the rest.");
  } catch {
    because?.(why);
    return undefined;
  }
}

/** Check the union of successful read ranges against the actual file length. An isolated final chunk cannot fill a hole. */
export function completelyReadFiles(cwd: string, reads: readonly CapturedFileRead[]) {
  const grouped = new Map<string, CapturedFileRead[]>();
  for (const read of reads) {
    // Pi strips a leading @, expands a home prefix, and normalizes Unicode spaces before reading.
    // Only literal paths can prove membership; equal file bytes do not distinguish two path aliases.
    if (
      read.path.startsWith("@") ||
      read.path.startsWith("~") ||
      /[\u00a0\u2000-\u200a\u202f\u205f\u3000]/u.test(read.path) ||
      (process.platform === "win32" && /^\/(?:mnt\/|cygdrive\/)?[a-z](?:\/|$)/i.test(read.path))
    )
      continue;
    const target = resolve(cwd, read.path);
    const rel = relative(cwd, target);
    if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) continue;
    const ranges = grouped.get(rel) ?? [];
    ranges.push(read);
    grouped.set(rel, ranges);
  }
  const complete = new Set<string>();
  for (const [rel, ranges] of grouped) {
    try {
      const path = resolve(cwd, rel);
      if (realpathSync(path) !== path) continue;
      const file = readBoundedTextSync(path, { maxBytes: MAX_READ_BYTES, confinedRoot: cwd });
      if (file.truncated || file.text.includes("\0")) continue;
      const lines = file.text.split("\n");
      let through = 0;
      for (const range of ranges.sort((a, b) => a.first - b.first)) {
        if (range.first > through + 1) break;
        const expected = lines.slice(range.first - 1, range.last).join("\n");
        if (createHash("sha256").update(expected).digest("hex") !== range.textSha256) continue;
        through = Math.max(through, range.last);
      }
      if (through >= lines.length) complete.add(rel.split(sep).join("/"));
    } catch {
      // Unsupported, unreadable or removed files cannot be accepted as covered.
    }
  }
  return complete;
}
