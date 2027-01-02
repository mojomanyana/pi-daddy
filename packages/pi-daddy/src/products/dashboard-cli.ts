#!/usr/bin/env node
import { taskControlRequest } from "./dashboard-task-controls.ts";
import { inspectChoice, saveChoice } from "./dashboard-choice-picker.ts";
import type { DashboardAcknowledgment } from "./dashboard-session-client.ts";
import { dashboardFile, dashboardOlder, dashboardTimeline, dashboardSelectedDetail } from "./dashboard-file-cache.ts";
/**
 * `pi-daddy-dashboard` — the view of one ledger or activity timeline plus session model controls.
 *
 * Ledger and cost views are read-only. When the owning pi session supplies its private endpoint, model edits are
 * sent back to that process and use the same in-memory mutation and audit path as `/grants models`.
 */
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface, emitKeypressEvents, type Key } from "node:readline";
import { applyOwnerTaskTitles } from "./dashboard-activity.ts";
import { parseDashboardLedger } from "./dashboard-projection.ts";
import { renderDashboard } from "./dashboard-render.ts";
import {
  ActivityTimelineAliases,
  activityTaskKey,
  defaultActivityTimelinePath,
  detailForTimeline,
  parseActivityTimeline,
  renderActivityTimeline,
  resolveActivityTaskSelector,
  type TimelineFilter,
} from "./activity-timeline.ts";
import { createDashboardDisplayControls } from "./dashboard-display-controls.ts";
import { dashboardJevNotice, JEV_CONSENT_NOTICE, JEV_EDITOR_NOTICE } from "./dashboard-settings.ts";
import { openWorkModeEditor, workModeEditAction } from "./dashboard-work-mode.ts";
import {
  createDashboardConnection,
  dashboardSessionRequest,
  type DashboardSessionSnapshot,
} from "./dashboard-session-client.ts";
import { ENV_LEDGER } from "../kernel/env-names.ts";
import { projectLedgerPath } from "../kernel/project-paths.ts";
import {
  activityDashboardItems,
  ledgerDashboardItems,
  renderDashboardScreen,
  type DashboardItem,
  type DashboardScreenState,
} from "./dashboard-screen.ts";

export const DASHBOARD_PROTOCOL_VERSION = 1 as const;
export const ENV_DASHBOARD_LEDGER = ENV_LEDGER; // one ledger path variable for children and the dashboard (ADR-0076 PR 3b)
export const ENV_DASHBOARD_PROTOCOL = "PI_DADDY_DASHBOARD_PROTOCOL";
export const ENV_DASHBOARD_KEY = "PI_DADDY_DASHBOARD_KEY";
export const ENV_DASHBOARD_SESSION_SOCKET = "PI_DADDY_DASHBOARD_SESSION_SOCKET";
export const ENV_DASHBOARD_SESSION_TOKEN = "PI_DADDY_DASHBOARD_SESSION_TOKEN";
export const DASHBOARD_REFRESH_MS = 250;

export interface DashboardFrameOptions {
  cwd: string;
  ledgerPath?: string;
  protocol?: number;
  color?: boolean;
  width?: number;
  details?: boolean;
  history?: boolean;
  filter?: TimelineFilter;
  activityDetail?: { taskKey: string; field: "prompt" | "final" };
  activityAliases?: ActivityTimelineAliases;
  now?: Date;
  session?: DashboardSessionSnapshot;
  height?: number;
  screen?: DashboardScreenState;
  notice?: string;
  pending?: boolean;
  connected?: boolean;
  acknowledgment?: DashboardAcknowledgment;
  command?: string;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function setupFrame(cwd: string): string {
  const ledger = projectLedgerPath(cwd);
  return [
    "PI-DADDY",
    "",
    "pi-daddy is missing or its ledger is inactive in this workspace.",
    "Nothing was installed or configured automatically.",
    "",
    "Run exactly:",
    "  pi install npm:pi-daddy",
    `  export PI_DADDY_LEDGER=${shellQuote(ledger)}`,
    "  pi",
    "",
    "Then run /grants dashboard (or /dashboard open) inside that pi session.",
  ].join("\n");
}

function incompatibleFrame(protocol: number): string {
  return [
    "PI-DADDY — INCOMPATIBLE DASHBOARD",
    "",
    `dashboard plugin protocol ${DASHBOARD_PROTOCOL_VERSION}; core requested ${protocol}.`,
    "No execution state is rendered because assigning old fields new meaning would be unsafe.",
    "Relink the dashboard from the same installed pi-daddy package, then retry /grants dashboard.",
  ].join("\n");
}

/** What a person reads when p or f finds no text. Most were never kept, others were deleted since. */
function whyNoText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message === "TIMELINE_DETAIL_UNAVAILABLE" || (error as NodeJS.ErrnoException).code === "ENOENT"
    ? "Daddy has no copy of this text. It keeps messages and answers only with PI_DADDY_ACTIVITY_CONTENT=on, and " +
        "never in a window started with --no-session. Pi has the conversation itself."
    : `Activity detail unavailable: ${message}`;
}

async function renderTimelineFile(path: string, text: string, options: DashboardFrameOptions): Promise<string> {
  const timeline = parseActivityTimeline(text);
  let content: { taskKey: string; field: "prompt" | "final"; text: string } | undefined;
  if (options.activityDetail)
    try {
      const taskKey = resolveActivityTaskSelector(timeline, options.activityDetail.taskKey, options.activityAliases);
      if (!taskKey) throw Error("TIMELINE_DETAIL_INVALID");
      content = await detailForTimeline(path, taskKey, options.activityDetail.field);
    } catch (error) {
      return `PI-DADDY — ACTIVITY DETAIL UNAVAILABLE\n${whyNoText(error)}`;
    }
  return renderActivityTimeline(timeline, {
    details: options.details,
    history: options.history,
    filter: options.filter,
    color: options.color,
    width: options.width,
    aliases: options.activityAliases,
    content,
  });
}

function isActivityTimelineText(text: string): boolean {
  try {
    const first = JSON.parse(text.trimStart().split("\n")[0] || "{}");
    return first?.kind === "activity" || first?.version === 1;
  } catch {
    return false;
  }
}

/** Said when the oldest thing in the part that was read belongs to this session: then it may have older ones. */
const olderNotShown = (path: string) =>
  `Older work of this session is not shown. In a terminal, pi-daddy-dashboard --ledger ${path} shows all of it.`;

async function compactFrame(options: DashboardFrameOptions): Promise<string> {
  const path = resolve(options.cwd, options.ledgerPath ?? defaultActivityTimelinePath(options.cwd));
  let items: DashboardItem[] = [],
    problem: string | undefined,
    current: string | undefined,
    currentStatus: string | undefined;
  let content: { title: string; text: string } | undefined;
  let governedLedger = false;
  const aliases = options.activityAliases ?? new ActivityTimelineAliases();
  if (options.protocol !== undefined && options.protocol !== DASHBOARD_PROTOCOL_VERSION)
    return renderDashboardScreen({
      ...options,
      width: options.width ?? 80,
      height: options.height!,
      screen: options.screen!,
      items: [],
      problem: "INCOMPATIBLE dashboard protocol; relink this package.",
    });
  if (options.screen?.view === "recap" || options.screen?.view === "choice")
    return renderDashboardScreen({
      ...options,
      width: options.width ?? 80,
      height: options.height!,
      screen: options.screen,
      items: [],
    });
  try {
    const text = options.session?.observation ? await dashboardFile(path) : await readFile(path, "utf8");
    const older = options.session?.observation ? dashboardOlder(path) : 0;
    if (!options.ledgerPath || isActivityTimelineText(text)) {
      const parsed = dashboardTimeline(path, text);
      const timeline = options.session?.observation
        ? { ...parsed, tasks: parsed.tasks.filter((task) => task.rootId === options.session!.activity?.rootId) }
        : parsed;
      items = activityDashboardItems(
        timeline,
        aliases,
        options.now ?? new Date(),
        Boolean(options.session?.observation),
      ).map((item) => ({
        ...item,
        timelinePath: path,
      }));
      problem = timeline.refusals[0];
      if (older && parsed.tasks[0] && parsed.tasks[0] === timeline.tasks[0]) problem ??= olderNotShown(path);
    } else {
      const projection = parseDashboardLedger(text, { now: options.now, fromMiddle: older > 0 });
      if (options.session?.observation) {
        const owner = options.session.observation.logicalOwnerId;
        const admitted = new Set(
          projection.nodes.filter((node) => owner && node.logicalParentId === owner).map((node) => node.executionId),
        );
        for (let pass = 0; pass < projection.nodes.length; pass++) {
          let changed = false;
          for (const node of projection.nodes)
            if (node.parentExecutionId && admitted.has(node.parentExecutionId) && !admitted.has(node.executionId)) {
              admitted.add(node.executionId);
              changed = true;
            }
          if (!changed) break;
        }
        const oldest = projection.nodes[0];
        if (older && oldest && admitted.has(oldest.executionId)) problem = olderNotShown(path);
        projection.nodes = projection.nodes.filter((node) => admitted.has(node.executionId));
      }
      items = ledgerDashboardItems(projection);
      governedLedger = true;
      if (projection.corrupt.length) problem = `Ledger unavailable: ${projection.corrupt.length} corrupt line(s)`;
    }
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      // A new owner session can have no local task records yet.
      if (!options.session && !options.connected) problem = "Waiting for local work; open from /grants dashboard.";
    } else problem = `Evidence unavailable: ${error instanceof Error ? error.message : String(error)}`;
  }
  // The owner supplies this exact current turn. No sibling timeline or unrelated history is merged.
  const activity = options.session?.activity;
  if (activity) {
    const key = activityTaskKey(activity.rootId, activity.taskId);
    current = `Task ${activity.taskId}`;
    try {
      const text = options.session?.observation
        ? await dashboardFile(activity.path)
        : await readFile(activity.path, "utf8");
      const parsed = dashboardTimeline(activity.path, text);
      if (governedLedger && options.session?.observation)
        items = applyOwnerTaskTitles(items, parsed.tasks, activity.rootId);
      const timeline = {
        ...parsed,
        tasks: parsed.tasks.filter((task) => activityTaskKey(task.rootId, task.id) === key),
      };
      const item = activityDashboardItems(
        timeline,
        aliases,
        options.now ?? new Date(),
        Boolean(options.session?.observation),
      )[0];
      if (item) {
        current = item.label;
        currentStatus = item.status;
        if (!items.some((existing) => existing.key === key)) items.unshift({ ...item, timelinePath: activity.path });
        try {
          if (!options.session?.observation)
            current = (await detailForTimeline(activity.path, key, "prompt")).text.slice(0, 600);
        } catch {
          /* Metadata-only/off and unavailable retained content retain the exact task identity. */
        }
      }
    } catch {
      /* The owner identity remains useful when its local timeline is unavailable. */
    }
  }
  if (options.activityDetail && options.screen?.view === "details") {
    try {
      const requested = aliases.resolve(options.activityDetail.taskKey) ?? options.activityDetail.taskKey;
      const key = items.find((value) => value.taskKey === requested)?.taskKey;
      if (!key) throw Error("unknown task selector");
      options.screen!.selectedKey = key;
      const source = items.find((value) => value.taskKey === key)?.timelinePath;
      if (!source) throw Error("task has no retained activity source");
      content = {
        title: `PRIVATE ${options.activityDetail.field.toUpperCase()} · selected snapshot`,
        text: options.session?.observation
          ? (await dashboardSelectedDetail(options.activityDetail, source, key)).text
          : (await detailForTimeline(source, key, options.activityDetail.field)).text,
      };
    } catch (error) {
      problem = whyNoText(error);
    }
  }
  return renderDashboardScreen({
    ...options,
    width: options.width ?? 80,
    height: options.height!,
    screen: options.screen!,
    items,
    problem,
    content,
    current,
    currentStatus,
  });
}

export async function dashboardFrame(options: DashboardFrameOptions): Promise<string> {
  if (options.screen && options.height !== undefined) return compactFrame(options);
  if (options.protocol !== undefined && options.protocol !== DASHBOARD_PROTOCOL_VERSION) {
    return incompatibleFrame(options.protocol);
  }
  // The timeline is the default local surface. With no ledger configured, a missing timeline shows the setup
  // frame so a pane opened before pi has run remains explanatory.
  const configuredPath = options.ledgerPath ?? defaultActivityTimelinePath(options.cwd);
  if (!options.ledgerPath) {
    try {
      const activityPath = resolve(options.cwd, configuredPath);
      return await renderTimelineFile(activityPath, await readFile(activityPath, "utf8"), options);
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return setupFrame(options.cwd);
      return "PI-DADDY — ACTIVITY UNAVAILABLE\nTimeline could not be read; no substitute view was shown.";
    }
  }

  const ledgerPath = resolve(options.cwd, configuredPath);
  let text = "";
  let waiting = false;
  try {
    text = await readFile(ledgerPath, "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") waiting = true;
    else {
      return [
        "PI-DADDY — LEDGER UNAVAILABLE",
        "",
        `Configured ledger: ${ledgerPath}`,
        `Could not read it: ${error instanceof Error ? error.message : String(error)}`,
        "The dashboard did not substitute an empty tree for this failure.",
      ].join("\n");
    }
  }
  const rendered = isActivityTimelineText(text)
    ? await renderTimelineFile(ledgerPath, text, options)
    : renderDashboard(parseDashboardLedger(text, { now: options.now }), {
        color: options.color,
        width: options.width,
        details: options.details,
        history: options.history,
        modelRows: options.session?.rows,
        episodeCost: options.session ? { cost: options.session.cost } : undefined,
        childUsage: options.session?.childUsage,
      });
  return waiting ? `${rendered}\n\nwaiting for ledger ${ledgerPath}` : rendered;
}

interface CliOptions {
  once: boolean;
  details: boolean;
  color: boolean;
  ledgerPath?: string;
}

function parseArgs(argv: string[]): CliOptions {
  let once = false;
  let details = false;
  let color = Boolean(process.stdout.isTTY) && process.env.NO_COLOR === undefined;
  let ledgerPath: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--once") once = true;
    else if (arg === "--details") details = true;
    else if (arg === "--no-color") color = false;
    else if (arg === "--ledger") ledgerPath = argv[++index];
    else throw new Error(`unknown dashboard argument ${JSON.stringify(arg)}`);
  }
  return { once, details, color, ledgerPath };
}

export async function runDashboard(argv = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const cli = parseArgs(argv);
  const cwd = process.cwd();
  const ledgerPath = cli.ledgerPath ?? (env[ENV_DASHBOARD_LEDGER]?.trim() || undefined);
  const rawProtocol = env[ENV_DASHBOARD_PROTOCOL]?.trim();
  const protocol = rawProtocol === undefined || rawProtocol === "" ? undefined : Number(rawProtocol);
  const key = env[ENV_DASHBOARD_KEY]?.trim();
  const sessionSocket = env[ENV_DASHBOARD_SESSION_SOCKET]?.trim();
  const sessionToken = env[ENV_DASHBOARD_SESSION_TOKEN]?.trim();
  process.title = `pi-daddy-dashboard${key ? `:${key.slice(0, 12)}` : ""}`;

  const display = createDashboardDisplayControls(cli.details, true);
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY) && !cli.once;
  const connection = createDashboardConnection(
    sessionSocket && sessionToken
      ? (action) => dashboardSessionRequest(sessionSocket, sessionToken, action)
      : undefined,
  );
  let telemetryChange: Promise<void> | undefined;
  let previous = "",
    notice = "",
    command: string | undefined;
  let input: ReturnType<typeof createInterface> | null = null;
  let stopped = false,
    drawing = false;
  const draw = async (clear: boolean): Promise<void> => {
    const editingChoice =
      display.screen.view === "choice" &&
      display.screen.picker &&
      ["loading", "options", "custom", "confirm", "refused"].includes(display.screen.picker.phase);
    const showsChoices =
      display.screen.view === "main" &&
      display.state.filter === "everything" &&
      ["now", "work"].includes(display.screen.destination ?? "now");
    await connection.refresh(
      interactive && editingChoice ? "picker" : interactive && showsChoices ? "list" : undefined,
      interactive,
    );
    const jev = connection.state.snapshot?.settings?.jev;
    if (notice === JEV_CONSENT_NOTICE && jev && !jev.pending) notice = dashboardJevNotice(jev);
    if (notice === JEV_EDITOR_NOTICE && jev && !jev.pending) notice = "";
    if (stopped) return;
    const view = await dashboardFrame({
      cwd,
      ledgerPath,
      protocol,
      color: cli.color,
      width: process.stdout.columns || 80,
      ...display.state,
      activityAliases: display.aliases,
      session: connection.state.snapshot ?? connection.state.lastObserved,
      connected: Boolean(connection.state.snapshot),
      acknowledgment: connection.state.acknowledgment,
      ...(interactive
        ? {
            height: process.stdout.rows || 24,
            screen: display.screen,
            notice: connection.state.error || notice,
            pending: connection.state.pending,
            command,
          }
        : {}),
    });
    if (stopped) return; // A read may complete after q/SIGTERM restored the parent terminal.
    const frame = interactive
      ? view
      : `${connection.state.error || notice ? `${connection.state.error || notice}\n\n` : ""}${view}`;
    const prompt = display.prompt(),
      draft = input?.line ?? "";
    const rendered = `${frame}${!interactive && input ? `\n\n${prompt}${draft}` : ""}`;
    if (rendered === previous) return;
    previous = rendered;
    process.stdout.write(
      interactive
        ? // Erase every row: clearing only below the final cursor leaves old suffixes on shorter rows.
          `\u001b[H\u001b[2K${frame.replace(/\n/g, "\r\n\u001b[2K")}\u001b[J`
        : clear
          ? `\u001b]0;PI-DADDY\u0007\u001b[2J\u001b[H${rendered}`
          : `${rendered}\n`,
    );
    input?.setPrompt(prompt);
  };
  if (cli.once) {
    await draw(false);
    return;
  }
  const redraw = (): void => {
    if (drawing || stopped) return;
    drawing = true;
    void draw(true)
      .catch((error) => {
        notice = `Dashboard unavailable: ${String(error)}`;
      })
      .finally(() => {
        drawing = false;
      });
  };
  let commandOwner: DashboardSessionSnapshot | undefined;
  const runCommand = async (line: string, target: DashboardSessionSnapshot | undefined): Promise<void> => {
    const trimmed = line.trim();
    if (trimmed.startsWith("m ")) {
      notice = (await connection.change({ action: "set", edits: trimmed.slice(2).trim() }))
        ? "Session models updated"
        : connection.state.error || "Session controls unavailable";
    } else if (trimmed === "task" || trimmed.startsWith("task ")) {
      const action = taskControlRequest(target, trimmed);
      notice =
        typeof action === "string"
          ? action
          : (await connection.change(action))
            ? "Task control saved. See the selected task for execution and cleanup."
            : connection.state.error || "Task control unavailable";
    } else if (trimmed.startsWith("limit ")) {
      const edit = /^limit (wall|idle) ([0-9]+)$/.exec(trimmed);
      if (!edit) notice = "Use limit wall <seconds> or limit idle <seconds>; 0 restores default";
      else
        notice = (await connection.change({
          action: "set-limit",
          key: edit[1] as "wall" | "idle",
          seconds: Number(edit[2]),
        }))
          ? "Session limit updated for future children; running children unchanged"
          : connection.state.error || "Settings unavailable";
    } else notice = display.input(line) ? "" : `Unknown command: ${trimmed}. Press ? for help.`;
    redraw();
  };
  let stop: () => void = () => {};
  const keypress = (text: string | undefined, key: Key): void => {
    if (key.ctrl && key.name === "c") {
      stop();
      return;
    }
    connection.requestChoiceRefresh();
    if (command !== undefined) {
      if (key.name === "escape") command = undefined;
      else if (key.name === "return") {
        const line = command;
        command = undefined;
        void runCommand(line, commandOwner);
      } else if (key.name === "backspace") command = [...command].slice(0, -1).join("");
      else if (text && !key.ctrl && !key.meta && !/[\p{Cc}\p{Cf}]/u.test(text) && command.length < 2048)
        command += text;
      redraw();
      return;
    }
    const selectedTask = display.screen.items.find((item) => item.key === display.screen.selectedKey);
    if (
      display.screen.view === "details" &&
      selectedTask?.dispatchTaskId &&
      !key.ctrl &&
      !key.meta &&
      selectedTask.dispatchTaskId === connection.state.snapshot?.taskDispatch?.taskId
    ) {
      const shortcut = ({ p: "pause", c: "cancel", u: "resume", b: "budget " } as Record<string, string>)[text ?? ""];
      if (shortcut) {
        commandOwner = connection.state.snapshot;
        command = "task " + shortcut;
        redraw();
        return;
      }
    }
    let action = display.key(
      key.name === "return"
        ? "return"
        : ["up", "down", "pageup", "pagedown", "escape", "tab", "backspace"].includes(key.name || "")
          ? key.name!
          : text || "",
      !key.ctrl && !key.meta ? text : undefined,
    );
    if (action === "inspect-choice") void inspectChoice(display.screen, connection).then(redraw);
    if (action === "answer-choice") void saveChoice(display.screen, connection).then(redraw);
    if (action === "apply-work-mode" && display.screen.workModeEditor) {
      const editor = display.screen.workModeEditor;
      const snapshot = connection.state.snapshot;
      const edit = workModeEditAction(editor, snapshot?.settings?.workMode, snapshot?.observation);
      if (edit && !connection.state.pending) {
        editor.busy = true;
        void connection.change(edit).then((changed) => {
          editor.busy = false;
          if (changed) {
            display.screen.view = "settings";
            delete display.screen.workModeEditor;
            display.screen.offset = 0;
            notice =
              edit.scope === "next-request"
                ? "Work mode saved for the next request only."
                : "Work mode saved for this session; active work unchanged.";
          } else editor.error = connection.state.error || "Work mode change was not confirmed. Cancel and refresh.";
          redraw();
        });
      }
    }
    if (action === "quit") {
      stop();
      return;
    }
    if (action === "command") {
      commandOwner = connection.state.snapshot;
      command = "";
    }
    if (action === "setting") {
      const selected = display.screen.settingKey ?? "auto";
      const settings = connection.state.snapshot?.settings;
      if (!settings?.editable) notice = "Settings can only be changed in the connected owning parent";
      else if (selected === "auto") action = "auto";
      else if (selected === "work-mode") {
        const editor = openWorkModeEditor(settings.workMode, connection.state.snapshot?.observation);
        if (!editor) notice = "Work mode is unavailable or inherited from the parent.";
        else {
          display.screen.workModeEditor = editor;
          display.screen.view = "work-mode";
          display.screen.offset = 0;
          display.screen.manualScroll = false;
          notice = "";
        }
      } else if (selected === "wall" || selected === "idle") command = `limit ${selected} `;
      else if (selected === "descendants") notice = "Startup only: set PI_DADDY_FANOUT before restarting Pi";
      else if (selected === "depth") notice = "Startup only: set PI_DADDY_MAX_DEPTH before restarting Pi";
      else if (selected === "perCall") notice = "Children per call is a fixed safety bound";
      else if (selected === "telemetry") {
        const enabled = !settings.telemetry?.enabled;
        telemetryChange = connection.change({ action: "set-telemetry", enabled }).then((changed) => {
          notice = changed
            ? enabled
              ? "Telemetry enabled; probe is starting."
              : "Telemetry disabled; polling stopped."
            : connection.state.error || "Telemetry setting unavailable";
          redraw();
        });
      } else if (!settings.jev.available)
        notice = "JEV controls unavailable; load skill-harness in the parent Pi session";
      else if (selected === "limit" || selected === "configure" || selected === "hints") {
        if (!settings.jev.controls?.includes(selected)) notice = "Update skill-harness to edit this setting";
        else if (settings.jev.pending) notice = JEV_EDITOR_NOTICE;
        else if (selected === "hints" && (!settings.jev.enabled || settings.jev.mode !== "workflow"))
          notice = "Turn on JEV workflow calls first, then choose Tool hints";
        else
          void connection.change({ action: "edit-jev", option: selected }).then((changed) => {
            notice = changed
              ? connection.state.snapshot?.settings?.jev.pending
                ? JEV_EDITOR_NOTICE
                : "JEV settings refreshed."
              : connection.state.error || "Settings unavailable";
            redraw();
          });
      } else {
        void connection
          .change({ action: "set-jev", enabled: !(settings.jev.enabled || settings.jev.pending) })
          .then((changed) => {
            const jev = connection.state.snapshot?.settings?.jev;
            notice = !changed
              ? connection.state.error || "JEV change already pending"
              : jev
                ? dashboardJevNotice(jev)
                : "JEV status unavailable; inspect the parent Pi session";
            redraw();
          });
      }
    }
    if (action === "auto") {
      const snapshot = connection.state.snapshot;
      if (!snapshot) notice = "Daddy permission controls unavailable";
      else {
        const enabled = !snapshot.auto.enabled;
        void connection.change({ action: "set-auto", enabled }).then((changed) => {
          notice = changed
            ? `Daddy permission Auto ${enabled ? "ON" : "OFF"}; ${enabled ? "future prompts auto-approved" : "admitted work continues"}`
            : connection.state.error || "Permission change already pending";
          redraw();
        });
      }
    }
    redraw();
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  const oldRaw = process.stdin.isRaw;
  try {
    if (interactive) {
      emitKeypressEvents(process.stdin);
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdout.write("\u001b[?1049h\u001b[?25l");
    } else {
      input = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
      input.on("line", (line) => {
        void runCommand(line, connection.state.snapshot);
      });
    }
    await new Promise<void>((settle) => {
      stop = () => {
        stopped = true;
        settle();
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      if (interactive) process.stdin.on("keypress", keypress);
      process.on("SIGWINCH", redraw);
      timer = setInterval(redraw, DASHBOARD_REFRESH_MS);
      redraw();
    });
  } finally {
    stopped = true;
    if (timer) clearInterval(timer);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    process.off("SIGWINCH", redraw);
    input?.close();
    await telemetryChange;
    const snapshot = connection.state.snapshot ?? connection.state.lastObserved;
    const owner = snapshot?.observation;
    if (sessionSocket && sessionToken && owner && (snapshot?.settings?.telemetry?.enabled || telemetryChange)) {
      try {
        await dashboardSessionRequest(sessionSocket, sessionToken, {
          action: "set-telemetry",
          enabled: false,
          expectedOwner: { sessionId: owner.sessionId, cwd: owner.cwd, generation: owner.generation },
        });
      } catch {
        process.stderr.write("Telemetry stop unconfirmed; check Settings in the owning Pi session.\n");
      }
    }
    if (interactive) {
      process.stdin.off("keypress", keypress);
      process.stdin.setRawMode(oldRaw || false);
      process.stdin.pause();
      process.stdout.write("\u001b[?25h\u001b[?1049l");
    }
  }
}

const invoked = (() => {
  try {
    return process.argv[1] ? import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href : false;
  } catch {
    return false;
  }
})();
if (invoked) {
  runDashboard().catch((error) => {
    process.stderr.write(`pi-daddy dashboard failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
