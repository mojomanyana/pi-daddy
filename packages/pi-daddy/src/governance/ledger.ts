/**
 * Append-only grant ledger.
 *
 * Exists because pi-fabric's persisted execution trace records `args: {}` — it captures *that* a child
 * ran, not *what it was authorised to do* (probe `pi-fabric-eval` probe 5). Without this record
 * you cannot answer "what was this sub-agent permitted to do?" after the fact, which is the whole
 * point of a governance layer.
 *
 * `denied` is the field that earns the file: an agent repeatedly requesting capabilities it does not
 * hold is an escalation attempt, and it is invisible without a record.
 *
 * PRIVACY: capability ids, counts, and identifiers only. Never prompts, tool arguments, or results.
 *
 * ADR-0018 makes the boundary explicit rather than leaving it to be inferred, because a record now carries
 * something about the child's instructions. **`definitionDigest` is an identifier**: a SHA-256 of an
 * operator-authored file already committed to a repository, which names a version without reproducing it.
 * **The task is not recorded, anywhere, ever** — it is assembled by the model from the parent's context and
 * can carry anything the parent could see, so a ledger holding it would be a secrets sink. That half of
 * "what was this child told to do?" is out of the ledger by decision, not by omission.
 */

import { readFile } from "node:fs/promises";
import type { Capability, ResolveResult } from "../kernel/resolve.ts";
import type { ExecutorKind } from "../kernel/delegate-types.ts";
import type { DefinitionDigest } from "../kernel/definitions.ts";
import { DELEGATE_SUBJECT } from "../kernel/approval.ts";
import type { ApprovalScope, ApprovalSource } from "../kernel/approval.ts";
import type { PromptOutcomeKind } from "./approval-prompt.ts";
import type { CorrelationMetadata } from "../kernel/correlation.ts";
import type { StructuredRefusal } from "../kernel/refusals.ts";
// Type-only, so the cycle with ./ledger-events.ts is erased at runtime.
import type { RuntimeLedgerEvent } from "./ledger-events.ts";
import { assertExecutionId } from "../kernel/execution-id.ts";
import { assertEpisodeId } from "../kernel/episode-id.ts";
import { assertLedgerV3Wire } from "./ledger-v3-validation.ts";
import { ENV_CHILD_MCP } from "../kernel/env-names.ts";
import { childMcpSwitch, isMcpCapability } from "../kernel/mcp.ts";

export const LEDGER_VERSION = 3 as const;
export const LEDGER_EVENT_KINDS = [
  "capability_decision",
  "workspace_lease",
  "child_lifecycle",
  "cost_gate",
  "session_config",
  "episode_outcome",
] as const;
export type LedgerEventKind = (typeof LEDGER_EVENT_KINDS)[number];
export const LEDGER_GATE_OUTCOMES = ["declined", "dismissed", "expired", "aborted", "no-ui", "error"] as const;
export type LedgerGateOutcome = (typeof LEDGER_GATE_OUTCOMES)[number];

export interface LedgerEventBase {
  /** Optional only on the legacy-compatible `GrantRecord` public type; every v3 event builder writes it. */
  ledgerVersion?: typeof LEDGER_VERSION;
  event?: LedgerEventKind;
  ts: string;
  /** Stable root episode; absent only on records written before episode identity shipped. */
  episodeId?: string;
  /** Unique execution occurrence. Optional only for legacy, unversioned GrantRecord values. */
  executionId?: string;
  /** Explicit execution parent; null means the delegating session is not itself a governed child. */
  parentExecutionId?: string | null;
  childId?: string;
  correlation?: CorrelationMetadata;
}

export interface GrantRecord extends LedgerEventBase {
  /**
   * Present only when a trusted `taskDigest` was supplied — that is what makes a line v3. `buildRecord`
   * does NOT always emit it, and the comment here used to say it did while the emission site 200 lines
   * down said the opposite. Two comments asserting contradictory facts about one field is R-28's shape.
   */
  event?: "capability_decision";
  parentId: string;
  childId: string;
  depth: number;
  agentType?: string;
  requested: Capability[];
  parentGrant: Capability[];
  effective: Capability[];
  denied: Capability[];
  clipped: Capability[];
  gatedBlocked: Capability[];
  /** True when the spawn was refused outright rather than narrowed. */
  blocked: boolean;
  /** Present when the spawn was refused, or when resolution failed. */
  reason?: string;
  /**
   * Gated capabilities satisfied for this spawn.
   *
   * The ledger used to have ONE flavour of no. It now has three, and they call for different responses:
   *  - `denied` non-empty            -> an agent asked for more than it holds. ESCALATION ATTEMPT.
   *  - `humanDenied`                 -> a person was asked and said no. WORKING AS DESIGNED.
   *  - `gatedBlocked` with no source -> nobody was there to ask. A background run hit a gate; the fix is
   *                                     an operator pre-approving it, not an incident.
   */
  approved?: Capability[];
  approvalSource?: ApprovalSource;
  /**
   * WHERE each approved capability's yes came from — one entry per capability (R-46).
   *
   * `approvalSource` above is a single scalar and was written for a set: gate `tool:bash` and `tool:write`,
   * let a persisted entry cover `bash` while a human clicks *Allow once* for `write`, and the record read
   * `approved: ["tool:bash","tool:write"], approvalSource: "prompt"` — **asserting a human was asked about
   * `tool:bash`, which they were not.** The ledger's whole job is answering "did a human authorise this?",
   * so over-claiming in that direction is the worst available failure.
   *
   * The scalar is kept and is now written **only when every approved capability shares one source**, so a
   * reader of old and new lines alike can trust it; when sources differ it is omitted and this map carries
   * the truth. Two fields, one of which is a safe summary of the other — not two competing answers.
   */
  approvalSources?: Record<Capability, ApprovalSource>;
  /**
   * How far each prompted capability's yes reaches (F5). Same shape and same reason as `approvalSources`:
   * `approvalScope` below is a **derived summary**, emitted only when every prompted capability shares one
   * scope. This field decides propagation — `inheritApprovals` drops `once` — so a scalar that described
   * one capability while claiming to describe the set was not merely a reporting defect.
   */
  approvalScopes?: Record<Capability, ApprovalScope>;
  /** Persisted approval expiry, by capability. Session-scoped approvals have no wall-clock expiry. */
  approvalExpiresAt?: Record<Capability, string>;
  /** Count bounds where one exists. A consumed `once` approval records `{max:1, remaining:0}`. */
  approvalUses?: Record<Capability, { max: number; remaining: number }>;
  /** Present only when the source was a live prompt, and only when one scope covers the whole set. */
  approvalScope?: ApprovalScope;
  /** A human was asked and declined. Distinct from `denied`, which is an escalation attempt. */
  humanDenied?: true;
  /**
   * WHY a gate went unsatisfied, when the answer was not a yes.
   *
   * `PromptOutcomeKind` has five members and this record kept exactly one of them (`humanDenied`, from
   * `declined`). So `no-ui`, `dismissed` (a timeout or an abort) and `error` produced **identical** records
   * — `gatedBlocked` non-empty, no `approvalSource`, `blocked: true` — and the only thing separating them
   * was free-text `reason`, written for a human at the call site. Given a failed run, *"was there an
   * operator who timed out, or was there nobody to ask?"* was not answerable from any field, and the fix
   * for each is different: one is a queue or a longer `PI_DADDY_APPROVAL_TIMEOUT`, the other is an
   * operator pre-approving.
   *
   * The discriminant was already computed and thrown away. ADR-0026 leans on this vocabulary being able to
   * say *"nobody was there to ask"* and be believed, so it is recorded rather than inferred.
   *
   * **Privacy is unchanged**: this is a fixed enum, not task-authored text. Explicit expiry and caller
   * cancellation have their own outcomes; `granted` is omitted because approval source/scope records a yes.
   */
  gateOutcome?: LedgerGateOutcome;
  /**
   * WHICH operator-authored instructions this child was given (ADR-0018).
   *
   * Identifies, never reproduces: matching digests prove two children ran the same text, and a digest that
   * no longer matches the file proves the definition changed since. **It says nothing about whether those
   * instructions were correct or whether the child obeyed them** — it identifies text, it does not evaluate
   * it. Absent for a `tools:`-style delegation, which has no definition.
   */
  definitionDigest?: DefinitionDigest;
  /** SHA-256 of the complete SKILL.md used by this child. */
  definitionHash?: string;
  /** Installed package version exposed for the definition, when available. */
  definitionPackageVersion?: string;
  /**
   * The context handoff this child RECEIVED (ADR-0078): the mode whose capability survived, and what crossed.
   * Absent means nothing crossed, which is the default and the overwhelming majority of records.
   */
  handoff?: {
    mode: string;
    sections: number;
    bytes: number;
    truncatedBytes: number;
    keptTurns?: number;
    droppedTurns?: number;
    rule?: string;
  };
  /**
   * WHERE this child ran — ADR-0031.
   *
   * **Required rather than optional**, which is unusual in this record and deliberate: recording the
   * executor in the event keeps the audit trail self-contained without needing external configuration to
   * interpret how the child ran.
   *
   * Written on refusals too, including the tripwire's: the honest value there is the executor the session
   * *would* have used, because a refused spawn has no executor of its own.
   */
  executor: ExecutorKind;
  /**
   * The child whose OUTPUT composed this child's task — ADR-0033.
   *
   * **Optional, unlike `executor`, and the asymmetry is deliberate.** A non-chained spawn has no prior author, and
   * an empty string would assert one. Present only on chain steps after the first.
   *
   * Why it is recorded at all: a chain makes step N's task the output of a governed child, and ADR-0033's chosen
   * handoff is *framing* rather than enforcement. So "who wrote this instruction?" is exactly the question that
   * decision makes worth asking, and it is unanswerable from any other field — `agentType` names the definition,
   * `definitionDigest` names its instructions, and neither says where the TASK came from.
   */
  taskFrom?: string;
  /** Unique occurrence whose output composed this task; taskFrom remains the readable logical position. */
  taskFromExecutionId?: string;
  /** Trusted SHA-256 of the exact task; task text remains forbidden (ADR-0034). */
  taskDigest?: string;
  /** Stable machine-readable refusal accompanying `reason`. */
  refusal?: StructuredRefusal;
}

export interface LedgerOptions {
  /** Path to the JSONL file. Parent directories are created on demand. */
  path: string;
  /**
   * When true, a ledger write failure throws instead of being swallowed.
   *
   * Default is `true` and that is deliberate: for a security control, an unrecorded grant should fail
   * closed. Set false only where the ledger is advisory.
   */
  strict?: boolean;
  /**
   * Called when a NON-strict append failed. Required in spirit rather than in types: a caller that opts
   * out of failing closed still has to say something, or the ledger silently develops holes.
   */
  onFailure?: (error: unknown) => void;
}

export function buildRecord(args: {
  /** Stable root episode; optional only for source compatibility with historical callers. */
  episodeId?: string;
  /** Required whenever taskDigest makes this an explicit v3 event. */
  executionId?: string;
  /** Required (including explicit null) whenever taskDigest makes this an explicit v3 event. */
  parentExecutionId?: string | null;
  parentId: string;
  childId: string;
  depth: number;
  agentType?: string;
  requested: Capability[];
  parentGrant: Capability[];
  result: ResolveResult;
  blocked: boolean;
  reason?: string;
  approved?: Capability[];
  approvalSources?: Record<Capability, ApprovalSource>;
  approvalScopes?: Record<Capability, ApprovalScope>;
  approvalExpiresAt?: Record<Capability, string>;
  approvalUses?: Record<Capability, { max: number; remaining: number }>;
  humanDenied?: boolean;
  gateOutcome?: PromptOutcomeKind;
  definitionDigest?: DefinitionDigest;
  definitionHash?: string;
  definitionPackageVersion?: string;
  handoff?: GrantRecord["handoff"];
  /** Where the child ran (ADR-0031). Required: the probe's answer survives nowhere else. */
  executor: ExecutorKind;
  /** The logical child whose output composed this task (ADR-0033). */
  taskFrom?: string;
  /** The unique occurrence whose output composed this task. */
  taskFromExecutionId?: string;
  taskDigest?: string;
  correlation?: CorrelationMetadata;
  refusal?: StructuredRefusal;
  now: Date;
}): GrantRecord {
  if (args.episodeId !== undefined) assertEpisodeId(args.episodeId);
  if (args.taskDigest !== undefined) {
    if (!/^[a-f0-9]{64}$/i.test(args.taskDigest)) throw new TypeError("taskDigest must be a SHA-256 hex digest");
    assertExecutionId(args.executionId);
    if (args.parentExecutionId !== null) assertExecutionId(args.parentExecutionId, "parentExecutionId");
    if (args.parentExecutionId === args.executionId) throw new TypeError("an execution cannot be its own parent");
    if (args.taskFromExecutionId !== undefined) assertExecutionId(args.taskFromExecutionId, "taskFromExecutionId");
  }
  if (args.definitionDigest && !/^[a-f0-9]{64}$/i.test(args.definitionDigest.sha256)) {
    throw new TypeError("definitionDigest.sha256 must be a SHA-256 hex digest");
  }
  if (args.definitionHash && !/^[a-f0-9]{64}$/i.test(args.definitionHash)) {
    throw new TypeError("definitionHash must be a SHA-256 hex digest");
  }
  // R-46: the scalar is a SUMMARY, emitted only when it cannot mislead. `buildRecord` derives it rather
  // than accepting it, so a call site cannot supply one that disagrees with the map beside it.
  const sources = args.approvalSources ?? {};
  const distinct = [...new Set(Object.values(sources))];
  const scopes = args.approvalScopes ?? {};
  const distinctScopes = [...new Set(Object.values(scopes))];
  const record: GrantRecord = {
    // A trusted task digest is what distinguishes a v3 capability event from the legacy construction API.
    // Production delegation always supplies it; old TypeScript callers remain able to append legacy lines.
    ...(args.taskDigest !== undefined
      ? {
          ledgerVersion: LEDGER_VERSION,
          event: "capability_decision" as const,
          executionId: args.executionId,
          parentExecutionId: args.parentExecutionId,
        }
      : {}),
    ts: args.now.toISOString(),
    ...(args.episodeId ? { episodeId: args.episodeId } : {}),
    parentId: args.parentId,
    childId: args.childId,
    depth: args.depth,
    agentType: args.agentType,
    executor: args.executor,
    ...(args.taskFrom ? { taskFrom: args.taskFrom } : {}),
    ...(args.taskFromExecutionId ? { taskFromExecutionId: args.taskFromExecutionId } : {}),
    ...(args.taskDigest !== undefined ? { taskDigest: args.taskDigest } : {}),
    ...(args.handoff ? { handoff: { ...args.handoff } } : {}),
    ...(args.correlation ? { correlation: structuredClone(args.correlation) } : {}),
    ...(args.refusal ? { refusal: structuredClone(args.refusal) } : {}),
    requested: args.requested,
    parentGrant: args.parentGrant,
    effective: args.result.effective,
    denied: args.result.denied,
    clipped: args.result.clipped,
    gatedBlocked: args.result.gatedBlocked,
    blocked: args.blocked,
    reason: args.reason,
    ...(args.approved && args.approved.length > 0 ? { approved: args.approved } : {}),
    ...(distinct.length === 1 ? { approvalSource: distinct[0] } : {}),
    ...(Object.keys(sources).length > 0 ? { approvalSources: sources } : {}),
    ...(distinctScopes.length === 1 ? { approvalScope: distinctScopes[0] } : {}),
    ...(Object.keys(scopes).length > 0 ? { approvalScopes: scopes } : {}),
    ...(args.approvalExpiresAt && Object.keys(args.approvalExpiresAt).length > 0
      ? { approvalExpiresAt: args.approvalExpiresAt }
      : {}),
    ...(args.approvalUses && Object.keys(args.approvalUses).length > 0 ? { approvalUses: args.approvalUses } : {}),
    ...(args.humanDenied ? { humanDenied: true } : {}),
    // Written whenever a gate was reached and not satisfied by a yes. `granted` is omitted deliberately —
    // an approved spawn already says so through `approvalSources`, and a field that appears on every record
    // stops being a signal.
    ...(args.gateOutcome && args.gateOutcome !== "granted" ? { gateOutcome: args.gateOutcome } : {}),
    ...(args.definitionDigest ? { definitionDigest: args.definitionDigest } : {}),
    ...(args.definitionHash ? { definitionHash: args.definitionHash } : {}),
    ...(args.definitionPackageVersion ? { definitionPackageVersion: args.definitionPackageVersion } : {}),
  };
  if (args.taskDigest !== undefined) assertLedgerV3Wire(record);
  return record;
}

// R-49: the lock moved to `src/governance/file-lock.ts` so the approvals store could use the SAME one rather than
// grow a second copy. Re-exported because `./ledger` is a published subpath and these were part of it.
export { LOCK_TIMEOUT_MS, STALE_LOCK_MS } from "./file-lock.ts";

// The reading half, split out under the file-size guard and re-exported so `./ledger` is unchanged for
// anyone importing it. See `ledger-report.ts` for why the seam is where it is.
export { verifyLedger, type LedgerReport } from "./ledger-report.ts";

/**
 * Serialise appends across processes.
 *
 * **Why the ledger needs it.** For most of this package's life cardinality was bounded to one by `delegate`
 * being blocking, so there was never a second writer. Fan-out removes that: `ENV_LEDGER` propagates to
 * children, so a subtree can have many processes appending to one file.
 *
 * A ledger write that cannot take the lock **fails the delegation closed** — see `appendRecord`'s `strict`
 * — because a child running with granted capabilities and no audit line is what the ledger exists to
 * prevent. That is the opposite of what the approvals store does with the same lock, and deliberately so.
 */
/** The envelope kind for a governance event. Every LedgerEventKind maps; an unknown event shape is a `fact`. */
export function recordKindForEvent(event: { event?: string }): RecordKind {
  switch (event.event) {
    case "capability_decision":
      return "capability";
    case "child_lifecycle":
      return "lifecycle";
    case "workspace_lease":
      return "lease";
    case "cost_gate":
    case "session_config":
    case "episode_outcome":
      return "fact";
    case "check_receipt": // retired kind, still imported from pre-format ledgers
      return "check";
    case "workflow_fact": // retired kind, still imported from pre-format ledgers
      return "fact";
    default:
      return "capability"; // legacy unversioned GrantRecord values are capability decisions
  }
}

/** The fields of a capability decision that hold capability ids, as lists or as the keys of a map. */
const CAPABILITY_LISTS = ["requested", "parentGrant", "effective", "denied", "clipped", "gatedBlocked", "approved"];
const CAPABILITY_MAPS = ["approvalSources", "approvalScopes", "approvalExpiresAt", "approvalUses"];

/** Every `mcp:` id an event would put into a capability field. */
export function mcpIdsInLedgerEvent(event: object): string[] {
  const record = event as Record<string, unknown>;
  const found = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && isMcpCapability(value)) found.add(value);
  };
  for (const field of CAPABILITY_LISTS) if (Array.isArray(record[field])) (record[field] as unknown[]).forEach(add);
  for (const field of CAPABILITY_MAPS)
    if (record[field] && typeof record[field] === "object") Object.keys(record[field] as object).forEach(add);
  return [...found].sort();
}

/**
 * No `mcp:` id is written to a ledger unless the operator opened the MCP path (decision of 2026-11-30).
 *
 * The published contract's capability pattern gained `mcp:` with this change, and a reader pinned to the earlier
 * contract rejects a ledger that holds such an id. A request can spell one in any session: a definition's
 * `allowed-tools`, a grant, or a model-supplied `tools:` entry, which is recorded as requested and denied. So
 * "off by default" would not keep the ids out of a default ledger on its own. This does: with the switch off
 * the append is refused, and a strict append that is refused denies the delegation, as an id outside the
 * pattern always has.
 */
function assertMcpIdsMayBeRecorded(event: object, env: NodeJS.ProcessEnv): void {
  if (childMcpSwitch(env[ENV_CHILD_MCP]).enabled) return;
  const ids = mcpIdsInLedgerEvent(event);
  if (ids.length === 0) return;
  throw new Error(
    `${ENV_CHILD_MCP} is not 1, so ${ids.join(", ")} is not written to the ledger: a reader pinned to the ` +
      "earlier ledger contract would reject the file. Remove the id from the grant, definition or request, or " +
      `set ${ENV_CHILD_MCP}=1 once every reader of this ledger accepts the mcp: namespace`,
  );
}

export async function appendLedgerEvent(
  options: LedgerOptions,
  event: RuntimeLedgerEvent | GrantRecord,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  // Serialise first: a value JSON cannot represent is a caller TypeError before any filesystem effect, exactly
  // as the pre-envelope writer behaved (a directory or lock must not appear for an event that cannot be written).
  JSON.stringify(event);
  try {
    assertMcpIdsMayBeRecorded(event, env);
    // ADR-0076 PR 3d: every event rides in the shared record envelope; the event stays the body unchanged.
    // The envelope `at` is the writer's clock; the body keeps its own `ts`. An event with a malformed `ts` is a
    // corrupt BODY the report names, not a damaged envelope that stops the read.
    await appendEnvelopeRecord(options.path, recordKindForEvent(event), event);
  } catch (error) {
    if (options.strict ?? true) {
      // A damaged ledger is a refusal with a stable code, not a generic write failure (operator decision).
      if (error instanceof GovernanceRefusal) throw error;
      throw new Error(`grant ledger write failed (failing closed): ${String(error)}`);
    }
    // A non-strict append is a deliberate choice not to fail closed. It is NOT a choice to be silent:
    // a silent safe-mode is as confusing as a silent unsafe one, so the caller is always told.
    options.onFailure?.(error);
  }
}

export async function appendRecord(
  options: LedgerOptions,
  record: GrantRecord,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  return appendLedgerEvent(options, record, env);
}

/** True when this record shows an agent asking for more than it holds. */
export function isEscalationAttempt(record: GrantRecord): boolean {
  return record.denied.length > 0;
}

export {
  CHILD_LIFECYCLE_STATES,
  CHILD_PROCESS_SIGNALS,
  WORKSPACE_ACCESSES,
  WORKSPACE_LEASE_OUTCOMES,
  WORKSPACE_RECOVERY_VALUES,
  buildChildLifecycleEvent,
  buildEpisodeCostGateEvent,
  buildEpisodeOutcomeEvent,
  buildSessionConfigEvent,
  buildAutoModeConfigEvent,
  buildWorkspaceLeaseEvent,
  type CapabilityDecisionEvent,
  type EpisodeCostGateEvent,
  type EpisodeOutcomeEvent,
  type SessionConfigEvent,
  type ChildLifecycleEvent,
  type ChildLifecycleState,
  type ChildProcessSignal,
  type ChildUsageTotals,
  type RuntimeLedgerEvent,
  type WorkspaceAccess,
  type WorkspaceLeaseEvent,
  type WorkspaceLeaseOutcome,
  type WorkspaceRecovery,
} from "./ledger-events.ts";

import { appendRecord as appendEnvelopeRecord, type RecordKind } from "./record.ts";
import { GovernanceRefusal } from "../kernel/refusals.ts";
