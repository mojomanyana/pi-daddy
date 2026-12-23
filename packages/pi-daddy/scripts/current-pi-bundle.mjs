// Run in the disposable CI profile with the separately installed Pi CLI on PATH.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compareStableVersions } from "../src/kernel/stable-version.ts";
import release from "../src/products/ecosystem-release.json" with { type: "json" };

const profile = process.env.PI_CODING_AGENT_DIR;
const cli = process.env.DADDY_TEST_PI_CLI;
assert.ok(profile && cli, "Set an empty PI_CODING_AGENT_DIR and DADDY_TEST_PI_CLI");
const settings = join(profile, "settings.json");
assert.ok(!existsSync(settings), "This check needs an empty profile");
mkdirSync(profile, { recursive: true });
const managed = join(profile, "npm");
const modules = join(managed, "node_modules");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const daddy = join(modules, "pi-daddy");
const version = () => json(join(daddy, "package.json")).version;
const setup = () => execFileSync(process.execPath, [join(daddy, "dist/cli.js"), "setup"], { stdio: "inherit" });
const pi = (...args) => execFileSync(process.execPath, [cli, ...args], { stdio: "inherit" });
const expected = release.normalCliInstalls.map((name) => "npm:" + name).sort();
const sources = () => json(settings).packages.map((p) => typeof p === "string" ? p : p.source).sort();
const filters = { extensions: ["extensions/grants.ts"] };

pi("install", "npm:pi-daddy");
const current = version();
setup();
assert.deepEqual(sources(), expected);
const config = json(settings);
config.packages = release.normalCliInstalls.map((name) => {
  const installed = json(join(modules, name, "package.json")).version;
  const source = "npm:" + name + "@" + installed;
  return name === "pi-daddy" ? { source, ...filters } : source;
});
writeFileSync(settings, JSON.stringify(config));
setup();
assert.deepEqual(sources(), expected);
assert.deepEqual(json(settings).packages.find((p) => p.source === "npm:pi-daddy"), { source: "npm:pi-daddy", ...filters });

process.env.PI_OFFLINE = "1";
const sdkUrl = pathToFileURL(resolve(dirname(cli), "../index.js")).href;
const sdk = await import(sdkUrl);
const client = new sdk.RpcClient({ cliPath: cli, args: ["--offline", "--no-session", "--no-approve"] });
const notices = [];
client.onEvent((event) => {
  if (event.type === "extension_ui_request" && event.method === "notify") notices.push(event.message);
});
try {
  await client.start();
  const commands = async () => (await client.getCommands()).map((c) => c.name);
  assert.ok((await commands()).includes("bookie-task"));
  const first = (await client.getState()).sessionId;
  await client.newSession();
  const next = (await client.getState()).sessionId;
  assert.ok(first && next && first !== next);
  assert.ok((await commands()).includes("bookie-task"));
  assert.equal(await client.prompt("/bookie-distill"), "handled");
  assert.ok(notices.some((n) => n.includes("active managed project memory session") || n.includes("No managed Bookie vault")));
  assert.equal(await client.prompt("/dashboard"), "handled");
  const message = notices.find((n) => n.includes("Browser: "));
  assert.ok(message, "Dashboard command must return its URL");
  const url = new URL(message.match(/Browser: (\S+)/)[1]);
  url.pathname = "/api/state";
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  assert.ok(response.ok);
  assert.equal((await response.json()).sessionId, next);
  if (process.env.DADDY_TEST_TMUX === "1") {
    const tmux = (...args) => execFileSync("tmux", args, { encoding: "utf8" }).trim();
    const panes = () => tmux("list-panes", "-F", "#{pane_id}").split("\n");
    const before = new Set(panes());
    assert.equal(await client.prompt("/dashboard split"), "handled");
    const deadline = Date.now() + 12000;
    let rendered = false;
    let lastPane = "";
    do {
      const fresh = panes().filter((pane) => !before.has(pane));
      assert.ok(fresh.length <= 1, "Dashboard must open only one new pane");
      if (fresh.length === 1) {
        lastPane = tmux("capture-pane", "-p", "-t", fresh[0]);
        rendered =
          lastPane.includes("TERMINAL SIDE PANEL") ||
          (lastPane.includes("PI DADDY") && (lastPane.includes("Overview") || lastPane.includes("Current session")));
      }
      if (!rendered) await new Promise((done) => setTimeout(done, 150));
    } while (!rendered && Date.now() < deadline);
    assert.ok(rendered, `The installed dashboard must render inside the new pane; captured:\n${lastPane}`);
  }
  await client.prompt("/dashboard stop");
} finally {
  await client.stop();
}

const { session } = await sdk.createAgentSession({ agentDir: profile, sessionManager: sdk.SessionManager.inMemory() });
try {
  await session.bindExtensions({ mode: "rpc" });
  assert.ok(session.getAllTools().some((tool) => tool.name === "research_sources"), "Scout tools must load");
  const runner = session.extensionRunner;
  await runner.emit({ type: "tool_execution_start", toolName: "edit", toolCallId: "edit", args: { path: "fixture.ts" } });
  await runner.emit({ type: "tool_execution_end", toolName: "edit", toolCallId: "edit", result: { content: [] }, isError: false });
  const settlement = await runner.emitBoundary({ type: "agent_before_settle", outcome: "completed" }, () => ({
    contextEntries: [], contextMessages: [], llmMessages: [], pendingMessages: [], canContinue: true,
  }));
  assert.ok(settlement.entries.some((entry) => entry.customType === "principal-verify-before-settle"));

} finally {
  session.dispose();
}
// Exercise Bookie's installed receipt lifecycle with synthetic data and its real reset callback.
const bookieHooks = new Map();
// A standalone Node import needs the Pi SDK alias that the extension loader supplies in the real session above.
const sdkAlias = registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === "@earendil-works/pi-coding-agent" ? sdkUrl : specifier, context);
  },
});
let createBookieContextFilter;
try {
  ({ createBookieContextFilter } = await import(pathToFileURL(join(modules, "pi-bookie/dist/context-filter.js")).href));
} finally {
  sdkAlias.deregister();
}
const filter = createBookieContextFilter({ on: (event, handler) => bookieHooks.set(event, handler) });
const content = [{ type: "text", text: "bundle fixture receipt" }];
const message = { role: "toolResult", toolCallId: "fixture", toolName: "bookie_read", content };
filter.remember("fixture", { content }, async () => {});
const replay = async () => (await bookieHooks.get("context")({ messages: [message] })).messages[0].content;
assert.deepEqual(await replay(), content);
await bookieHooks.get("session_start")();
assert.match((await replay())[0].text, /reference-only/);

// Exercise the production Harness entry point in the installed package with no global CLI.
const oldPath = process.env.PATH;
try {
  process.env.PATH = "";
  const { harness, saveHarvestedEval } = await import(pathToFileURL(join(daddy, "dist/products/session-harvest.js")).href);
  const engine = harness();
  const signal = { thrashDetected: false, reviewBlocker: true, userSteered: false, toolFailedAndEdited: false };
  const sample = saveHarvestedEval(signal);
  assert.equal(sample.saved, true);
  assert.equal(sample.reused, false);
  assert.equal(sample.path, join(profile, "pi-daddy", "harvested-evals", "synthetic-v2", sample.scenarioId, "tests", "specification.yaml"));
  assert.equal(sample.via, "skill-harness");
  const spec = engine.parseSpec(readFileSync(sample.path, "utf8"), sample.path);
  assert.deepEqual(spec.scenarios.map((scenario) => scenario.id), [sample.scenarioId]);
  assert.equal(saveHarvestedEval(signal).reused, true);
  // Check the separately installed CLI as well, without relying on a global executable.
  const root = join(modules, "skill-harness");
  const entry = json(join(root, "package.json")).bin["skill-harness"];
  execFileSync(process.execPath, [join(root, entry), "--help"], { stdio: "pipe" });
} finally {
  if (oldPath === undefined) delete process.env.PATH;
  else process.env.PATH = oldPath;
}
// Restore older bytes without changing Pi's managed source. A no-op update cannot pass.
const previous = "1.1.2";
delete process.env.PI_OFFLINE;
assert.ok(compareStableVersions(current, previous) > 0, "The published release must be newer than the upgrade fixture");
execFileSync("npm", ["install", "--no-audit", "--no-fund", "pi-daddy@" + previous], {
  cwd: managed, stdio: "inherit", shell: process.platform === "win32",
});
assert.equal(version(), previous);
pi("update", "--extensions");
assert.equal(version(), current);
console.log("Verified pi update --extensions:", previous, "->", current);
assert.deepEqual(sources(), expected);

console.log("Clean install, migration, update, dashboard and companion checks passed.");
