/**
 * MCP tools, child side (decision of 2026-11-30): the entrypoint a governed child loads with `-e` when its plan
 * delivered an `mcp:<server>/<tool>` capability.
 *
 * A governed child runs with `--no-extensions`, which also switches off Pi's built-in MCP extension, and Pi's
 * own loader would start every server in `mcp.json` and the project file whatever `--tools` says. This entrypoint
 * builds Pi's MCP integration itself, through the public `createMcpExtension`, with a configuration it controls:
 *
 *  - only the servers this child's grant names, each exactly as the user-level file defines it now, and only if
 *    that is still what the inherited pin says it was when the root session started;
 *  - each server `hidden`, with `direct` exposure for exactly the granted tool names, so nothing else a server
 *    offers is declared or callable, and no server text reaches the system prompt;
 *  - no project file, no server another extension registered, and no write to any configuration file.
 *
 * **A child whose granted tool cannot be delivered does not run without it.** Two mechanisms, because Pi offers
 * two different moments:
 *
 *  1. While Pi LOADS this file, the binding is checked: the switch, the Pi export, the grant, the pin and the file.
 *     Any failure throws, and Pi stops a process whose `-e` extension failed to load before any session exists.
 *  2. Before the FIRST prompt, after Pi has waited for the servers, every granted tool must be registered with
 *     `direct` exposure and be active. A server that did not start, did not connect in time, or does not offer
 *     the tool fails this. Pi swallows a throw from that hook, so the process is ended here, non-zero, with the
 *     reason on stderr, before the model is asked anything.
 *
 * Not covered: a server that connected and later dies. Pi reconnects on the next call from the entry read here;
 * a call that then fails is an error result the child's model sees, and the child continues.
 */
import * as host from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { ENV_CHILD_MCP, ENV_GRANT, ENV_MCP_PIN } from "../src/kernel/env-names.ts";
import { childMcpSwitch } from "../src/kernel/mcp.ts";
import { childMcpBinding, type ChildMcpServer } from "../src/kernel/mcp-delivery.ts";
import { readMcpConfigView } from "../src/kernel/mcp-pin.ts";
import { userMcpConfigPath } from "../src/kernel/project-paths.ts";
import { parseList } from "../src/kernel/propagation.ts";

/** The exit status of a child stopped because a granted MCP tool did not arrive. */
export const CHILD_MCP_UNDELIVERED_EXIT = 70;

type CreateMcpExtension = (options: {
  loadConfig: () => { servers: unknown[]; errors: string[]; autoEnableCodemode: boolean };
  updateConfig: () => void;
}) => ExtensionFactory;

/** Whether a Pi module provides the one supported way to connect a chosen subset of servers. */
export function hostCreateMcpExtension(pi: object = host): CreateMcpExtension | undefined {
  const create = (pi as { createMcpExtension?: unknown }).createMcpExtension;
  return typeof create === "function" ? (create as CreateMcpExtension) : undefined;
}

/** The entries handed to Pi: the pinned stdio fields, hidden, with exactly the granted tools declared. */
export function childMcpServerEntries(servers: readonly ChildMcpServer[], source: string) {
  return servers.map((server) => ({
    name: server.name,
    source,
    scope: "global" as const,
    config: {
      ...server.entry,
      exposure: "hidden" as const,
      toolExposure: Object.fromEntries(server.tools.map((tool) => [tool.tool, "direct" as const])),
    },
  }));
}

/** Granted tools Pi has not registered as declared-to-the-model tools, by Pi name. */
export function undeliveredMcpTools(
  pi: Pick<ExtensionAPI, "getAllTools" | "getActiveTools">,
  servers: readonly ChildMcpServer[],
): string[] {
  const active = new Set(pi.getActiveTools());
  const direct = new Set(
    pi
      .getAllTools()
      .filter((tool) => tool.exposure === "direct")
      .map((tool) => tool.name),
  );
  return servers
    .flatMap((server) => server.tools)
    .filter((tool) => !direct.has(tool.piName) || !active.has(tool.piName))
    .map((tool) => `mcp:${tool.server}/${tool.tool} (${tool.piName})`);
}

export interface ChildMcpPorts {
  env: NodeJS.ProcessEnv;
  host: object;
  /** Ends the process. Injected so a test can observe the stop without dying. */
  exit: (code: number) => void;
  stderr: (text: string) => void;
}

export function loadChildMcp(pi: ExtensionAPI, ports: Partial<ChildMcpPorts> = {}): void {
  const env = ports.env ?? process.env;
  const exit = ports.exit ?? ((code: number) => process.exit(code));
  const stderr = ports.stderr ?? ((text: string) => void process.stderr.write(text));
  const stop = (why: string) => new Error(`pi-daddy child MCP: ${why}. This sub-agent does not start.`);

  if (!childMcpSwitch(env[ENV_CHILD_MCP]).enabled)
    throw stop(`${ENV_CHILD_MCP} is not 1 in this process, so no MCP server is started`);
  const create = hostCreateMcpExtension(ports.host ?? host);
  if (!create)
    throw stop("this Pi does not provide createMcpExtension, so a chosen set of servers cannot be connected");
  const path = userMcpConfigPath(env);
  // The grant and the pin are read once, here, before any other entrypoint can republish the environment.
  const binding = childMcpBinding({
    grant: parseList(env[ENV_GRANT]),
    pinRaw: env[ENV_MCP_PIN],
    view: readMcpConfigView(path),
  });
  if ("refusal" in binding) throw stop(binding.refusal);
  const servers = childMcpServerEntries(binding.servers, path);

  // Pi's integration also connects servers other extensions registered. A governed child connects the granted
  // servers and no others, so that list is answered as empty for this one consumer.
  const scoped = new Proxy(pi, {
    get(target, property) {
      if (property === "getMcpServers") return () => [];
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  void create({
    loadConfig: () => ({ servers, errors: [], autoEnableCodemode: false }),
    // Nothing in a governed child may rewrite the operator's configuration.
    updateConfig: () => {
      throw new Error("pi-daddy child MCP: a governed sub-agent does not change MCP configuration");
    },
  })(scoped);

  // Registered AFTER Pi's own hook, which waits for the servers, so this reads the settled inventory.
  pi.on("before_agent_start", () => {
    const missing = undeliveredMcpTools(pi, binding.servers);
    if (missing.length === 0) return;
    stderr(
      `pi-daddy child MCP: ${missing.join(", ")} did not arrive: the server did not start, did not connect in ` +
        "time, or does not offer the tool under that name. This sub-agent stops here and does not run without " +
        "the tool its grant names.\n",
    );
    exit(CHILD_MCP_UNDELIVERED_EXIT);
  });
}

export default function childMcp(pi: ExtensionAPI): void {
  loadChildMcp(pi);
}
