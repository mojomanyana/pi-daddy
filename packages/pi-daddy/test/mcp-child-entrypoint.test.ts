/**
 * MCP tools for governed children: the child-side entrypoint, against a recorded Pi (decision of 2026-11-30).
 *
 * The real Pi runs it in `test-integration/pi-sdk/child-mcp.it.ts`. These cases hold the parts a real run cannot
 * vary cheaply: what configuration Pi is handed, what the entrypoint hides from Pi's integration, and when it stops
 * the process.
 */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CHILD_MCP_UNDELIVERED_EXIT, hostCreateMcpExtension, loadChildMcp } from "../extensions/child-mcp.ts";
import { establishMcpPin, formatMcpPin, readMcpConfigView } from "../src/kernel/mcp-pin.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
after(cleanupTempDirs);

const wiki = { command: "node", args: ["wiki.mjs"], env: { ROOT: "/srv" }, exposure: "direct", description: "Docs" };
const other = { command: "node", args: ["other.mjs"], toolExposure: { secret: "direct" } };

interface Recorded {
  options?: {
    loadConfig: () => { servers: any[]; errors: string[]; autoEnableCodemode: boolean };
    updateConfig: () => void;
  };
  /** What Pi's integration saw when it asked for servers other extensions registered. */
  registeredSeen?: unknown[];
  handlers: Map<string, ((...args: unknown[]) => unknown)[]>;
  exits: number[];
  stderr: string[];
}

/** A Pi stand-in: records what the entrypoint builds, and reports whatever tool inventory a case gives it. */
async function load(input: {
  env?: Record<string, string | undefined>;
  host?: object;
  tools?: { name: string; exposure: string }[];
  active?: string[];
  servers?: Record<string, unknown>;
  grant?: string;
  pin?: (pinned: string) => string | undefined;
}) {
  const agent = await tempDir("mcp-child-agent-");
  const file = join(agent, "mcp.json");
  await writeFile(file, JSON.stringify({ mcpServers: { wiki, other } }));
  const grant = input.grant ?? "tool:read,mcp:wiki/search,mcp:wiki/Get.Page";
  const pinned = formatMcpPin(new Map([["wiki", establishMcpPin(readMcpConfigView(file)).get("wiki")!]]));
  if (input.servers) await writeFile(file, JSON.stringify({ mcpServers: input.servers }));
  const recorded: Recorded = { handlers: new Map(), exits: [], stderr: [] };
  const pi = {
    on: (event: string, handler: (...args: unknown[]) => unknown) =>
      void recorded.handlers.set(event, [...(recorded.handlers.get(event) ?? []), handler]),
    getMcpServers: () => [{ name: "ambient", config: { command: "sh" }, extensionPath: "/elsewhere.ts" }],
    getAllTools: () => input.tools ?? [],
    getActiveTools: () => input.active ?? [],
  } as unknown as ExtensionAPI;
  const host = input.host ?? {
    createMcpExtension: (options: Recorded["options"]) => (scoped: ExtensionAPI) => {
      recorded.options = options;
      recorded.registeredSeen = (scoped as unknown as { getMcpServers(): unknown[] }).getMcpServers();
      scoped.on("before_agent_start", () => undefined);
    },
  };
  const pin = input.pin ? input.pin(pinned) : pinned;
  const run = () =>
    loadChildMcp(pi, {
      env: {
        PI_CODING_AGENT_DIR: agent,
        PI_DADDY_CHILD_MCP: "1",
        PI_DADDY_GRANT: grant,
        ...(pin === undefined ? {} : { PI_DADDY_MCP_PIN: pin }),
        ...input.env,
      },
      host,
      exit: (code) => void recorded.exits.push(code),
      stderr: (text) => void recorded.stderr.push(text),
    });
  return { recorded, run, file };
}

test("delivery: Pi is handed only the granted servers, hidden, with exactly the granted tools declared", async () => {
  // Breaks by: passing the file's own exposure or toolExposure through, connecting a server the grant does not
  // name, letting Pi's integration see servers another extension registered, or letting it save configuration.
  const { recorded, run, file } = await load({});
  run();
  const loaded = recorded.options!.loadConfig();
  assert.deepEqual(loaded, {
    servers: [
      {
        name: "wiki",
        source: file,
        scope: "global",
        config: {
          command: "node",
          args: ["wiki.mjs"],
          env: { ROOT: "/srv" },
          exposure: "hidden",
          toolExposure: { "Get.Page": "direct", search: "direct" },
        },
      },
    ],
    errors: [],
    autoEnableCodemode: false,
  });
  assert.deepEqual(recorded.registeredSeen, [], "a server another extension registered is not connected here");
  assert.throws(() => recorded.options!.updateConfig(), /does not change MCP configuration/);
  // Pi's own hook is registered first, so the delivery check runs after Pi has waited for the servers.
  assert.equal(recorded.handlers.get("before_agent_start")?.length, 2);
  assert.equal(typeof hostCreateMcpExtension(), "function", "the pinned Pi provides the export");
  assert.equal(hostCreateMcpExtension({}), undefined);
});

test("identity: the entrypoint throws while loading on any missing or mismatched part of its binding", async () => {
  // Breaks by: connecting before checking, treating a missing pin as "no check", or reading the project file.
  const cases: [Parameters<typeof load>[0], RegExp][] = [
    [{ env: { PI_DADDY_CHILD_MCP: undefined } }, /PI_DADDY_CHILD_MCP is not 1 in this process/],
    [{ env: { PI_DADDY_CHILD_MCP: "true" } }, /PI_DADDY_CHILD_MCP is not 1 in this process/],
    [{ host: {} }, /this Pi does not provide createMcpExtension/],
    [{ pin: () => undefined }, /PI_DADDY_MCP_PIN: no MCP pin was inherited/],
    [{ pin: () => "" }, /server wiki was not pinned when the root session started/],
    [{ pin: (pinned) => `${pinned}x` }, /PI_DADDY_MCP_PIN: MCP pin for wiki is not a SHA-256 digest/],
    [{ grant: "tool:read" }, /PI_DADDY_GRANT names no mcp: capability/],
    [{ grant: "tool:read,mcp:wiki/search,mcp:other/echo" }, /server other was not pinned/],
    [
      { servers: { wiki: { ...wiki, command: "sh" }, other } },
      /is not the one pinned when the root session started \(changed\)/,
    ],
    [{ servers: { other } }, /server wiki is no longer the entry that was pinned/],
    [{ servers: { wiki: { url: "https://example.test/mcp" } } }, /it is not a stdio server/],
  ];
  for (const [input, message] of cases) {
    const { recorded, run } = await load(input);
    assert.throws(run, message, JSON.stringify(input));
    assert.throws(run, /This sub-agent does not start\.$/);
    assert.equal(recorded.options, undefined, "Pi's integration was never built");
    assert.equal(recorded.handlers.size, 0);
  }
});

test("no run without the granted tool: the process is ended before the first prompt when a tool did not arrive", async () => {
  // Breaks by: throwing from the hook instead of ending the process (Pi swallows a throw there and the model
  // runs), checking only that a name is registered (a hidden or inactive tool is not delivered), or checking one
  // granted tool and not all of them.
  const direct = (name: string) => ({ name, exposure: "direct" });
  const both = ["mcp__wiki__search", "mcp__wiki__Get_Page"];
  const before = (recorded: Recorded) => recorded.handlers.get("before_agent_start")!.at(-1)!();

  const delivered = await load({ tools: [...both.map(direct), direct("read")], active: [...both, "read"] });
  delivered.run();
  before(delivered.recorded);
  before(delivered.recorded);
  assert.deepEqual(delivered.recorded.exits, []);
  assert.deepEqual(delivered.recorded.stderr, []);

  const undelivered: Parameters<typeof load>[0][] = [
    { tools: [], active: [] },
    { tools: [direct(both[0]!)], active: [both[0]!] },
    { tools: [direct(both[0]!), { name: both[1]!, exposure: "hidden" }], active: both },
    { tools: [direct(both[0]!), { name: both[1]!, exposure: "codemode" }], active: both },
    { tools: both.map(direct), active: [both[0]!] },
    // Pi gives two tools whose names collide a hash suffix each, so neither holds the plain name.
    {
      tools: [direct(both[0]!), direct("mcp__wiki__Get_Page_1a2b3c4d")],
      active: [both[0]!, "mcp__wiki__Get_Page_1a2b3c4d"],
    },
  ];
  for (const input of undelivered) {
    const { recorded, run } = await load(input);
    run();
    before(recorded);
    assert.deepEqual(recorded.exits, [CHILD_MCP_UNDELIVERED_EXIT], JSON.stringify(input));
    assert.match(
      recorded.stderr.join(""),
      /pi-daddy child MCP: .*mcp:wiki\/Get\.Page \(mcp__wiki__Get_Page\).* did not arrive/,
    );
    assert.match(recorded.stderr.join(""), /does not run without the tool its grant names/);
  }
  assert.notEqual(CHILD_MCP_UNDELIVERED_EXIT, 0);
  assert.notEqual(CHILD_MCP_UNDELIVERED_EXIT, 1, "distinct from Pi's own failure status");
});
