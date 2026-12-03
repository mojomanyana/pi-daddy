/** Compose durable producer evidence with the existing live operation election. */
import type { OperationClaim, OperationRequest, OperationReference } from "../src/kernel/dispatch-operation.ts";
import type { AutomaticRetryEligibility } from "../src/kernel/dispatch-operation.ts";
import type { OperationArtifactOutcome, OperationArtifactRef } from "../src/kernel/operation-artifact.ts";
import type { OperationArtifactStore } from "../src/governance/operation-artifacts.ts";
import type { DashboardResultDescription } from "../src/kernel/dashboard-observation.ts";
import type { OperationFinalStore } from "./delegation-operations.ts";
import type { GrantsSession } from "./session.ts";
const owners = new WeakMap<
  OperationClaim,
  {
    store: OperationArtifactStore;
    request: OperationRequest;
    reference?: OperationArtifactRef;
    finalRetained?: boolean;
    display?: Pick<DashboardResultDescription, "agent" | "summary">;
    publish?: OperationFinalStore["publishArtifact"];
  }
>();
export function operationHistory(session: GrantsSession, operationId: string, includeFinal = true) {
  return session.reloadLifecycle?.operationFinals?.artifacts?.history(operationId, includeFinal) ?? null;
}
export async function claimWithArtifact(
  session: GrantsSession,
  request: OperationRequest,
  claim: () => Promise<OperationClaim>,
  scope = session.reloadLifecycle?.operationFinals,
  display?: Pick<DashboardResultDescription, "agent" | "summary">,
  observe?: ReturnType<NonNullable<GrantsSession["bindTaskObservation"]>>,
): Promise<OperationClaim> {
  if (scope !== session.reloadLifecycle?.operationFinals) throw Error("Operation owner changed before admission");
  const store = scope?.artifacts;
  // Unit-only hosts without the extension lifecycle still exercise the pure live election.
  if (!store) {
    if (session.reloadLifecycle) throw Error("Durable operation owner is not ready; no dispatch started");
    return claim();
  }
  const old = store.history(request.operationId, false);
  if (old) {
    if (old.requestDigest !== request.requestDigest) {
      // A terminal ID is never reused, also when nothing launched under it (decisions of 2026-10-09 and 2026-11-19):
      // the record is its owner's no-start proof. The refusal says what a corrected call needs instead (2026-12-03).
      const id = JSON.stringify(request.operationId);
      const bound = display?.agent && session.definitions?.get(display.agent)?.binding;
      throw Error(
        "Operation identity conflict with retained request: " +
          (old.operation.state !== "not-started"
            ? `operation ${id} already exists (${old.operation.state}) for a different request. Inspect or recover ` +
              "that original operation before any new attempt; an intentional new attempt needs a new operation_id."
            : `operation ${id} is recorded not-started for a different request (nothing was launched under it) and ` +
              "its ID remains terminal. " +
              (bound
                ? "Recover the original operation through its workflow owner, then use the delegation arguments it provides."
                : "Send the corrected call as one new attempt with a new operation_id, or without one.")),
      );
    }
    const live = await session.autoMode!.operations!.read(request.operationId);
    if (!live || live.executionId !== old.operation.executionId) return { reused: true, operation: old.operation };
  }
  if (scope !== session.reloadLifecycle?.operationFinals) throw Error("Operation owner changed before admission");
  const initiative = session.initiativeOperations?.capture(request);
  await initiative?.assertCurrent();
  const owned = await claim();
  if (owned.reused) {
    if (old?.artifact && old.operation.executionId === owned.operation.executionId)
      owned.operation.artifact = old.artifact;
    return owned;
  }
  try {
    if (scope !== session.reloadLifecycle?.operationFinals) throw Error("Operation owner changed during admission");
    await initiative?.begin();
    if (scope !== session.reloadLifecycle?.operationFinals)
      throw Error("Operation owner changed during initiative admission");
    const admission = store.admit(request);
    if (!admission.created) throw Error("A retained operation already owns this attempt; no dispatch started");
  } catch (error) {
    await initiative?.notAdmitted().catch(() => undefined);
    await owned.finish?.("not-started", { cleanup: { state: "not-started" } }).catch(() => undefined);
    // This execution never left admission. Persist that original-owner fact even after selection revocation.
    // A competing retained execution remains authoritative: never overwrite it with this occurrence's no-start.
    try {
      const admission = store.admit(request);
      if (
        admission.created ||
        ("operation" in admission &&
          admission.operation.executionId === request.executionId &&
          admission.requestDigest === request.requestDigest)
      ) {
        const reference = store.finish(request, {
          operation: {
            ...owned.operation,
            state: "not-started",
            runtime: { cleanup: { state: "not-started" } },
            updatedAt: new Date().toISOString(),
          },
        });
        try {
          scope.publishArtifact?.(reference, {
            ...display,
            content: "record",
            state: "not-started",
            observedAt: owned.operation.updatedAt,
          });
        } catch {
          /* optional reference hint */
        }
      }
    } catch {
      /* Unavailable persistence remains uncertain; absence is never no-start proof. */
    }
    throw error;
  }
  const state = { store, request: { ...request }, publish: scope.publishArtifact, display };
  owners.set(owned, state);
  await observe?.(request.operationId, "delegation", "admitted", "Delegated work admitted");
  const started = owned.started!;
  owned.started = async (cwd, workspaceId) => {
    await initiative?.assertCurrent({ cwd, workspaceId });
    store.started(request, cwd, workspaceId);
    await started(cwd, workspaceId);
    owned.operation = { ...owned.operation, state: "running", cwd, workspaceId };
    observe?.(request.operationId, "delegation", "running", "Delegated work started");
  };
  const finish = owned.finish!;
  owned.finish = async (status, runtime) => {
    await finish(status, runtime);
    owned.operation = {
      ...owned.operation,
      state: status,
      ...(runtime ? { runtime } : {}),
      updatedAt: new Date().toISOString(),
    };
    if (!owners.get(owned)!.reference) retainOperationArtifact(owned, { operation: owned.operation });
    owned.operation.artifact = owners.get(owned)!.reference;
    const work = runtime?.work;
    if (
      status === "settled" &&
      work === "succeeded" &&
      runtime?.control !== "failed" &&
      owners.get(owned)?.finalRetained
    ) {
      observe?.(
        request.operationId,
        "delegation",
        "result-retained",
        "Delegated work settled with a retained answer",
        /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(request.operationId)
          ? { type: "operation", id: request.operationId }
          : undefined,
      );
    } else if (status === "not-started") {
      observe?.(request.operationId, "delegation", status, "Delegated work did not start");
    } else if (status === "uncertain") {
      observe?.(request.operationId, "delegation", status, "Delegation outcome is uncertain");
    } else {
      const failed = work === "failed" || runtime?.control === "failed";
      observe?.(
        request.operationId,
        "delegation",
        failed ? "failed" : "settled",
        failed ? "Delegated work failed" : "Delegation settled without confirmed delivery",
      );
    }
    if (status === "settled" && owned.operation.artifact) {
      // Artifact retention happens before live settlement. Wake the selected work map only after both.
      try {
        initiative?.settled?.();
      } catch {
        /* A consumer can recover on its next work-map read. */
      }
    }
  };
  return owned;
}
export function retainOperationArtifact(claim: OperationClaim, outcome: OperationArtifactOutcome) {
  const owner = owners.get(claim);
  if (!owner) return;
  const reference = owner.store.finish(owner.request, outcome);
  owner.reference = reference;
  owner.finalRetained = outcome.final !== undefined;
  claim.operation.artifact = reference;
  // Pi receives only a small reference, never duplicated full authored content.
  try {
    const { operation } = outcome;
    owner.publish?.(reference, {
      ...owner.display,
      content: outcome.final ? "answer" : outcome.partial !== undefined ? "partial" : "record",
      state:
        operation.state === "not-started" || operation.state === "uncertain"
          ? operation.state
          : operation.runtime?.work === "failed"
            ? "failed"
            : operation.state === "settled"
              ? "settled"
              : "unknown",
      observedAt: operation.updatedAt,
    });
  } catch {
    /* Durable publication is authoritative; optional hints are recoverable. */
  }
  return reference;
}
export function retainOperationRetryEligibility(claim: OperationClaim, proof: AutomaticRetryEligibility): void {
  const owner = owners.get(claim);
  if (owner) owner.store.retainAutomaticRetry(owner.request, proof);
}
export function operationArtifactReference(session: GrantsSession, operation: OperationReference) {
  const historical = operationHistory(session, operation.operationId, false);
  return historical?.operation.executionId === operation.executionId ? historical.artifact : undefined;
}
