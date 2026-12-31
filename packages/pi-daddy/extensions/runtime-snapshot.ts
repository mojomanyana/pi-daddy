import { createTaskDispatchController } from "./task-dispatch-controller.ts";
import { registerDeliveryTaskBridge } from "./delivery-task-bridge.ts";
import { bindTaskHistory } from "../contracts/task-history/v1/producer.ts";
import { registerOperationRecoveryBridge } from "./operation-recovery-bridge.ts";
import { registerDashboardPrompts } from "./dashboard-ui-prompts.ts";
import { registerInitiativeRuntime } from "./initiative-runtime.ts";
import { registerDashboardLive } from "./dashboard-live.ts";
import { registerDashboardSources } from "./dashboard-sources.ts";
import { registerArtifactBridge, OPERATION_ARTIFACT_READY_EVENT, type ArtifactBridgeOwner } from "./artifact-bridge.ts";
import { operationHistory, operationArtifactReference } from "./delegation-artifacts.ts";
/** Trusted extension event bridge. Tool calls and model-produced text cannot supply runtime facts. */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { realpath } from "node:fs/promises";
import { openRuntimeSettlement, settlementHash } from "../src/governance/runtime-settlement.ts";
import { reconcileDelegationCapacity } from "./session-capacity.ts";
import { agentDir } from "../src/kernel/project-paths.ts";
import { privateFolder } from "../src/kernel/private-session.ts";
import { operationArtifactInstance } from "../src/governance/operation-artifact-scan.ts";
import type { GrantsSession } from "./session.ts";
import { bindOperationFinals, operationFinal } from "./delegation-operations.ts";
import { beginsNoTask } from "./project-memory-owner.ts";
export const OPERATION_HISTORY_EVENT = "pi-daddy:operation-history:v1";
export const OPERATION_STATUS_EVENT = "pi-daddy:operation-status:v1";
export const RUNTIME_SNAPSHOT_EVENT = "pi-daddy:runtime-snapshot:v1";
export function registerRuntimeSnapshot(
  pi: ExtensionAPI,
  session: GrantsSession,
): {
  bind(ctx: ExtensionContext): Promise<void>;
  retireDelivery(): void;
} {
  let bound: { sessionId: string; cwd: string; lifecycle: object } | undefined, problem: string | undefined;
  let observationOwner: typeof bound;
  let lastCtx: ExtensionContext | undefined;
  const generation = {};
  let bindSequence = 0;
  let ending = false;
  // Reading producer results is not evidence of process settlement. The live Pi
  // session and generation must still own every publication and every read.
  let artifactOwner: (ArtifactBridgeOwner & { lifecycle: object }) | undefined;
  const currentArtifactOwner = () =>
    !ending &&
    artifactOwner &&
    artifactOwner.lifecycle === session.reloadLifecycle &&
    session.reloadLifecycle.runtimeSnapshotGeneration === generation
      ? artifactOwner
      : undefined;
  const currentOwner = () =>
    bound?.lifecycle === session.reloadLifecycle && session.reloadLifecycle.runtimeSnapshotGeneration === generation
      ? bound
      : undefined;
  const initiative = registerInitiativeRuntime(pi, session, currentOwner, true);
  const isRoot = () => session.depth === 0;
  const filesOnly = process.platform === "win32" && process.arch === "x64";
  // Display observations need a bound Pi session even on hosts without a settlement journal.
  const currentObservation = () =>
    observationOwner?.lifecycle === session.reloadLifecycle &&
    session.reloadLifecycle.runtimeSnapshotGeneration === generation
      ? observationOwner
      : undefined;
  let bridges: { reset(): void; close(): void } | undefined;
  // Pi can load a package during project trust and then select a different copy for the session.
  // Keep `initiative_task` registered at load time, but attach pi.events listeners only when bind() runs.
  const ensureBridges = () => {
    if (bridges) return bridges;
    initiative.start();
    // Task limits constrain a live owner. They cannot issue a runtime attestation or an initiative grant.
    const taskOwner = () =>
      !ending && isRoot() ? (filesOnly ? currentArtifactOwner()?.owner : currentOwner()) : undefined;
    const taskDispatch = createTaskDispatchController(
      pi.events,
      taskOwner,
      agentDir,
      filesOnly ? undefined : () => session.reloadLifecycle.runtimeSettlement,
      (message) => (lastCtx?.hasUI ? lastCtx.ui.notify(message, "warning") : console.warn(`pi-daddy: ${message}`)),
      () => beginsNoTask(session, lastCtx?.hasUI === true),
      () => (!ending && isRoot() ? currentObservation() : undefined),
    );
    session.taskDispatch = taskDispatch;
    session.bindTaskObservation = () => {
      const owner = taskOwner();
      if (!owner) return;
      return bindTaskHistory(pi.events, "pi-daddy", {
        cwd: currentObservation()?.cwd ?? owner.cwd,
        sessionManager: { getSessionId: () => owner.sessionId },
      });
    };
    const stopDelivery = registerDeliveryTaskBridge(pi.events, currentOwner, () => !ending && isRoot(), taskDispatch);
    const dashboardLive = registerDashboardLive(pi, currentObservation, () => dashboardSources.selectedTaskId());
    const dashboardSources = registerDashboardSources(pi, currentObservation, Date.now, dashboardLive.turnId);
    session.dashboardObservations = () => dashboardSources.snapshot();
    session.dashboardRefreshSources = () => dashboardSources.requestRefresh();
    session.dashboardChoices = dashboardSources.choices;
    session.dashboardLive = dashboardLive;
    const prompts = registerDashboardPrompts(pi, currentOwner);
    session.dashboardPrompt = prompts.snapshot;
    session.dashboardArtifacts = [];

    const artifactBridge = registerArtifactBridge(pi, currentArtifactOwner);
    const recoveryBridge = registerOperationRecoveryBridge(pi, () =>
      artifactOwner &&
      bound?.lifecycle === session.reloadLifecycle &&
      session.reloadLifecycle.runtimeSnapshotGeneration === generation
        ? artifactOwner
        : undefined,
    );
    const unsubscribeRuntime = pi.events?.on?.(RUNTIME_SNAPSHOT_EVENT, (input: unknown) => {
      const request = input as {
        version?: number;
        requestId?: string;
        sessionId?: string;
        cwd?: string;
        reply?: (value: unknown) => void;
      };
      if (
        request?.version !== 1 ||
        typeof request.requestId !== "string" ||
        request.requestId.length > 512 ||
        typeof request.reply !== "function"
      )
        return;
      if (bound && session.reloadLifecycle.runtimeSnapshotGeneration !== generation) return;
      void (async () => {
        const current = bound,
          lifecycle = session.reloadLifecycle;
        const unavailable = (reason: string) => ({
          version: 1,
          requestId: request.requestId,
          sessionId: current?.sessionId ?? "",
          cwd: current?.cwd ?? "",
          ownerScope: "",
          ownerId: "",
          backend: session.executor.kind,
          qualified: false,
          state: "unknown",
          evidenceDigest: settlementHash({ reason }),
          settledExecutionIds: [],
          outstandingExecutionIds: [],
          reason,
        });
        if (
          !current ||
          current.lifecycle !== lifecycle ||
          request.sessionId !== current.sessionId ||
          request.cwd !== current.cwd ||
          !lifecycle.runtimeSettlement
        ) {
          request.reply!(unavailable(problem ?? "runtime owner is not ready"));
          return;
        }
        try {
          if (Array.isArray(session.capacity.retainedReservations)) await reconcileDelegationCapacity(session);
          const snapshot = await lifecycle.runtimeSettlement.snapshot();
          if (
            bound !== current ||
            session.reloadLifecycle !== lifecycle ||
            lifecycle.runtimeSnapshotGeneration !== generation
          ) {
            request.reply!(unavailable("runtime owner changed during snapshot"));
            return;
          }
          const qualified = !session.executor.refusal && !session.discoveryCleanupFailure && !session.capacityRefusal;
          request.reply!({
            version: 1,
            requestId: request.requestId,
            sessionId: current.sessionId,
            cwd: current.cwd,
            ...snapshot,
            backend: session.executor.kind,
            qualified,
            state: !qualified
              ? "unknown"
              : session.capacity.reserved > 0 && snapshot.state === "idle"
                ? "busy"
                : snapshot.state,
            ...(problem ? { reason: problem } : {}),
          });
        } catch (error) {
          request.reply!(unavailable(String(error)));
        }
      })().catch(() => undefined);
    });
    const unsubscribeOperations = pi.events?.on?.(OPERATION_STATUS_EVENT, (input: unknown) => {
      const request = input as {
        version?: number;
        requestId?: string;
        sessionId?: string;
        cwd?: string;
        operationId?: string;
        includeFinal?: boolean;
        reply?: (value: unknown) => void;
      };
      if (
        request?.version !== 1 ||
        typeof request.requestId !== "string" ||
        request.requestId.length > 512 ||
        typeof request.operationId !== "string" ||
        typeof request.reply !== "function"
      )
        return;
      if (bound && session.reloadLifecycle.runtimeSnapshotGeneration !== generation) return;
      void (async () => {
        const current = bound,
          lifecycle = session.reloadLifecycle;
        const envelope = {
          version: 1,
          requestId: request.requestId,
          sessionId: current?.sessionId ?? "",
          cwd: current?.cwd ?? "",
          operationId: request.operationId,
        };
        if (
          !current ||
          current.lifecycle !== lifecycle ||
          request.sessionId !== current.sessionId ||
          request.cwd !== current.cwd ||
          !session.ownerBound ||
          !session.autoMode?.operations
        ) {
          request.reply!({ ...envelope, qualified: false, operation: null, reason: "operation owner is not ready" });
          return;
        }
        try {
          const operation = await session.autoMode.operations.read(request.operationId!);
          if (
            bound !== current ||
            session.reloadLifecycle !== lifecycle ||
            lifecycle.runtimeSnapshotGeneration !== generation
          )
            throw Error("operation owner changed during read");
          const artifact = operation ? operationArtifactReference(session, operation) : undefined;
          const retained = operation ? operationHistory(session, operation.operationId, false) : undefined;
          const proof =
            retained?.operation.executionId === operation?.executionId
              ? retained?.operation.runtime?.automaticRetryEligibility
              : undefined;
          request.reply!({
            ...envelope,
            qualified: true,
            operation: operation
              ? {
                  ...operation,
                  ...(artifact ? { artifact } : {}),
                  ...(proof &&
                  ["settled", "not-started"].includes(operation.state) &&
                  operation.runtime?.control !== "failed"
                    ? { runtime: { ...operation.runtime, automaticRetryEligibility: proof } }
                    : {}),
                }
              : null,
            ...(!operation
              ? { reason: "operation record is absent; this does not prove the dispatch was not started" }
              : {}),
            ...(request.includeFinal === true && operation ? { final: operationFinal(session, operation) } : {}),
          });
        } catch (error) {
          request.reply!({ ...envelope, qualified: false, operation: null, reason: String(error) });
        }
      })().catch(() => undefined);
    });
    const unsubscribeHistory = pi.events?.on?.(OPERATION_HISTORY_EVENT, (input: unknown) => {
      const request = input as {
        version?: number;
        requestId?: string;
        sessionId?: string;
        cwd?: string;
        operationId?: string;
        reply?: (value: unknown) => void;
      };
      if (
        request?.version !== 1 ||
        typeof request.requestId !== "string" ||
        request.requestId.length > 512 ||
        typeof request.operationId !== "string" ||
        typeof request.reply !== "function"
      )
        return;
      const current = bound;
      if (current && session.reloadLifecycle.runtimeSnapshotGeneration !== generation) return;
      const envelope = {
        version: 1,
        requestId: request.requestId,
        sessionId: current?.sessionId ?? "",
        cwd: current?.cwd ?? "",
        operationId: request.operationId,
        history: true,
      };
      if (
        !current ||
        current.lifecycle !== session.reloadLifecycle ||
        request.sessionId !== current.sessionId ||
        request.cwd !== current.cwd
      ) {
        request.reply({ ...envelope, operation: null, reason: "historical owner is not bound" });
        return;
      }
      try {
        const retained = operationHistory(session, request.operationId);
        request.reply({
          ...envelope,
          ...(retained ?? { operation: null, reason: "no retained operation; absence is not no-start proof" }),
        });
      } catch (error) {
        request.reply({ ...envelope, operation: null, reason: String(error) });
      }
    });
    bridges = {
      reset() {
        prompts.reset();
        artifactBridge.reset();
      },
      close() {
        unsubscribeRuntime?.();
        unsubscribeOperations?.();
        unsubscribeHistory?.();
        taskDispatch.close();
        stopDelivery?.();
        artifactBridge.close();
        recoveryBridge.close();
        dashboardSources.close();
        prompts.close();
      },
    };
    return bridges;
  };
  const unsubscribe = () => {
    bridges?.close();
    void initiative.close().catch(() => undefined);
  };
  return {
    retireDelivery() {
      ending = true;
    },
    async bind(ctx) {
      ending = false;
      lastCtx = ctx;
      ensureBridges().reset();
      const sequence = ++bindSequence,
        lifecycle = session.reloadLifecycle;
      lifecycle.runtimeSettlement = undefined;
      bound = undefined;
      observationOwner = undefined;
      artifactOwner = undefined;
      await initiative.reset();
      problem = undefined;
      try {
        const sessionId = ctx.sessionManager.getSessionId(),
          cwd = await realpath(ctx.cwd);
        if (sequence !== bindSequence || session.reloadLifecycle !== lifecycle) return;
        if (lifecycle.runtimeSnapshotUnsubscribe !== unsubscribe) lifecycle.runtimeSnapshotUnsubscribe?.();
        lifecycle.runtimeSnapshotUnsubscribe = unsubscribe;
        lifecycle.runtimeSnapshotGeneration = generation;
        if (!sessionId) throw Error("Missing Pi session identity");
        observationOwner = { sessionId, cwd: ctx.cwd, lifecycle };
        if (filesOnly) {
          // Keep recovery, initiative dispatch and runtime attestations unavailable.
          problem = "runtime settlement requires Linux x64";
          if (lifecycle.operationFinals?.owner !== JSON.stringify([sessionId, cwd]))
            lifecycle.operationFinals = undefined;
        } else {
          lifecycle.runtimeSettlements ??= new Map();
          const key = JSON.stringify([sessionId, cwd]);
          let runtime = lifecycle.runtimeSettlements.get(key);
          if (!runtime) {
            runtime = await openRuntimeSettlement(agentDir(), sessionId, cwd);
            lifecycle.runtimeSettlements.set(key, runtime);
          }
          if (sequence !== bindSequence || session.reloadLifecycle !== lifecycle) return;
          lifecycle.runtimeSettlement = runtime;
        }
        const agentDirectory = privateFolder() ?? agentDir();
        const selected = {
          owner: { sessionId, cwd },
          agentDirectory,
          lifecycle,
          ...(filesOnly ? { producerInstance: operationArtifactInstance(agentDirectory) } : {}),
        };
        bindOperationFinals(session, sessionId, cwd, (reference, description) => {
          if (
            currentArtifactOwner() === selected &&
            reference.owner.sessionId === sessionId &&
            reference.owner.cwd === cwd
          ) {
            if (!filesOnly) session.refreshInitiative?.();
            session.dashboardArtifacts ??= [];
            if (
              !session.dashboardArtifacts.some(
                (item) => item.executionId === reference.executionId && item.sha256 === reference.manifest.sha256,
              )
            )
              session.dashboardArtifacts.push({
                operationId: reference.operationId,
                executionId: reference.executionId,
                sha256: reference.manifest.sha256,
                ...(description ? { description } : {}),
              });
            if (session.dashboardArtifacts.length > 16) session.dashboardArtifacts.shift();
            try {
              pi.appendEntry?.("pi-daddy:operation-artifact:v1", reference);
            } catch {
              /* recover from producer enumeration */
            }
            try {
              pi.events?.emit?.(OPERATION_ARTIFACT_READY_EVENT, { version: 1, reference });
            } catch {
              /* optional consumer cannot alter settled result */
            }
          }
        });
        session.dashboardArtifacts = [];
        if (!filesOnly) bound = { sessionId, cwd, lifecycle: session.reloadLifecycle };
        artifactOwner = selected;
      } catch (error) {
        if (sequence === bindSequence && session.reloadLifecycle === lifecycle) {
          if (process.platform === "win32") lifecycle.operationFinals = undefined;
          problem = String(error);
        }
      }
    },
  };
}
