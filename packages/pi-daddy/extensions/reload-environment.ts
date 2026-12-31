import { newEpisodeId } from "../src/kernel/episode-id.ts";
import { ENV_AUTO_MODE, ENV_AUTO_MODE_REF } from "../src/kernel/env-names.ts";
import type { OwnerCapacity } from "./session-capacity.ts";
import { GRANT_ENV_KEYS } from "../src/kernel/propagation.ts";
import type { BoundedReadCleanupError } from "../src/kernel/bounded-read.ts";

/** The root baseline and latest child publication for one real Pi session owner. */
export interface ReloadLifecycle {
  workMode?: import("./work-mode.ts").WorkModeLifecycle;
  operationFinals?: import("./delegation-operations.ts").OperationFinalStore;
  executionSettings?: { nativeSessionId: string; wallMs?: number; idleMs?: number };
  autoMode?: import("./session-auto-mode.ts").SessionAutoLifecycle;
  /** The user switched Auto off, and the conversation that takes over the window keeps it off. */
  autoOff?: boolean;
  /**
   * Optional tools the user switched off in the dashboard. Pi's tool_search can load them again, so calls are refused.
   * Here because `/reload` builds a new session.
   */
  toolsOff?: Set<string>;
  projectMemorySelection?: { sessionId: string; enabled: boolean };
  projectMemoryOwner?: { retire(): void; setEnabled(enabled: boolean): void; active(): boolean };
  runtimeSnapshotUnsubscribe?: () => void;
  runtimeSnapshotGeneration?: object;
  runtimeSettlements?: Map<string, import("../src/governance/runtime-settlement.ts").RuntimeSettlement>;
  runtimeSettlement?: import("../src/governance/runtime-settlement.ts").RuntimeSettlement;
  root: Record<string, string | undefined>;
  /** Never replaced for the same owner, even when an explicit root environment changes. */
  capacity?: OwnerCapacity;
  published?: Record<string, string | undefined>;
  activityRootId?: string;
  episodeId?: string;
  /**
   * The destination pin this owner settled on (ADR-0042), which must survive an extension reload.
   *
   * **Here rather than on the session, because a reload builds a NEW session.** `session.pinSettled` closed
   * the `/grants init` re-mint, which reuses one session object, and left the reload open: a fresh object has
   * no flag, a root legitimately inherited nothing and sits at depth 0, so it minted a second time — against
   * whatever the registry said by then, which a child with `tool:write` had had the whole session to rewrite.
   * A security review reproduced it. That is the same rule-on-the-object, second-path-builds-another-object
   * shape this package keeps finding, three times in this feature alone.
   *
   * The lifecycle is keyed by owner in a `WeakMap` and is already the thing that "recovers its root rather
   * than its child publication", so it is where settled-ness belongs.
   */
  workspacePin?: ReadonlyMap<string, string>;
  /**
   * The MCP identity pin this owner settled on (decision of 2026-11-30), kept here for the reason above: a reload
   * builds a new session, and a root that minted again would pin whatever a child had written by then. Present
   * means settled, whether or not any pin exists; `pins` absent means the MCP path was closed at settlement.
   */
  mcpPin?: { pins?: ReadonlyMap<string, string>; skips: readonly string[] };
  /** Failed pin acquisition stays failed for this owner even after explicit physical cleanup or reload. */
  workspacePinFailure?: BoundedReadCleanupError;
  /** One charged acquisition per actual owner, published before trusted loader callbacks. */
  workspacePinAcquisition?: Promise<ReadonlyMap<string, string>>;
  /** Catalog failure is terminal for this lifecycle too, not merely one extension object. */
  discoveryCleanupFailure?: BoundedReadCleanupError;
  /**
   * Agent name → the definitionId its last successful `delegate_describe` in this Pi session returned (2026-11-17).
   * Here so it survives `/reload` with the conversation that saw the describe; `grants.ts` clears it on every
   * other session start and on tree navigation, and an explicit root replacement does not carry it over.
   */
  describedDefinitions?: Map<string, string>;
}
type SessionOwner = object;

interface NewSessionFiles {
  previous?: string;
  target?: string;
}

interface ReloadState {
  owners: WeakMap<SessionOwner, ReloadLifecycle>;
  latestChildPublication?: {
    lifecycle: ReloadLifecycle;
    environment: Record<string, string | undefined>;
    next?: NewSessionFiles & { autoOff: boolean };
  };
}
const RELOAD_STATE = Symbol.for("pi-daddy.reload-environment.v1");
function state(): ReloadState {
  const global = globalThis as typeof globalThis & { [key: symbol]: ReloadState | undefined };
  return global[RELOAD_STATE] ?? (global[RELOAD_STATE] = { owners: new WeakMap() });
}

function snapshot(): Record<string, string | undefined> {
  return Object.fromEntries(GRANT_ENV_KEYS.map((key) => [key, process.env[key]]));
}
function same(left: Record<string, string | undefined>, right: Record<string, string | undefined>): boolean {
  return GRANT_ENV_KEYS.every((key) => left[key] === right[key]);
}
function withRoot(root: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return { ...process.env, ...root };
}

/**
 * Does the conversation in this window give way to another one (/new, /resume, /fork, /clone)? A program that drives
 * Pi in RPC mode has the same commands.
 */
export function replacesSession(event: { reason?: string } | undefined, ctx: { mode?: string; hasUI?: boolean }) {
  const window = ctx.hasUI === true && (ctx.mode === "tui" || ctx.mode === "rpc");
  return window && ["new", "resume", "fork"].includes(event?.reason ?? "");
}

/**
 * What tells one handover from another: the files of both conversations, as Pi names them. A window started with
 * --no-session has none. There /new stays in the folder, so the folder stands in for them.
 */
export function newSessionFiles(
  reason: string | undefined,
  previous: string | undefined,
  target: string | undefined,
  folder: string,
): NewSessionFiles {
  return { previous, target: target ?? (reason === "new" && !previous ? `no file, in ${folder}` : undefined) };
}

/**
 * Only the outgoing publisher may designate its successor, which can belong to another folder or be the same
 * conversation again.
 * `autoOff` says that the user switched Auto off and that it stays off in the successor. That can be this owner itself:
 * with --no-session Pi keeps it for /fork and /clone.
 */
export function expectNewSession(lifecycle: ReloadLifecycle, files: NewSessionFiles, autoOff = false): void {
  lifecycle.autoOff = autoOff;
  const publication = state().latestChildPublication;
  if (publication?.lifecycle === lifecycle && files.target && same(snapshot(), publication.environment))
    publication.next = { ...files, autoOff };
}

/** Factory-time state is provisional: ExtensionAPI is recreated before the stable session owner is known. */
export function beginExtensionLifecycle(): { environment: NodeJS.ProcessEnv; lifecycle: ReloadLifecycle } {
  const root = snapshot();
  const publication = state().latestChildPublication;
  if (
    publication?.environment[ENV_AUTO_MODE_REF] &&
    root[ENV_AUTO_MODE_REF] === publication.environment[ENV_AUTO_MODE_REF]
  ) {
    // Recognize our own published Auto reference independently of unrelated grant setting changes.
    // A new SDK owner must not adopt another local owner; a real descendant has no local publication.
    if (root[ENV_AUTO_MODE] === publication.environment[ENV_AUTO_MODE])
      root[ENV_AUTO_MODE] = publication.lifecycle.root[ENV_AUTO_MODE];
    root[ENV_AUTO_MODE_REF] = publication.lifecycle.root[ENV_AUTO_MODE_REF];
  }
  return { environment: withRoot(root), lifecycle: { root } };
}

/**
 * Bind an extension lifecycle to Pi's stable owner at session_start.
 *
 * A matching latest publication is child state from a known owner, not an explicit replacement for this
 * owner. An unmatched environment change is an explicit root replacement for THIS owner only.
 */
export function bindReloadLifecycle(
  owner: SessionOwner,
  provisional: ReloadLifecycle,
  replacement?: NewSessionFiles,
): {
  lifecycle: ReloadLifecycle;
  environment: NodeJS.ProcessEnv;
  autoOff?: boolean;
} {
  const holder = state();
  let existing = holder.owners.get(owner);
  if (!existing) {
    let autoOff = false;
    if (replacement) {
      // Re-read at bind: another publisher or an explicit restriction can arrive after the extension factory.
      let root = beginExtensionLifecycle().lifecycle.root;
      let runtimeSettlements: ReloadLifecycle["runtimeSettlements"];
      const publication = holder.latestChildPublication;
      const next = publication?.next;
      if (publication && next && replacement.previous === next.previous && replacement.target === next.target) {
        delete publication.next;
        autoOff = next.autoOff;
        if (same(snapshot(), publication.environment)) {
          root = { ...publication.lifecycle.root };
          // This process keeps the lock on the run records of every conversation it had open. Reuse them on the way
          // back to one: a second lock would be refused, and with it the task controls of that conversation.
          runtimeSettlements = publication.lifecycle.runtimeSettlements;
        }
      }
      provisional = { root, episodeId: newEpisodeId(), ...(runtimeSettlements ? { runtimeSettlements } : {}) };
    }
    holder.owners.set(owner, provisional);
    return { lifecycle: provisional, environment: withRoot(provisional.root), autoOff };
  }

  const { autoOff } = existing;
  delete existing.autoOff;
  const current = snapshot();
  if (!holder.latestChildPublication || !same(current, holder.latestChildPublication.environment)) {
    // No pi-daddy lifecycle published what is currently in process.env, so this is an explicit change to
    // this owner's root rather than another bound session's child state.
    // **An explicit root replacement is a NEW grant, so the settled pin must go with the old one — but only
    // when the root ACTUALLY changed.** The condition above is broader than this comment used to claim: its
    // first disjunct fires when nothing has published yet in the process, where nothing has been replaced at
    // all. Deleting there re-opened the mint window on the next reload, which review reproduced. Comparing
    // against the stored root is what makes "replacement" mean replacement.
    //
    // The widening this closes: a replacement was honoured for the grant, the depth and the approvals and
    // silently ignored for the pin, so a session reconciled to depth 1 — believing itself a descendant —
    // kept a root-minted pin naming a workspace the replacement root never granted. Deleting it makes the
    // next `establishRootPin` re-settle from the new root, which for a descendant means minting nothing.
    if (!same(current, existing.root)) {
      // Pending old-root operations keep THEIR original owner; they cannot publish/fault this replacement.
      existing = {
        root: current,
        autoMode: existing.autoMode,
        executionSettings: existing.executionSettings,
        workMode: existing.workMode,
        toolsOff: existing.toolsOff,
        activityRootId: existing.activityRootId,
        episodeId: existing.episodeId,
        capacity: existing.capacity,
        runtimeSettlement: existing.runtimeSettlement,
        runtimeSettlements: existing.runtimeSettlements,
        runtimeSnapshotUnsubscribe: existing.runtimeSnapshotUnsubscribe,
        runtimeSnapshotGeneration: existing.runtimeSnapshotGeneration,
      };
      holder.owners.set(owner, existing);
    }
    existing.root = current;
  }
  return { lifecycle: existing, environment: withRoot(existing.root), autoOff };
}

/** Publish only parent-level child state, and retain which owner made the process-global publication. */
export function rememberChildPublication(lifecycle: ReloadLifecycle): void {
  const environment = snapshot();
  lifecycle.published = environment;
  state().latestChildPublication = { lifecycle, environment };
}
