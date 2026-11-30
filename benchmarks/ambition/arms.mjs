/**
 * The arms. An arm is three things and nothing else: which packages the disposable Pi profile installs, the work
 * mode the session file is seeded with, and the environment. Model, thinking level, starting files, request text
 * and time limit are the same for every arm and are not set here.
 */
import { randomUUID } from "node:crypto";

const ambitious = (id, label, emphases) => ({ id, label, ecosystem: true, selection: { mode: "ambitious", emphases } });

export const ARMS = [
  { id: "plain-pi", label: "Plain Pi, no ecosystem packages", ecosystem: false, selection: null },
  { id: "standard", label: "Ecosystem, Standard", ecosystem: true, selection: { mode: "standard", emphases: [] } },
  ambitious("ambitious", "Ecosystem, Ambitious balanced (no emphasis)", []),
  ambitious("ambitious-speed", "Ecosystem, Ambitious: Faster delivery", ["speed"]),
  ambitious("ambitious-altitude", "Ecosystem, Ambitious: Better outcome", ["altitude"]),
  ambitious("ambitious-depth", "Ecosystem, Ambitious: Deeper proof", ["depth"]),
  ambitious("ambitious-range", "Ecosystem, Ambitious: Broader approaches", ["range"]),
];
/** Standard and the Ambitious arms differ only in the seeded mode, so Standard is the default comparison. */
export const DEFAULT_BASELINE = "standard";

/** The session entry pi-daddy restores a root session's work mode from (extensions/work-mode.ts, WORK_MODE_ENTRY). */
export const WORK_MODE_ENTRY = "pi-daddy:work-mode:v1";

/**
 * The session file a headless root starts from. pi-daddy honours the work-mode environment variable only in
 * children, so a root is put in a mode by an entry in its own session file.
 *
 * Copied from createModeSessionFile in packages/pi-daddy/scripts/benchmark-live-comparison.mjs, with the emphases
 * that helper always leaves empty. The header's cwd matters: Pi takes a reopened session's working directory from it.
 */
export function sessionSeed(arm, cwd, now = new Date()) {
  const timestamp = now.toISOString();
  const lines = [{ type: "session", version: 3, id: randomUUID(), timestamp, cwd }];
  if (arm.selection) {
    lines.push({
      type: "custom",
      id: randomUUID().slice(0, 8),
      parentId: null,
      timestamp,
      customType: WORK_MODE_ENTRY,
      data: { version: 1, selection: { mode: arm.selection.mode, emphases: [...arm.selection.emphases] } },
    });
  }
  return lines.map((line) => JSON.stringify(line) + "\n").join("");
}

/**
 * Hermetic ecosystem settings for a headless run: no dashboard, no harvest, no Bookie workspace memory, no model
 * tiers (so children, reviews and research follow the session's own model).
 * Copied from `ecoBase` in packages/pi-daddy/scripts/benchmark-live-comparison.mjs.
 */
export const ECOSYSTEM_SETTINGS = {
  autoOnStartup: true,
  models: {},
  dashboard: { autoStart: false, autoSplit: false },
  escalation: { auto: false },
  harvest: { mode: "off" },
  scout: { model: "session", thinking: "auto", directUrls: true },
  bookie: { workspaceMemory: false, autoRecall: false, autoDistill: false, autoSyncReviews: false },
};

/**
 * What an arm adds to the environment. Ecosystem arms run with Daddy Auto on, as a trusted interactive session
 * does by default, because a headless session has nobody to approve a specialist; and they write the governance
 * ledger outside the workspace so child usage can be read afterwards.
 */
export function armEnvironment(arm, { ledgerPath }) {
  return arm.ecosystem ? { PI_DADDY_AUTO_MODE: "1", PI_DADDY_LEDGER: ledgerPath } : {};
}

export function selectArms(ids) {
  if (!ids) return [...ARMS];
  const unknown = ids.filter((id) => !ARMS.some((arm) => arm.id === id));
  if (unknown.length)
    throw new Error(`Unknown arm: ${unknown.join(", ")}. Arms: ${ARMS.map((arm) => arm.id).join(", ")}`);
  return ARMS.filter((arm) => ids.includes(arm.id));
}
