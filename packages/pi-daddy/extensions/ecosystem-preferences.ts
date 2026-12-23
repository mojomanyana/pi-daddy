import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  readEcosystemConfig,
  resolveEcosystemModelCandidates,
  saveEcosystemConfig,
} from "../src/kernel/ecosystem-config.ts";

interface ScoutLimits {
  searches: number;
  calls: number;
  tokens: number;
}
const limitFields = {
  scoutMaxSearches: "maxSearches",
  scoutMaxCalls: "maxCalls",
  scoutMaxTokens: "maxTokens",
} as const;

function activeScoutLimits(events: ExtensionAPI["events"]): ScoutLimits | undefined {
  let limits: ScoutLimits | undefined;
  events.emit("scout:research-limits:v1", {
    report(values: ScoutLimits) {
      if (values && [values.searches, values.calls, values.tokens].every((n) => Number.isSafeInteger(n) && n >= 0))
        limits = { searches: values.searches, calls: values.calls, tokens: values.tokens };
    },
  });
  return limits;
}

export const researchLevels = ["auto", "off", "minimal", "low", "medium", "high", "xhigh", "max"];
export const depthLevels = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export const tournamentTimeouts = [60, 120, 180, 300, 600] as const;

export function connectedEcosystemPreferences(
  events: ExtensionAPI["events"],
  ctx: ExtensionContext,
  input: Record<string, unknown>,
  memory?: { active(): boolean; setEnabled(enabled: boolean): void },
  onDepthChange?: (depth: number) => void,
) {
  let scoutReady = false,
    bookieSyncReady = false;
  events.emit("scout:model-settings:v1", {
    report() {
      scoutReady = true;
    },
  });
  events.emit("bookie:review-sync-settings:v1", {
    action: "status",
    report() {
      bookieSyncReady = true;
    },
  });
  const result = ecosystemPreferences(ctx, input, scoutReady, bookieSyncReady, activeScoutLimits(events));
  if (result.values && memory) result.values.workspaceMemory = memory.active();
  if (input.action === "save" && input.key === "workspaceMemory") memory?.setEnabled(input.value === true);
  if (input.action === "save" && input.key === "maxDepth" && typeof input.value === "number")
    onDepthChange?.(input.value);
  if (input.action === "save" && input.key === "autoSyncReviews")
    events.emit("bookie:review-sync-settings:v1", { action: "changed" });
  return result;
}

export function ecosystemPreferences(
  ctx: ExtensionContext,
  input: Record<string, unknown>,
  scoutReady: boolean,
  bookieSyncReady = false,
  limits?: ScoutLimits,
) {
  const cfg = readEcosystemConfig() ?? {};
  // Validate budget edits here. A bad allowance must never reset delegation or context controls.
  for (const name of Object.values(limitFields)) {
    const limit = cfg.scout?.[name];
    if (limit !== undefined && (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 0))
      throw Error("Expected a nonnegative whole number for scout." + name + " in ecosystem.json.");
  }
  const models = [...new Set(ctx.modelRegistry.getAvailable().map((m) => m.provider + "/" + m.id))].sort();
  const values: Record<string, string | boolean | number> = {
    scoutModel: cfg.scout?.model ?? (process.env.PI_SCOUT_MODEL?.trim() || "session"),
    scoutThinking: cfg.scout?.thinking ?? (process.env.PI_SCOUT_THINKING?.trim() || "auto"),
    scoutMaxSearches: limits?.searches ?? "Unavailable",
    scoutMaxCalls: limits?.calls ?? "Unavailable",
    scoutMaxTokens: limits?.tokens ?? "Unavailable",
    directUrls: cfg.scout?.directUrls ?? process.env.PI_SCOUT_DIRECT_URLS === "1",
    maxDepth: cfg.delegation?.maxDepth ?? 4,
    inheritContextFiles: cfg.delegation?.inheritContextFiles !== false,
    tournamentTimeoutSec: cfg.delegation?.tournamentTimeoutSec ?? 180,
    autoRecall: cfg.bookie?.autoRecall !== false,
    autoDistill: cfg.bookie?.autoDistill !== false,
    autoSyncReviews: cfg.bookie?.autoSyncReviews !== false,
    workspaceMemory: cfg.bookie?.workspaceMemory !== false,
    autoOnStartup: cfg.autoOnStartup !== false,
    autoStart: cfg.dashboard?.autoStart === true,
  };
  if (input.action === "list")
    return {
      models,
      levels: researchLevels,
      depthLevels: [...depthLevels],
      tournamentTimeouts: [...tournamentTimeouts],
      values,
      scoutReady,
      scoutLimitsReady: Boolean(limits),
      bookieSyncReady,
      current: ctx.model ? ctx.model.provider + "/" + ctx.model.id : "Select a model with /model",
    };
  if (input.action !== "save") throw Error("Unknown ecosystem settings action.");
  const { key, value } = input;
  if (key === "autoSyncReviews" && !bookieSyncReady)
    throw Error("Load the Bookie review sync update to change automatic capture.");
  if (typeof key === "string" && Object.hasOwn(limitFields, key)) {
    if (!limits) throw Error("Load Scout with research limit settings before editing these limits.");
    const field = limitFields[key as keyof typeof limitFields];
    if (value === "reset") {
      if (cfg.scout) delete cfg.scout[field];
    } else {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
        throw Error("Enter a nonnegative whole number for scout." + field + ".");
      cfg.scout = { ...cfg.scout, [field]: value };
    }
  } else if (key === "scoutModel" || key === "scoutThinking") {
    if (!scoutReady) throw Error("Load the Scout settings update before changing research models.");
    const choices = key === "scoutModel" ? ["session", ...models] : researchLevels;
    if (typeof value !== "string" || !choices.includes(value))
      throw Error("Choose an available value. Use /login to connect a provider.");
    cfg.scout = { ...cfg.scout, [key === "scoutModel" ? "model" : "thinking"]: value };
  } else if (key === "maxDepth") {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 8) throw Error("Delegation depth must be an integer from 1 to 8.");
    cfg.delegation = { ...cfg.delegation, maxDepth: n };
  } else if (key === "tournamentTimeoutSec") {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 30 || n > 1800) throw Error("Tournament timeout must be 30 to 1800 seconds.");
    cfg.delegation = { ...cfg.delegation, tournamentTimeoutSec: n };
  } else {
    if (typeof value !== "boolean") throw Error("Expected an on/off setting.");
    if (key === "directUrls") cfg.scout = { ...cfg.scout, directUrls: value };
    else if (key === "inheritContextFiles") cfg.delegation = { ...cfg.delegation, inheritContextFiles: value };
    else if (key === "workspaceMemory" || key === "autoRecall" || key === "autoDistill" || key === "autoSyncReviews")
      cfg.bookie = { ...cfg.bookie, [key]: value };
    else if (key === "autoOnStartup") cfg.autoOnStartup = value;
    else if (key === "autoStart") cfg.dashboard = { ...cfg.dashboard, autoStart: value };
    else throw Error("Unknown ecosystem setting.");
  }
  saveEcosystemConfig(cfg);
  return { saved: key, value };
}

export async function repairUnavailableTiers(
  ctx: ExtensionContext,
  isCurrent: () => boolean,
  applyTiers: (modelTiers: Record<string, string>) => void,
): Promise<void> {
  if (!ctx.hasUI || !ctx.modelRegistry?.getAvailable || !ctx.ui?.select) return;
  const models = ctx.modelRegistry.getAvailable().map((m) => m.provider + "/" + m.id);
  const configured = (["fast", "work", "strong"] as const).map((tier) => ({
    tier,
    first: resolveEcosystemModelCandidates(tier)[0],
  }));
  const missing = configured.filter(({ first }) => first && first !== "session" && !models.includes(first));
  if (missing.length && models.length) {
    const follow = "Follow the active Pi model";
    const choice = await ctx.ui.select(
      "Unavailable tiers: " +
        missing.map((m) => m.tier + " (" + m.first + ")").join(", ") +
        ". Choose a replacement for these tiers.",
      [follow, ...models],
    );
    if (choice && isCurrent()) {
      const tiers = missing.filter((m) => resolveEcosystemModelCandidates(m.tier)[0] === m.first);
      applyTiers(Object.fromEntries(tiers.map((m) => [m.tier, choice === follow ? "session" : choice])));
    }
  } else if (missing.length) {
    ctx.ui.notify(
      "Connect a model with /login and choose it with /model. Tier settings are in /dashboard settings.",
      "warning",
    );
  }
}
