/**
 * Cross-OS terminal split planner & launcher for `/dashboard split` and `pi-daddy doctor`
 * (Layer 3: products). Supports tmux, WezTerm, Kitty, Ghostty, macOS iTerm2, and Windows Terminal.
 *
 * Windows Terminal is not always announced by WT_SESSION (2026-12-06). A shell that Windows started first and then
 * handed to Windows Terminal as the default terminal (Command Prompt or a WSL distribution opened from the Start
 * menu) was created before the terminal could set the variable, so `/dashboard split` found no terminal there and
 * printed only the manual command. Such a shell is now recognised by a running `WindowsTerminal.exe` when nothing
 * else claims the terminal, and the pane goes to the most recently used window, which is what `wt -w 0` means.
 *
 * Checked on the owner's machine (2026-12-07, Windows Terminal 1.25): Node starts the `wt` alias directly, and from
 * WSL the PowerShell bridge opens the pane, with and without WT_SESSION. The PowerShell bridge started from Node
 * on native Windows reported success and opened nothing, so it is no longer a fallback there. Windows Terminal
 * cannot be told which tab to split: it splits the tab that is selected when the request arrives, and once a pane
 * landed in another tab. tmux can be told, and is: without a target it splits the session's current pane, which
 * is another window's when the operator is looking elsewhere.
 */
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export type TerminalSplitKind = "tmux" | "wezterm" | "kitty" | "ghostty" | "iterm2" | "wt";

export interface TerminalSplitPlan {
  readonly kind: TerminalSplitKind;
  readonly command: string;
  readonly args: string[];
  readonly windowsHide?: boolean;
  readonly waitForExit?: boolean;
  /** Windows Terminal was found running, not named by WT_SESSION: the pane goes to its most recently used window. */
  readonly inferred?: boolean;
}

export interface TerminalSplitResult {
  readonly ok: boolean;
  readonly kind?: TerminalSplitKind;
  readonly error?: string;
  readonly inferred?: boolean;
}

/** What only the machine can say; injected in tests. */
export interface TerminalSplitProbe {
  windowsTerminalRunning(): boolean;
}

function panelArgs(url?: string): string[] {
  // Packaged extensions are loaded from source, alongside their built CLI.
  const entry = new URL("../../dist/cli.js", import.meta.url);
  return [process.execPath, fileURLToPath(entry), "panel", ...(url ? [url] : [])];
}

export function formatPanelCommand(
  url?: string,
  platform: NodeJS.Platform = process.platform,
  shell: "powershell" | "cmd" = "powershell",
): string {
  const args = panelArgs(url);
  if (platform === "win32") {
    // Command Prompt has no `&` call operator and no single quotes; inside double quotes it takes `&` and `?` as text.
    if (shell === "cmd") return args.map((arg) => (arg === "panel" ? arg : `"${arg}"`)).join(" ");
    return "& " + args.map(quotePowerShell).join(" ");
  }
  return args.map((arg) => "'" + arg.replace(/'/g, "'\\''") + "'").join(" ");
}

/** What `/dashboard` prints when no pane was opened: why, and how to open the panel by hand. */
export function panelFallbackText(
  url: string,
  splitError?: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const lines = [
    ...(splitError ? [`Terminal auto-split unavailable (${splitError}).`] : []),
    "Pi Daddy Side Panel:",
    `  Browser: ${url}`,
  ];
  if (platform === "win32")
    lines.push(
      `  Another PowerShell: ${formatPanelCommand(url, platform)}`,
      `  Another Command Prompt: ${formatPanelCommand(url, platform, "cmd")}`,
    );
  else lines.push(`  Another shell: ${formatPanelCommand(url, platform)}`);
  return lines.join("\n");
}

function quotePowerShell(arg: string): string {
  return "'" + arg.replace(/'/g, "''") + "'";
}

/** Runs `wt.exe` with a flat argv from Windows PowerShell, which resolves the app alias and evaluates nothing. */
function throughPowerShell(wtArgs: string[]): TerminalSplitPlan {
  const data = Buffer.from(JSON.stringify({ argv: wtArgs }), "utf8").toString("base64");
  const command =
    "$ErrorActionPreference = 'Stop'; " +
    `$terminalArgs = (ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')))).argv; ` +
    "& wt.exe @terminalArgs; exit $LASTEXITCODE";
  return {
    kind: "wt",
    command: "powershell.exe",
    args: [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(command, "utf16le").toString("base64"),
    ],
    waitForExit: true,
  };
}

/** A shell that Windows hosts: native, or a WSL distribution. Only these can be inside Windows Terminal. */
const windowsHosted = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform) =>
  platform === "win32" || (platform === "linux" && Boolean(env.WSL_DISTRO_NAME));

/** A terminal other than Windows Terminal that names itself (an editor's terminal, ConEmu, a remote login). */
function otherTerminal(env: NodeJS.ProcessEnv): string | undefined {
  if (env.TERM_PROGRAM) return env.TERM_PROGRAM;
  if (env.TERMINAL_EMULATOR) return env.TERMINAL_EMULATOR;
  if (env.ConEmuPID) return "ConEmu";
  if (env.ALACRITTY_WINDOW_ID) return "Alacritty";
  if (env.SSH_CONNECTION || env.SSH_TTY) return "a remote login";
  return undefined;
}

/**
 * Whether a Windows Terminal process is running, asked of `tasklist` (from WSL through interop). False when it
 * cannot be asked. The image name is matched, since the rest of the output is in the system's language.
 */
export function windowsTerminalRunning(
  platform: NodeJS.Platform = process.platform,
  run: (command: string, args: string[]) => { error?: unknown; stdout?: string | null } = (command, args) =>
    spawnSync(command, args, { encoding: "utf8", timeout: 4000, windowsHide: true }),
): boolean {
  const commands = platform === "win32" ? ["tasklist"] : ["tasklist.exe", "/mnt/c/Windows/System32/tasklist.exe"];
  for (const command of commands) {
    try {
      const result = run(command, ["/FI", "IMAGENAME eq WindowsTerminal.exe", "/FO", "CSV", "/NH"]);
      if (!result.error) return /windowsterminal\.exe/i.test(result.stdout ?? "");
    } catch {
      // Not there under this name: try the next one.
    }
  }
  return false;
}

const MACHINE: TerminalSplitProbe = { windowsTerminalRunning: () => windowsTerminalRunning() };

export function planTerminalSplit(
  url: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  probe: TerminalSplitProbe = MACHINE,
): TerminalSplitPlan | undefined {
  const panel = panelArgs(url);
  if (env.TMUX) {
    // TMUX_PANE names the pane Pi runs in. Without it tmux splits whatever pane is current in the session.
    const target = env.TMUX_PANE ? ["-t", env.TMUX_PANE] : [];
    return { kind: "tmux", command: "tmux", args: ["split-window", "-h", ...target, "-l", "48", ...panel] };
  }
  if (env.WEZTERM_PANE) {
    return {
      kind: "wezterm",
      command: "wezterm",
      args: ["cli", "split-pane", "--right", "--percent", "38", "--", ...panel],
    };
  }
  if (env.KITTY_WINDOW_ID || env.KITTY_LISTEN_ON) {
    const toArgs = env.KITTY_LISTEN_ON ? ["--to", env.KITTY_LISTEN_ON] : [];
    return {
      kind: "kitty",
      command: "kitty",
      args: ["@", ...toArgs, "launch", "--type=window", "--location=vsplit", "--cwd=current", ...panel],
    };
  }
  if (platform === "darwin" && env.TERM_PROGRAM === "iTerm.app") {
    const script = [
      'tell application "iTerm2"',
      "  tell current session of current window",
      `    split vertically with default profile command ${JSON.stringify(formatPanelCommand(url, platform))}`,
      "  end tell",
      "end tell",
    ].join("\n");
    return { kind: "iterm2", command: "osascript", args: ["-e", script] };
  }
  if (env.TERM_PROGRAM === "ghostty" || env.GHOSTTY_RESOURCES_DIR) {
    if (platform === "darwin") {
      return {
        kind: "ghostty",
        command: "open",
        args: ["-na", "Ghostty", "--args", "-e", ...panel],
      };
    }
    return { kind: "ghostty", command: "ghostty", args: ["-e", ...panel] };
  }
  if (windowsHosted(env, platform)) {
    // Named by WT_SESSION, or found running while nothing else claims this terminal (see the note at the top).
    const inferred = !env.WT_SESSION;
    if (inferred && (otherTerminal(env) || !probe.windowsTerminalRunning())) return undefined;
    const split = ["-w", "0", "sp", "-V", "-s", "0.38"];
    const mark = inferred ? { inferred: true } : {};
    if (platform === "win32")
      return { kind: "wt", command: "wt", args: [...split, ...panel], windowsHide: true, ...mark };
    // WSL cannot execute Windows app aliases directly. Windows PowerShell resolves wt.exe on the host.
    return {
      ...throughPowerShell([...split, "wsl.exe", "--distribution", env.WSL_DISTRO_NAME!, "--exec", ...panel]),
      ...mark,
    };
  }
  return undefined;
}

/**
 * What `/dashboard split` says after a launch that started. For Windows Terminal it names the tab the pane went
 * to, because that is the selected tab and not necessarily the one Pi runs in.
 */
export function splitOpenedText(split: TerminalSplitResult, url: string): string {
  const where =
    split.kind !== "wt"
      ? ""
      : split.inferred
        ? " in the selected tab of the most recently used Windows Terminal window"
        : " in the selected Windows Terminal tab";
  return `Opened terminal side panel${where} (${url}).`;
}

/** Why no pane can be opened here, in words the operator can act on. */
export function explainNoSplit(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  probe: TerminalSplitProbe = MACHINE,
): string {
  const supported = "tmux, WezTerm, Kitty, Ghostty, iTerm2 or Windows Terminal";
  const other = otherTerminal(env);
  if (other) return `this terminal (${other}) has no split command pi-daddy can call; it needs ${supported}`;
  if (windowsHosted(env, platform) && !probe.windowsTerminalRunning())
    return "this is a classic console window, which cannot be split, and no Windows Terminal window is open; start Pi in Windows Terminal";
  return `no terminal that can be split was found; it needs ${supported}`;
}

/**
 * Launch the planned terminal split safely. Attaches an async `'error'` listener before returning
 * so missing binaries (`ENOENT`) or immediate non-zero launch failures never crash the Pi host.
 * Without a plan the result says why, so `/dashboard split` never ends on a bare list of commands.
 */
export async function openTerminalSplit(
  url: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  options: { settleWindowMs?: number; probe?: TerminalSplitProbe } = {},
): Promise<TerminalSplitResult> {
  const probe = options.probe ?? MACHINE;
  const plan = planTerminalSplit(url, env, platform, probe);
  if (!plan) return { ok: false, error: explainNoSplit(env, platform, probe) };
  const result = await launchTerminalSplit(plan, env, options.settleWindowMs);
  return {
    ok: result.ok,
    kind: plan.kind,
    ...(result.error ? { error: result.error } : {}),
    ...(result.ok && plan.inferred ? { inferred: true } : {}),
  };
}

/** One launch attempt. It never throws: a command that cannot be started is a failed result like any other. */
export function launchTerminalSplit(
  plan: TerminalSplitPlan,
  env: NodeJS.ProcessEnv = process.env,
  settleWindowMs = 200,
): Promise<TerminalSplitResult> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: TerminalSplitResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    const failed = (error: unknown) =>
      finish({ ok: false, kind: plan.kind, error: error instanceof Error ? error.message : String(error) });

    let child;
    try {
      child = spawn(plan.command, plan.args, {
        detached: true,
        stdio: "ignore",
        env,
        ...(plan.windowsHide ? { windowsHide: true } : {}),
      });
    } catch (error) {
      failed(error);
      return;
    }

    child.once("error", failed);

    child.once("exit", (code, signal) => {
      if (code === 0) finish({ ok: true, kind: plan.kind });
      else failed(`${plan.command} exited (${signal ?? code ?? "unknown"})`);
    });

    child.once("spawn", () => {
      if (plan.waitForExit) {
        timer = setTimeout(() => {
          child.kill();
          failed("Windows Terminal launch timed out");
        }, 5000);
        return;
      }
      child.unref();
      timer = setTimeout(() => finish({ ok: true, kind: plan.kind }), settleWindowMs);
      timer.unref?.();
    });
  });
}

export function detectSupportedSplitters(
  probe: (cmd: string, args: string[]) => boolean,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const splitters: string[] = [];
  if (env.TMUX || probe("tmux", ["-V"])) splitters.push("tmux");
  if (env.WEZTERM_PANE || probe("wezterm", ["--version"])) splitters.push("wezterm");
  if (env.KITTY_WINDOW_ID || env.KITTY_LISTEN_ON || probe("kitty", ["--version"])) splitters.push("kitty");
  if (env.TERM_PROGRAM === "ghostty" || env.GHOSTTY_RESOURCES_DIR || probe("ghostty", ["--version"])) {
    splitters.push("ghostty");
  }
  if (platform === "darwin") splitters.push("iTerm2 (osascript)");
  if (platform === "win32" && probe("where", ["wt"])) splitters.push("Windows Terminal (wt)");
  if (platform === "linux" && env.WSL_DISTRO_NAME && probe("where.exe", ["wt.exe"])) {
    splitters.push("Windows Terminal (WSL)");
  }
  return splitters;
}

/** Opens the dashboard URL in the desktop browser, best effort (moved from extensions/web-dashboard.ts). */
export function openInBrowser(url: string): void {
  try {
    const command =
      process.platform === "darwin"
        ? "open"
        : process.platform === "win32" || process.env.WSL_DISTRO_NAME
          ? "explorer.exe"
          : "xdg-open";
    const child = spawn(command, [url], { detached: true, stdio: "ignore", windowsHide: true });
    child.once("error", () => {});
    child.unref();
  } catch {
    /* Best-effort browser open; URL is always printed. */
  }
}
