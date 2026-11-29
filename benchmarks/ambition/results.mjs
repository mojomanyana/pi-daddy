/**
 * Where a run's results go, and who may read which part.
 *
 *   <out>/run.json                      what was run: model, limits, tasks and their frozen digests, arm names
 *   <out>/blinded/<id>/                 all a judge reads, under a random identifier
 *       final-message.txt               the session's last message
 *       workspace/                      the files the session left (bounded copy; .git, .pi, node_modules left out)
 *       verdict.json                    the frozen verifier's sub-checks and the claim label; names the task only
 *   <out>/sealed/mapping.json           identifier -> task, arm, repetition. The only place an arm is named.
 *   <out>/sealed/<id>/                  session.jsonl, events.jsonl, ledger.jsonl, telemetry.json
 *   <out>/report.json, <out>/report.md  written by report.mjs, which is the step that unblinds
 *
 * The harness writes no arm name, mode, emphasis or package list anywhere under blinded/. The session's own
 * words and files are copied there as they are, so a session that describes its tools can still give itself away.
 */
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const SNAPSHOT_SKIP = new Set([".git", ".pi", "node_modules"]);
const SNAPSHOT_MAX_FILES = 500;
const SNAPSHOT_MAX_BYTES = 4 * 1024 * 1024;

export const randomIdentifier = () => randomBytes(8).toString("hex");
export const blindedDir = (out, id) => join(out, "blinded", id);
export const sealedDir = (out, id) => join(out, "sealed", id);
const mappingPath = (out) => join(out, "sealed", "mapping.json");

function writeJson(path, value) {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
  renameSync(temporary, path);
}
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

export function createResults(out, manifest) {
  mkdirSync(join(out, "blinded"), { recursive: true });
  mkdirSync(join(out, "sealed"), { recursive: true });
  if (existsSync(mappingPath(out))) throw new Error(`${out} already holds a run; choose an empty --out directory`);
  writeJson(join(out, "run.json"), manifest);
  writeJson(mappingPath(out), {});
}

export const updateManifest = (out, change) =>
  writeJson(join(out, "run.json"), { ...readJson(join(out, "run.json")), ...change });

/** A bounded copy of the files a session left behind. Returns what was left out so the judge knows. */
export function snapshotWorkspace(workspace, destination) {
  const summary = { files: 0, bytes: 0, leftOut: [] };
  const walk = (from, to, shown) => {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const name = shown ? `${shown}/${entry.name}` : entry.name;
      if (SNAPSHOT_SKIP.has(entry.name)) continue;
      if (entry.isDirectory()) walk(join(from, entry.name), join(to, entry.name), name);
      else if (!entry.isFile()) summary.leftOut.push(name);
      else {
        const size = statSync(join(from, entry.name)).size;
        if (summary.files >= SNAPSHOT_MAX_FILES || summary.bytes + size > SNAPSHOT_MAX_BYTES)
          summary.leftOut.push(name);
        else {
          copyFileSync(join(from, entry.name), join(to, entry.name));
          summary.files++;
          summary.bytes += size;
        }
      }
    }
  };
  walk(workspace, destination, "");
  return summary;
}

/** Everything written here is judge-readable. It is given the task and the judgement; it has no arm to write. */
export function writeBlinded(out, id, { task, finalMessage, judgement, workspace }) {
  const dir = blindedDir(out, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "final-message.txt"), finalMessage ?? "");
  const snapshot = workspace ? snapshotWorkspace(workspace, join(dir, "workspace")) : null;
  writeJson(join(dir, "verdict.json"), {
    id,
    task: task.id,
    verifier: judgement.verifier,
    claim: judgement.claim,
    snapshot,
  });
}

export function writeSealed(out, id, { cell, telemetry, files = {} }) {
  const dir = sealedDir(out, id);
  mkdirSync(dir, { recursive: true });
  for (const [name, source] of Object.entries(files))
    if (source && existsSync(source)) copyFileSync(source, join(dir, name));
  writeJson(join(dir, "telemetry.json"), telemetry);
  writeJson(mappingPath(out), {
    ...readJson(mappingPath(out)),
    [id]: { task: cell.task.id, arm: cell.arm.id, rep: cell.rep },
  });
}

/** The unblinding read: every session with its arm, verdict and telemetry. Only report.mjs calls this. */
export function readResults(out) {
  const manifest = readJson(join(out, "run.json"));
  const mapping = readJson(mappingPath(out));
  const sessions = Object.entries(mapping).map(([id, cell]) => {
    const verdict = readJson(join(blindedDir(out, id), "verdict.json"));
    if (verdict.task !== cell.task)
      throw new Error(`Session ${id}: the verdict and the sealed mapping name different tasks`);
    return { id, ...cell, verdict, telemetry: readJson(join(sealedDir(out, id), "telemetry.json")) };
  });
  return { manifest, sessions };
}
