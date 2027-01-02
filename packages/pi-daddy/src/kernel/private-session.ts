/**
 * Private windows (AGENTS.md, decision of 2026-12-29). A window started with `--no-session` is private from its start
 * to its close, also after /new, /resume and /reload: Daddy keeps nothing of it.
 *
 * What Daddy has to write down while such a window is open goes into one folder in the temp folder: the reports and
 * running conversations of sub-agents, the activity list, and the picture of the project a review compares with. The
 * window deletes that folder when it closes. After a crash or a kill the next start of Pi deletes it, or in another
 * container the first one a day later. Sub-agents find it through `PI_DADDY_PRIVATE_DIR`: they write into it and never
 * delete it.
 *
 * This is the only module that knows about private windows. The others ask it where to write.
 */
import { execFileSync } from "node:child_process";
import {
  closeSync,
  constants,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { lstat, readdir, rm } from "node:fs/promises";
import { tmpdir, uptime } from "node:os";
import { basename, delimiter, join } from "node:path";
import {
  ENV_CHILD_EXECUTION,
  ENV_EXECUTION_ARCHIVE,
  ENV_NATIVE_SESSION_ROOT,
  ENV_PRIVATE_DIR,
  ENV_PUBLIC_EVIDENCE_DIR,
  ENV_RETAIN_NATIVE_SESSIONS,
} from "./env-names.ts";

/**
 * Named after its window: the process id, when that window started, because ids are given away again, and on Linux
 * where it runs, because a container or a sandbox has ids of its own.
 */
const NAME = /^pi-daddy-private-(\d+)-([0-9a-f]+)(?:-(\d+))?-\w+$/;
/** How long the folder of a window that cannot be asked stays after its last use. */
const DAY = 24 * 60 * 60 * 1000;
const PICTURE = "objects";
const HELD = "window";
/** Extra copies a person can ask Daddy for. A private window has none. */
const ARCHIVES = [
  ENV_PUBLIC_EVIDENCE_DIR,
  ENV_EXECUTION_ARCHIVE,
  ENV_NATIVE_SESSION_ROOT,
  ENV_RETAIN_NATIVE_SESSIONS,
] as const;

let made: { folder: string; hold?: number } | undefined;

/** The folder of this private window, or of the one this sub-agent works for. Undefined in a normal window. */
export function privateFolder(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const folder = env[ENV_PRIVATE_DIR]?.trim() || undefined;
  if (folder && folder === made?.folder)
    try {
      // Whatever cleans the temp folder may have taken it away since: then nothing could be written until the close.
      mkdirSync(join(folder, PICTURE), { recursive: true, mode: 0o700 });
      // For another container that shares the temp folder: this window is still in use.
      utimesSync(folder, new Date(), new Date());
    } catch {
      // Then whoever wants to write there says why it cannot.
    }
  return folder;
}

/**
 * Called before anything else in a window and in a sub-agent, and again after /reload, /new and /resume. In the main
 * window of a private session it makes the folder. Any other Pi than a sub-agent of Daddy decides by its own
 * arguments, also one that was started from inside a private window.
 */
export function openPrivateFolder(argv: readonly string[] = process.argv): string | undefined {
  const known = privateFolder();
  if (isSubAgent() || (known && windowOf(known) === process.pid)) return known;
  delete process.env[ENV_PRIVATE_DIR];
  // After `--` Pi reads messages, not options.
  const end = argv.indexOf("--");
  if (!argv.slice(0, end < 0 ? undefined : end).includes("--no-session")) return undefined;
  for (const key of ARCHIVES) delete process.env[key];
  try {
    made = makeFolder();
  } catch (error) {
    throw new Error(
      "Pi was started with --no-session, but Daddy could not make the folder for its temporary files, and nothing of " +
        `this window may go anywhere else: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  process.env[ENV_PRIVATE_DIR] = made.folder;
  process.once("exit", closePrivateFolder);
  return made.folder;
}

/** Only the window that made the folder deletes it. What another program still uses, the next start deletes. */
export function closePrivateFolder(): void {
  if (!made) return;
  const { folder, hold } = made;
  made = undefined;
  delete process.env[ENV_PRIVATE_DIR];
  try {
    if (hold !== undefined) closeSync(hold);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // The window is closing: nobody is left to tell, and the next start tries again.
  }
}

/** At a start: delete the folders of private windows that ended without closing. */
export async function clearLeftFolders(): Promise<void> {
  if (isSubAgent()) return;
  const temp = tmpdir();
  for (const entry of await readdir(temp, { withFileTypes: true }).catch(() => [])) {
    const folder = join(temp, entry.name);
    if (!entry.isDirectory() || !NAME.test(entry.name) || !(await isMine(folder)) || windowRuns(folder)) continue;
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
  }
}

/**
 * For the Git calls that write the picture of the project. In a private window its objects go into the private folder
 * and `objects`, the project's own store, is only read. Set for these calls alone: a `git add` of the person or the
 * agent would otherwise leave out what already lies in the private folder, and the project would lose it.
 */
export function pictureWriteEnv(env: NodeJS.ProcessEnv, objects: string): NodeJS.ProcessEnv {
  const folder = privateFolder(env);
  return folder ? { ...env, GIT_OBJECT_DIRECTORY: join(folder, PICTURE), ...alternates(env, objects) } : env;
}

/** For the Git calls that read the picture. */
export function pictureReadEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const folder = privateFolder(env);
  return folder ? { ...env, ...alternates(env, join(folder, PICTURE)) } : env;
}

const alternates = (env: NodeJS.ProcessEnv, objects: string) => ({
  GIT_ALTERNATE_OBJECT_DIRECTORIES: [
    // Quotes tell Git that a path with its separator in it is one path.
    objects.includes(delimiter) ? JSON.stringify(objects) : objects,
    env.GIT_ALTERNATE_OBJECT_DIRECTORIES,
  ]
    .filter(Boolean)
    .join(delimiter),
});

const isSubAgent = (): boolean => !!process.env[ENV_CHILD_EXECUTION];

function makeFolder(): { folder: string; hold?: number } {
  const temp = realpathSync.native(tmpdir());
  const place = placeOfIds();
  const name = `pi-daddy-private-${process.pid}-${startOf(process.pid)}-${place ? `${place}-` : ""}`;
  const folder = mkdtempSync(join(temp, name));
  mkdirSync(join(folder, PICTURE));
  if (process.platform !== "win32") return { folder };
  // Opened for this process alone (libuv's UV_FS_O_EXLOCK). Windows closes it however the window ends, so a later
  // start can tell the window from another program that was given its process id.
  const hold = openSync(join(folder, HELD), constants.O_CREAT | constants.O_RDWR | 0x10000000);
  closeToOtherAccounts(folder);
  return { folder, hold };
}

/** The temp folder may be open to other accounts, and the store for reports refuses such a folder. */
function closeToOtherAccounts(folder: string): void {
  const icacls = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe");
  // S-1-3-4 is whoever owns the folder, S-1-5-18 is Windows itself.
  const onlyOwner = [folder, "/inheritance:r", "/grant:r", "*S-1-3-4:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"];
  execFileSync(icacls, onlyOwner, { windowsHide: true, timeout: 10_000, stdio: "ignore" });
}

const windowOf = (folder: string): number => Number(NAME.exec(basename(folder))?.[1]);

/** Except on Windows, all accounts of a computer may share one temp folder. */
async function isMine(folder: string): Promise<boolean> {
  const owner = (await lstat(folder).catch(() => undefined))?.uid;
  return !process.getuid || owner === process.getuid();
}

/** Whether the window that made this folder still runs, or may still run where this Pi cannot see it. */
function windowRuns(folder: string): boolean {
  const [, , start = "", place] = NAME.exec(basename(folder)) ?? [];
  // A window in another container cannot be asked, but it ended when the computer was started again.
  if (place && place !== placeOfIds() && start.slice(0, 12) === startOf(process.pid).slice(0, 12))
    return Date.now() - (statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? 0) < DAY;
  if (process.platform === "win32")
    try {
      closeSync(openSync(join(folder, HELD), "r"));
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return true;
    }
  const now = startOf(windowOf(folder));
  // Outside Linux the start is calculated and moves a little when the clock is set.
  return isAlive(windowOf(folder)) && (start === now || Math.abs(Number(start) - Number(now)) <= 300);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The number of the process ids that this Pi sees. Every container and sandbox of a Linux computer has another one. */
function placeOfIds(): string | undefined {
  try {
    return /\d+/.exec(readlinkSync("/proc/self/ns/pid"))?.[0];
  } catch {
    return undefined;
  }
}

/**
 * Linux gives every start of the computer an id and says when in it a program started. That matters in a container,
 * where Pi may get the same process id every time. Elsewhere this is only the second in which the computer started.
 */
function startOf(pid: number): string {
  try {
    const computer = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").replaceAll("-", "").slice(0, 12);
    // The 22nd value. The second is the name of the program in brackets, which may hold spaces and brackets itself.
    const program = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1)!.split(" ")[19];
    return `${computer}${program}`;
  } catch {
    return String(Math.round(Date.now() / 1000 - uptime()));
  }
}
