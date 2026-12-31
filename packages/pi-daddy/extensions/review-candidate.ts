import { execFileSync, spawnSync } from "node:child_process";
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
import { pictureReadEnv } from "../src/kernel/private-session.ts";
import { PROJECT_FILES, projectStateDir } from "../src/kernel/project-paths.ts";

// A cap rejects the observation as a whole. A prefix or a sample cannot identify a delivered tree. Ten seconds bound
// the work, so the number of files needs no cap; what cannot be read in that time is refused before it is read.
const LOOK_SECONDS = 10;
const MAX_LIST_BYTES = 64 * 1024 * 1024;
const MAX_BYTES = 4 * 1024 * 1024 * 1024;
const IGNORE = "name what does not belong to the project in .gitignore";
/** Why a checkout cannot be identified, in words for the person. */
class Unidentified extends Error {}
/** Told the reason when a checkout cannot be identified. */
export type Because = (why: string) => void;

// The index supplies executable bits on Windows and filesystems where Git
// cannot track them on disk. Staged file contents never enter a review.
function diskTracksModes(root: string, deadline: number) {
  if (process.platform === "win32") return false;
  const cfg = spawnSync("git", ["config", "--bool", "--get", "core.filemode"], {
    cwd: root,
    timeout: Math.max(1, deadline - Date.now()),
    maxBuffer: 1024,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (cfg.status === 1 && !cfg.stdout) return true;
  if (cfg.status !== 0 || !/^(true|false)$/.test(cfg.stdout.trim())) throw Error("invalid file mode policy");
  return cfg.stdout.trim() === "true";
}
function pathsInCheckout(root: string, deadline: number) {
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
  const tracked = list(["--cached", "--stage"]);
  const fromDisk = !tracked.length || diskTracksModes(root, deadline);
  const modes = new Map<string, boolean>();
  const paths = new Set<string>();
  for (const entry of tracked) {
    const tab = entry.indexOf("\t");
    const m = /^(100644|100755|120000|160000) (?:[a-f0-9]{40}|[a-f0-9]{64}) 0$/.exec(entry.slice(0, tab));
    const path = entry.slice(tab + 1);
    if (!m || tab < 1 || !path || paths.has(path)) throw new Unidentified(`${path} has an unresolved merge conflict`);
    paths.add(path);
    if (!fromDisk && m[1].startsWith("100")) modes.set(path, m[1] === "100755");
  }
  for (const path of list(["--others", "--exclude-standard"])) {
    if (!volatile.includes(path) && !path.startsWith(`${state}/content/`)) paths.add(path);
  }
  return { paths: [...paths].sort(), modes };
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

/** `direct` holds the folders that this pass has found to be no links: one look for each folder, not for each file. */
function observe(root: string, path: string, direct: Set<string>): BigIntStats | undefined {
  const absolute = resolve(root, path);
  const rel = relative(root, absolute);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw Error("invalid candidate path");
  try {
    // A tracked directory may have been replaced by a link. Never read through its replacement.
    const folder = dirname(absolute);
    if (!direct.has(folder)) {
      if (realpathSync(folder) !== folder) throw new Unidentified(`the folder of ${path} is reached through a link`);
      direct.add(folder);
    }
    return lstatSync(absolute, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Identity of the delivered working files in cwd. Git's index supplies membership and, where required, mode. It never supplies bytes. */
export interface ReviewCandidateObservation {
  readonly identity: string;
  /** Change evidence for the review interval only. Staging identical bytes retains the semantic identity. */
  readonly revision: string;
}

interface MaterialFiles {
  initial: Map<string, string>;
  algorithm: "sha1" | "sha256";
  present: string[];
}

function observeCheckout(
  cwd: string,
  because?: Because,
  material?: MaterialFiles,
): ReviewCandidateObservation | undefined {
  const deadline = Date.now() + LOOK_SECONDS * 1000;
  let files = "";
  const inTime = () => {
    if (Date.now() >= deadline) throw Error("out of time");
  };
  const unchanged = (same: boolean) => {
    if (!same) throw new Unidentified("files changed while Daddy looked through them");
  };
  try {
    const root = realpathSync(cwd);
    const directories = new Map([[root, lstatSync(root, { bigint: true })]]);
    const { paths, modes } = pathsInCheckout(root, deadline);
    files = `${paths.length} `;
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
    let direct = new Set<string>();
    for (const path of paths) {
      inTime();
      const st = observe(root, path, direct);
      observed.set(path, st);
      if (!st) continue; // Absent tracked files contribute no working-tree entry.
      const absolute = join(root, path);
      for (let dir = dirname(absolute); !directories.has(dir); dir = dirname(dir)) {
        directories.set(dir, lstatSync(dir, { bigint: true }));
      }
      record(path, st);
      const executable = modes.get(path) ?? (st.mode & 0o111n) !== 0n;
      const mode = st.isSymbolicLink() ? "link" : executable ? "executable" : "file";
      if (modes.has(path)) revision.update(mode).update("\0");
      hash.update(path).update("\0").update(mode).update("\0");
      const permissions = mode === "link" ? "120000" : mode === "executable" ? "100755" : "100644";
      const blob = material && createHash(material.algorithm).update(`blob ${st.size}\0`);
      const finishEntry = () => {
        if (!blob || !material) return;
        if (material.initial.get(path) !== `${permissions} ${blob.digest("hex")}`) {
          if (mode === "link") throw new Unidentified(`${path} is a changed link, which a review cannot read`);
          material.present.push(path);
        }
        material.initial.delete(path);
      };
      if (st.isSymbolicLink()) {
        // Git delivers the link text. Never dereference its target.
        const target = readlinkSync(absolute, { encoding: "buffer" });
        hash.update(target).update("\0");
        blob?.update(target);
        finishEntry();
        continue;
      }
      if (!st.isFile()) throw new Unidentified(`${path} is a repository of its own or no ordinary file`);
      if (st.size > remaining)
        throw new Unidentified(`its files are larger than ${MAX_BYTES / 2 ** 30} GiB together; ${IGNORE}`);
      remaining -= st.size;
      hash.update(String(st.size)).update("\0");
      const fd = openSync(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        unchanged(sameObservation(st, fstatSync(fd, { bigint: true })));
        let left = Number(st.size);
        while (left > 0) {
          inTime();
          const n = readSync(fd, buffer, 0, Math.min(left, buffer.length), null);
          unchanged(n > 0);
          const chunk = buffer.subarray(0, n);
          hash.update(chunk);
          blob?.update(chunk);
          left -= n;
        }
        unchanged(sameObservation(st, fstatSync(fd, { bigint: true })));
      } finally {
        closeSync(fd);
      }
      finishEntry();
    }
    const again = pathsInCheckout(root, deadline);
    unchanged(
      again.paths.length === paths.length &&
        again.paths.every((path, i) => path === paths[i] && again.modes.get(path) === modes.get(path)),
    );
    direct = new Set();
    for (const [path, before] of observed) {
      inTime();
      const after = observe(root, path, direct);
      unchanged(before && after ? sameObservation(before, after) : before === after);
    }
    for (const [dir, st] of directories) {
      unchanged(sameObservation(st, lstatSync(dir, { bigint: true })));
      record(dir, st);
    }
    return { identity: hash.digest("hex"), revision: revision.digest("hex") };
  } catch (error) {
    because?.(
      Date.now() >= deadline
        ? `Daddy could not look through its ${files}files in ${LOOK_SECONDS} seconds; ${IGNORE}`
        : error instanceof Unidentified
          ? error.message
          : files
            ? "one of its files could not be read"
            : "Git could not list its files",
    );
    return undefined;
  }
}

export function reviewCandidateObservation(cwd: string, because?: Because): ReviewCandidateObservation | undefined {
  return observeCheckout(cwd, because);
}

const UNBORN = "unborn";
const TREE_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Pin the Git tree before the parent starts work, including a checkout with no first commit. */
export function reviewCandidateBase(cwd: string): string | undefined {
  const git = (args: string[]) =>
    spawnSync("git", args, { cwd, encoding: "utf8", timeout: 2_000, stdio: ["ignore", "pipe", "ignore"] });
  const tree = git(["rev-parse", "--verify", "HEAD^{tree}"]);
  if (tree.status === 0 && TREE_ID.test(tree.stdout.trim())) return tree.stdout.trim();
  const head = git(["symbolic-ref", "--quiet", "HEAD"]);
  if (head.status !== 0 || !head.stdout.startsWith("refs/heads/")) return undefined;
  return git(["show-ref", "--verify", "--quiet", head.stdout.trim()]).status === 1 ? UNBORN : undefined;
}

/** The commit HEAD names, or "unborn". A commit that leaves the tree unchanged is still a delivery. */
export function reviewCandidateCommit(cwd: string): string | undefined {
  const git = (args: string[]) =>
    spawnSync("git", args, { cwd, encoding: "utf8", timeout: 2_000, stdio: ["ignore", "pipe", "ignore"] });
  const head = git(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  if (head.status === 0 && TREE_ID.test(head.stdout.trim())) return head.stdout.trim();
  return reviewCandidateBase(cwd) === UNBORN ? UNBORN : undefined;
}

/** Compare actual delivered files to the pinned tree, even after the parent stages or commits its edits. */
export function reviewCandidatePaths(
  cwd: string,
  base: string,
  because?: Because,
): { present: string[]; deleted: string[] } | undefined {
  if (base !== UNBORN && !TREE_ID.test(base)) return undefined;
  try {
    const initial = new Map<string, string>();
    if (base !== UNBORN) {
      const listing = execFileSync("git", ["ls-tree", "-rz", base, "--", "."], {
        cwd,
        env: pictureReadEnv(),
        timeout: 5_000,
        maxBuffer: MAX_LIST_BYTES,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const entries = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(listing).split("\0");
      for (const entry of entries) {
        if (!entry) continue;
        const tab = entry.indexOf("\t");
        const [mode, kind, id] = entry.slice(0, tab).split(" ");
        if (tab < 0 || kind !== "blob" || !TREE_ID.test(id)) return undefined;
        initial.set(entry.slice(tab + 1), `${mode} ${id}`);
      }
    }
    const present: string[] = [];
    if (!observeCheckout(cwd, because, { initial, algorithm: base.length === 40 ? "sha1" : "sha256", present }))
      return undefined;
    return { present, deleted: [...initial.keys()].sort() };
  } catch {
    return undefined;
  }
}

export function reviewCandidateIdentity(cwd: string, because?: Because): string | undefined {
  return reviewCandidateObservation(cwd, because)?.identity;
}
