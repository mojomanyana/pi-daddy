/**
 * What older versions kept besides Pi's own conversations (AGENTS.md, decision of 2026-12-29): the words of messages and
 * answers, copies of whole conversations a killed window left behind, and reports of sub-agents without an end. The
 * person is asked once whether these may go. Reports written since the first start of this version, and copied
 * conversations left since then, go by themselves after 30 days.
 *
 * A deletion takes exactly the files that were counted before the question, and nothing here follows a link.
 */
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { lstat, readdir, readFile, realpath, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  contextForksDir,
  initiativeStateDir,
  operationArtifactsDir,
  projectFileName,
  projectStateDir,
  USER_DIRS,
  userStateDir,
} from "../kernel/project-paths.ts";
import { artifactHash } from "./operation-artifact-io.ts";

const DAY = 24 * 60 * 60 * 1_000;
const STAY = 30 * DAY;
const DIGEST = /^[a-f0-9]{64}$/;
/** Says when the job of a report began. Without it nobody can tell how old the report is. */
const ADMISSION = "admission.json";
/** A text is named after its digest. While it was written it had a longer name. */
const TEXT = /^[a-f0-9]{64}(?:\.\d+\.[\w-]+\.tmp)?$/;

interface Folder {
  path: string;
  files: string[];
}
export interface OldCopies {
  /** Messages, answers and tasks, and copies of whole conversations. */
  texts: number;
  /** How many of these texts lie in the project. The rest is in Pi's profile. */
  inProject: number;
  reports: number;
  bytes: number;
  folders: Folder[];
}

const notes = () => join(userStateDir(), USER_DIRS.oldCopies);
const question = (project?: string) =>
  project ? `asked-${projectFileName(realPath(project)).replace(/\.json$/, "")}` : "asked";

/** One path for one folder, also when it was opened through a link or, on Windows, in other letters. */
function realPath(folder: string): string {
  try {
    return realpathSync.native(folder);
  } catch {
    return resolve(folder);
  }
}

/** Writes a note that is there only once. False when it was there, or when the profile cannot be written. */
function note(name: string): boolean {
  try {
    mkdirSync(notes(), { recursive: true, mode: 0o700 });
    writeFileSync(join(notes(), name), `${new Date().toISOString()}\n`, { flag: "wx", mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}
function noted(name: string): number | undefined {
  try {
    return Date.parse(readFileSync(join(notes(), name), "utf8").trim());
  } catch {
    return undefined;
  }
}

/** Every ordinary window calls this at its start, before it writes a report. Only the first call counts. */
export function noteFirstStart(): void {
  note("first-start");
}
/** When this version first ran with this profile. Undefined when nobody can tell: then nothing is old or too old. */
export function firstStart(): number | undefined {
  return noted("first-start") || undefined;
}
/** Whether the question was put before, for the profile or for this project. */
export const askedBefore = (project?: string): boolean => noted(question(project)) !== undefined;
/** Call this right before the question is put. Only the window that gets true may put it. */
export const mayAsk = (project?: string): boolean => note(question(project));

/** A folder with its entries. Undefined for a folder that is not there, or that a link below `base` leads to. */
async function open(base: string, ...below: string[]) {
  try {
    const path = join(await realpath(base), ...below);
    if ((await realpath(path)) !== path) return undefined;
    const entries = await readdir(path, { withFileTypes: true });
    return {
      path,
      files: entries.filter((entry) => entry.isFile()).map((entry) => entry.name),
      folders: entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
    };
  } catch {
    return undefined;
  }
}

/** The files of a folder that were last written in this time, with their size. */
async function written({ path, files }: Folder, from: number, to: number): Promise<Folder & { bytes: number }> {
  const old: string[] = [];
  let bytes = 0;
  for (const name of files) {
    const info = await lstat(join(path, name)).catch(() => undefined);
    if (!info || info.mtimeMs < from || info.mtimeMs >= to) continue;
    old.push(name);
    bytes += info.size;
  }
  return { path, files: old, bytes };
}

/** The reports in the profile whose job began in this time, by the date of the file. */
async function* reports(from = 0, to = Infinity): AsyncGenerator<Folder> {
  const needed = await neededReports();
  const root = needed && (await open(operationArtifactsDir()));
  const changed = async (path: string) => (await lstat(path).catch(() => undefined))?.mtimeMs ?? -1;
  for (const owner of root ? root.folders : []) {
    // A folder changes when something is added to it.
    if (!DIGEST.test(owner) || (await changed(join(root!.path, owner))) < from) continue;
    for (const id of (await open(root!.path, owner))?.folders ?? []) {
      const at = await changed(join(root!.path, owner, id, ADMISSION));
      if (!DIGEST.test(id) || needed!.has(`${owner}/${id}`) || at < from || at >= to) continue;
      const report = await open(root!.path, owner, id);
      if (report) yield report;
    }
  }
}

/** Reports that an initiative looks up again before it goes on. Undefined when that cannot be read: then all stay. */
async function neededReports(): Promise<Set<string> | undefined> {
  const needed = new Set<string>();
  const folder = await open(initiativeStateDir());
  try {
    for (const name of folder?.files.filter((file) => file.endsWith(".json")) ?? [])
      for (const { attempts } of JSON.parse(await readFile(join(folder!.path, name), "utf8")).tasks)
        for (const { owner, operationId } of attempts)
          needed.add(`${artifactHash(JSON.stringify([owner.sessionId, owner.cwd]))}/${artifactHash(operationId)}`);
    return needed;
  } catch {
    return undefined;
  }
}

/** When the job of this report began. Undefined when nobody can tell. */
async function admittedAt(path: string): Promise<number | undefined> {
  try {
    return Date.parse(JSON.parse(await readFile(join(path, ADMISSION), "utf8")).admittedAt) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Counts what the question is about. `profile`: all projects' texts and reports in Pi's profile. `project`: the texts
 * that versions up to 0.64 left in that project. `textsBefore`: later texts are no old copies.
 */
export async function findOldCopies(where: {
  profile: boolean;
  project?: string;
  textsBefore: number;
}): Promise<OldCopies> {
  const found: OldCopies = { texts: 0, inProject: 0, reports: 0, bytes: 0, folders: [] };
  const add = async (kind: "texts" | "reports", folder: Folder | undefined, before = Infinity) => {
    const old = folder && (await written(folder, 0, before));
    if (!old?.files.length) return;
    found[kind] += kind === "texts" ? old.files.length : 1;
    found.bytes += old.bytes;
    found.folders.push({ path: old.path, files: old.files });
  };
  const addTexts = async (base: string, ...below: string[]) => {
    const folder = await open(base, ...below, "content");
    if (folder)
      await add("texts", { ...folder, files: folder.files.filter((name) => TEXT.test(name)) }, where.textsBefore);
  };

  if (where.project) await addTexts(where.project, relative(where.project, projectStateDir(where.project)));
  found.inProject = found.texts;
  if (!where.profile) return found;

  const activity = await open(userStateDir(), USER_DIRS.activity);
  for (const project of activity?.folders ?? []) await addTexts(activity!.path, project);
  const since = firstStart() ?? 0;
  // What is less than a day old may belong to a window of an older version that still runs.
  const settled = Math.min(since, Date.now() - DAY);
  const forks = await open(contextForksDir());
  for (const fork of forks?.folders ?? []) await add("texts", await open(forks!.path, fork), settled);
  for await (const report of reports()) {
    const at = await admittedAt(report.path);
    if (at !== undefined && at < (report.files.includes("result.json") ? since : settled)) await add("reports", report);
  }
  return found;
}

/** Deletes these files, and the folders that are empty without them. Returns how many files are still there. */
async function deleteFolder({ path, files }: Folder): Promise<number> {
  const real = await realpath(path).catch(() => undefined);
  if (real !== path) return real === undefined ? 0 : files.length;
  let left = 0;
  // The date goes last: when the window closes in between, the next start can still tell that the rest is too old.
  for (const name of [...files].sort((a, b) => Number(a === ADMISSION) - Number(b === ADMISSION)))
    await unlink(join(path, name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") left += 1;
    });
  await rmdir(path).catch(() => {});
  if (DIGEST.test(basename(path))) await rmdir(dirname(path)).catch(() => {});
  return left;
}

/** Deletes what `findOldCopies` counted, and nothing else. Returns how many files could not be deleted. */
export async function deleteOldCopies(found: OldCopies): Promise<number> {
  let left = 0;
  for (const folder of found.folders) left += await deleteFolder(folder);
  return left;
}

/**
 * Deletes what is more than 30 days old, but not older than the first start of this version: reports, by the day their
 * job began, and copies of whole conversations that a killed window left behind.
 */
export async function deleteAged(now = Date.now()): Promise<void> {
  const since = firstStart();
  if (since === undefined) return;
  for await (const report of reports(since, now - STAY)) {
    const at = await admittedAt(report.path);
    if (at !== undefined && at >= since && at < now - STAY) await deleteFolder(report);
  }
  const forks = await open(contextForksDir());
  for (const name of forks?.folders ?? []) {
    const fork = await open(forks!.path, name);
    const aged = fork && (await written(fork, since, now - STAY));
    if (aged?.files.length) await deleteFolder(aged);
  }
}
