/**
 * Standalone /dashboard command + auto-attach locator + Pi TUI live footer.
 * Supports 5-tab Terminal Side Panel (`pi-daddy panel`) & Web UI, live steering, usage/cost,
 * Bookie/Scout observations, auto-split (tmux, WezTerm, Kitty, Ghostty, macOS iTerm2, Windows Terminal),
 * and signal-only synthetic practice.
 */
import { ecosystemToolLabel, summarizeObservations } from "./dashboard-activity.ts";
import { connectedEcosystemPreferences, repairUnavailableTiers } from "./ecosystem-preferences.ts";
import { createClassifierSettings } from "./classifier-settings.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  startWebDashboard,
  type WebDashboardConfigUpdate,
  type WebDashboardEvent,
  type WebDashboardHarvestInfo,
  type WebDashboardState,
  type WebDashboardTask,
} from "../src/products/web-dashboard.ts";
import { PanelServerLifecycle } from "../src/products/panel-server-lifecycle.ts";
import { featureStates, setFeature } from "./features.ts";
import { reconcileActiveDelegationTools } from "./delegation-activation.ts";
import {
  openInBrowser,
  openTerminalSplit,
  panelFallbackText,
  splitOpenedText,
} from "../src/products/terminal-split.ts";
import { exerciseRunner } from "../src/products/exercise-checks.ts";
import {
  createTurnHarvestTracker,
  exerciseFor,
  saveHarvestedEval,
  type TurnHarvestSignals,
} from "../src/products/session-harvest.ts";
import {
  loadEcosystemConfig,
  readEcosystemConfig,
  removePanelLocator,
  resolveEcosystemModelCandidates,
  selectRegistryModel,
  saveEcosystemConfig,
  writePanelLocator,
} from "../src/kernel/ecosystem-config.ts";
import { workModeLabel } from "../src/kernel/work-mode.ts";
import { setWorkMode, workModeSnapshot } from "./work-mode.ts";
import { setAutoApproval } from "./session-auto-mode.ts";
import type { GrantsSession } from "./session.ts";
import { clearEfficiency, currentEfficiency, contextLines } from "./context-efficiency.ts";
import { clearWorkers, currentWorkers, workerLines } from "./worker-usage.ts";
import { requestHealthFeed } from "./request-health.ts";

const MAX_EVENTS = 60;
const MAX_TASKS = 30;
// `delegate_tournament` is the `tournament` feature in Settings (decision 2026-12-11), not a session toggle.
const OPTIONAL_TOOLS = ["quick_review", "delegate_all"] as const;
const THINKING_ALLOWED = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export function registerWebDashboard(pi: ExtensionAPI, session: GrantsSession): void {
  const panel = new PanelServerLifecycle();
  let locatorCwd: string | undefined;
  let busy = false;
  let autoEnabled = false;
  let lastCtx: ExtensionContext | undefined;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let costUsd = 0;
  let turns = 0;
  let harvestInfo: WebDashboardHarvestInfo | undefined;

  let pendingHarvestSuggestion: TurnHarvestSignals | undefined;
  let acceptingSignals = false;
  let privateSession = true;
  const forgetSuggestion = () => {
    acceptingSignals = false;
    harvestTracker.reset();
    pendingHarvestSuggestion = undefined;
    harvestInfo = undefined;
  };
  const canPropose = (ctx?: ExtensionContext) => {
    if (
      privateSession ||
      session.depth !== 0 ||
      ctx?.mode !== "tui" ||
      !ctx.hasUI ||
      !ctx.isProjectTrusted?.() ||
      process.env.PRINCIPAL_SESSION_PRIVATE ||
      process.env.PRINCIPAL_DIRECTOR_OFF ||
      process.env.PRINCIPAL_TODAY_OFF
    )
      return false;
    // Require a live trusted binding. A missing or private observer opts out.
    let permitted = false;
    try {
      pi.events.emit("principal:observation-check:v1", {
        allow() {
          permitted = true;
        },
      });
    } catch {
      return false;
    }
    return permitted;
  };
  const classifierSettings = createClassifierSettings(
    () => lastCtx,
    () => session.depth === 0,
    pi,
  );
  const harvestTracker = createTurnHarvestTracker();
  const runPractice = exerciseRunner();
  const evaluateExercise = (saved: ReturnType<typeof saveHarvestedEval>, ctx?: ExtensionContext) => {
    const detail = runPractice(
      saved,
      () => canPropose(ctx),
      (request) => pi.events.emit("principal:exercise:v1", request),
      (exercise) => {
        if (!ctx) return;
        const cwd = ctx.cwd,
          owner = ctx.sessionManager.getSessionId();
        const mode = readEcosystemConfig()?.harvest?.mode ?? "auto";
        if (!owner || mode === "off") return;
        pi.events.emit("principal:practice-ready:v1", {
          version: 1,
          exercise,
          current: (folder: string, sessionId: string) =>
            folder === cwd &&
            sessionId === owner &&
            lastCtx?.cwd === cwd &&
            lastCtx.sessionManager.getSessionId() === owner &&
            (readEcosystemConfig()?.harvest?.mode ?? "auto") === mode &&
            canPropose(lastCtx),
        });
      },
    );
    if (!detail) return;
    if (harvestInfo) harvestInfo = { ...harvestInfo, reason: harvestInfo.reason + " " + detail };
    record("harvest", detail, ctx);
  };
  const recent: WebDashboardEvent[] = [];
  const ecosystemActivity: WebDashboardEvent[] = [];
  // The last requests' health lines (request-health.ts): read back from the branch, then added as requests settle.
  const health = requestHealthFeed(pi, () => panel.current?.push(stateOf()));
  const runningTools = new Map<string, string>();
  function activity(detail: string) {
    ecosystemActivity.push({ at: new Date().toISOString(), kind: "ecosystem", detail });
    if (ecosystemActivity.length > MAX_EVENTS) ecosystemActivity.shift();
  }
  const tasks: WebDashboardTask[] = [];

  const syncAuto = async () => {
    try {
      autoEnabled = Boolean((await session.autoMode?.read())?.enabled);
    } catch {
      autoEnabled = false;
    }
  };

  const stateOf = (): WebDashboardState => {
    const modelObj = (lastCtx as unknown as { model?: { provider?: string; id?: string } })?.model;
    const model = modelObj?.provider && modelObj?.id ? `${modelObj.provider}/${modelObj.id}` : "unset";
    const thinking = typeof pi.getThinkingLevel === "function" ? String(pi.getThinkingLevel()) : "low";
    const activeTools = typeof pi.getActiveTools === "function" ? pi.getActiveTools() : [];
    const denom = inputTokens + cacheReadTokens;
    const cacheHitPct = denom > 0 ? Math.round((cacheReadTokens / denom) * 100) : 0;
    const { memoryLines, researchLines } = summarizeObservations(session);
    const tierLabel = (tier: "fast" | "work" | "strong") => {
      const choices = resolveEcosystemModelCandidates(tier);
      const resolved = selectRegistryModel(lastCtx?.modelRegistry, choices, modelObj);
      return resolved.label === model || resolved.label === "session-default" ? "session" : resolved.label;
    };
    // Trusted TUI binding can enable Auto after session_start. Use the current owner
    // when rendering, including changes made through /grants auto.
    const owner = session.reloadLifecycle.autoMode;
    const effectiveAuto =
      owner?.authority &&
      owner.reader === session.autoMode &&
      owner.nativeSessionId === lastCtx?.sessionManager?.getSessionId?.()
        ? owner.authority.snapshot().enabled
        : autoEnabled;
    let harvestMode: WebDashboardState["harvestMode"];
    try {
      harvestMode = readEcosystemConfig()?.harvest?.mode ?? "auto";
    } catch {
      // A malformed configuration cannot enable harvesting.
    }
    return {
      sessionId: lastCtx?.sessionManager?.getSessionId?.() ?? session.episodeId,
      cwd: lastCtx?.cwd ?? session.cwd,
      platform: `${process.platform}/${process.arch}`,
      model,
      thinking,
      autoEnabled: effectiveAuto,
      activeTools,
      optionalTools: OPTIONAL_TOOLS,
      features: featureStates(),
      modelTiers: {
        fast: tierLabel("fast"),
        work: tierLabel("work"),
        strong: tierLabel("strong"),
      },
      workMode: workModeSnapshot(session),
      busy,
      usage: { inputTokens, outputTokens, cacheReadTokens, cacheHitPct, costUsd, turns },
      tasks,
      memoryLines,
      researchLines,
      recentEvents: recent,
      ecosystemActivity,
      harvestMode,
      ...(harvestInfo ? { harvest: harvestInfo } : {}),
      requestHealth: health.lines,
      workerUse: workerLines(currentWorkers(session)) ?? (!busy ? health.lines.at(-1)?.workerUse : undefined),
      contextUse: contextLines(currentEfficiency(session)) ?? (!busy ? health.lines.at(-1)?.contextUse : undefined),
    };
  };

  const updateFooter = (ctx?: ExtensionContext) => {
    const target = ctx ?? lastCtx;
    if (!target?.hasUI || typeof target.ui?.setStatus !== "function") return;
    const wm = workModeSnapshot(session);
    const label = wm.selection.mode === "standard" ? "Standard" : workModeLabel(wm.selection);
    const costLabel = costUsd > 0 ? ` · $${costUsd.toFixed(3)}` : "";
    const dash = panel.current ? ` · panel:${panel.current.port}` : "";
    target.ui.setStatus("pi-daddy", `Daddy · ${label}${busy ? " · running" : ""}${costLabel}${dash}`);
    const latest = ecosystemActivity.at(-1)?.detail;
    target.ui.setStatus(
      "pi-daddy-activity",
      latest && (runningTools.size ? `${latest} · ${runningTools.size} active` : latest),
    );
  };

  const record = (kind: string, detail: string, ctx?: ExtensionContext) => {
    if (kind === "harvest") activity("Harvest · " + detail);
    if (ctx) lastCtx = ctx;
    recent.push({ at: new Date().toISOString(), kind, detail: detail.slice(0, 240) });
    if (recent.length > MAX_EVENTS) recent.splice(0, recent.length - MAX_EVENTS);
    panel.current?.push(stateOf());
    updateFooter(ctx);
  };

  const recordTask = (kind: string, status: string, detail: string) => {
    tasks.push({ at: new Date().toISOString(), kind, status, detail: detail.slice(0, 200) });
    if (tasks.length > MAX_TASKS) tasks.splice(0, tasks.length - MAX_TASKS);
  };

  pi.events?.on?.("pi-daddy:ecosystem-activity:v1", (payload: unknown) => {
    const item = payload as { detail?: unknown; producer?: unknown } | undefined;
    if (typeof item?.detail !== "string" || !item.detail.trim()) return;
    activity(item.detail.trim().slice(0, 220));
    if (panel.current) panel.current.push(stateOf());
    updateFooter(lastCtx);
  });

  const applyConfig = (patch: WebDashboardConfigUpdate) => {
    if (patch.thinking !== undefined && !THINKING_ALLOWED.has(patch.thinking))
      throw new Error("Unsupported thinking level");
    if (patch.toggleTool && !(OPTIONAL_TOOLS as readonly string[]).includes(patch.toggleTool.name))
      throw new Error("Unknown toggleable tool");
    // Saved for every session of this profile; it applies from the next request (extensions/features.ts).
    if (patch.toggleFeature) {
      record("config", setFeature(patch.toggleFeature.name, patch.toggleFeature.enabled));
      // The tournament tool is offered or withdrawn at once, not from the next session.
      if (patch.toggleFeature.name === "tournament") reconcileActiveDelegationTools(pi, session);
    }
    if (patch.modelTiers) {
      const cfg = readEcosystemConfig() ?? {};
      const models = { ...cfg.models };
      const overrides = new Map<string, string>();
      const availableModels =
        typeof lastCtx?.modelRegistry?.getAvailable === "function" ? lastCtx.modelRegistry.getAvailable() : undefined;
      for (const tier of ["fast", "work", "strong"] as const) {
        const value = patch.modelTiers[tier];
        if (value === undefined) continue;
        const clean = value.trim().slice(0, 200);
        if (
          clean &&
          clean !== "session" &&
          availableModels &&
          !availableModels.some((m) => m.provider + "/" + m.id === clean)
        )
          throw Error("This model is unavailable. Use /login or choose a connected model in Settings.");
        if (clean) models[tier] = clean;
        else delete models[tier];
        overrides.set(`PI_ECO_MODEL_${tier.toUpperCase()}`, clean);
      }
      saveEcosystemConfig({ ...cfg, models });
      for (const [key, value] of overrides) {
        if (value) process.env[key] = value;
        else delete process.env[key];
      }
      record("config", "updated model tiers");
    }
    const thinkingApi = pi as { setThinkingLevel?: (level: string) => void };
    if (patch.thinking !== undefined && typeof thinkingApi.setThinkingLevel === "function") {
      thinkingApi.setThinkingLevel(patch.thinking);
      record("config", `thinking=${patch.thinking}`);
    }
    if (patch.toggleTool && typeof pi.getActiveTools === "function" && typeof pi.setActiveTools === "function") {
      const { name, enabled } = patch.toggleTool;
      const next = new Set(pi.getActiveTools());
      if (enabled) next.add(name);
      else next.delete(name);
      pi.setActiveTools([...next]);
      record("config", `${enabled ? "enabled" : "disabled"} ${name}`);
    }
  };

  const ensureStarted = () =>
    panel.start(
      async () => {
        await syncAuto();
        return startWebDashboard({
          getState: stateOf,
          onPreferences: (input) => {
            if (!lastCtx || session.depth !== 0) throw Error("Open Settings in the root Pi session.");
            const result = connectedEcosystemPreferences(
              pi.events,
              lastCtx,
              input,
              session.reloadLifecycle.projectMemoryOwner,
              (nextDepth) => {
                session.maxDepth = nextDepth;
                session.publishChildEnv();
              },
            );
            if (input.action === "save") record("config", "Updated " + input.key);
            return result;
          },
          onClassifierSettings: async (data) => {
            const result = await classifierSettings.action(data);
            if ("changed" in result && result.changed) {
              forgetSuggestion();
              panel.current?.push(stateOf());
            }
            return result;
          },
          onWorkModeChange: (selection, scope) => {
            setWorkMode(session, selection, scope);
            record("work-mode", workModeLabel(selection));
          },
          onSteer: (message, deliverAs) => {
            const send = (pi as { sendUserMessage?: (c: string, o?: { deliverAs?: "steer" | "followUp" }) => void })
              .sendUserMessage;
            if (typeof send !== "function") throw new Error("Pi sendUserMessage unavailable");
            if (acceptingSignals && deliverAs === "steer") harvestTracker.markUserSteer();
            send(message, { deliverAs });
            record(deliverAs, message);
          },
          onAutoModeChange: async (enabled) => {
            await setAutoApproval(session, enabled, "dashboard");
            autoEnabled = enabled;
            record("auto", enabled ? "ON" : "OFF");
          },
          onConfigChange: applyConfig,
          onHarvest: () => {
            const pending = pendingHarvestSuggestion;
            if (!pending || !canPropose(lastCtx) || readEcosystemConfig()?.harvest?.mode !== "suggest")
              throw Error("No current synthetic exercise to save.");
            const exercise = exerciseFor(pending);
            if (!exercise) throw Error("No current synthetic exercise to save.");
            const saved = saveHarvestedEval(pending);
            pendingHarvestSuggestion = undefined;
            harvestInfo = { scenarioId: exercise.id, reason: exercise.reason, confidence: 1, savedPath: saved.path };
            recordTask("harvest", saved.reused ? "already saved" : "saved", exercise.id);
            record("harvest", "Synthetic exercise · " + exercise.id);
            evaluateExercise(saved, lastCtx);
            return saved;
          },
        });
      },
      (handle) => {
        const cwd = lastCtx?.cwd ?? session.cwd;
        if (cwd) {
          locatorCwd = cwd;
          try {
            writePanelLocator({
              url: handle.url,
              port: handle.port,
              pid: process.pid,
              cwd,
              startedAt: new Date().toISOString(),
            });
          } catch {
            /* Locator is convenience only. */
          }
        }
        updateFooter();
      },
    );
  let splitAttemptedFor: string | undefined;
  const stopPanel = () => {
    splitAttemptedFor = undefined;
    if (locatorCwd) removePanelLocator(locatorCwd, process.pid);
    locatorCwd = undefined;
    return panel.stop();
  };

  const resetBranch = (ctx?: ExtensionContext) => {
    clearEfficiency(session);
    clearWorkers(session);
    busy = false;
    lastCtx = ctx;
    harvestInfo = undefined;
    pendingHarvestSuggestion = undefined;
    health.read(ctx);
  };

  pi.on("session_start", async (_ev, ctx) => {
    forgetSuggestion();
    privateSession = false;
    resetBranch(ctx);
    ecosystemActivity.length = 0;
    runningTools.clear();
    recent.length = 0;
    tasks.length = 0;
    inputTokens = 0;
    outputTokens = 0;
    cacheReadTokens = 0;
    costUsd = 0;
    turns = 0;
    const generation = panel.generation;
    await syncAuto();
    if (generation !== panel.generation || lastCtx !== ctx) return;
    updateFooter(ctx);
    const cfg = loadEcosystemConfig();
    const shouldAutoStart =
      process.env.PI_DADDY_DASHBOARD === "web" ||
      (ctx.hasUI && session.depth === 0 && cfg.dashboard?.autoStart === true);
    if (shouldAutoStart) {
      try {
        const started = await ensureStarted();
        if (
          started &&
          ctx.hasUI &&
          ctx.mode === "tui" &&
          session.depth === 0 &&
          cfg.dashboard?.autoSplit === true &&
          splitAttemptedFor !== started.url
        ) {
          splitAttemptedFor = started.url;
          const split = await openTerminalSplit(started.url);
          if (!split.ok)
            ctx.ui.notify(
              `Dashboard is running. Could not open a terminal split: ${split.error ?? "unsupported terminal"}. Use /dashboard split to retry.`,
              "warning",
            );
        }
      } catch {
        /* Never block startup. */
      }
    }
    if (session.depth === 0)
      await repairUnavailableTiers(
        ctx,
        () => lastCtx === ctx,
        (modelTiers) => applyConfig({ modelTiers }),
      );
  });
  pi.on("session_tree", (_ev, ctx) => {
    forgetSuggestion();
    resetBranch(ctx);
    panel.current?.push(stateOf());
  });
  pi.on("model_select", (_event, ctx) => {
    lastCtx = ctx;
    panel.current?.push(stateOf());
  });
  pi.events?.on?.("principal:private-stop:v1", () => {
    privateSession = true;
    forgetSuggestion();
  });
  pi.events?.on?.("principal:thrash-detected:v1", () => {
    if (acceptingSignals) harvestTracker.markThrash();
  });
  pi.events?.on?.("principal:review-gap:v1", () => {
    if (acceptingSignals) harvestTracker.markReviewBlocker();
  });
  pi.events?.on?.("pi-daddy:review-blocker:v1", () => {
    if (acceptingSignals) harvestTracker.markReviewBlocker();
  });
  pi.on("before_agent_start", (_ev, ctx) => {
    forgetSuggestion();
    try {
      acceptingSignals = canPropose(ctx) && (readEcosystemConfig()?.harvest?.mode ?? "auto") !== "off";
    } catch {
      acceptingSignals = false;
    }
  });
  pi.on("agent_start", (_ev, ctx) => {
    busy = true;
    record("agent", "run started", ctx);
  });
  pi.on("message_end", (ev, ctx) => {
    const msg = (
      ev as {
        message?: {
          role?: string;
          usage?: { input?: number; output?: number; cacheRead?: number; cost?: { total?: number } };
        };
      }
    )?.message;
    if (msg?.role === "assistant" && msg.usage) {
      turns++;
      inputTokens += msg.usage.input ?? 0;
      outputTokens += msg.usage.output ?? 0;
      cacheReadTokens += msg.usage.cacheRead ?? 0;
      costUsd += msg.usage.cost?.total ?? 0;
      panel.current?.push(stateOf());
      updateFooter(ctx);
    }
  });
  pi.on("tool_execution_start", (ev, ctx) => {
    const row = ev as { toolName?: string; args?: Record<string, unknown> };
    const name = String(row.toolName ?? "tool");
    const agent = row.args?.agent;
    const label =
      name === "delegate" &&
      typeof agent === "string" &&
      session.definitions?.get(agent)?.binding?.package === "principal-pi-skills"
        ? "Principal · " + agent
        : ecosystemToolLabel(name, agent);
    if (label) {
      runningTools.set(ev.toolCallId, label);
      activity(label + " · started");
    }
    if (acceptingSignals) harvestTracker.observeToolStart(name);
    if ((name.startsWith("delegate") && name !== "delegate_describe") || name === "quick_review")
      recordTask(name, "running", label ?? name);
    record("tool:start", name, ctx);
  });
  pi.on("tool_execution_end", (ev, ctx) => {
    const row = ev as { toolName?: string; isError?: boolean };
    const name = row.toolName ?? "tool";
    const label = runningTools.get(ev.toolCallId) ?? ecosystemToolLabel(name);
    runningTools.delete(ev.toolCallId);
    if (label) {
      const details = ev.result?.details as
        { partialAvailable?: boolean; researchStatus?: string; status?: string } | undefined;
      let outcome = row.isError ? "failed" : "returned";
      if (name === "scout_research" && details?.partialAvailable) outcome = "partial brief saved";
      else if (name === "scout_research" && !row.isError && details?.researchStatus === "complete")
        outcome = "brief completed";
      else if (!row.isError && name === "bookie_remember") {
        if (details?.status === "pending final reply") outcome = "awaiting final reply";
        if (details?.status === "saved" || details?.status === "already saved") outcome = details.status;
      }
      activity(label + " · " + outcome);
    }
    if (acceptingSignals) harvestTracker.observeToolEnd(row.isError === true);
    if ((name.startsWith("delegate") && name !== "delegate_describe") || name === "quick_review") {
      recordTask(name, row.isError ? "error" : "done", label ?? name);
    }
    record("tool:end", `${name}${row.isError ? " (error)" : ""}`, ctx);
  });
  const proposeExercise = (signals: TurnHarvestSignals, ctx?: ExtensionContext) => {
    try {
      if (!canPropose(ctx)) return;
      const mode = readEcosystemConfig()?.harvest?.mode ?? "auto";
      const exercise = exerciseFor(signals);
      if (!exercise || (mode !== "suggest" && mode !== "auto")) return;
      const info = { scenarioId: exercise.id, reason: exercise.reason, confidence: 1 };
      if (mode === "suggest") {
        pendingHarvestSuggestion = signals;
        harvestInfo = info;
        record("harvest", "Proposed synthetic exercise · " + exercise.id + " · Save exercise in the dashboard", ctx);
        return;
      }
      const saved = saveHarvestedEval(signals);
      harvestInfo = { ...info, savedPath: saved.path };
      recordTask("harvest", saved.reused ? "already saved" : "auto-saved", exercise.id);
      record("harvest", "Synthetic exercise · " + exercise.id, ctx);
      evaluateExercise(saved, ctx);
    } catch {
      record("harvest", "No exercise saved. Check the local Skill Harness and Harvest settings.", ctx);
    }
  };
  // A review command can finish outside an agent turn. Accept only a fixed
  // signal and preserve any live turn or earlier dashboard suggestion.
  pi.events?.on?.("principal:lesson-handoff:v1", (event: unknown) => {
    if (event !== true || busy || acceptingSignals || pendingHarvestSuggestion) return;
    proposeExercise(
      {
        lessonHandoff: true,
        reviewBlocker: false,
        thrashDetected: false,
        userSteered: false,
        toolFailedAndEdited: false,
      },
      lastCtx,
    );
  });
  pi.on("agent_settled", (event, ctx) => {
    busy = false;
    record("agent", "settled", ctx);
    if (!acceptingSignals || event.aborted) {
      forgetSuggestion();
      return;
    }
    const signals = harvestTracker.snapshot();
    forgetSuggestion();
    proposeExercise(signals, ctx);
  });
  pi.on("session_shutdown", async () => {
    privateSession = true;
    forgetSuggestion();
    resetBranch();
    classifierSettings.reset();
    await stopPanel().catch(() => {});
  });

  pi.registerCommand("dashboard", {
    description: "Open the side panel, or use /dashboard settings for Harvest and the optional classifier test",
    handler: async (args, ctx) => {
      lastCtx = ctx;
      const sub = args.trim().toLowerCase();
      if (sub === "stop") {
        const stopped = await stopPanel();
        updateFooter(ctx);
        ctx.ui.notify(stopped ? "Standalone dashboard stopped." : "Standalone dashboard is not running.", "info");
        return;
      }
      if (sub === "status") {
        ctx.ui.notify(
          panel.current ? `Side panel running: ${panel.current.url}` : "Side panel stopped. Run /dashboard to start.",
          "info",
        );
        return;
      }
      const started = await ensureStarted();
      if (!started) return;
      let splitError: string | undefined;
      if (sub === "settings") {
        const url = started.url + "#ecosystem-settings";
        openInBrowser(url);
        ctx.ui.notify("Ecosystem settings: " + url, "info");
        return;
      }
      if (sub === "open") openInBrowser(started.url);
      else if (sub === "split" || sub === "tui") {
        const split = await openTerminalSplit(started.url);
        if (split.ok) {
          ctx.ui.notify(splitOpenedText(split, started.url), "info");
          return;
        }
        splitError = split.error;
      }
      ctx.ui.notify(panelFallbackText(started.url, splitError), "info");
    },
  });
}
