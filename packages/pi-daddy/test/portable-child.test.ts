/** Unit tests for portable cross-OS child runner (macOS/Windows) and ecosystem.json config/locator. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative } from "node:path";
import { runPiCandidate } from "../extensions/tournament-candidate.ts";
import { runningPi, runPortableChild } from "../src/executors/portable-child.ts";
import {
  loadEcosystemConfig,
  readPanelLocator,
  removePanelLocator,
  resolveEcosystemModelTier,
  saveEcosystemConfig,
  writePanelLocator,
} from "../src/kernel/ecosystem-config.ts";

test("runPortableChild executes commands cross-platform and streams stdout to onObservation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-daddy-portable-"));
  try {
    let observed = "";
    const res = await runPortableChild({
      executionId: "ex-1",
      command: process.execPath,
      args: ["-e", "process.stdout.write('hello-portable')"],
      cwd: dir,
      env: process.env,
      ownershipDir: join(dir, "own"),
      captureStdout: true,
      onObservation: (stream, bytes) => {
        if (stream === "stdout") observed += Buffer.from(bytes).toString("utf8");
      },
    });
    assert.equal(res.code, 0);
    assert.equal(res.text, "hello-portable");
    assert.equal(observed, "hello-portable");
    assert.equal(res.cleanup.state, "settled");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Breaks if a sub-agent or a tournament candidate runs another installed Pi than the main session, or if the user's own
// `pi` launcher, which may add a provider or a setting, is passed over.
test("a sub-agent starts with the running Pi, except where `pi` is the user's own launcher", async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pi-daddy-running-")));
  const [script, path] = [process.argv[1], process.env.PATH];
  t.after(() => {
    process.argv[1] = script!;
    process.env.PATH = path;
    rmSync(root, { recursive: true, force: true });
  });
  const answer = (text: string) =>
    `console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop", ` +
    `content: [{ type: "text", text: ${JSON.stringify(text)} }] } }));\n`;
  const install = (name: string) => {
    const cli = join(root, name, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
    mkdirSync(dirname(cli), { recursive: true });
    writeFileSync(cli, "#!/usr/bin/env node\n" + answer(name), { mode: 0o755 });
    return cli;
  };
  /** A folder of PATH whose `pi` starts `cli`; `more` is what the user's own launcher adds. */
  const launcher = (name: string, cli: string, more = "") => {
    const bin = join(root, name);
    mkdirSync(bin);
    if (process.platform === "win32")
      writeFileSync(join(bin, "pi.cmd"), `@ECHO off\r\nnode "%~dp0\\${relative(bin, cli)}" ${more}%*\r\n`);
    else if (more) writeFileSync(join(bin, "pi"), `#!/bin/sh\nexec node "${cli}" ${more}"$@"\n`, { mode: 0o755 });
    else symlinkSync(cli, join(bin, "pi"));
    return bin;
  };
  const running = install("running");
  const other = install("other");
  const system = join(root, "system");
  mkdirSync(join(system, "pi"), { recursive: true });
  const node = dirname(process.execPath);
  const candidate = async () =>
    (await runPiCandidate({ task: "x", approach: "y", worktree: root, thinking: "low", timeoutMs: 20_000 })).summary;

  process.argv[1] = running;
  if (process.platform !== "win32") {
    // pnpm writes a script where npm makes a link.
    mkdirSync(join(root, "pnpm"));
    writeFileSync(join(root, "pnpm", "pi"), `#!/bin/sh\nexec node  "${other}" "$@"\n`, { mode: 0o755 });
    process.env.PATH = join(root, "pnpm");
    assert.equal(runningPi(), running, "another Pi, installed by pnpm");
  }
  process.env.PATH = [system, launcher("npm", other)].join(delimiter);
  assert.equal(runningPi(), running, "another installed Pi comes first on PATH");
  assert.equal(await candidate(), "running");
  process.env.PATH = [system, launcher("own", other, "--provider mine "), launcher("npm-2", running), node].join(
    delimiter,
  );
  assert.equal(runningPi(), undefined, "the user's own launcher");
  if (process.platform !== "win32") assert.equal(await candidate(), "other");
  else {
    // Windows cannot run it as a job. Passing it over could drop what it adds, so the reason has to say what to do.
    const refused = await runPortableChild({
      executionId: "own-launcher",
      command: "pi",
      args: [],
      cwd: root,
      env: process.env,
      ownershipDir: join(root, "job"),
    });
    assert.equal(refused.cleanup.state, "not-started");
    assert.ok(refused.spawnError?.startsWith(join(root, "own", "pi.cmd") + " is not Pi's installed launcher."));
    assert.match(refused.spawnError ?? "", /pi\.exe, so put the folder of the installed Pi first on PATH/);
  }
  process.env.PATH = system;
  assert.equal(runningPi(), running, "no `pi` on PATH at all");
  process.argv[1] = join(root, "host.js");
  writeFileSync(process.argv[1], "");
  assert.equal(runningPi(), undefined, "a host that embeds Pi has no cli.js to start");
});

test("ecosystem.json config & panel auto-attach locator round-trip cleanly with env precedence", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-daddy-eco-cfg-"));
  const env: NodeJS.ProcessEnv = { PI_CODING_AGENT_DIR: dir };
  try {
    saveEcosystemConfig({ models: { fast: "f/fast", strong: "f/strong" }, escalation: { auto: true } }, env);
    assert.equal(loadEcosystemConfig(env).models?.strong, "f/strong");
    assert.equal(resolveEcosystemModelTier("strong", env), "f/strong");
    assert.equal(
      resolveEcosystemModelTier("strong", { ...env, PI_ECO_MODEL_STRONG: "override/model" }),
      "override/model",
    );

    writePanelLocator(
      {
        url: "http://127.0.0.1:45123/?token=abc",
        port: 45123,
        pid: process.pid,
        cwd: dir,
        startedAt: "2026-11-24T00:00:00Z",
      },
      env,
    );
    const found = readPanelLocator(dir, env);
    assert.equal(found?.url, "http://127.0.0.1:45123/?token=abc");
    removePanelLocator(dir, process.pid, env);
    assert.equal(readPanelLocator(dir, env), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
