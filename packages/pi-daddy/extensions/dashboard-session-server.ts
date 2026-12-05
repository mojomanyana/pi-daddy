import { dashboardRequestTimeout, isDashboardChoiceRequest } from "../src/kernel/dashboard-request.ts";
import { isDispatchEdit, type DispatchView } from "../src/governance/task-dispatch.ts";
import type { DashboardChoiceDetail } from "../src/kernel/dashboard-choice.ts";
import { isJevEditAction } from "../src/products/dashboard-settings.ts";
import { dashboardObservation } from "./dashboard-observation.ts";
import {
  dashboardSettingsSnapshot,
  dashboardJev,
  setDashboardLimit,
  setDashboardTelemetry,
} from "./dashboard-settings.ts";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { chmod, rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import type { GrantsSession } from "./session.ts";
import { getDashboardControlState, setAutoApproval } from "./session-auto-mode.ts";
import { saveSessionModelEdits, sessionModelRows } from "./session-model-prompt.ts";
import { childUsageInSession } from "../src/executors/child-usage.ts";
import { setWorkMode } from "./work-mode.ts";
import {
  placeLocalSocket,
  removeSocketDirectory,
  removeSocketDirectorySync,
  type LocalSocketPlace,
} from "../src/governance/local-socket.ts";

export interface DashboardSessionEndpoint {
  socketPath: string;
  token: string;
  close(): Promise<void>;
}

const versions = new WeakMap<
  GrantsSession,
  {
    owner: unknown;
    getter: GrantsSession["ecosystemVersions"];
    checked: number;
    value: ReturnType<NonNullable<GrantsSession["ecosystemVersions"]>> | undefined;
  }
>();
const endpoints = new WeakMap<GrantsSession, Promise<DashboardSessionEndpoint>>();

export function ensureDashboardSessionServer(session: GrantsSession): Promise<DashboardSessionEndpoint> {
  const existing = endpoints.get(session);
  if (existing) return existing;
  const started = start(session);
  endpoints.set(session, started);
  return started;
}

async function start(session: GrantsSession): Promise<DashboardSessionEndpoint> {
  const isWin = process.platform === "win32";
  // The same placement rule as the Auto owner's socket: a path too long to bind moves to a private short directory.
  const place = await placeLocalSocket(`pi-daddy-${process.pid}-${randomBytes(8).toString("hex")}`);
  const socketPath = place.path;
  const token = randomBytes(24).toString("hex");
  const server = createServer((socket) => {
    let input = "",
      handled = false;
    socket.setEncoding("utf8");
    socket.setTimeout(dashboardRequestTimeout(), () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.on("data", (chunk) => {
      if (handled) return;
      input += chunk;
      if (input.length > 16 * 1024) {
        socket.destroy();
        return;
      }
      if (!input.includes("\n")) return;
      handled = true;
      const line = input.slice(0, input.indexOf("\n"));
      let request: DashboardWireRequest;
      try {
        request = JSON.parse(line);
        if (!request || typeof request !== "object" || Array.isArray(request)) throw Error();
      } catch {
        socket.end(JSON.stringify({ ok: false, error: "Invalid dashboard request" }) + "\n");
        return;
      }
      const choiceAction = isDashboardChoiceRequest(request.action);
      if (request.token === token) socket.setTimeout(dashboardRequestTimeout(request.action));
      void respond(session, token, request, () => {
        if (socket.destroyed) throw Error("Dashboard disconnected");
      })
        .then((value) => socket.end(`${JSON.stringify(value)}\n`))
        .catch((error) =>
          socket.end(
            `${JSON.stringify({ ok: false, error: choiceAction ? "Bookie could not confirm the choice request." : String(error) })}\n`,
          ),
        );
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => resolve());
    });
  } catch (error) {
    await removeSocketDirectory(place);
    throw error;
  }
  if (!isWin) await chmod(socketPath, 0o600);
  const cleanup = () => {
    if (!isWin) close(server, place);
  };
  process.once("exit", cleanup);
  server.unref();
  return {
    socketPath,
    token,
    close: async () => {
      process.off("exit", cleanup);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (!isWin) await rm(socketPath, { force: true });
      await removeSocketDirectory(place);
    },
  };
}

interface DashboardWireRequest {
  token?: unknown;
  action?: unknown;
  edits?: unknown;
  edit?: unknown;
  enabled?: unknown;
  key?: unknown;
  refreshChoices?: unknown;
  refreshSources?: unknown;
  seconds?: unknown;
  option?: unknown;
  sourceGeneration?: unknown;
  choiceId?: unknown;
  revision?: unknown;
  answer?: unknown;
  selection?: unknown;
  scope?: unknown;
  expectedOwner?: { sessionId?: unknown; cwd?: unknown; generation?: unknown };
}
async function respond(
  session: GrantsSession,
  token: string,
  request: DashboardWireRequest,
  checkClient: () => void,
): Promise<Record<string, unknown>> {
  if (request.token !== token) return { ok: false, error: "unauthorised dashboard request" };
  const choiceAction = isDashboardChoiceRequest(request.action);
  if (request.action === "set-work-mode") {
    const allowed = ["token", "action", "expectedOwner", "selection", "scope"];
    if (Object.keys(request).some((key) => !allowed.includes(key)))
      return { ok: false, error: "Invalid work mode request" };
  }
  if (
    request.action === "task-dispatch" &&
    (Object.keys(request).some((k) => !["token", "action", "expectedOwner", "edit"].includes(k)) ||
      !isDispatchEdit(request.edit))
  )
    return { ok: false, error: "Invalid task control" };
  if (choiceAction) {
    const allowed = ["token", "action", "expectedOwner", "sourceGeneration", "choiceId"];
    if (request.action === "answer-choice") allowed.push("revision", "answer");
    if (request.action === "reclassify-choice") allowed.push("revision");
    if (Object.keys(request).some((key) => !allowed.includes(key)))
      return { ok: false, choiceOutcome: "refused", error: "Invalid choice request" };
  }
  if (
    choiceAction ||
    request.action === "task-dispatch" ||
    request.action === "edit-jev" ||
    request.action === "set-telemetry" ||
    request.action === "set-work-mode" ||
    (request.action !== "get" && request.expectedOwner !== undefined)
  ) {
    const observed = session.dashboardObservations?.(),
      expected = request.expectedOwner;
    if (
      !observed ||
      !expected ||
      expected.sessionId !== observed.sessionId ||
      expected.cwd !== observed.cwd ||
      expected.generation !== observed.generation
    )
      return {
        ok: false,
        ...(choiceAction ? { choiceOutcome: "stale" } : {}),
        error: "Dashboard owner changed before action; refresh and inspect the new session",
      };
  }
  const visibleTask = () => {
    const source = session.dashboardObservations?.()?.sources.find((s) => s.producer === "bookie-memory");
    const age = source && Date.now() - Date.parse(source.observedAt);
    return source &&
      source.availability === "observed" &&
      source.refresh?.state !== "failed" &&
      age !== undefined &&
      age >= 0 &&
      age <= source.staleAfterMs
      ? source.taskHistory?.taskId
      : undefined;
  };
  const lifecycle = session.reloadLifecycle,
    owner = lifecycle.autoMode;
  const displayOwner = session.dashboardObservations?.()?.generation;
  let changedTask: DispatchView | undefined;
  let jev, choiceDetail: DashboardChoiceDetail | undefined;
  if (request.action === "inspect-choice") {
    choiceDetail = await session.dashboardChoices?.inspect(request.sourceGeneration, request.choiceId, checkClient);
    if (!choiceDetail)
      return { ok: false, choiceOutcome: "stale", error: "Choice is no longer available. Refresh and reopen it." };
  } else if (request.action === "answer-choice") {
    const outcome = await session.dashboardChoices?.answer(
      request.sourceGeneration,
      request.choiceId,
      request.revision,
      request.answer,
      checkClient,
    );
    if (outcome !== "saved")
      return outcome === "unconfirmed"
        ? {
            ok: false,
            choiceOutcome: "unconfirmed",
            error: "Bookie could not confirm the save. Check project memory before retrying.",
          }
        : {
            ok: false,
            choiceOutcome: "refused",
            error: "Bookie declined the answer. Refresh and check the choice and answer.",
          };
  } else if (request.action === "reclassify-choice") {
    const outcome = await session.dashboardChoices?.reclassify(
      request.sourceGeneration,
      request.choiceId,
      request.revision,
      checkClient,
    );
    if (outcome !== "saved")
      return {
        ok: false,
        choiceOutcome: outcome === "unconfirmed" ? "unconfirmed" : "refused",
        error:
          outcome === "unconfirmed"
            ? "Bookie could not confirm the correction. Check project memory before retrying."
            : "Bookie declined the correction. Refresh and reopen the item.",
      };
  } else if (request.action === "task-dispatch") {
    if (!session.taskDispatch || !isDispatchEdit(request.edit))
      return { ok: false, error: "Task controls unavailable" };
    const taskId = request.edit.expected.taskId;
    changedTask = await session.taskDispatch.change(request.edit, () => {
      checkClient();
      if (visibleTask() !== taskId) throw Error("Task controls expired. Refresh the selected task.");
    });
  } else if (request.action === "set-work-mode") {
    checkClient();
    setWorkMode(session, request.selection, request.scope);
  } else if (request.action === "set-limit") {
    setDashboardLimit(session, request.key, request.seconds);
  } else if (request.action === "edit-jev") {
    if (!isJevEditAction(request.option)) return { ok: false, error: "Unknown JEV setting" };
    jev = await dashboardJev(session, request.option);
  } else if (request.action === "set-jev") {
    if (typeof request.enabled !== "boolean") return { ok: false, error: "JEV requires an explicit boolean" };
    jev = await dashboardJev(session, request.enabled ? "enable" : "disable");
  } else if (request.action === "set-telemetry") {
    if (typeof request.enabled !== "boolean") return { ok: false, error: "Telemetry requires an explicit boolean" };
    await setDashboardTelemetry(session, request.enabled);
  } else if (request.action === "set-auto") {
    if (typeof request.enabled !== "boolean") return { ok: false, error: "Auto mode requires an explicit boolean" };
    await setAutoApproval(session, request.enabled, "dashboard");
  } else if (request.action === "set") {
    await getDashboardControlState(session);
    if (typeof request.edits !== "string") return { ok: false, error: "dashboard edits must be a string" };
    const invalid = await saveSessionModelEdits(
      session,
      request.edits,
      [...session.definitions.keys()].sort(),
      "grants-models",
    );
    if (invalid) return { ok: false, error: invalid };
  } else if (request.action !== "get") return { ok: false, error: "unknown dashboard action" };
  const controls = await getDashboardControlState(session);
  const settings = await dashboardSettingsSnapshot(session, jev);
  const shown = visibleTask();
  const policy = shown ? await session.taskDispatch?.snapshot(!changedTask).catch(() => undefined) : undefined;
  const taskDispatch = policy && policy.taskId === shown && visibleTask() === shown ? policy : undefined;
  if (
    changedTask &&
    (!taskDispatch ||
      taskDispatch.taskId !== changedTask.taskId ||
      taskDispatch.projectId !== changedTask.projectId ||
      taskDispatch.selectionRevision !== changedTask.selectionRevision ||
      taskDispatch.revision !== changedTask.revision)
  )
    throw Error("Task changed before acknowledgment. Inspect its current state.");
  if (
    session.reloadLifecycle !== lifecycle ||
    lifecycle.autoMode !== owner ||
    session.dashboardObservations?.()?.generation !== displayOwner
  )
    throw Error("Dashboard owner changed; action outcome requires reconciliation");
  if (choiceDetail && !session.dashboardChoices?.currentDetail(request.sourceGeneration, choiceDetail))
    return { ok: false, choiceOutcome: "stale", error: "Choice is no longer available. Refresh and reopen it." };
  const choiceRefreshRequested =
    request.action === "get" && request.refreshChoices === true && session.dashboardChoices?.requestRenewal();
  const sourceRefreshRequested =
    request.action === "get" && request.refreshSources === true && session.dashboardRefreshSources?.();
  const choiceControls = session.dashboardChoices?.controls();
  return {
    ok: true,
    ...(taskDispatch ? { taskDispatch } : {}),
    ...(changedTask ? { taskDispatchApplied: true } : {}),
    ...(choiceControls ? { choiceControls } : {}),
    ...(choiceRefreshRequested ? { choiceRefreshRequested: true } : {}),
    ...(sourceRefreshRequested ? { sourceRefreshRequested: true } : {}),
    ...(choiceDetail ? { choiceDetail } : {}),
    ...(request.action === "answer-choice" ? { choiceSaved: true } : {}),
    ...(request.action === "reclassify-choice" ? { choiceReclassified: true } : {}),
    ...(request.action === "set-work-mode" ? { workModeApplied: true } : {}),
    ...controls,
    workspaceMemoryActive: lifecycle.projectMemoryOwner?.active() === true,
    ...dashboardObservation(session),
    ...(session.activity ? { activity: { ...session.activity } } : {}),
    rows: sessionModelRows(session, [...session.definitions.keys()].sort()),
    versions: versionSnapshot(session),
    settings,
    cost: null, // Live complete episode cost is unavailable; retained usage remains in the episode report.
    ...childUsageSnapshot(session),
  };
}

/** Child usage this Pi session's own record shows its delegation results reported (2026-11-17). Display only. */
function childUsageSnapshot(session: GrantsSession) {
  try {
    const childUsage = childUsageInSession(session.parentSession?.getEntries() ?? []);
    return childUsage ? { childUsage } : {};
  } catch {
    return {};
  }
}

function versionSnapshot(session: GrantsSession) {
  try {
    const cached = versions.get(session),
      now = Date.now(),
      owner = session.reloadLifecycle.autoMode;
    if (cached && cached.owner === owner && cached.getter === session.ecosystemVersions && now - cached.checked < 5000)
      return cached.value;
    const value = session.ecosystemVersions?.();
    versions.set(session, { owner, getter: session.ecosystemVersions, checked: now, value });
    return value;
  } catch {
    return {
      rows: [],
      checkedAt: new Date().toISOString(),
      note: "Version inventory unavailable; permission controls remain connected.",
    };
  }
}

/** Runs in a `process.on("exit")` handler, so the removal is synchronous: nothing asynchronous would complete. */
function close(server: Server, place: LocalSocketPlace): void {
  server.close();
  try {
    rmSync(place.path, { force: true });
  } catch {}
  removeSocketDirectorySync(place);
}
