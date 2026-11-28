import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readlinkSync,
  readSync,
  realpathSync,
  type BigIntStats,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { PROJECT_FILES, projectStateDir } from "../src/kernel/project-paths.ts";

// A cap rejects the observation as a whole. A prefix or a sample cannot identify a delivered tree.
const MAX_LIST_BYTES = 4 * 1024 * 1024;
const MAX_FILES = 32_768;
const MAX_BYTES = 256 * 1024 * 1024;

function pathsInCheckout(root: string, deadline: number): string[] {
  const list = (options: string[]) => {
    if (Date.now() >= deadline) throw Error("candidate observation timed out");
    const output = execFileSync("git", ["ls-files", "-z", ...options, "--", "."], {
      cwd: root,
      timeout: Math.max(1, deadline - Date.now()),
      maxBuffer: MAX_LIST_BYTES,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(output).split("\0").filter(Boolean);
  };
  const state = relative(root, projectStateDir(root)).split(sep).join("/");
  const volatile = [PROJECT_FILES.ledger, PROJECT_FILES.activityTimeline].flatMap((name) => [
    `${state}/${name}`,
    `${state}/${name}.lock`,
  ]);
  const paths = new Set(list(["--cached"]));
  for (const path of list(["--others", "--exclude-standard"])) {
    if (!volatile.includes(path) && !path.startsWith(`${state}/content/`)) paths.add(path);
  }
  if (paths.size > MAX_FILES) throw Error("candidate file limit exceeded");
  return [...paths].sort();
}

function sameObservation(a: BigIntStats, b: BigIntStats): boolean {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.mode === b.mode &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  );
}

function observe(root: string, path: string): BigIntStats | undefined {
  const absolute = resolve(root, path);
  const rel = relative(root, absolute);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw Error("invalid candidate path");
  try {
    // A tracked directory may have been replaced by a link. Never read through its replacement.
    if (realpathSync(dirname(absolute)) !== dirname(absolute)) throw Error("indirect candidate path");
    return lstatSync(absolute, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Identity of the delivered working files in cwd. Git's index supplies membership, never cached bytes. */
export interface ReviewCandidateObservation {
  readonly identity: string;
  /** Change evidence for the review interval only. Staging identical bytes retains the semantic identity. */
  readonly revision: string;
}

export function reviewCandidateObservation(cwd: string): ReviewCandidateObservation | undefined {
  try {
    const root = realpathSync(cwd);
    const deadline = Date.now() + 10_000;
    const directories = new Map([[root, lstatSync(root, { bigint: true })]]);
    const paths = pathsInCheckout(root, deadline);
    const revision = createHash("sha256");
    const record = (path: string, st: BigIntStats) => {
      revision
        .update(path)
        .update("\0")
        .update([st.dev, st.ino, st.mode, st.size, st.ctimeNs, st.mtimeNs].join(":"))
        .update("\0");
    };
    const observed = new Map<string, BigIntStats | undefined>();
    const hash = createHash("sha256").update("pi-daddy-review-tree-v1\0").update(root).update("\0");
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let remaining = BigInt(MAX_BYTES);
    for (const path of paths) {
      if (Date.now() >= deadline) return undefined;
      const st = observe(root, path);
      observed.set(path, st);
      if (!st) continue; // Absent tracked files contribute no working-tree entry.
      const absolute = join(root, path);
      for (let dir = dirname(absolute); !directories.has(dir); dir = dirname(dir)) {
        directories.set(dir, lstatSync(dir, { bigint: true }));
      }
      record(path, st);
      const mode = st.isSymbolicLink() ? "link" : (st.mode & 0o111n) !== 0n ? "executable" : "file";
      hash.update(path).update("\0").update(mode).update("\0");
      if (st.isSymbolicLink()) {
        // Git delivers the link text. Never dereference its target.
        hash.update(readlinkSync(absolute, { encoding: "buffer" })).update("\0");
        continue;
      }
      if (!st.isFile() || st.size > remaining) return undefined;
      remaining -= st.size;
      hash.update(String(st.size)).update("\0");
      const fd = openSync(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        if (!sameObservation(st, fstatSync(fd, { bigint: true }))) return undefined;
        let left = Number(st.size);
        while (left > 0) {
          if (Date.now() >= deadline) return undefined;
          const n = readSync(fd, buffer, 0, Math.min(left, buffer.length), null);
          if (n === 0) return undefined;
          hash.update(buffer.subarray(0, n));
          left -= n;
        }
        if (!sameObservation(st, fstatSync(fd, { bigint: true }))) return undefined;
      } finally {
        closeSync(fd);
      }
    }
    const again = pathsInCheckout(root, deadline);
    if (again.length !== paths.length || again.some((path, i) => path !== paths[i])) return undefined;
    for (const [path, before] of observed) {
      if (Date.now() >= deadline) return undefined;
      const after = observe(root, path);
      if (before && after ? !sameObservation(before, after) : before !== after) return undefined;
    }
    for (const [dir, st] of directories) {
      if (!sameObservation(st, lstatSync(dir, { bigint: true }))) return undefined;
      record(dir, st);
    }
    return { identity: hash.digest("hex"), revision: revision.digest("hex") };
  } catch {
    return undefined;
  }
}

export function reviewCandidateIdentity(cwd: string): string | undefined {
  return reviewCandidateObservation(cwd)?.identity;
}
