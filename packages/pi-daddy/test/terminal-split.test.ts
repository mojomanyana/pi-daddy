/** Unit tests for Bucket 2B & Issue #4: cross-OS terminal split planning & non-crashing failure handling. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "../extensions/session.ts";
import { registerWebDashboard } from "../extensions/web-dashboard.ts";
import { readPanelLocator, saveEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import {
  detectSupportedSplitters,
  explainNoSplit,
  formatPanelCommand,
  launchTerminalSplit,
  openTerminalSplit,
  panelFallbackText,
  planTerminalSplit,
  splitOpenedText,
  windowsTerminalRunning,
} from "../src/products/terminal-split.ts";

const URL = "http://127.0.0.1:45123/?token=abc";
/** The argv a PowerShell bridge plan hands to wt.exe. */
function forwarded(plan: { args: string[] }): string[] {
  const script = Buffer.from(plan.args.at(-1)!, "base64").toString("utf16le");
  return JSON.parse(Buffer.from(script.match(/FromBase64String\('([^']+)'\)/)![1]!, "base64").toString("utf8")).argv;
}
const terminal = (running: boolean, asked: string[] = []) => ({
  windowsTerminalRunning: () => (asked.push("asked"), running),
});
const cli = planTerminalSplit(URL, { TMUX: "1" })!.args[5];
const panel = [process.execPath, cli, "panel", URL];

test("terminal split runs the package CLI with the current Node even if PATH has no Daddy command", () => {
  assert.match(cli, /[\\/]pi-daddy[\\/]dist[\\/]cli\.js$/);
  assert.deepEqual(planTerminalSplit(URL, { PATH: "", TMUX: "1" }, "linux"), {
    kind: "tmux",
    command: "tmux",
    args: ["split-window", "-h", "-l", "48", ...panel],
  });
  assert.ok(formatPanelCommand(URL, "win32").startsWith("& "));
  assert.ok(formatPanelCommand(URL, "linux").includes(" 'panel' "));
});

test("tmux is told which pane to split, the one Pi runs in", () => {
  // Breaks if: the target is dropped, so tmux splits whatever pane is current in the session. That is another
  // window's pane when the operator is looking elsewhere or nobody is attached (reproduced 2026-12-07).
  assert.deepEqual(planTerminalSplit(URL, { TMUX: "/tmp/tmux-1000/default,1,0", TMUX_PANE: "%7" }, "linux")!.args, [
    "split-window",
    "-h",
    "-t",
    "%7",
    "-l",
    "48",
    ...panel,
  ]);
});

test("planTerminalSplit selects Kitty vsplit with optional KITTY_LISTEN_ON socket", () => {
  const plain = planTerminalSplit(URL, { KITTY_WINDOW_ID: "42" }, "darwin");
  assert.deepEqual(plain, {
    kind: "kitty",
    command: "kitty",
    args: ["@", "launch", "--type=window", "--location=vsplit", "--cwd=current", ...panel],
  });

  const withSocket = planTerminalSplit(URL, { KITTY_WINDOW_ID: "42", KITTY_LISTEN_ON: "unix:/tmp/mykitty" }, "linux");
  assert.deepEqual(withSocket, {
    kind: "kitty",
    command: "kitty",
    args: ["@", "--to", "unix:/tmp/mykitty", "launch", "--type=window", "--location=vsplit", "--cwd=current", ...panel],
  });
});

test("planTerminalSplit supports Ghostty on macOS and Linux, while preferring tmux when nested", () => {
  assert.deepEqual(planTerminalSplit(URL, { TERM_PROGRAM: "ghostty" }, "darwin"), {
    kind: "ghostty",
    command: "open",
    args: ["-na", "Ghostty", "--args", "-e", ...panel],
  });
  assert.deepEqual(planTerminalSplit(URL, { GHOSTTY_RESOURCES_DIR: "/usr/share/ghostty" }, "linux"), {
    kind: "ghostty",
    command: "ghostty",
    args: ["-e", ...panel],
  });
  assert.equal(
    planTerminalSplit(URL, { TMUX: "/tmp/tmux-1000/default,1,0", TERM_PROGRAM: "ghostty" }, "darwin")?.kind,
    "tmux",
  );
});

test("planTerminalSplit covers WezTerm, macOS iTerm2, Windows Terminal, and returns undefined when unsupported", () => {
  assert.equal(planTerminalSplit(URL, { WEZTERM_PANE: "7" }, "darwin")?.kind, "wezterm");
  assert.equal(planTerminalSplit(URL, { TERM_PROGRAM: "iTerm.app" }, "darwin")?.kind, "iterm2");
  // Native Windows starts `wt` itself and nothing else. The PowerShell bridge started from Node there reported
  // success and opened no pane on the owner's machine (2026-12-07), so it must not come back as a fallback.
  assert.deepEqual(planTerminalSplit(URL, { WT_SESSION: "guid-1" }, "win32"), {
    kind: "wt",
    command: "wt",
    args: ["-w", "0", "sp", "-V", "-s", "0.38", ...panel],
    windowsHide: true,
  });
  const wsl = planTerminalSplit(URL, { WT_SESSION: "guid-1", WSL_DISTRO_NAME: "Test Ubuntu" }, "linux")!;
  assert.equal(wsl.kind, "wt");
  assert.equal(wsl.command, "powershell.exe");
  assert.equal(wsl.waitForExit, true);
  assert.deepEqual(wsl.args.slice(0, -1), ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand"]);
  const script = Buffer.from(wsl.args.at(-1)!, "base64").toString("utf16le");
  assert.match(script, /& wt\.exe @terminalArgs; exit \$LASTEXITCODE/);
  const data = script.match(/FromBase64String\('([^']+)'\)/)![1];
  assert.deepEqual(JSON.parse(Buffer.from(data, "base64").toString("utf8")).argv, [
    "-w",
    "0",
    "sp",
    "-V",
    "-s",
    "0.38",
    "wsl.exe",
    "--distribution",
    "Test Ubuntu",
    "--exec",
    ...panel,
  ]);
  assert.equal(planTerminalSplit(URL, {}, "linux"), undefined);
});

test(
  "the Windows PowerShell bridge forwards a flat argv without evaluating it",
  { skip: process.platform !== "win32" },
  () => {
    const distro = "Test Ubuntu’s shell; $literal";
    const plan = planTerminalSplit(URL, { WT_SESSION: "fixture", WSL_DISTRO_NAME: distro }, "linux")!;
    const script = Buffer.from(plan.args.at(-1)!, "base64").toString("utf16le");
    const probe =
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8; " +
      "function wt.exe { ConvertTo-Json -Compress -InputObject @($args); $global:LASTEXITCODE = 0 }; ";
    const encoded = Buffer.from(probe + script, "utf16le").toString("base64");
    const systemRoot = process.env.SystemRoot ?? "C:/Windows";
    const powershell = join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const result = spawnSync(powershell, [...plan.args.slice(0, -1), encoded], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 10_000,
    });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.trim()), [
      "-w",
      "0",
      "sp",
      "-V",
      "-s",
      "0.38",
      "wsl.exe",
      "--distribution",
      distro,
      "--exec",
      ...panel,
    ]);
  },
);

test("detectSupportedSplitters reports Kitty and Ghostty alongside tmux, WezTerm, iTerm2, and wt", () => {
  const found = detectSupportedSplitters((cmd) => cmd === "kitty" || cmd === "ghostty" || cmd === "tmux", {}, "darwin");
  assert.deepEqual(found, ["tmux", "kitty", "ghostty", "iTerm2 (osascript)"]);
});

test("Issue #4: Kitty session with no kitty executable on PATH does not crash Pi and /dashboard split shows URL fallback", async (t: TestContext) => {
  const emptyBin = mkdtempSync(join(tmpdir(), "pi-daddy-empty-path-"));
  const agentDir = mkdtempSync(join(tmpdir(), "pi-daddy-split-agent-"));
  const savedEnv = { ...process.env };
  t.after(() => {
    for (const k of ["PATH", "KITTY_WINDOW_ID", "KITTY_LISTEN_ON", "TMUX", "WEZTERM_PANE", "PI_CODING_AGENT_DIR"]) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    rmSync(emptyBin, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  });

  // 1) Direct openTerminalSplit check with empty PATH and KITTY_WINDOW_ID set
  const direct = await openTerminalSplit(URL, { PATH: emptyBin, KITTY_WINDOW_ID: "42" }, "linux");
  assert.equal(direct.ok, false);
  assert.equal(direct.kind, "kitty");
  assert.ok(direct.error && direct.error.length > 0);

  // 2) Full /dashboard split command check: must survive and notify with fallback URL
  delete process.env.TMUX;
  delete process.env.WEZTERM_PANE;
  process.env.PATH = emptyBin;
  process.env.KITTY_WINDOW_ID = "42";
  process.env.PI_CODING_AGENT_DIR = agentDir;

  saveEcosystemConfig({ dashboard: { autoStart: true, autoSplit: true } });
  let startup!: (event: unknown, context: ExtensionCommandContext) => Promise<void>;
  let dashboard!: Parameters<ExtensionAPI["registerCommand"]>[1];
  const notifications: string[] = [];
  const pi = {
    on(name: string, handler: typeof startup) {
      if (name === "session_start") startup = handler;
    },
    events: { on() {}, emit() {} },
    registerCommand(_name: string, cmd: typeof dashboard) {
      dashboard = cmd;
    },
  } as unknown as ExtensionAPI;
  const ctx = {
    cwd: agentDir,
    hasUI: true,
    mode: "tui",
    sessionManager: { getSessionId: () => "panel-session" },
    ui: {
      notify(msg: string) {
        notifications.push(msg);
      },
      setStatus() {},
    },
  } as unknown as ExtensionCommandContext;

  const reader = { read: async () => ({ enabled: false }) };
  let enabled = false;
  const owner = { reader, nativeSessionId: "panel-session", authority: { snapshot: () => ({ enabled }) } };
  registerWebDashboard(pi, {
    cwd: agentDir,
    depth: 0,
    episodeId: "ep-split",
    autoMode: reader,
    reloadLifecycle: { autoMode: owner },
  } as unknown as GrantsSession);
  try {
    // The RPC host may have a UI adapter, but a terminal split belongs to a terminal session.
    await startup({}, { ...ctx, mode: "rpc" } as ExtensionCommandContext);
    assert.equal(notifications.length, 0);
    await startup({}, ctx);
    await startup({}, ctx);
    assert.equal(notifications.length, 1, "attempt the configured split only once for this panel");
    assert.match(notifications[0], /Use \/dashboard split to retry/);
    const endpoint = new globalThis.URL(readPanelLocator(agentDir)!.url);
    endpoint.pathname = "/api/state";
    const readAuto = async () => ((await (await fetch(endpoint)).json()) as { autoEnabled: boolean }).autoEnabled;
    assert.equal(await readAuto(), false);
    enabled = true;
    assert.equal(await readAuto(), true, "read current Auto after interactive binding");
    owner.nativeSessionId = "another-session";
    assert.equal(await readAuto(), false, "ignore another session's owner");
    await dashboard.handler("split", ctx);
    assert.ok(notifications.length >= 1, "expected fallback notification");
    const last = notifications[notifications.length - 1];
    assert.match(last, /http:\/\/127\.0\.0\.1:\d+\/\?token=/, "must show existing dashboard URL fallback");
    assert.ok(last.includes(formatPanelCommand(last.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)![0])));
    assert.doesNotMatch(last, /Opened terminal side panel/, "must not claim split succeeded when kitty is missing");
    await dashboard.handler("open", ctx);
    assert.match(notifications.at(-1)!, /Browser: http:\/\/127\.0\.0\.1:/);
  } finally {
    await dashboard.handler("stop", ctx);
  }
});

test("a shell handed to Windows Terminal without WT_SESSION is still split, in the most recently used window", () => {
  // Breaks if: Command Prompt or WSL opened from the Start menu (created before Windows Terminal attached, so
  // WT_SESSION is unset) goes back to finding no terminal, which printed only the manual command with no reason.
  const win = planTerminalSplit(URL, {}, "win32", terminal(true))!;
  assert.deepEqual(
    [win.kind, win.command, win.args, win.inferred],
    ["wt", "wt", ["-w", "0", "sp", "-V", "-s", "0.38", ...panel], true],
  );
  const wsl = planTerminalSplit(URL, { WSL_DISTRO_NAME: "Ubuntu" }, "linux", terminal(true))!;
  assert.deepEqual([wsl.command, wsl.waitForExit, wsl.inferred], ["powershell.exe", true, true]);
  assert.deepEqual(forwarded(wsl), [
    ...["-w", "0", "sp", "-V", "-s", "0.38"],
    ...["wsl.exe", "--distribution", "Ubuntu", "--exec"],
    ...panel,
  ]);
  // Named by WT_SESSION: not inferred, and the machine is not asked.
  const asked: string[] = [];
  assert.equal(planTerminalSplit(URL, { WT_SESSION: "g" }, "win32", terminal(false, asked))!.inferred, undefined);
  assert.equal(
    planTerminalSplit(URL, { WT_SESSION: "g", WSL_DISTRO_NAME: "U" }, "linux", terminal(false, asked))!.inferred,
    undefined,
  );
  assert.deepEqual(asked, []);
});

test("no pane is planned for a classic console, another program's terminal, or plain Linux", () => {
  // Breaks if: a pane is opened in some other Windows Terminal window while Pi runs in an editor's terminal or
  // over a remote login, a classic console with no Windows Terminal open is treated as splittable, or a Linux
  // machine outside WSL is asked about Windows processes.
  assert.equal(planTerminalSplit(URL, {}, "win32", terminal(false)), undefined);
  assert.equal(planTerminalSplit(URL, { WSL_DISTRO_NAME: "Ubuntu" }, "linux", terminal(false)), undefined);
  const asked: string[] = [];
  for (const env of [
    { TERM_PROGRAM: "vscode" },
    { TERMINAL_EMULATOR: "JetBrains-JediTerm" },
    { ConEmuPID: "4" },
    { ALACRITTY_WINDOW_ID: "1" },
    { SSH_CONNECTION: "10.0.0.1 1 10.0.0.2 22" },
  ]) {
    assert.equal(planTerminalSplit(URL, env, "win32", terminal(true, asked)), undefined, JSON.stringify(env));
    assert.equal(planTerminalSplit(URL, { ...env, WSL_DISTRO_NAME: "U" }, "linux", terminal(true, asked)), undefined);
  }
  assert.equal(planTerminalSplit(URL, {}, "linux", terminal(true, asked)), undefined);
  assert.equal(planTerminalSplit(URL, {}, "darwin", terminal(true, asked)), undefined);
  assert.deepEqual(asked, []);
});

test("when no pane can be opened the reason is said, and the manual command fits the shell", async () => {
  // Breaks if: `/dashboard split` again ends on a bare list of commands with no reason, or Command Prompt is
  // given PowerShell's `& '...'` form, which it cannot run.
  assert.match(explainNoSplit({}, "win32", terminal(false)), /classic console window.*start Pi in Windows Terminal/);
  assert.match(explainNoSplit({ WSL_DISTRO_NAME: "U" }, "linux", terminal(false)), /classic console window/);
  assert.match(explainNoSplit({ TERM_PROGRAM: "vscode" }, "win32", terminal(true)), /this terminal \(vscode\)/);
  assert.match(explainNoSplit({}, "linux", terminal(true)), /no terminal that can be split was found/);
  const none = await openTerminalSplit(URL, {}, "win32", { probe: terminal(false) });
  assert.deepEqual([none.ok, none.kind], [false, undefined]);
  assert.match(none.error!, /classic console window/);
  const plain = await openTerminalSplit(URL, {}, "linux", { probe: terminal(false) });
  assert.match(plain.error!, /needs tmux, WezTerm, Kitty, Ghostty, iTerm2 or Windows Terminal/);

  const cmd = formatPanelCommand(URL, "win32", "cmd");
  assert.equal(cmd, `"${process.execPath}" "${cli}" panel "${URL}"`);
  const windows = panelFallbackText(URL, "spawn wt ENOENT", "win32").split("\n");
  assert.deepEqual(windows.slice(0, 3), [
    "Terminal auto-split unavailable (spawn wt ENOENT).",
    "Pi Daddy Side Panel:",
    `  Browser: ${URL}`,
  ]);
  assert.equal(windows[3], `  Another PowerShell: ${formatPanelCommand(URL, "win32")}`);
  assert.equal(windows[4], `  Another Command Prompt: ${cmd}`);
  assert.deepEqual(panelFallbackText(URL, undefined, "linux").split("\n"), [
    "Pi Daddy Side Panel:",
    `  Browser: ${URL}`,
    `  Another shell: ${formatPanelCommand(URL, "linux")}`,
  ]);
});

test("a launch that cannot be started, or that fails, is a failed result with its reason", async () => {
  // Breaks if: a missing terminal command throws into Pi, or a launch that exited with an error counts as opened.
  const good = { kind: "wt" as const, command: process.execPath, args: ["-e", "0"], waitForExit: true };
  const missing = { kind: "wt" as const, command: join(tmpdir(), "no-such-wt-binary"), args: [] };
  const direct = await launchTerminalSplit(missing);
  assert.equal(direct.ok, false);
  assert.match(direct.error!, /ENOENT/);
  const failing = await launchTerminalSplit({ ...good, args: ["-e", "process.exit(3)"] });
  assert.deepEqual([failing.ok, failing.error], [false, `${process.execPath} exited (3)`]);
  assert.equal((await launchTerminalSplit(good)).ok, true);
});

test("the confirmation says which Windows Terminal tab got the pane", () => {
  // Breaks if: the confirmation again reads as if the pane were beside Pi. Windows Terminal splits the tab that
  // is selected when the request arrives, and on the owner's machine a pane once landed in another tab.
  assert.equal(splitOpenedText({ ok: true, kind: "tmux" }, URL), `Opened terminal side panel (${URL}).`);
  assert.equal(
    splitOpenedText({ ok: true, kind: "wt" }, URL),
    `Opened terminal side panel in the selected Windows Terminal tab (${URL}).`,
  );
  assert.equal(
    splitOpenedText({ ok: true, kind: "wt", inferred: true }, URL),
    `Opened terminal side panel in the selected tab of the most recently used Windows Terminal window (${URL}).`,
  );
});

test("Windows Terminal is found by its image name in tasklist's output, whatever the system language", () => {
  // Breaks if: the localised "no tasks" line counts as a match, a missing tasklist counts as running, or WSL
  // stops trying System32 when the Windows path is not on PATH.
  const row = '"WindowsTerminal.exe","12345","Console","1","98,765 K"\r\n';
  const calls: string[] = [];
  const run = (answers: Record<string, { error?: unknown; stdout?: string }>) => (command: string, args: string[]) => {
    calls.push(command);
    assert.deepEqual(args, ["/FI", "IMAGENAME eq WindowsTerminal.exe", "/FO", "CSV", "/NH"]);
    return answers[command] ?? { error: new Error("ENOENT") };
  };
  assert.equal(windowsTerminalRunning("win32", run({ tasklist: { stdout: row } })), true);
  assert.equal(
    windowsTerminalRunning(
      "win32",
      run({ tasklist: { stdout: "INFORMATION: Es werden keine Tasks ausgeführt.\r\n" } }),
    ),
    false,
  );
  assert.equal(windowsTerminalRunning("win32", run({})), false);
  calls.length = 0;
  assert.equal(
    windowsTerminalRunning("linux", run({ "/mnt/c/Windows/System32/tasklist.exe": { stdout: row.toUpperCase() } })),
    true,
  );
  assert.deepEqual(calls, ["tasklist.exe", "/mnt/c/Windows/System32/tasklist.exe"]);
  assert.equal(
    windowsTerminalRunning("linux", () => {
      throw new Error("spawn failed");
    }),
    false,
  );
});

test(
  "an inferred Windows Terminal split is launched with `wt` alone and says the window was inferred",
  { skip: process.platform === "win32" },
  async (t: TestContext) => {
    // Breaks if: the result of a split in a handed-over shell no longer says the window was inferred (the message
    // names the window from it), the pane's command is not what `wt` is given, or native Windows goes back to
    // the PowerShell bridge, which reported success and opened nothing on the owner's machine (2026-12-07).
    // Stand-in executables on PATH take the place of `wt` and PowerShell.
    const bin = mkdtempSync(join(tmpdir(), "pi-daddy-fake-wt-"));
    // A detached launch holds nothing open, as it must not in Pi; the test keeps its own event loop alive.
    const alive = setInterval(() => {}, 50);
    t.after(() => {
      clearInterval(alive);
      rmSync(bin, { recursive: true, force: true });
    });
    const fake = (name: string) => {
      writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$@" > "${bin}/${name}.args"\n`);
      chmodSync(join(bin, name), 0o755);
    };
    fake("powershell.exe");
    const without = await openTerminalSplit(URL, { PATH: bin }, "win32", { probe: terminal(true) });
    assert.deepEqual([without.ok, without.kind, without.inferred], [false, "wt", undefined]);
    assert.match(without.error!, /wt/, "the command that could not be started is named");
    assert.equal(existsSync(join(bin, "powershell.exe.args")), false, "the bridge is not tried on native Windows");

    fake("wt");
    const direct = await openTerminalSplit(URL, { PATH: bin }, "win32", { probe: terminal(true) });
    assert.deepEqual(direct, { ok: true, kind: "wt", inferred: true });
    // The detached stand-in may still be writing when the launch is reported.
    for (let i = 0; i < 100 && !existsSync(join(bin, "wt.args")); i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(readFileSync(join(bin, "wt.args"), "utf8").trim().split("\n"), [
      ...["-w", "0", "sp", "-V", "-s", "0.38"],
      ...panel,
    ]);
    const named = await openTerminalSplit(URL, { PATH: bin, WT_SESSION: "g" }, "win32", { probe: terminal(false) });
    assert.deepEqual(named, { ok: true, kind: "wt" });
  },
);

test(
  "/dashboard split in a WSL shell without WT_SESSION opens the pane through the host and says which window",
  { skip: process.platform !== "linux" },
  async (t: TestContext) => {
    // Breaks if: the command handler, the real process probe and the real launch stop working together for the
    // case that was reported (a WSL shell handed to Windows Terminal): it printed only the manual command.
    const bin = mkdtempSync(join(tmpdir(), "pi-daddy-fake-host-"));
    const agentDir = mkdtempSync(join(tmpdir(), "pi-daddy-split-agent-"));
    const names = [
      "PATH",
      "WSL_DISTRO_NAME",
      "WT_SESSION",
      "TMUX",
      "WEZTERM_PANE",
      "KITTY_WINDOW_ID",
      "KITTY_LISTEN_ON",
    ];
    const terminals = ["TERM_PROGRAM", "TERMINAL_EMULATOR", "GHOSTTY_RESOURCES_DIR", "SSH_CONNECTION", "SSH_TTY"];
    const savedEnv = { ...process.env };
    t.after(() => {
      for (const k of [...names, ...terminals, "ConEmuPID", "ALACRITTY_WINDOW_ID", "PI_CODING_AGENT_DIR"])
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      rmSync(bin, { recursive: true, force: true });
      rmSync(agentDir, { recursive: true, force: true });
    });
    const script = (name: string, body: string) => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    };
    script("tasklist.exe", `echo '"WindowsTerminal.exe","4242","Console","1","90,000 K"'`);
    script("powershell.exe", `printf '%s\\n' "$@" > "${bin}/powershell.args"`);
    for (const k of [...names, ...terminals, "ConEmuPID", "ALACRITTY_WINDOW_ID"]) delete process.env[k];
    process.env.PATH = bin;
    process.env.WSL_DISTRO_NAME = "Test Ubuntu";
    process.env.PI_CODING_AGENT_DIR = agentDir;
    saveEcosystemConfig({ dashboard: { autoStart: false, autoSplit: false } });

    let dashboard!: Parameters<ExtensionAPI["registerCommand"]>[1];
    const notifications: string[] = [];
    const pi = {
      on() {},
      events: { on() {}, emit() {} },
      registerCommand(_name: string, cmd: typeof dashboard) {
        dashboard = cmd;
      },
    } as unknown as ExtensionAPI;
    const ctx = {
      cwd: agentDir,
      hasUI: true,
      mode: "tui",
      sessionManager: { getSessionId: () => "panel-session" },
      ui: { notify: (msg: string) => void notifications.push(msg), setStatus() {} },
    } as unknown as ExtensionCommandContext;
    const reader = { read: async () => ({ enabled: false }) };
    registerWebDashboard(pi, {
      cwd: agentDir,
      depth: 0,
      episodeId: "ep-wsl-split",
      autoMode: reader,
      reloadLifecycle: { autoMode: { reader, nativeSessionId: "panel-session" } },
    } as unknown as GrantsSession);
    try {
      await dashboard.handler("split", ctx);
      assert.match(
        notifications.at(-1)!,
        /^Opened terminal side panel in the selected tab of the most recently used Windows Terminal window \(http:\/\/127\.0\.0\.1:\d+\/\?token=\w+\)\.$/,
      );
      const url = notifications.at(-1)!.match(/http:\S+token=\w+/)![0];
      const sent = readFileSync(join(bin, "powershell.args"), "utf8").trim().split("\n");
      assert.deepEqual(forwarded({ args: sent }).slice(6), [
        ...["wsl.exe", "--distribution", "Test Ubuntu", "--exec"],
        ...[process.execPath, cli, "panel", url],
      ]);

      // With no Windows Terminal running, the reason is said instead of a bare list of commands.
      script("tasklist.exe", `echo 'INFO: No tasks are running which match the specified criteria.'`);
      await dashboard.handler("split", ctx);
      assert.match(notifications.at(-1)!, /^Terminal auto-split unavailable \(this is a classic console window/);
      assert.match(notifications.at(-1)!, /\n  Another shell: /);
    } finally {
      await dashboard.handler("stop", ctx);
    }
  },
);
