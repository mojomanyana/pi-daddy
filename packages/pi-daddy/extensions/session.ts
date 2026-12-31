import type { InitiativeOperationBinding } from "./initiative-runtime.ts";
import type {
  DashboardSourceSnapshot,
  DashboardContribution,
  DashboardLiveActivity,
} from "../src/kernel/dashboard-observation.ts";
import type { DashboardSavedEvidence } from "../src/kernel/dashboard-observation.ts";
import type { DashboardOwnerObservation } from "../src/kernel/dashboard-observation.ts";
import type { EcosystemVersions } from "../src/products/ecosystem-versions.ts";
import type { AutoModeReader } from "../src/kernel/auto-mode.ts";
/**
 * The session object — the one place this extension's state is named.
 *
 * Split out of `extensions/grants.ts`, which is where every wiring bug in this package has lived: the G7
 * `NaN` bound, the discarded `isError`, the unconditionally-registered `delegate` (S-5) and R-28's omitted
 * argument. Those four share a shape — a value that was *whatever happened to be in scope* at one call
 * site. A closure over a dozen `let`s cannot be reviewed as a whole; an object whose fields are written
 * down can, and it is the same move `grants-command.ts` was extracted under.
 *
 * Configuration is parsed once, at load time, and is `readonly`. The handful of genuinely mutable fields
 * are the ones the hooks in `grants.ts` update as the session learns about itself — the grant tightens when
 * the real tool surface is observed, the catalog and definitions arrive at `session_start`. Every other
 * module reads them **through this object**, live, rather than capturing a copy at load time; capturing a
 * copy of `ownGrant` before observation is exactly how a stale upper bound would become an enforced one.
 */
import { createPublicEvidenceOwner, type PublicEvidenceOwner } from "../src/products/public-evidence.ts";
import { loadEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { ENV_PUBLIC_EVIDENCE_DIR } from "../src/kernel/env-names.ts";
import { randomUUID } from "node:crypto";
import { BoundedReadCleanupError } from "../src/kernel/bounded-read.ts";
import type { discoverSkillPackages } from "../src/kernel/skill-packages.ts";
import { collectBoundedReadFailures } from "../src/kernel/bounded-read-failures.ts";
import { isEpisodeId, newEpisodeId } from "../src/kernel/episode-id.ts";
import { parseInherited, type InheritableApproval } from "../src/kernel/approval.ts";
import type { ApprovalBinding } from "../src/kernel/correlation.ts";
import { createApprovalGateProvider } from "../src/governance/approval-prompt.ts";
import { makeCatalog, skillPathsFromCatalog, type CatalogLoaders, type Catalog } from "../src/kernel/catalog.ts";
import type { SkillDefinition } from "../src/kernel/definitions.ts";
import { DELEGATE_CAPABILITY, type DelegationContext } from "../src/kernel/delegate.ts";
import { capacityForLifecycle } from "./session-capacity.ts";
import type { CapacityAllocator } from "../src/kernel/capacity.ts";
import type { StructuredRefusal } from "../src/kernel/refusals.ts";
import { chooseExecutor, type ExecutorChoice } from "../src/executors/executor.ts";
import { WILDCARD } from "../src/kernel/pi-tools.ts";
import {
  childEnv,
  depthConfig,
  deriveOwnGrant,
  gatedFromEnv,
  ENV_APPROVED,
  ENV_DEPTH,
  ENV_EXECUTION_ID,
  ENV_FANOUT,
  ENV_GATED,
  ENV_GRANT,
  ENV_LEDGER,
  ENV_MAX_DEPTH,
  ENV_PARENT_ID,
  GRANT_ENV_KEYS,
  parseList,
} from "../src/kernel/propagation.ts";
import type { Capability } from "../src/kernel/resolve.ts";
import { selectedDefinitions, type SelectedCommand } from "../src/kernel/selected-definitions.ts";
import { loadDefinitions } from "../src/kernel/definitions.ts";
import { buildCatalog } from "../src/kernel/catalog.ts";
import { ENV_WORKSPACE_REGISTRY } from "../src/kernel/workspace.ts";
import type { GrantStoreRefusalReason } from "../src/governance/grant-store.ts";
import { republishable } from "./approvals.ts";
import { storedGrantSessionState } from "./stored-grant-session.ts";
import { nativeSessionRootFromEnv, type NativeSessionHost } from "../src/executors/native-session-target.ts";
import { createHandoffStager, type ParentSession } from "./context-staging.ts";
import { readFileSync, statSync } from "node:fs";
import { readBoundedTextSync } from "../src/kernel/bounded-read-sync.ts";
import { ENV_CHILD_MCP } from "../src/kernel/env-names.ts";
import { childMcpSwitch } from "../src/kernel/mcp.ts";
import { childMcpFacts, settleMcpPin } from "./child-mcp-host.ts";
import { contextForksDir, projectSettingsPath } from "../src/kernel/project-paths.ts";
import { privateFolder } from "../src/kernel/private-session.ts";
import { ENV_ALLOW_UNRESOLVED_MODELS } from "../src/kernel/model-preflight.ts";
import { beginExtensionLifecycle, rememberChildPublication, type ReloadLifecycle } from "./reload-environment.ts";
import { reconcileSessionEnvironment } from "./session-environment.ts";
import { realpath } from "node:fs/promises";
import {
  establishWorkspacePin,
  formatWorkspacePin,
  parseWorkspacePin,
  type WorkspacePins,
  ENV_WORKSPACE_PIN,
} from "../src/kernel/workspace-pin.ts";
import { loadWorkspaceRegistry } from "../src/kernel/workspace.ts";
import { reconcileAcceptedWorkspaces } from "../src/governance/workspace-acceptance.ts";
import {
  definitionRuntimeSettingsFrom,
  parseConfiguredModel,
  parseThinkingLevel,
  type DefinitionRuntimeChoice,
  type DefinitionRuntimeSettings,
} from "./definition-runtime.ts";

/** Trusted composition dependencies, not inherited or requester-supplied authority. */
export interface SessionDiscovery extends CatalogLoaders {
  packages?: typeof discoverSkillPackages;
  acceptanceRead?: (path: string) => Promise<string>;
  canonicalise?: (path: string) => Promise<string>;
}

import {
  ENV_ACTIVITY_PARENT_TASK,
  ENV_ACTIVITY_PATH,
  ENV_ACTIVITY_ROOT,
  ENV_ACTIVITY_TASK,
} from "../src/products/activity-timeline.ts";
import { ENV_GOVERNANCE, ENV_EPISODE_ID } from "../src/kernel/env-names.ts";
export { ENV_GOVERNANCE } from "../src/kernel/env-names.ts";

/** The activity timeline's per-child observation identity, handed to the kernel through `childEnv` (ADR-0076). */
export function activityChildEnv(activity: { rootId: string; path: string; taskId?: string } | undefined) {
  return (child: { childExecutionId?: string }): Readonly<Record<string, string>> =>
    activity?.taskId && child.childExecutionId
      ? {
          [ENV_ACTIVITY_PATH]: activity.path,
          [ENV_ACTIVITY_ROOT]: activity.rootId,
          [ENV_ACTIVITY_TASK]: child.childExecutionId,
          [ENV_ACTIVITY_PARENT_TASK]: activity.taskId,
        }
      : {};
}
/** Keep each child's pane after it finishes, for inspection. Off by default: fan-out would flood it. */
export interface GrantsSession extends NativeSessionHost {
  taskDispatch?: ReturnType<typeof import("./task-dispatch-controller.ts").createTaskDispatchController>;
  /** Optional peer callback bound before dispatch. Execution evidence remains with the native owner. */
  bindTaskObservation?: () =>
    ReturnType<typeof import("../contracts/task-history/v1/producer.ts").bindTaskHistory> | undefined;
  initiativeOperations?: InitiativeOperationBinding;
  dashboardInitiative?: () => DashboardSourceSnapshot | undefined;
  refreshInitiative?: () => void;
  ecosystemVersions?: () => EcosystemVersions;
  dashboardPrompt?: () => import("../src/kernel/dashboard-observation.ts").DashboardInputPrompt | undefined;
  dashboardLive?: () => { turn?: DashboardContribution; activity: DashboardLiveActivity[] };
  dashboardArtifacts?: DashboardSavedEvidence[];
  dashboardChoices?: ReturnType<typeof import("./dashboard-choice-controls.ts").registerDashboardChoiceOwner>;
  dashboardObservations?: () => Omit<DashboardOwnerObservation, "version" | "resources" | "capture"> | undefined;
  dashboardRefreshSources?: () => boolean;
  autoMode?: AutoModeReader;
  autoModeFailure?: string;
  /** Reconciled from the actual owner root on reload; captured call owners stay immutable. */
  publicEvidence?: PublicEvidenceOwner;
  /** False only for the explicit PI_DADDY_GOVERNANCE opt-out; otherwise roots are observed-bound. */
  governed: boolean;
  /** The upper bound handed down by the delegator, before this session's own tools are observed. */
  inherited: Capability[];
  depth: number;
  maxDepth: number;
  /** Bound variables that could not be read as non-negative integers — spawning is disabled, loudly. */
  malformedBounds: string[];
  gated: Capability[];
  /** Resolved against the actual pi cwd at session start, then inherited verbatim by every descendant. */
  ledgerPath?: string;
  ledgerFromEnvironment: boolean;
  /**
   * Which executor runs this session's children — ADR-0031.
   *
   * **Mutable, and for ADR-0030's reason exactly.** Settling it needs a probe, the probe is async, and this
   * object is built *synchronously* in the extension factory — an ordering S-5 forces, since whether
   * `delegate` is registered at all is decided there. So it starts as the un-probed reading and is replaced by
   * `resolveExecutor` once `session_start` has probed.
   *
   * Nothing may capture a copy: read it through the session, live. A copy taken in the factory is a copy taken
   * before the probe, which is the same hazard as capturing `ownGrant` before the tool surface is observed.
   */
  executor: ExecutorChoice;
  /** This session's readable logical ledger identity; children descend from it (F8). */
  ownSpawnId: string;
  /** Unique identity when this session is itself a governed child; roots have no governed parent. */
  ownExecutionId?: string;
  /** Stable identity shared by this root session and every descendant. */
  episodeId: string;
  /** Configured active descendant capacity; use capacity.available for actual reservations. */
  fanoutBudget: number;
  /** True when PI_DADDY_FANOUT was explicitly provided in the launch environment (overrides mode fanout). */
  fanoutFromEnvironment?: boolean;
  capacity: CapacityAllocator;
  capacityRefusal?: StructuredRefusal;
  /** Whether delegation tools are active. Reconciled against the owner-bound root at session_start. */
  mayDelegate: boolean;
  /** Optional tools the user switched off in the dashboard. Pi's tool_search can load them again, so calls are refused. */
  toolsOff?: Set<string>;
  /** True only after session_start binds this instance to ctx.sessionManager. */
  ownerBound: boolean;
  /** True when the owning root workspace is explicitly trusted by Pi (`ctx.isProjectTrusted() === true`). */
  projectTrusted?: boolean;
  /** Operator escape hatch for custom model resolution. Exact `1`, read once for the session. */
  allowUnresolvedModels: boolean;
  /** Results from pi's synchronous model catalogue, shared by every delegation in this session. */
  readonly modelResolutionCache: Map<string, boolean>;
  /** Committed per-definition and global child runtime defaults. */
  definitionRuntimeSettings: DefinitionRuntimeSettings;
  /** PD-7's future session controls write here; deliberately empty in this commit. */
  currentThinking?: () => string;
  readonly definitionRuntimeOverrides: Map<string, DefinitionRuntimeChoice>;
  /** Path to this extension, so a child granted `tool:delegate` can delegate in turn. */
  readonly extensionPath?: string;
  /** Hook-only observer path for leaf children; it exposes no tools. */
  readonly observerExtensionPath?: string;
  /** Stable root identity plus current turn, used only to join local activity facts. */
  activityRootId: string;
  activity?: { rootId: string; path: string; taskId?: string };
  /**
   * The parent's own session, once `session_start` supplies it. Read-only and used only to stage a granted
   * context handoff (ADR-0078): its file path for `fork`, its message turns for `pruned`.
   */
  parentSession?: ParentSession;
  /** Root identity keyed to ctx.sessionManager once session_start supplies it. */
  reloadLifecycle: ReloadLifecycle;
  /** Approval keys approved for this session. In memory only — this dies with the process. */
  readonly sessionApprovals: Set<string>;
  /** Exact bindings for correlated approvals; these never inherit across a delegation boundary. */
  readonly sessionApprovalBindings: Map<string, ApprovalBinding>;
  /**
   * Approvals inherited from the delegator, already clamped to this session's grant upstream.
   *
   * Key → body digest (ADR-0022), where the digest is absent for `<delegate>` and for a pre-0.11 parent.
   * Deliberately kept RAW here and verified at the point of use (`storedApprovals`), because verification
   * needs `session.definitions`, which does not exist until `session_start` — and this object is built
   * before any hook has run.
   */
  inheritedApprovals: Map<string, string | undefined>;
  /** ONE single-flight queue for the whole session — see `obtainApprovals` for why it lives here. */
  readonly approvalGateFor: ReturnType<typeof createApprovalGateProvider>;
  /** Set at `session_start`; `process.cwd()` until then. */
  cwd: string;
  /** This session's own grant. Starts as the inherited upper bound, tightened once tools are observed. */
  ownGrant: Capability[];
  observed: boolean;
  observedTools: string[] | null;
  /** Re-read public origins at admission; a parent's callable name does not prove child delivery. */
  childToolSources?: () => readonly import("../src/kernel/child-tools.ts").ChildToolSource[];
  /**
   * Parent-run tools this session can offer a child (2026-11-17). Without a host it previews Pi's inventory;
   * dispatch passes the live tool context of the delegation that waits on the child. Bound by `grants.ts`.
   */
  parentToolContext?: (
    host?: import("./parent-tool-host.ts").ParentToolHost,
  ) => import("./parent-tool-host.ts").ParentToolContext;
  /** What Pi's command list shows now, with the file each command came from. Bound by `grants.ts`. */
  commands?: () => ReturnType<import("@earendil-works/pi-coding-agent").ExtensionAPI["getCommands"]>;
  /** ADR-0016: `SKILL.md` definitions, keyed by name. The format this package spawns from now. */
  ensureDefinitions?: () => Promise<void>;
  definitions: Map<string, SkillDefinition>;
  /**
   * Definitions discovery dropped, and why — reported at session start (ADR-0076, rule 8).
   *
   * Review found the bound shipped without this: `loadDefinitions` grew a `skipped` callback and NO
   * production caller passed one, so an oversized or unreadable `SKILL.md` still vanished with nothing
   * anywhere explaining it. That is worse than the `catch { continue }` it replaced, because the bound is
   * new behaviour — a 2 MiB definition used to load. A capability that only a test can observe is not a
   * capability.
   */
  definitionSkips: string[];
  /**
   * This session's OWN destination pin (ADR-0042), captured once at start.
   *
   * **In memory, not re-read from the environment, and that is not a style choice.** `publishChildEnv` writes
   * the CHILD's narrowed pin into `process.env` — that is how a child inherits anything here — so a session
   * that re-read the variable at routing time would read its child's pin and lose its own. `ownGrant` has
   * lived in memory for exactly this reason; the pin reached the same trap, and a test caught it.
   */
  workspacePin?: WorkspacePins;
  /** Whether this session has already settled its pin. Minting twice is how a reload laundered a tamper. */
  pinSettled: boolean;
  /**
   * This session's OWN MCP identity pin (decision of 2026-11-30), in memory for the workspace pin's reason:
   * `publishChildEnv` writes the child's narrowed pin into the process environment. Absent means none was
   * established for this session, and every MCP server then refuses. Lifecycle: `child-mcp-host.ts`.
   */
  mcpPin?: import("../src/kernel/mcp-pin.ts").McpPins;
  mcpPinSettled: boolean;
  /** Servers a root did not pin, and why; reported at session start. */
  mcpSkips: string[];
  /** Registered workspaces this session could not pin, and why — reported at session start (rule 8). */
  workspaceSkips: string[];
  /** Which registry ids this machine has accepted, and which it has not. Reported, and drives `/grants`. */
  workspaceAcceptance?: { accepted: string[]; firstUse: boolean; unaccepted: string[] };
  /** Trusted discovery dependencies supplied by composition, never inherited authority. */
  readonly discovery: SessionDiscovery;
  /** Exact unresolved discovery failure/capability; physical recovery never rewrites the failed outcome. */
  discoveryCleanupFailure?: BoundedReadCleanupError;
  catalog: Catalog;
  /**
   * The in-flight catalog build, so `delegate` can wait for it instead of racing it.
   *
   * G7 / A-R5. The refresh in `before_provider_request` was fire-and-forget, so a `delegate` call
   * early in a session could read a catalog that was still empty and refuse a perfectly valid grant
   * as an "unknown capability". It failed closed, which is why it was Important rather than Critical,
   * but non-deterministically: the same delegation succeeded or failed on timing alone.
   */
  catalogReady: Promise<Catalog>;
  /**
   * The one place a delegation context is built — and therefore the one place each field is spelled.
   *
   * R-28 is why this is a builder rather than an object literal at each call site. On the path this
   * replaced, three call sites passed `extensionTools` and the one that ENFORCED did not, so every
   * ordinary narrow definition was refused with a reason that misstated the file, while `/grants`
   * cheerfully reported the opposite. The defect was in an argument list, and nothing tested argument
   * lists. A builder makes the omission unspellable instead of merely corrected.
   *
   * `/grants` uses it too, deliberately: the listing runs the REAL planner over the REAL context, so a
   * diagnostic that disagrees with enforcement is not expressible.
   */
  delegationContext(approved?: InheritableApproval[]): Promise<DelegationContext>;
  /**
   * Publish what children inherit. Written once at session start, and republished whenever this
   * session's own approvals change (see `obtainApprovals`) — never once per spawn. That distinction is
   * what keeps this race-free: every value ever written here is a PARENT-level fact (this session's own
   * grant, intersected with its own approvals), identical for every sibling no matter which spawn
   * prompted the human. A value scoped to one specific child is never written to this global channel.
   */
  publishChildEnv(): void;
  /** Exact selected directory whose stored grant was read; provisional process.cwd() before owner binding. */
  storeCwd: string;
  /** Observed provenance only. Explicit/inherited environment always takes precedence over a root store. */
  grantSource?: "environment" | "stored" | "default" | "invalid-store" | "missing-inherited" | "operator-init";
  /** Invalid stored state fails closed and is reported/ledgered during session_start. */
  grantStoreRefusal?: { reason: GrantStoreRefusalReason; path: string };
  /**
   * Adopt the project choice made DURING the session — grant plus optional default ledger — without restart.
   *
   * Narrow by design: it sets the session's own grant and republishes, so the very next spawn is bounded by
   * it. It does **not** reach children that already exist; those are separate processes whose environment
   * was fixed when they started, and reaching into them is neither possible nor desirable — a child's
   * ceiling should not move under it mid-run.
   *
   * Only a human can reach this. Slash commands are user-invoked; no tool exposes it, so a model cannot
   * widen its own session's ceiling by calling something.
   */
  adoptGrant(grant: Capability[], projectLedger?: string): void;
  reconcileEnvironment(environment: NodeJS.ProcessEnv, lifecycle: ReloadLifecycle, cwd?: string): void;
}
/**
 * Parse the environment once and build the session every other module reads through.
 *
 * `extensionPath` is passed in rather than derived here: it must name the file **pi loads as the
 * extension**, so a child granted `tool:delegate` can be started with `-e <that file>`. `grants.ts` is that
 * file, and only `grants.ts` can say so about itself.
 */
/**
 * Load this project's definitions and capability catalog into the session.
 *
 * **One loader, two callers.** `session_start` runs it, and so does `/grants init` — which writes the very
 * files it reads, so a session that skipped this held `agent:review` while believing no definition of that
 * name existed, and the model was told `Available: none` (R-39's shape, reintroduced by the feature whose
 * selling point is "no restart"). Two copies of these three steps is how the two callers come to disagree
 * about what loading means, so there is one.
 */
/**
 * ADR-0042: a root records what each registered workspace id MEANT, once, before anything can rewrite it.
 *
 * **Only a session that inherited no pin establishes one.** A descendant that could mint its own would rewrite
 * the registry, re-establish, and route anywhere — the mechanism would be a comment. So an inherited value is
 * left exactly as it arrived, including an empty one, which says "your parent established a pin and gave you
 * nothing from it" and refuses at routing with its own message.
 *
 * Failing to establish is not an error: a machine with no registry has no workspaces to route to, and the
 * absent pin refuses anything that tries. That is the same direction as every other failure in this mechanism.
 */
async function establishRootPin(session: GrantsSession, lifecycle: ReloadLifecycle): Promise<void> {
  assertDiscoveryHealthy(session, lifecycle);
  if (lifecycle.workspacePinFailure) throw lifecycle.workspacePinFailure;
  if (session.pinSettled) return;
  // **One assignment, at the end, on every path.** Review found the previous shape — assign at each `return`
  // — missing two of five exits: the `catch` around an unreadable registry, which is precisely the state a
  // child can create by truncating the file, and the no-registry return. A root that took either reached the
  // RELOAD with the lifecycle still empty and minted over whatever the registry said by then, routing into
  // prod. That is the checklist failing, so the checklist is gone: the body computes a value and the caller
  // assigns both fields once.
  // **Settled AFTER the value exists.** Setting the flag first meant a throw would leave the session marked
  // settled with nothing settled — routing nowhere, which is safe, but with the LIFECYCLE unset, so the next
  // reload would mint again. Review could construct no throw today; "currently unreachable" is exactly the
  // property this feature has now been wrong about four times, and the ordering costs nothing.
  // Charge/publish BEFORE invoking trusted loaders: reentrant startup/init/reload joins the same owner.
  lifecycle.workspacePinAcquisition ??= Promise.resolve().then(async () => {
    const settled = await settleWorkspacePin(session, lifecycle);
    assertDiscoveryHealthy(session, lifecycle);
    lifecycle.workspacePin = settled;
    return settled;
  });
  const settled = await lifecycle.workspacePinAcquisition;
  assertDiscoveryHealthy(session, lifecycle);
  session.pinSettled = true;
  session.workspacePin = settled;
}

/**
 * What this session's destination pin IS (ADR-0042). Ordinary unavailable registries settle an empty map;
 * physical reader cleanup failures instead retain their exact rejected outcome on the owning lifecycle.
 *
 * An empty map means "settled, and you may route nowhere", which is different from never having settled.
 * The distinction that matters is not empty-versus-absent but
 * settled-versus-not, and settling happens exactly once per owner.
 */
async function settleWorkspacePin(session: GrantsSession, lifecycle: ReloadLifecycle): Promise<WorkspacePins> {
  // Settled by an EARLIER SESSION OBJECT for this same owner — an extension reload. Adopting rather than
  // re-deriving is the point: a root may mint, but only once, and only from the registry as it stood before
  // any child had a chance to rewrite it.
  if (lifecycle.workspacePin) return lifecycle.workspacePin;

  const raw = lifecycle.root[ENV_WORKSPACE_PIN];
  const inherited = parseWorkspacePin(raw);
  // Inherited, so it is authority and is kept exactly as it arrived — including an empty one, which says
  // "your parent established a pin and gave you none of it".
  if ("pins" in inherited) return inherited.pins;

  // **A DESCENDANT NEVER MINTS.** Review reproduced the escalation end to end across a real process boundary:
  // `workspacePinEnv` OMITS the variable when a parent has no pin of its own — which happens whenever that
  // parent's registry was unreadable at its start, a state any child with `tool:write` can arrange — and the
  // child then read the absence as "I am a root", minted from the registry it had just rewritten, and routed
  // to the prod worktree holding only `workspace:staging`. Depth already rides in the environment and already
  // attenuates downward, so it is enough on its own.
  //
  // A MALFORMED value refuses for the same reason even at the root. The module header says missing, empty,
  // malformed and mismatched all refuse; that was true of the routing check and false here, where a refusal
  // fell through to minting. A tamperer who can corrupt one byte must not thereby earn a promotion.
  if (session.depth > 0 || raw !== undefined) return new Map();

  const registryPath = process.env[ENV_WORKSPACE_REGISTRY];
  if (!registryPath) return new Map();
  try {
    let registry: Awaited<ReturnType<typeof loadWorkspaceRegistry>>;
    try {
      registry = await (session.discovery.registry ?? loadWorkspaceRegistry)(registryPath);
    } catch (error) {
      if (error instanceof BoundedReadCleanupError) throw error;
      assertDiscoveryHealthy(session, lifecycle);
      // Only registry unavailability is soft: the catalog reports it, and settling prevents later reminting.
      return new Map();
    }
    assertDiscoveryHealthy(session, lifecycle);
    // **The id SET, which the destination pin does not cover.** ADR-0042 bound what an id means; a child
    // holding `tool:write` inherits the registry path and can append an id of its own, and the NEXT root
    // session mints a pin for it. Measured: a child-created id reached the catalog, the pin and a real route
    // with no operator action. So an id nobody accepted is not pinned, and therefore not routable.
    const acceptance = await reconcileAcceptedWorkspaces(
      registryPath,
      Object.keys(registry.workspaces),
      process.env,
      session.discovery.acceptanceRead,
      () => assertDiscoveryHealthy(session, lifecycle),
    );
    assertDiscoveryHealthy(session, lifecycle);
    const skips = acceptance.unaccepted.map(
      (id) => `${id} — it is in the registry but this machine has never accepted it`,
    );
    const accepted = new Set(acceptance.accepted);
    const narrowed = {
      workspaces: Object.fromEntries(Object.entries(registry.workspaces).filter(([id]) => accepted.has(id))),
    };
    const pins = await establishWorkspacePin(
      narrowed,
      async (path) => {
        assertDiscoveryHealthy(session, lifecycle);
        try {
          return await (session.discovery.canonicalise ?? realpath)(path);
        } finally {
          assertDiscoveryHealthy(session, lifecycle);
        }
      },
      (id, reason) => {
        assertDiscoveryHealthy(session, lifecycle);
        skips.push(`${id} — ${reason}`);
      },
    );
    assertDiscoveryHealthy(session, lifecycle);
    session.workspaceAcceptance = acceptance;
    for (const skip of skips) session.workspaceSkips.push(skip);
    return pins;
  } catch (error) {
    if (error instanceof BoundedReadCleanupError) {
      lifecycle.workspacePinFailure = error;
      throw error;
    }
    throw error;
  }
}

/** Publish a safely observed rejection for delegation, never a fulfilled prior catalog. The extension reports it. */
export function recordDiscoveryCleanupFailure(
  session: GrantsSession,
  error: BoundedReadCleanupError,
  lifecycle = session.reloadLifecycle,
): BoundedReadCleanupError {
  const failure = collectBoundedReadFailures([lifecycle.discoveryCleanupFailure, error])!;
  lifecycle.discoveryCleanupFailure = failure;
  if (session.reloadLifecycle === lifecycle) session.discoveryCleanupFailure = failure;
  return failure;
}

export function retainDiscoveryCleanupFailure(
  session: GrantsSession,
  error: BoundedReadCleanupError,
  lifecycle = session.reloadLifecycle,
): void {
  const failure = recordDiscoveryCleanupFailure(session, error, lifecycle);
  if (session.reloadLifecycle === lifecycle) {
    session.catalogReady = Promise.reject(failure);
    void session.catalogReady.then(undefined, () => undefined);
  }
}

/** Terminal owner state, checked independently of a replaceable catalog promise and after every wait. */
export function assertDiscoveryHealthy(session: GrantsSession, lifecycle = session.reloadLifecycle): void {
  const failure =
    lifecycle.discoveryCleanupFailure ??
    lifecycle.workspacePinFailure ??
    (session.reloadLifecycle === lifecycle ? session.discoveryCleanupFailure : undefined);
  if (failure) throw failure;
  if (session.reloadLifecycle !== lifecycle) throw new Error("discovery owner replaced before publication");
}

async function delegationCatalog(session: GrantsSession): Promise<Catalog> {
  const lifecycle = session.reloadLifecycle;
  assertDiscoveryHealthy(session, lifecycle);
  const catalog = await session.catalogReady;
  assertDiscoveryHealthy(session, lifecycle);
  return catalog;
}

export async function loadProjectDefinitions(
  session: GrantsSession,
  cwd: string,
  lifecycle = session.reloadLifecycle,
  selected?: readonly SelectedCommand[],
): Promise<void> {
  try {
    assertDiscoveryHealthy(session, lifecycle);
    await loadProjectDiscovery(session, cwd, lifecycle, selected);
  } catch (error) {
    if (error instanceof BoundedReadCleanupError) retainDiscoveryCleanupFailure(session, error, lifecycle);
    throw error;
  }
}

async function loadProjectDiscovery(
  session: GrantsSession,
  cwd: string,
  lifecycle: ReloadLifecycle,
  selected?: readonly SelectedCommand[],
): Promise<void> {
  await establishRootPin(session, lifecycle);
  // The MCP pin settles in the same place and under the same owner: once, before anything can delegate.
  settleMcpPin(session, lifecycle, cwd);
  const skips: string[] = [];
  assertDiscoveryHealthy(session, lifecycle);
  const snapshot =
    selected === undefined ? undefined : await selectedDefinitions(selected, session.publicEvidence !== undefined);
  const definitions =
    snapshot?.definitions ??
    (await (session.discovery.definitions ?? loadDefinitions)(cwd, (_path, reason) => skips.push(reason)));
  if (snapshot) skips.push(...snapshot.skips);
  assertDiscoveryHealthy(session, lifecycle);
  const ready = buildCatalog(
    {
      ...(snapshot ? { snapshot } : {}),
      cwd,
      observedTools: session.observedTools,
      // ADR-0035: `workspace:<id>` is a capability, so the registered ids belong in the catalog the same way
      // discovered definitions do — for `/grants` to list what this session may route to and for `init` to
      // scaffold them. Read live rather than cached at load, because the registry is an operator file.
      registryPath: process.env[ENV_WORKSPACE_REGISTRY],
    },
    session.discovery,
  );
  session.catalogReady = ready;
  const catalog = await ready;
  assertDiscoveryHealthy(session, lifecycle);
  session.definitions = definitions;
  session.definitionSkips = skips;
  session.catalog = catalog;
}
export function createGrantsSession(
  extensionPath: string | undefined,
  lifecycle?: ReloadLifecycle,
  observerExtensionPath?: string,
  discovery: SessionDiscovery = {},
): GrantsSession {
  const started = lifecycle ? undefined : beginExtensionLifecycle();
  const activeLifecycle = lifecycle ?? started!.lifecycle;
  const environment = lifecycle ? process.env : started!.environment;
  const activityRootId = activeLifecycle.activityRootId ?? randomUUID();
  activeLifecycle.activityRootId = activityRootId;
  const inheritedEpisodeId = environment[ENV_EPISODE_ID];
  const episodeId = isEpisodeId(inheritedEpisodeId)
    ? inheritedEpisodeId
    : activeLifecycle.episodeId && isEpisodeId(activeLifecycle.episodeId)
      ? activeLifecycle.episodeId
      : newEpisodeId();
  activeLifecycle.episodeId = episodeId;
  // Local governance is on unless PI_DADDY_GOVERNANCE opts out; explicit inherited grants still win.
  // The factory precedes ctx, so its cwd/store identity is reconciled at session_start.
  const grantRaw = environment[ENV_GRANT];
  const bounds = depthConfig(environment[ENV_DEPTH], environment[ENV_MAX_DEPTH]);
  const storeCwd = process.cwd();
  // One root-only store read supplies both decisions made by `/grants init`. A child always has ENV_GRANT,
  // so it cannot activate a ledger merely because its routed cwd happens to have a v2 store (ADR-0037).
  const storedState = storedGrantSessionState(grantRaw ?? (bounds.depth > 0 ? "" : undefined), storeCwd);
  const governanceOff = environment[ENV_GOVERNANCE]?.trim() === "off" || environment[ENV_GOVERNANCE]?.trim() === "0";
  const governed = governanceOff ? false : true;
  const inherited = governanceOff ? storedState.inherited : storedState.governed ? storedState.inherited : [WILDCARD];
  const grantStoreRefusal = storedState.refusal;
  const ledgerRaw = environment[ENV_LEDGER];
  // Capture provenance before publishChildEnv writes this session's derived default into process.env. A later
  // `/grants init` for ctx.cwd must not mistake our own publication for an operator override.
  const ledgerFromEnvironment = ledgerRaw !== undefined;
  const storedLedger = storedState.defaultLedger;
  // G7 / A-S4 + B-I4: strict, three-way parsing that fails CLOSED. A malformed bound used to yield
  // `NaN`, and every comparison against `NaN` is false, so depth limiting switched itself off.
  const runtimeConfig = projectDefinitionRuntimeConfiguration(storeCwd);
  const depth = bounds.depth;
  const configuredDepth =
    environment[ENV_MAX_DEPTH] === undefined ? loadEcosystemConfig(environment).delegation?.maxDepth : undefined;
  const maxDepth = runtimeConfig.malformed
    ? 0
    : configuredDepth !== undefined && bounds.malformed.length === 0
      ? configuredDepth
      : bounds.maxDepth;
  const emptyCatalog = makeCatalog([]);
  const capacityState = capacityForLifecycle(activeLifecycle, environment[ENV_FANOUT]);
  const session: GrantsSession = {
    governed,
    inherited,
    depth,
    maxDepth,
    malformedBounds: [...bounds.malformed, ...(runtimeConfig.malformed ? [runtimeConfig.malformed] : [])],
    definitionSkips: [],
    workspacePin: undefined,
    pinSettled: false,
    mcpPin: undefined,
    mcpPinSettled: false,
    mcpSkips: [],
    workspaceSkips: [],
    workspaceAcceptance: undefined,
    // ADR-0012: `bash` is gated by DEFAULT — but only in a governed session. An ungoverned one
    // (no PI_DADDY_GRANT) still blocks nothing, so "governance is opt-in" holds exactly where it always
    // did. Inside a session the operator already chose to govern, handing a child `bash` hands it an
    // ungoverned-descendant escape hatch, and doing that silently is what changes here.
    // `PI_DADDY_GATED=""` turns the default off; absent and empty are deliberately distinguishable.
    // With the MCP switch on, the default list also carries the marker `mcp:*` (decision of 2026-11-30).
    gated: governed
      ? gatedFromEnv(environment[ENV_GATED], childMcpSwitch(environment[ENV_CHILD_MCP]).enabled)
      : parseList(environment[ENV_GATED]),
    // Presence wins, including an explicitly empty value for a one-run opt-out. The store is eligible only
    // when ENV_GRANT was absent above, preserving the environment as the child's single authority channel.
    ledgerPath: ledgerRaw !== undefined ? ledgerRaw : storedLedger,
    ledgerFromEnvironment,
    // The un-probed reading. `resolveExecutor` replaces it at session start; until then a `1` already reads as
    // a refusal, which is the safe direction — a delegation that somehow ran before the probe would refuse
    // rather than quietly use the wrong executor.
    executor: chooseExecutor(),
    // `ownSpawnId` comes from the parent (F8), so ids form one tree across process boundaries instead of
    // every level restarting at `d0` and the ledger becoming unjoinable.
    ownSpawnId: environment[ENV_PARENT_ID]?.trim() || `d${depth}`,
    ownExecutionId: environment[ENV_EXECUTION_ID]?.trim() || undefined,
    episodeId,
    fanoutBudget: capacityState.allocator.total,
    fanoutFromEnvironment: environment[ENV_FANOUT] !== undefined,
    capacity: capacityState.allocator,
    capacityRefusal: capacityState.refusal,
    /**
     * Review finding S-5, fixed. The comment on the tools has always claimed conditional registration; the
     * call was unconditional, `DELEGATE_CAPABILITY` was imported and never used, and "withhold it and the
     * child is a leaf" was simply untrue on this path.
     *
     * Provisional before owner binding; session_start recomputes it from that owner's root before activation.
     */
    mayDelegate: !governed || inherited.includes(DELEGATE_CAPABILITY) || inherited.includes(WILDCARD),
    ownerBound: false,
    publicEvidence: createPublicEvidenceOwner(environment[ENV_PUBLIC_EVIDENCE_DIR]),
    allowUnresolvedModels: environment[ENV_ALLOW_UNRESOLVED_MODELS] === "1",
    nativeSessionRoot: nativeSessionRootFromEnv(process.env),
    modelResolutionCache: new Map<string, boolean>(),
    definitionRuntimeSettings: runtimeConfig.settings,
    definitionRuntimeOverrides: new Map<string, DefinitionRuntimeChoice>(),
    extensionPath,
    observerExtensionPath,
    activityRootId,
    reloadLifecycle: activeLifecycle,
    sessionApprovals: new Set<string>(),
    sessionApprovalBindings: new Map<string, ApprovalBinding>(),
    inheritedApprovals: parseInherited(environment[ENV_APPROVED]),
    approvalGateFor: createApprovalGateProvider(),
    cwd: process.cwd(),
    ownGrant: deriveOwnGrant(inherited, null),
    observed: false,
    observedTools: null,
    definitions: new Map<string, SkillDefinition>(),
    discovery: Object.freeze({ ...discovery }),
    catalog: emptyCatalog,
    catalogReady: Promise.resolve(emptyCatalog),
    delegationContext: async (approved?: InheritableApproval[]) => {
      if (session.autoModeFailure) throw new Error(session.autoModeFailure);
      const childMcp = childMcpFacts(session);
      return {
        autoModeRef: session.autoMode?.reference,
        ownGrant: session.ownGrant,
        episodeId: session.episodeId,
        depth: session.depth,
        maxDepth: session.maxDepth,
        gated: session.gated,
        ledgerPath: session.ledgerPath,
        extensionPath: session.extensionPath,
        observerExtensionPath: session.observerExtensionPath,
        childToolSources: session.childToolSources?.(),
        // A preview from the inventory; a dispatch overrides it with the live tool context's answer.
        ...session.parentToolContext?.(),
        childEnv: activityChildEnv(session.activity),
        // ADR-0042: the pin this session holds, handed to the kernel so a delegated child inherits a narrowed
        // one through the same builder `publishChildEnv` uses. Read here rather than in the kernel so there is
        // one place that knows the environment is where a session's own pin lives.
        ...(session.workspacePin ? { workspacePin: session.workspacePin } : {}),
        // MCP tools (2026-11-30): present only where the switch and governance leave the path open; it carries
        // this session's pin and the configuration files as they are for this decision.
        ...(childMcp ? { childMcp } : {}),
        // Context is staged only after its capability survives the ceiling, grant and gate.
        stageHandoff: (granted, options) =>
          createHandoffStager({
            cwd: session.cwd,
            forkRoot: contextForksDir(privateFolder()),
            ...(session.parentSession ? { parentSession: session.parentSession } : {}),
          })(granted, options),
        catalog: await delegationCatalog(session),
        // R-32: where each granted skill lives, so `planSpawn` can pass `--skill` for those and only those.
        // Derived from the catalog's own `source`, so it cannot drift from what was discovered.
        skillPaths: skillPathsFromCatalog(await delegationCatalog(session)),
        // ADR-0016: operator-authored SKILL.md definitions, so `delegate({agent})` can name one.
        definitions: session.definitions,
        // Inherit applicable AGENTS.md files in trusted workspaces by default (Settings opt-out: delegation.inheritContextFiles).
        contextFiles: Boolean(
          session.projectTrusted && loadEcosystemConfig().delegation?.inheritContextFiles !== false,
        ),
        // Plan the real terminal invocation explicitly; the captured backend remains one-shot JSON.
        // Read the selected executor at dispatch, after its live qualification completes.
        interactive: false,
        ...(approved ? { approved } : {}),
      };
    },
    storeCwd,
    ...(grantStoreRefusal ? { grantStoreRefusal } : {}),
    adoptGrant: (grant: Capability[], projectLedger?: string) => {
      // Governed too, not just bounded. A session that starts with no grant and then runs `/grants init` is
      // governed from that moment: every spawn is bounded by what was just stored. Leaving this false made
      // `/grants` print "inactive" while holding thirteen capabilities — a status line contradicting the
      // enforcer, which is the defect R-28 is named for.
      session.governed = true;
      session.inherited = [...grant];
      session.ownGrant = deriveOwnGrant(session.inherited, session.observedTools);
      session.grantSource = "operator-init";
      session.storeCwd = session.cwd;
      // An environment ledger remains the explicit answer. Otherwise init's v2 choice becomes live now,
      // before publishChildEnv gives the same absolute path to descendants.
      if (!session.ledgerFromEnvironment && projectLedger !== undefined) {
        session.ledgerPath = projectLedger;
      }
      session.publishChildEnv();
    },
    reconcileEnvironment: (environment, lifecycle, cwd = session.cwd) => {
      const runtimeConfig = projectDefinitionRuntimeConfiguration(cwd);
      session.storeCwd = cwd;
      const evidenceDirectory = environment[ENV_PUBLIC_EVIDENCE_DIR];
      if (session.reloadLifecycle !== lifecycle || session.publicEvidence?.directory !== evidenceDirectory)
        session.publicEvidence = createPublicEvidenceOwner(evidenceDirectory);
      if (session.reloadLifecycle !== lifecycle) {
        session.pinSettled = false;
        session.workspacePin = undefined;
        // The MCP pin goes with the old owner too; the new one settles from its own root.
        session.mcpPinSettled = false;
        session.mcpPin = undefined;
        session.mcpSkips = [];
        session.discoveryCleanupFailure = lifecycle.discoveryCleanupFailure;
      }
      reconcileSessionEnvironment(session, environment, lifecycle);
      session.definitionRuntimeSettings = runtimeConfig.settings;
      if (runtimeConfig.malformed) {
        session.maxDepth = 0;
        session.malformedBounds.push(runtimeConfig.malformed);
      }
    },
    publishChildEnv: () => {
      const env = childEnv({
        autoModeRef: session.autoMode?.reference,
        ownGrant: session.ownGrant,
        episodeId: session.episodeId,
        depth: session.depth,
        maxDepth: session.maxDepth,
        gated: session.gated,
        ledgerPath: session.ledgerPath,
        approved: republishable(session),
        // ADR-0042. The pin this session holds, which `childEnv` narrows to what the child's grant names. A
        // session with no pin passes none, and its children can route nowhere — the fail-closed direction.
        ...(session.workspacePin ? { workspacePin: session.workspacePin } : {}),
        ...(session.mcpPin ? { mcpPin: session.mcpPin } : {}),
        // G7 / B-I8: an ungoverned session publishes nothing, so "governance is opt-in" holds for
        // descendants too. Previously it exported its own observed tool surface as their grant.
        governed: session.governed,
      });
      // Clear omitted fields: another owner's provenance must never reach this session's children.
      for (const key of GRANT_ENV_KEYS) delete process.env[key];
      for (const [key, value] of Object.entries(env)) process.env[key] = value;
      rememberChildPublication(session.reloadLifecycle);
    },
  };
  return session;
}

function projectDefinitionRuntimeConfiguration(cwd: string): {
  settings: DefinitionRuntimeSettings;
  malformed?: string;
} {
  const empty = { settings: definitionRuntimeSettingsFrom(undefined) };
  try {
    const path = projectSettingsPath(cwd);
    const parsed: unknown = JSON.parse(readBoundedTextSync(path, { maxBytes: 1024 * 1024 }).text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return { ...empty, malformed: "settings.json model defaults" };
    const root = parsed as Record<string, unknown>;
    const candidates = [root.defaults, ...(Array.isArray(root.definitions) ? root.definitions : [])];
    for (const candidate of candidates) {
      if (candidate === undefined) continue;
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate))
        return { ...empty, malformed: "settings.json model defaults" };
      const value = candidate as Record<string, unknown>;
      if (value.model !== undefined && !parseConfiguredModel(value.model))
        return { ...empty, malformed: "settings.json model" };
      if (value.thinking !== undefined && !parseThinkingLevel(value.thinking))
        return { ...empty, malformed: "settings.json thinking" };
    }
    return {
      settings: definitionRuntimeSettingsFrom(root),
    };
  } catch (error) {
    if (error instanceof BoundedReadCleanupError) throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty;
    return { ...empty, malformed: "settings.json model defaults" };
  }
}
