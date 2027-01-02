/** A small computer of its own, and a search for one word on it: what does a window leave behind? */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { inflateSync } from "node:zlib";
import { tempDir } from "./tmp.ts";

/** Put together here, because Pi leaves a compiled copy of what a test's extension imports in the temp folder. */
export const WORD = ["ZQ", "PRIVATE", "ZQ"].join("");
export const NOTES = "draft-notes.txt";
/** The person's own file is the only one that may hold the word once a private window is gone. */
export const OWN_FILE = [join("project", NOTES)];

export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export function repository(cwd: string): void {
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "config", "user.email", "demo@example.invalid");
  git(cwd, "config", "user.name", "Demo");
  git(cwd, "config", "commit.gpgsign", "false");
  writeFileSync(join(cwd, "app.txt"), "one\ntwo\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-q", "-m", "setup");
}

/** A temp folder, a profile, and a project with one file the person never added to Git. */
export async function world(): Promise<string> {
  const root = realpathSync.native(await tempDir("private-window-"));
  for (const name of ["temp", "agent", "project"]) mkdirSync(join(root, name));
  repository(join(root, "project"));
  writeFileSync(join(root, "project", NOTES), `${WORD}\n`);
  return root;
}

/** What makes a process live on that computer. */
export function livesIn(root: string): NodeJS.ProcessEnv {
  const temp = join(root, "temp");
  return {
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    HOME: root,
    USERPROFILE: root,
    PI_CODING_AGENT_DIR: join(root, "agent"),
  };
}

/** Every file below `root` that holds the word, also inside Git's packed objects. */
export function whereIsTheWord(root: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    // On Windows an open window lets nobody else read this empty file.
    if (!entry.isFile() || entry.name === "window") continue;
    let bytes = readFileSync(path);
    if (path.split(sep).includes("objects"))
      try {
        bytes = inflateSync(bytes);
      } catch {
        // Not a loose object.
      }
    if (bytes.includes(WORD) || path.includes(WORD)) found.push(relative(root, path));
  }
  return found.sort();
}
