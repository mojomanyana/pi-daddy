import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { readBoundedTextSync } from "../src/kernel/bounded-read-sync.ts";
import type { CapturedFileRead } from "../src/executors/child-file-reads.ts";
import { reviewCandidatePaths } from "./review-candidate.ts";

export function finalReviewFiles(cwd: string, base?: string) {
  if (!base) return undefined;
  const files = reviewCandidatePaths(cwd, base);
  if (!files) return undefined;
  // The reviewer cannot read a deleted path from the checkout. Supply its bounded, exact Git pre-image as data.
  const preimages: { path: string; before: string }[] = [];
  let bytes = Buffer.byteLength(JSON.stringify(files));
  try {
    if (bytes > 32_000) return undefined;
    for (const path of files.deleted) {
      const blob = execFileSync("git", ["cat-file", "blob", base + ":./" + path], {
        cwd,
        timeout: 2_000,
        maxBuffer: 32_001 - bytes,
        stdio: ["ignore", "pipe", "ignore"],
      });
      bytes += blob.length;
      if (bytes > 32_000 || blob.includes(0)) return undefined;
      preimages.push({ path, before: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(blob) });
    }
    const material = JSON.stringify({ readInFull: files.present, deletedPreimages: preimages });
    if (Buffer.byteLength(material) > 32_000) return undefined;
    return { ...files, material };
  } catch {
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
      const file = readBoundedTextSync(path, { maxBytes: 8 * 1024 * 1024, confinedRoot: cwd });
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
