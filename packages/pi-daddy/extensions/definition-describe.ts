/** Read-only handshake with the exact immutable definition dispatched by this extension instance. */
import { publicEvidenceCall } from "./public-evidence.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ceilingForDefinition, digestDefinition } from "../src/kernel/definitions.ts";
import { ENV_REQUIRE_DESCRIBE } from "../src/kernel/env-names.ts";
import { definitionContextContract } from "../src/kernel/context-handoff.ts";
import { maySpawnDefinition } from "../src/kernel/delegate.ts";
import { replaySafeCeiling } from "../src/kernel/replay-safe.ts";
import { hostModel, liveParentTools } from "./parent-tool-host.ts";
import { describeChildMcp } from "./child-mcp-host.ts";
import type { GrantsSession } from "./session.ts";
import type { ReloadLifecycle } from "./reload-environment.ts";
import { assertDelegationAuthority } from "./delegation-authority.ts";

export const definitionIdDescription =
  "Optional. Omit to use this session's last description of the named agent, or its current selection by default.";

class DefinitionInputError extends Error {}

/** Provenance of the ID checked for this call. Only a successful describe creates a remembered ID. */
export type DefinitionIdSource = "supplied" | "remembered" | "selected";
/**
 * The definitionId a delegation was checked against, and its source. Returned in tool result details only: the
 * ledger schema stays compatible with independently released readers; richer evidence needs an optional contract.
 */
export interface DefinitionBinding {
  definitionId: string;
  source: DefinitionIdSource;
}

/**
 * Bind each named agent independently before admission. Explicit and previously described IDs are
 * preconditions: a stale one must fail instead of silently following a changed selection. The default
 * fallback reads this call's selected definition and leaves the session's describe memory untouched.
 */
export function bindDescribedDefinitions<T extends { agent?: string; definitionId?: string }>(
  session: GrantsSession,
  specs: readonly T[],
): { specs: T[]; bindings: Array<DefinitionBinding | undefined> } {
  const described = session.reloadLifecycle?.describedDefinitions;
  const requireExplicitDescribe = process.env[ENV_REQUIRE_DESCRIBE] === "1";
  const bindings = specs.map((spec): DefinitionBinding | undefined => {
    if (spec.definitionId !== undefined) return { definitionId: spec.definitionId, source: "supplied" };
    const remembered = spec.agent === undefined ? undefined : described?.get(spec.agent);
    if (remembered !== undefined) return { definitionId: remembered, source: "remembered" };
    // Auto-pin the current discovered definitionId so models do not hit a 2-step describe refusal.
    if (!requireExplicitDescribe && spec.agent !== undefined) {
      const current = session.definitions.get(spec.agent)?.definitionId;
      if (current) return { definitionId: current, source: "selected" };
    }
    return undefined;
  });
  return {
    specs: specs.map((spec, index) => {
      const binding = bindings[index];
      return binding && spec.definitionId === undefined ? { ...spec, definitionId: binding.definitionId } : spec;
    }),
    bindings,
  };
}

/** A new, resumed or forked session, or a move in the session tree, has not seen this session's describes. */
export function forgetDescribedDefinitions(lifecycle: ReloadLifecycle): void {
  delete lifecycle.describedDefinitions;
}

export function assertDefinitionIdentity(
  session: GrantsSession,
  spec: { agent?: string; definitionId?: string },
  source: DefinitionIdSource = "supplied",
): void {
  if (spec.agent !== undefined && !spec.agent.trim() && spec.definitionId === undefined)
    throw new DefinitionInputError(
      "Delegation agent is blank. Name a selected agent or omit agent for an anonymous child.",
    );
  const definition = spec.agent ? session.definitions.get(spec.agent) : undefined;
  if (spec.definitionId !== undefined) {
    if (!spec.agent?.trim())
      throw new DefinitionInputError(
        "Missing delegation agent: definitionId does not select an agent. Name the agent. No definition was selected.",
      );
    if (!definition && source === "supplied")
      throw new DefinitionInputError(
        `Delegation agent ${JSON.stringify(spec.agent)} is not in the current selected definitions. ` +
          "Use the exact agent name returned by delegate_describe; refreshing an ID cannot correct a wrong agent name.",
      );
    if (definition?.definitionId !== spec.definitionId) {
      const prefix = `Definition snapshot changed or is unavailable for agent ${JSON.stringify(spec.agent)}: `;
      if (source === "selected")
        throw new DefinitionInputError(
          prefix + "the selection changed during this call. Inspect it with delegate_describe.",
        );
      if (source === "remembered")
        throw new DefinitionInputError(
          prefix + "it changed since this session described it. Describe it again with delegate_describe.",
        );
      throw new DefinitionInputError(
        prefix +
          "the supplied definitionId does not match its current selection. " +
          "Describe it again with delegate_describe and omit the ID.",
      );
    }
  }
  if (definition?.binding && !spec.definitionId)
    throw new DefinitionInputError(
      `Principal delegation for agent ${JSON.stringify(spec.agent)} has no described definition. ` +
        "Describe it first with delegate_describe.",
    );
}

/** Call only before any operation admission; downstream identity rechecks cannot assert this boundary. */
export function assertDefinitionInputsBeforeAdmission(
  session: GrantsSession,
  specs: readonly { agent?: string; definitionId?: string }[],
  bindings: readonly (DefinitionBinding | undefined)[] = [],
): void {
  try {
    for (const [index, spec] of specs.entries()) assertDefinitionIdentity(session, spec, bindings[index]?.source);
  } catch (error) {
    if (!(error instanceof DefinitionInputError)) throw error;
    error.message +=
      " This call stopped before operation admission; it started no child. " +
      "This does not establish whether an earlier call used the same operation ID.";
    throw error;
  }
}

export function registerDefinitionDescribe(pi: ExtensionAPI, session: GrantsSession): void {
  pi.registerTool({
    name: "delegate_describe",
    label: "Describe a governed definition",
    defaultActive: false,
    description:
      "Read the exact selected definition identity, context ceiling/default and Principal binding before delegation. " +
      "Binds its definitionId to this agent's later delegations in this session. Starts no child and grants nothing.",
    parameters: Type.Object({ agent: Type.String() }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const lifecycle = session.reloadLifecycle;
      assertDelegationAuthority(session);
      await session.ensureDefinitions?.();
      if (!maySpawnDefinition(session.ownGrant, params.agent))
        throw Error("definition is outside this session's grant");
      const definition = session.definitions.get(params.agent);
      if (!definition?.definitionId)
        throw Error("selected definition is unavailable; reload after correcting discovery");
      const mcpTools = describeChildMcp(session, ceilingForDefinition(definition).capabilities);
      const details = {
        version: 1,
        agent: params.agent,
        sourceHash: definition.sourceHash,
        bodySha256: digestDefinition(definition).sha256,
        binding: definition.binding ?? null,
        definitionId: definition.definitionId,
        delegationArguments: { agent: params.agent, definitionId: definition.definitionId },
        contextContract: definitionContextContract(ceilingForDefinition(definition).capabilities),
        selectedResources: definition.selectedResources ?? null,
        // Declared tools this session would run for the child itself, through its own tool pipeline (2026-11-17),
        // for a child on this session's own provider and model, which is the only kind it runs them for. Like the
        // rest of this answer, an observation: it grants nothing and admission still decides.
        parentRunTools: liveParentTools(session, ceilingForDefinition(definition).capabilities, ctx, hostModel(ctx)),
        // 2026-11-17: its declared tools only read, so a failure without an answer may be run once more (see
        // `replay-safe.ts` for when). Every admitted plan's tools are exactly these (context modes only read), so the
        // ceiling answers for the plan.
        replaySafe: replaySafeCeiling(ceilingForDefinition(definition)),
        // 2026-11-30: its declared MCP tools, which of them this session holds, and whether a delegation would
        // deliver them now. Present only for a definition that declares one, so every other answer is unchanged.
        ...(mcpTools ? { mcpTools } : {}),
      };
      const capture = publicEvidenceCall(session.publicEvidence, _id, "delegate_describe", [{ agent: params.agent }]);
      capture.selected(0, definition);
      const result = capture.finish({ content: [{ type: "text" as const, text: JSON.stringify(details) }], details });
      // Only an answer actually returned binds; the lifecycle read at entry, so a replaced owner never receives it.
      if (lifecycle) (lifecycle.describedDefinitions ??= new Map()).set(params.agent, definition.definitionId);
      return result;
    },
  });
}
