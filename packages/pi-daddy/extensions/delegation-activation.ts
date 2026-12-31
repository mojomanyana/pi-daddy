import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "./session.ts";
import { ENV_OFFER_TOOLS, ENV_REQUIRE_DESCRIBE } from "../src/kernel/env-names.ts";
import { featureOn } from "./features.ts";

const ALL_DELEGATION_TOOL_NAMES = [
  "delegate",
  "delegate_all",
  "delegate_describe",
  "delegate_tournament",
  "quick_review",
];

/**
 * Delegation tools the owning parent is offered only when asked for (decisions 2026-12-05 and 2026-12-11). In 282
 * benchmark sessions `delegate_describe` was called 82 times, every one an extra model call before a `delegate` that
 * binds the definition it selects anyway (bindDescribedDefinitions). `delegate_tournament` runs several builds of
 * one task; no benchmark measured it, so it is offered when the `tournament` feature is on in the dashboard's
 * settings. Asked for means named in PI_DADDY_OFFER_TOOLS or in Pi's own `--tools` list; `delegate_describe` is also
 * offered when PI_DADDY_REQUIRE_DESCRIBE=1 makes a describe a precondition. Child sessions keep whatever their grant
 * activates. (`delegate_chain` was removed in 2.0.0.)
 */
const ON_REQUEST = new Set(["delegate_describe", "delegate_tournament"]);
/** Left to Pi's tool_search in the owning parent when it is on; a search that found one keeps it active. */
const ON_DEMAND = new Set(["delegate", "delegate_all", "quick_review"]);

/** Whether the operator named the tool: in PI_DADDY_OFFER_TOOLS, or in the `--tools`/`-t` list Pi was started with. */
export function askedForTool(name: string, env = process.env, argv = process.argv): boolean {
  const names = (list: string | undefined) => (list ?? "").split(",").map((item) => item.trim());
  if (names(env[ENV_OFFER_TOOLS]).includes(name)) return true;
  return argv.some((arg, i) => (arg === "--tools" || arg === "-t") && names(argv[i + 1]).includes(name));
}

function offeredOnRequest(name: string, root: boolean): boolean {
  if (!root || !ON_REQUEST.has(name)) return false;
  if (name === "delegate_describe" && process.env[ENV_REQUIRE_DESCRIBE] === "1") return false;
  if (name === "delegate_tournament" && featureOn("tournament")) return false;
  return !askedForTool(name);
}

type ToolSurface = ExtensionAPI & {
  getActiveTools?: () => string[];
  setActiveTools?: (names: string[]) => void;
  getAllTools?: () => Array<{ name: string }>;
};

function setDelegationActive(pi: ExtensionAPI, enabled: boolean, root = false, off?: ReadonlySet<string>): void {
  const surface = pi as ToolSurface;
  if (!surface.getActiveTools || !surface.setActiveTools) return;
  const active = new Set(surface.getActiveTools());
  const registered = surface.getAllTools
    ? new Set(surface.getAllTools().map((t) => t.name))
    : new Set(ALL_DELEGATION_TOOL_NAMES);
  // Expose all eligible delegation tools from Turn 1 in both Standard and Ambitious modes.
  // Set PI_DADDY_LEAN_TOOLS=1 explicitly to opt into lean Turn-1 (only `delegate`).
  const lean = process.env.PI_DADDY_LEAN_TOOLS === "1";
  const target = enabled
    ? lean
      ? ["delegate"]
      : ALL_DELEGATION_TOOL_NAMES.filter((name) => registered.has(name) && !offeredOnRequest(name, root))
    : [];
  const onDemand = root && enabled && active.has("tool_search");
  for (const name of ALL_DELEGATION_TOOL_NAMES) {
    if (onDemand && ON_DEMAND.has(name) && !askedForTool(name)) continue;
    if (target.includes(name) && !off?.has(name)) active.add(name);
    else active.delete(name);
  }
  surface.setActiveTools([...active]);
}

/** Activate only the delegation tools authorised by the owner-bound session state. */
export function reconcileActiveDelegationTools(pi: ExtensionAPI, session: GrantsSession): void {
  const root = session.depth === 0 && !session.ownExecutionId;
  setDelegationActive(pi, session.mayDelegate, root, session.reloadLifecycle?.toolsOff);
}

/**
 * The final review is asked for as a `delegate` call, so a request that may owe one starts with that tool, also when
 * tool_search would have loaded it later.
 */
export function offerDelegateForReview(pi: ExtensionAPI, session: GrantsSession): void {
  const surface = pi as ToolSurface;
  if (!session.mayDelegate || session.depth !== 0 || session.ownExecutionId) return;
  const active = surface.getActiveTools?.() ?? [];
  if (!active.includes("tool_search") || active.includes("delegate")) return;
  if (surface.getAllTools?.().some((tool) => tool.name === "delegate"))
    surface.setActiveTools?.([...active, "delegate"]);
}
