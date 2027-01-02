import { readCapturedWorkerReceipt } from "../src/governance/captured-worker-record.ts";
import { DELEGATE_CAPABILITY, normaliseCapability } from "../src/kernel/capabilities.ts";
import { createCapacityAllocator, type CapacityAllocator, type CapacityReservation } from "../src/kernel/capacity.ts";
import { ceilingForDefinition } from "../src/kernel/definitions.ts";
import { directorOperation } from "../src/kernel/dispatch-operation.ts";
import { budgetFromEnv } from "../src/kernel/fanout.ts";
import { GovernanceRefusal, refusal, type StructuredRefusal } from "../src/kernel/refusals.ts";
import { WILDCARD } from "../src/kernel/pi-tools.ts";
import type { ReloadLifecycle } from "./reload-environment.ts";
import type { GrantsSession } from "./session.ts";

/** Live reservations belong to the real owner, not to replaceable extension/configuration objects. */
export interface OwnerCapacity {
  allocator: CapacityAllocator;
  refusal?: StructuredRefusal;
}
export function capacityForLifecycle(lifecycle: ReloadLifecycle, raw: string | undefined): OwnerCapacity {
  let configured: number;
  try {
    configured = budgetFromEnv(raw);
  } catch (error) {
    const rejected = refusal("FANOUT_EXCEEDED", `PI_DADDY_FANOUT refuses delegation: ${String(error)}`);
    lifecycle.capacity ??= { allocator: createCapacityAllocator(0), refusal: rejected };
    return { allocator: lifecycle.capacity.allocator, refusal: rejected };
  }
  lifecycle.capacity ??= { allocator: createCapacityAllocator(configured) };
  if (lifecycle.capacity.refusal) return lifecycle.capacity;
  if (configured !== lifecycle.capacity.allocator.total)
    return {
      allocator: lifecycle.capacity.allocator,
      refusal: refusal(
        "FANOUT_EXCEEDED",
        "PI_DADDY_FANOUT changed for an existing owner; start a new session to change capacity without replacing live reservations",
      ),
    };
  return lifecycle.capacity;
}
/** Can this sub-agent start others? One that cannot needs no places for them. */
export function childMayDelegate(
  session: Pick<GrantsSession, "definitions">,
  spec: { agent?: string; tools?: string[]; operation_id?: string },
): boolean {
  if (directorOperation(spec.operation_id)) return false; // it only reads
  const may = (capability: string) => capability === DELEGATE_CAPABILITY || capability === WILDCARD;
  if (!spec.agent) return (spec.tools ?? []).some((tool) => may(normaliseCapability(tool)));
  const definition = session.definitions?.get(spec.agent);
  if (!definition) return true; // the planner refuses it
  const ceiling = ceilingForDefinition(definition);
  return ceiling.undeclared || ceiling.capabilities.some(may);
}

export function reserveDelegationCapacity(
  session: GrantsSession,
  executionId: string,
  childAllowance?: number,
): CapacityReservation {
  if (session.capacityRefusal) throw new GovernanceRefusal(session.capacityRefusal);
  const result = session.capacity.reserve(executionId, childAllowance ?? Math.max(0, session.capacity.available - 1));
  if (!result.ok) throw new GovernanceRefusal(refusal("FANOUT_EXCEEDED", result.reason));
  return result.reservation;
}

/** Recheck only original bound receipt paths; later proof frees capacity, never rewrites a failed outcome. */
export async function reconcileDelegationCapacity(session: Pick<GrantsSession, "capacity">): Promise<void> {
  for (const reservation of session.capacity.retainedReservations) {
    const identity = reservation.identity;
    if (!identity) continue;
    const receipt = await readCapturedWorkerReceipt(identity);
    if (receipt) reservation.finalize({ state: "settled", identity, receipt });
  }
}
