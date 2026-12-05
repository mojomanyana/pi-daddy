import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "./session.ts";
import { ENV_OFFER_CHAIN, ENV_REQUIRE_DESCRIBE } from "../src/kernel/env-names.ts";

const ALL_DELEGATION_TOOL_NAMES = [
  "delegate",
  "delegate_all",
  "delegate_chain",
  "delegate_describe",
  "delegate_tournament",
  "quick_review",
];

/**
 * Delegation tools the owning parent is offered only when asked for (decision 2026-12-05). In 282 benchmark sessions
 * `delegate_chain` was called 0 times and `delegate_describe` 82 times, every one an extra model call before a
 * `delegate` that binds the definition it selects anyway (bindDescribedDefinitions). `delegate_chain` comes back with
 * PI_DADDY_OFFER_CHAIN=1 or the dashboard's tool switch; `delegate_describe` when PI_DADDY_REQUIRE_DESCRIBE=1 makes
 * a describe a precondition. Child sessions keep whatever their grant activates.
 */
function offeredOnRequest(name: string, root: boolean): boolean {
  if (!root) return false;
  if (name === "delegate_chain") return process.env[ENV_OFFER_CHAIN] !== "1";
  if (name === "delegate_describe") return process.env[ENV_REQUIRE_DESCRIBE] !== "1";
  return false;
}

function setDelegationActive(pi: ExtensionAPI, enabled: boolean, root = false): void {
  const surface = pi as ExtensionAPI & {
    getActiveTools?: () => string[];
    setActiveTools?: (names: string[]) => void;
    getAllTools?: () => Array<{ name: string }>;
  };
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
  for (const name of ALL_DELEGATION_TOOL_NAMES) {
    if (target.includes(name)) active.add(name);
    else active.delete(name);
  }
  surface.setActiveTools([...active]);
}

/** Activate only the delegation tools authorised by the owner-bound session state. */
export function reconcileActiveDelegationTools(pi: ExtensionAPI, session: GrantsSession): void {
  setDelegationActive(pi, session.mayDelegate, session.depth === 0 && !session.ownExecutionId);
}
