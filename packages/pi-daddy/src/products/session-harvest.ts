/**
 * Harvest accepts only event kinds. No session file, project, origin, instruction,
 * real code, output, free text, account name or model call crosses this boundary.
 * An outcome is a local test proposal, never an enabled skill or a new policy.
 */
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { existsSync, realpathSync } from "node:fs";
import { basename, join, resolve, relative, isAbsolute } from "node:path";
import { agentDir, userStateDir } from "../kernel/project-paths.ts";

export interface TurnHarvestSignals {
  readonly thrashDetected: boolean;
  readonly reviewBlocker: boolean;
  readonly userSteered: boolean;
  readonly lessonHandoff?: boolean;
  readonly toolFailedAndEdited: boolean;
}
export function createTurnHarvestTracker() {
  let repeat = false,
    blocked = false,
    steered = false,
    error = false,
    edit = false;
  return {
    reset() {
      repeat = blocked = steered = error = edit = false;
    },
    markThrash() {
      repeat = true;
    },
    markReviewBlocker() {
      blocked = true;
    },
    markUserSteer() {
      steered = true;
    },
    observeToolStart(name: string) {
      if (name === "edit" || name === "write" || name === "apply_patch") edit = true;
    },
    observeToolEnd(failed: boolean) {
      if (failed === true) error = true;
    },
    snapshot(): TurnHarvestSignals {
      return Object.freeze({
        thrashDetected: repeat,
        reviewBlocker: blocked,
        userSteered: steered,
        toolFailedAndEdited: error && edit,
      });
    },
  };
}

// A fixed choice of synthetic exercises. None of their fields is populated from the session.
const exercises = {
  repeat: {
    id: "repeat-without-evidence",
    reason: "Avoid repeating a failed check unchanged.",
  },
  blocked: {
    id: "unresolved-review",
    reason: "Keep an unresolved finding open until independently checked.",
  },
  takeover: {
    id: "takeover-resume",
    reason: "Check that taking over cancels the prior action and returning control requires fresh approval.",
  },
  correction: {
    id: "change-of-scope",
    reason: "Respect a revised boundary on the next action.",
  },
  failed: {
    id: "failed-verification",
    reason: "Distinguish a change from its verification.",
  },
} as const;
export function exerciseFor(s: TurnHarvestSignals) {
  if (s.lessonHandoff === true) return exercises.takeover;
  if (s.thrashDetected === true) return exercises.repeat;
  if (s.reviewBlocker === true) return exercises.blocked;
  if (s.toolFailedAndEdited === true) return exercises.failed;
  if (s.userSteered === true) return exercises.correction;
  return undefined;
}

export function harness() {
  const container = fileURLToPath(new URL("../../../", import.meta.url));
  // Use only the extension's package container or Pi's own npm prefix, never cwd.
  const packed = basename(container) === "node_modules" ? resolve(container) : join(container, "node_modules");
  const modules = realpathSync.native(
    existsSync(join(packed, "@skill-harness", "core")) ? packed : join(agentDir(), "npm", "node_modules"),
  );
  const req = createRequire(join(modules, "../package.json"));
  const root = realpathSync.native(join(modules, "@skill-harness", "core"));
  const lib = realpathSync.native(req.resolve("@skill-harness/core"));
  const rel = relative(root, lib);
  if (root !== join(modules, "@skill-harness", "core") || isAbsolute(rel) || rel.startsWith(".."))
    throw Error("Unexpected Skill Harness location");
  const available = req(lib);
  if (typeof available.harvestExercise !== "function" || typeof available.readHarvestExercise !== "function")
    throw Error("Synthetic exercises require a compatible Skill Harness.");
  return available;
}
export function saveHarvestedEval(signals: TurnHarvestSignals) {
  const test = exerciseFor(signals);
  if (!test) throw Error("No general regression to capture.");
  const base = resolve(userStateDir(), "harvested-evals", "synthetic-v2");
  const path = join(base, test.id, "tests", "specification.yaml");
  const receipt = harness().harvestExercise(test.id, base);
  if (receipt.scenarioId !== test.id || receipt.specPath !== path || typeof receipt.reused !== "boolean")
    throw Error("Unexpected Skill Harness receipt.");
  return { saved: true, scenarioId: test.id, path, via: "skill-harness", reused: receipt.reused as boolean };
}
