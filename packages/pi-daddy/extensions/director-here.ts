/**
 * Does the package Director lead this window? Then it alone speaks to the user, and Daddy says nothing of its own except
 * warnings, errors and that governance is off. Director registers its answer while it is loaded, so the order of the
 * packages plays no part. Asked each time and never kept: it may stay out of the next conversation in the same window.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ENV_VERBOSE } from "../src/kernel/env-names.ts";

type Host = Partial<Pick<ExtensionAPI, "events" | "getAllTools">>;
type Window = { depth?: number; ownExecutionId?: string; ownerBound?: boolean };
type Level = "info" | "warning";
type Director = { leads?: () => boolean; tell?: (text: string, level: Level) => boolean };

export const directorHere = (pi: Host, session: Window | undefined): boolean => leader(pi, session) !== undefined;

/** Has Director say a line to the user. False when it does not lead, cannot do that yet or does not take the line. */
export function tellDirector(pi: Host, session: Window | undefined, text: string, level: Level): boolean {
  try {
    return leader(pi, session)?.tell?.(text, level) === true;
  } catch {
    return false;
  }
}

function leader(pi: Host, session: Window | undefined): Director | undefined {
  // Only the main window. After /new and /reload it finds the depth that it published for its sub-agents, and takes it
  // for its own until session_start has bound it. A real sub-agent also has an execution id.
  if (!session || session.ownExecutionId || (session.depth !== 0 && session.ownerBound !== false)) return undefined;
  let here: Director | undefined;
  const reply = (answer: Director) => {
    // Caught here, or Pi's event bus would print it.
    try {
      here = answer.leads === undefined || answer.leads() === true ? answer : undefined;
    } catch {
      here = undefined;
    }
  };
  try {
    pi.events?.emit?.("principal:director:v1", { version: 1, reply });
  } catch {
    return undefined;
  }
  return here;
}

/** The ordinary start lines are left out, unless the user asked for the full report. */
export const quietStart = (pi: Host, session: Window | undefined): boolean =>
  process.env[ENV_VERBOSE] !== "1" && directorHere(pi, session);

/**
 * Is this the tool with which Director starts its sub-agents? It does that with `delegate`, so under this session's
 * grant and ledger, and Daddy does not refuse it as it refuses other tools of that name. It comes from the same package
 * as Director's `steps`.
 */
export function directorsTool(pi: Host, session: Window, toolName: string): boolean {
  if (toolName !== "subagent" || !directorHere(pi, session)) return false;
  const tools = pi.getAllTools?.() ?? [];
  const from = (name: string) => tools.find((tool) => tool.name === name)?.sourceInfo?.path;
  return from("subagent") !== undefined && from("subagent") === from("steps");
}

/** Daddy's entries in the status line. When Director leads, those that Daddy wrote before go too. */
export function showStatus(
  pi: Host,
  session: Window,
  ui: { setStatus(key: string, text: string | undefined): void },
  entries: Record<string, string | undefined>,
): void {
  const quiet = directorHere(pi, session);
  for (const [key, text] of Object.entries(entries)) ui.setStatus(key, quiet ? undefined : text);
}
