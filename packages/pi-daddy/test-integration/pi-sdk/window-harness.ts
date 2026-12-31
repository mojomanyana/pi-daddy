/**
 * A real Pi window in RPC mode on a small computer of its own (`test/kept-words-harness.ts`), with Daddy and real
 * sub-agents. Model-free: `provider` is the extension with the scripted local provider for the window and for them.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { livesIn, world } from "../../test/kept-words-harness.ts";
import { MODEL, PROVIDER } from "./scripted-provider.ts";

const started: ChildProcess[] = [];
after(() => {
  for (const child of started) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
});
const cli =
  process.env.DADDY_TEST_PI_CLI ??
  fileURLToPath(new URL("./cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));
const daddy = fileURLToPath(new URL("../../extensions/grants.ts", import.meta.url));
const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";

/** Sub-agents are started as `pi`: the same Pi with the scripted provider. Daddy's own arguments follow. */
export async function computer(provider: string): Promise<string> {
  const root = await world(),
    bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(root, "agent", "settings.json"),
    JSON.stringify({ defaultProjectTrust: "always", enableAnalytics: false, retry: { enabled: false } }),
  );
  writeFileSync(
    join(bin, "pi"),
    `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(cli)} -e ${quote(provider)} "$@"\n`,
  );
  chmodSync(join(bin, "pi"), 0o700);
  writeFileSync(join(bin, "pi.cmd"), '@echo off\r\n"%dp0%\\cli-wrapper.mjs" %*\r\n');
  writeFileSync(
    join(bin, "cli-wrapper.mjs"),
    `process.argv.splice(1,1,${JSON.stringify(cli)},'-e',${JSON.stringify(provider)});\n` +
      `await import(${JSON.stringify(pathToFileURL(cli).href)});\n`,
  );
  return root;
}

/** A window in RPC mode. It is up when it answers, and it closes when its input ends. */
export async function openWindow(
  root: string,
  provider: string,
  env: NodeJS.ProcessEnv = {},
  session = ["--no-session"],
  tools = "read,delegate",
) {
  const own = ["SystemRoot", "COMSPEC", "WINDIR", "PATHEXT", "PROGRAMFILES"];
  const options = ["--no-extensions", "--no-mcp", "--no-skills", "--no-context-files", "--no-prompt-templates"];
  const model = ["--tools", tools, "--provider", PROVIDER, "--model", MODEL];
  const child = spawn(
    process.execPath,
    [cli, "--mode", "rpc", ...session, ...options, "-e", provider, "-e", daddy, ...model],
    {
      windowsHide: true,
      cwd: join(root, "project"),
      env: {
        ...Object.fromEntries(own.filter((key) => process.env[key]).map((key) => [key, process.env[key]])),
        ...livesIn(root),
        PATH: [join(root, "bin"), dirname(process.execPath), process.env.PATH].join(delimiter),
        PI_OFFLINE: "1",
        PI_SKIP_VERSION_CHECK: "1",
        PI_DADDY_AUTO_MODE: "0",
        PI_DADDY_ACTIVITY_CONTENT: "on",
        ...env,
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  started.push(child);
  let output = "";
  const more = new Set<() => void>();
  for (const stream of [child.stdout!, child.stderr!])
    stream.setEncoding("utf8").on("data", (text: string) => {
      output += text;
      for (const check of more) check();
    });
  const ended = once(child, "close");
  const says = (what: RegExp) =>
    Promise.race([
      new Promise<void>((done) => {
        const check = () => {
          if (!what.test(output)) return;
          more.delete(check);
          done();
        };
        more.add(check);
        check();
      }),
      ended.then(() => assert.fail(`the window ended early\n${output}`)),
    ]);
  const send = (command: object) => child.stdin!.write(`${JSON.stringify(command)}\n`);
  send({ id: "up", type: "get_state" });
  await says(/"id":"up"/);
  return {
    send,
    /** Everything that the window has sent so far. */
    sent: () => output,
    ask: (message: string) => send({ id: "ask", type: "prompt", message }),
    answered: () => says(/"type":"agent_settled"/),
    says,
    async close() {
      child.stdin!.end();
      await ended;
      assert.equal(child.exitCode, 0, output);
      return output;
    },
    async kill() {
      child.kill("SIGKILL");
      await ended;
    },
  };
}
