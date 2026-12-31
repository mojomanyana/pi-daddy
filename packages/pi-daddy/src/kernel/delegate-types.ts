import type { AutoModeRef } from "./auto-mode.ts";
/**
 * The shapes `planDelegation` consumes and produces. Split out of `./delegate.ts` only to stay under the
 * 400-line module ceiling this project enforces mechanically; `./delegate.ts` re-exports all three, so
 * "the delegate module" remains one import for every caller.
 */
import type { ContextMode, ContextRequest } from "./context-handoff.ts";
import type { Capability, ResolveResult } from "./resolve.ts";
import type { DefinitionDigest, SkillDefinition } from "./definitions.ts";
import type { InheritableApproval } from "./approval.ts";
import type { Catalog } from "./catalog.ts";
import type { ApprovalBinding, CorrelationMetadata } from "./correlation.ts";
import type { StructuredRefusal } from "./refusals.ts";
import type { WorkspacePins } from "./workspace-pin.ts";
import type { WorkModeSelection } from "./work-mode.ts";

/** Governed child execution runs via captured subprocess across Linux, macOS, and Windows. */
export const EXECUTOR_KINDS = ["process"] as const;
export type ExecutorKind = (typeof EXECUTOR_KINDS)[number];

export interface DelegationRequest {
  /** The number of the job. One that begins with `director:` gets only tools that read. */
  operation_id?: string;
  task: string;
  /**
   * Capabilities the delegator wants the child to hold.
   *
   * Optional since ADR-0016: prefer `agent`, which names an operator-authored definition. This form
   * lets the MODEL choose the capability set, which is the weaker arrangement — it is still bounded by
   * the session grant (ADR-0008), so it cannot escalate, but nothing about it was reviewed by a human.
   */
  tools?: string[];
  /**
   * Name of a `SKILL.md` definition to spawn (ADR-0016).
   *
   * When given, the definition's `allowed-tools` is the ceiling and its body is the child's system
   * prompt. The model chooses only *which* definition and *what* task; the capability set is the
   * operator's, written down in a file.
   */
  agent?: string;
  model?: string;
  provider?: string;
  thinking?: string;
  /**
   * What of the parent's own session should cross to this child (ADR-0078). Model-supplied and validated.
   *
   * The MODE is the request; a definition's `allowed-tools` declares the ceiling. So a definition may permit
   * `context:fork` while a given call asks only for `context:files`, and the narrower of the two wins — the same
   * relation a definition's tools have to the tools one spawn actually asks for.
   */
  context?: unknown;
  /** Optional external join metadata. It never participates in capability authority. */
  correlation?: CorrelationMetadata;
  /**
   * Trusted binding scope, supplied by the caller that actually resolved and leased the
   * workspace. Deliberately separate from `correlation`, whose values are a model-supplied
   * claim: reading the workspace id out of correlation let a bound approval be spent outside
   * the workspace it named (R-110).
   */
  boundWorkspaceId?: string;
  boundContextId?: string;
}

export interface DelegationContext {
  /** Optional working-style snapshot; no capability, approval or task-identity authority. */
  workMode?: WorkModeSelection;
  autoModeRef?: AutoModeRef;
  ownGrant: Capability[];
  /** Stable identity shared by the root session and every descendant. */
  episodeId?: string;
  depth: number;
  maxDepth: number;
  gated: Capability[];
  /**
   * Approvals in force for this delegation, with subject and scope (ADR-0014).
   *
   * One source of truth for two different questions. The **gate check here** honours every entry,
   * including `once` — that approval applies to *this* spawn, which is exactly what the human said yes
   * to. What crosses to the CHILD is `inheritApprovals`, which drops `once` and keeps the subject, so
   * the same list cannot silently authorise a subtree.
   */
  approved?: InheritableApproval[];
  ledgerPath?: string;
  /** Path to this extension, so a child granted `tool:delegate` can delegate in turn. */
  extensionPath?: string;
  /** No-tool activity observer injected only for governed leaf children. */
  observerExtensionPath?: string;
  /** Trusted verification or operator opt-in child extensions loaded via `-e` alongside `--tools`. */
  childExtensions?: readonly string[];
  /** Only for ordinary reviews. No effect on the sign-off assignment or allowed tools. */
  focusReview?: boolean;
  /** Public tool origins observed in the current host; names alone do not establish child delivery. */
  childToolSources?: readonly import("./child-tools.ts").ChildToolSource[];
  /** Daddy's child-side entrypoint for parent-run tools; loaded only by a plan that delivers one. */
  parentToolExtensionPath?: string;
  /**
   * Allowlisted parent-only tools this session can run for a child right now, as the composition layer observed
   * them. Absent on a host that cannot run one tool from another, below the root, and when the operator switched
   * the path off; `parentProxiedTools` then admits nothing and the existing child-delivery refusal stands.
   */
  parentTools?: readonly import("./parent-tools.ts").ParentToolDescriptor[];
  /**
   * The root's current provider and model, from the live tool context of the delegation being planned. A child
   * is given a parent-run tool only when the `--model` it is planned with names the same pair; absent means
   * unknown, which admits nothing. `"preview"` comes only from listings with no delegation in hand.
   */
  rootModel?: import("./parent-tools.ts").ModelRef | "preview";
  /**
   * MCP delivery facts (decision of 2026-11-30), as the composition layer observed them: whether the operator's
   * switch and governance leave the path open here, Daddy's child-side entrypoint, whether this Pi can connect a
   * chosen subset of servers, this session's identity pin, and the configuration files as they are now. Absent
   * means the path is closed, and an `mcp:` id is then refused in the 2026-11-13 words.
   */
  childMcp?: import("./mcp-delivery.ts").ChildMcpFacts;
  /**
   * Extra per-child environment supplied by the composition layer (today: the activity timeline's local
   * observation identity). Evaluated once the child's execution id is known. The kernel refuses any key in
   * the `PI_DADDY_` namespace, so nothing supplied here can widen a grant, a depth or an approval
   * (ADR-0076: the kernel imports no product; products contribute through this hook).
   */
  childEnv?: (child: { childExecutionId?: string }) => Readonly<Record<string, string>>;
  /**
   * This session's destination pins (ADR-0042), narrowed by `workspacePinEnv` to what the child holds.
   *
   * Supplied by the composition layer rather than read from the environment here, so the kernel keeps one
   * source for it and a test can hand one in. Absent means this session established no pin: the child then
   * inherits none and can route nowhere, which is the fail-closed direction.
   */
  workspacePin?: WorkspacePins;
  /**
   * Stage what crosses for a GRANTED handoff (ADR-0078), supplied by the composition layer for `childEnv`'s
   * reason: building it means reading files and the parent's session, and the kernel does no I/O.
   *
   * Called only after the mode has survived the ceiling, the parent's grant and the gate, so a refused handoff
   * reads nothing. What it returns reaches the child as an appended system prompt or as fork arguments; it can
   * carry no capability, so nothing here can widen a grant.
   */
  /**
   * Turn ids a composition-layer selector chose for a `pruned` handoff (ADR-0077's second decision point).
   *
   * Composition, because choosing may mean asking an advisor and the kernel does no I/O and knows no advisor. The
   * ids can only NARROW: staging keeps the intersection with what the deterministic rule already surfaced, so a
   * selector cannot introduce a turn the rule did not offer, whatever it returns.
   */
  handoffTurnIds?: readonly string[];
  stageHandoff?: (
    granted: ContextRequest,
    options?: { keepTurnIds?: readonly string[] },
  ) => {
    contextPrompt?: string;
    forkFrom?: { sessionPath: string; sessionDir: string; sessionId: string };
    record?: Delegation["handoffRecord"];
    /** Why nothing could be staged; the planner turns it into a refusal rather than letting a throw escape. */
    refusal?: string;
    /** Remove whatever staging created. Carried on the plan so the executor can call it when the child ends. */
    dispose?: () => void;
  };
  /** Live capability catalog. When supplied, capabilities absent from it are refused as unknown. */
  catalog?: Catalog;
  /**
   * Absolute path per skill NAME, from the catalog's `source` field (R-32).
   *
   * Without it every granted `skill:` capability is unresolvable and the delegation is refused, which
   * is the correct direction: a caller that cannot say where a skill lives cannot honestly grant it.
   */
  skillPaths?: Record<string, string>;
  /** Let the child load `AGENTS.md` / `CLAUDE.md`. Default false — see `planSpawn`. */
  contextFiles?: boolean;
  /** A scoped inspection may never inherit ambient files, extensions or MCP endpoints. */
  pinnedInspection?: boolean;
  /** Known `SKILL.md` definitions by name, for `DelegationRequest.agent` (ADR-0016). */
  definitions?: Map<string, SkillDefinition>;
  /**
   * Build an INTERACTIVE plan — no `--print` — for callers that drive the child interactively after starting it.
   * Default is the non-interactive plan, because a governed child should not sit waiting for a human by accident.
   */
  interactive?: boolean;
  /** Explicit host-owned pi persistence target; never model-facing and never enabled by archive observation. */
  sessionFile?: string;
  /**
   * Total descendants this session may still create (`src/kernel/fanout.ts`). Split among children by the caller.
   *
   * Omitted means unbounded, which is the pre-fan-out behaviour and correct for a single blocking
   * delegation — the accident that used to bound cardinality to one.
   */
  fanoutBudget?: number;
  /** This session's ledger id, so a child's `parentId` names its real parent (F8). */
  spawnId?: string;
  /** Ledger id assigned to THIS child, distinguishing logical siblings (F8). */
  childSpawnId?: string;
  /** Unique identity assigned to THIS execution occurrence; never derive joins from childSpawnId. */
  childExecutionId?: string;
}

export interface Delegation {
  ok: boolean;
  reason?: string;
  /** Stable machine-readable refusal accompanying the unchanged human diagnostic. */
  refusal?: StructuredRefusal;
  args: string[];
  /** Per-child environment — never merged into the parent's process.env. */
  env: Record<string, string>;
  effective: Capability[];
  /**
   * The result this plan was made from. **Required** (B-I3): while it was optional the extension
   * guarded its ledger write with `if (ledgerPath && plan.result)`, silently dropping every refusal
   * that returned before `resolve()` ran. The type is what keeps a new early exit auditable.
   */
  result: ResolveResult;
  childDepth: number;
  /**
   * The capabilities this delegation asked for, whatever route named them.
   *
   * Carried on the plan rather than re-derived by the caller (the B-I3 lesson): with `agent`, the
   * request names a DEFINITION and the capabilities come from its `allowed-tools`, so a ledger that
   * read the tool parameters would record an empty request for every definition spawn.
   */
  requested: Capability[];
  /**
   * The handoff that survived resolution (ADR-0078): the mode whose capability is in `effective`, with the
   * parent's inputs for it. Absent means nothing crosses.
   *
   * Carried on the plan for `requested`'s reason — the mode a call ASKED for and the mode a child RECEIVES are
   * different facts, and a caller that re-derived the second from the first would record the wrong one whenever a
   * ceiling or a gate narrowed it.
   */
  handoff?: { mode: ContextMode; files?: string[]; summary?: string; turns?: number };
  /**
   * What staging actually produced, for the ledger: the mode, how many sections crossed, how many bytes, and how
   * many were dropped by the budget. Distinct from `handoff` because a mode that was granted and a handoff that
   * fitted are different facts, and a record that conflated them would overstate what the child received.
   */
  /** Remove whatever the handoff staged (a fork's session copy). Called by the executor when the child ends. */
  disposeHandoff?: () => void;
  handoffRecord?: {
    mode: string;
    sections: number;
    bytes: number;
    truncatedBytes: number;
    keptTurns?: number;
    droppedTurns?: number;
    rule?: string;
  };
  /**
   * Parent-only tools this child reaches through the root session (decision of 2026-11-17), by name.
   *
   * Carried on the plan so the executor registers exactly these for the execution and nothing else can be asked
   * for. Absent means the child has no parent-run tool and its arguments and environment are what they always were.
   */
  parentTools?: string[];
  /**
   * With `parentTools`: the `provider/id` this child is given as `--model`, which was the root's own model when
   * planned. The root compares it with its model again at launch and at every call.
   */
  parentToolModel?: string;
  /**
   * `mcp:` ids this child was actually given (decision of 2026-11-30), each one tool of one pinned server.
   *
   * Carried on the plan so the caller can show and record what the child may start. Absent means the child loads
   * no MCP entrypoint and its arguments and environment are what they always were.
   */
  mcpTools?: string[];
  /** Optional attached Scout brief SHA-256 hashes authorized for this assigned specialist. */
  attachedBriefSha256?: readonly string[];
  /** Resolved specialist role name (when spawning an operator-authored definition). */
  specialist?: string;
  /** Ledger id for this child's readable logical position, if the caller assigned one (F8). */
  childId?: string;
  /** Unique identity for this occurrence, if the caller assigned one. */
  executionId?: string;
  /**
   * Which operator-authored instructions this spawn used (ADR-0018).
   *
   * Absent for a `tools:`-style delegation, which has no definition and therefore no instructions to
   * identify — and absent on an ADR-0017 authorisation refusal, which is decided before the file is read.
   */
  definitionDigest?: DefinitionDigest;
  /** SHA-256 of the complete SKILL.md, matching skill-harness source hashes. */
  definitionHash?: string;
  /** Installed package version exposed for the definition, when available. */
  definitionPackageVersion?: string;
  /** Trusted SHA-256 of the exact model-authored task. The task text itself is never stored. */
  taskDigest: string;
  /** Non-authoritative external join metadata, snapshotted at planning time. */
  correlation?: CorrelationMetadata;
  /** Exact approval scope, present when correlation/workspace context requested task-bound approval. */
  approvalBinding?: ApprovalBinding;
}

/**
 * Plan a governed delegation. Pure: returns argv and env, spawns nothing.
 *
 * Fails closed on depth, on any requested capability the delegator does not hold, on gated capabilities
 * without approval, and on a grant that cannot narrow (a universal capability slipping through).
 */
