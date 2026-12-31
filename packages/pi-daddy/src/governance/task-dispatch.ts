/** Owner journal for parent Pi dispatch. A history replay never launches or cancels a child. */
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { TaskUsage, type TaskTotals } from "./task-usage.ts";
import { TaskJournal } from "./task-journal.ts";
import { artifactHash } from "./operation-artifact-io.ts";

export const dispatchOwners = ["pi-daddy", "scout", "harness", "jev"] as const;
export type DispatchOwner = (typeof dispatchOwners)[number];
export interface DispatchCounts {
  admitted: number;
  outstanding: number;
  limit: number | null;
}
const isOwner = (value: unknown): value is DispatchOwner => dispatchOwners.includes(value as DispatchOwner);
const attemptKey = (owner: DispatchOwner, executionId: string) => JSON.stringify([owner, executionId]);
export type BudgetTarget = DispatchOwner | "task" | "with-review";
export type DispatchCommand = "pause" | "cancel" | "resume" | "budget";
export interface DispatchView {
  projectId: string;
  taskId: string;
  selectionRevision: number;
  /** Only the selected root may change controls shared by its declared child tasks. */
  inherited?: true;
  observedAt?: string;
  usage?: TaskTotals;
  usageUnavailable?: true;
  reviewReserved?: true;
  revision: number;
  state: "open" | "pausing" | "paused" | "cancelling" | "cancelled";
  counts: Record<DispatchOwner, DispatchCounts>;
  admitted: number;
  outstanding: number;
  limit: number | null;
}
export interface DispatchEdit {
  action: DispatchCommand;
  limit?: number | null;
  owner?: BudgetTarget;
  expected: Pick<DispatchView, "projectId" | "taskId" | "selectionRevision" | "revision">;
}

export function isDispatchEdit(value: unknown): value is DispatchEdit {
  if (!value || typeof value !== "object") return false;
  const edit = value as Partial<DispatchEdit>;
  const expected = edit.expected;
  return (
    !!expected &&
    typeof expected === "object" &&
    Object.keys(expected).every((k) => ["projectId", "taskId", "selectionRevision", "revision"].includes(k)) &&
    validText(expected.projectId, 512) &&
    validText(expected.taskId, 160) &&
    Number.isSafeInteger(expected.selectionRevision) &&
    expected.selectionRevision >= 0 &&
    Number.isSafeInteger(expected.revision) &&
    expected.revision >= 0 &&
    Object.keys(edit).every((k) =>
      ["action", "expected", ...(edit.action === "budget" ? ["limit", "owner"] : [])].includes(k),
    ) &&
    (edit.action === "budget"
      ? validBudget(edit.owner === undefined ? "task" : edit.owner, edit.limit)
      : ["pause", "cancel", "resume"].includes(edit.action ?? ""))
  );
}

type Attempt = {
  scoutKey?: string;
  beforeLaunch?: import("./runtime-settlement.ts").PrelaunchOwner;
  taskId?: string;
  owner: DispatchOwner;
  executionId: string;
  sessionId: string;
  cwd: string;
};
type Control =
  | { action: "admit"; attempt: Attempt; finalReview?: true }
  | { action: "settle"; taskId?: string; owner: DispatchOwner; executionId: string; cleanup: "settled" | "not-started" }
  | { action: "pause" | "cancel" | "resume" }
  | { action: "budget"; owner: BudgetTarget; limit: number | null };
const validScoutKey = (a: Attempt) =>
  a.scoutKey === undefined ||
  (a.owner === "scout" && typeof a.scoutKey === "string" && /^[a-f0-9]{64}$/.test(a.scoutKey));
const validText = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max && !/[\x00-\x1f\x7f]/.test(v);
export const validTaskLimit = (v: unknown): v is number | null =>
  v === null || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);

function validBudget(owner: unknown, limit: unknown) {
  return (
    validTaskLimit(limit) &&
    (owner === "with-review" ? limit !== null && limit > 0 : owner === "task" || isOwner(owner))
  );
}

const stopped = "Task dispatch is stopped. Inspect task controls before resuming.";

export class TaskDispatch extends TaskJournal<Control> {
  private readonly exclusive: boolean;
  private usageJournal?: TaskUsage;
  get usage() {
    return (this.usageJournal ??= new TaskUsage(this.root, this.projectId, this.taskId));
  }
  private policyRevision = 0;
  private previousPolicy?: { revision: number; event: Control };
  private taskLimit: number | null = null;
  private reviewReserved = false;
  private mode: "open" | "pause" | "cancel" = "open";
  private readonly counts = Object.fromEntries(
    dispatchOwners.map((owner) => [owner, { admitted: 0, outstanding: 0, limit: null }]),
  ) as Record<DispatchOwner, DispatchCounts>;
  private readonly admitted = new Set<string>();
  private readonly pending = new Map<string, Attempt>();

  constructor(directory: string, projectId: string, taskId: string, exclusiveWriter = false) {
    if (!validText(projectId, 512) || !validText(taskId, 160)) throw Error("Invalid task identity");
    super(
      join(
        realpathSync(directory),
        "pi-daddy",
        exclusiveWriter ? "task-writers" : "task-dispatch",
        artifactHash(JSON.stringify([projectId, taskId])),
      ),
      projectId,
      taskId,
    );
    this.exclusive = exclusiveWriter;
  }

  snapshot(selectionRevision: number, selectedTaskId = this.taskId): DispatchView {
    this.catchUp();
    const outstanding = this.pending.size;
    const state =
      this.mode === "cancel"
        ? outstanding
          ? "cancelling"
          : "cancelled"
        : this.mode === "pause"
          ? outstanding
            ? "pausing"
            : "paused"
          : "open";
    return {
      projectId: this.projectId,
      taskId: selectedTaskId,
      ...(selectedTaskId !== this.taskId ? { inherited: true as const } : {}),
      selectionRevision,
      revision: this.policyRevision,
      state,
      outstanding,
      admitted: this.admitted.size,
      counts: structuredClone(this.counts),
      limit: this.taskLimit,
      ...(this.reviewReserved ? { reviewReserved: true as const } : {}),
    };
  }

  change(action: DispatchCommand, limit: number | null, expectedRevision: number, owner: BudgetTarget = "task") {
    const event: Control = action === "budget" ? { action, owner, limit } : { action };
    this.append(event, () => {
      if (this.policyRevision !== expectedRevision) {
        if (
          this.previousPolicy?.revision === expectedRevision &&
          JSON.stringify(event) === JSON.stringify(this.previousPolicy.event)
        )
          return false;
        throw Error("Task policy changed. Refresh before applying a command.");
      }
      if (action === "pause" && this.mode === "cancel" && this.pending.size)
        throw Error("Cancellation is still settling.");
      if (action === "resume" && this.mode === "cancel" && this.pending.size)
        throw Error("Cancellation is still settling. Outstanding executions must be reconciled first.");
      if (action === "budget") this.checkBudget(owner, limit);
    });
  }

  private checkBudget(owner: BudgetTarget, limit: number | null) {
    if (!validBudget(owner, limit)) throw Error("Invalid task dispatch allowance");
    const bucket = this.counts["pi-daddy"];
    const used = isOwner(owner) ? this.counts[owner].admitted : this.admitted.size;
    if (limit !== null && limit < used) throw Error("The allowance must cover all previously admitted attempts.");
    if (
      (owner === "with-review" && (limit === used || bucket.limit === bucket.admitted)) ||
      (owner === "pi-daddy" && this.reviewReserved && limit === used)
    )
      throw Error("Leave one shared and one Pi Daddy attempt available for final review.");
  }

  assertOpen() {
    this.catchUp();
    if (this.mode !== "open") throw Error(stopped);
  }

  assertAvailable(owner: DispatchOwner, finalReview = false) {
    this.catchUp();
    this.checkSlot(owner, finalReview);
  }

  reviewBlock(parent: boolean) {
    this.catchUp();
    return this.block("pi-daddy", parent);
  }

  private checkSlot(owner: DispatchOwner, finalReview: boolean) {
    const reason = this.block(owner, finalReview);
    if (reason) throw Error(reason);
  }

  private block(owner: DispatchOwner, finalReview: boolean) {
    if (this.mode !== "open") return stopped;
    if (this.taskLimit !== null && this.admitted.size >= this.taskLimit)
      return "This task's shared attempt allowance is exhausted. Review the parent task budget before resuming.";
    const bucket = this.counts[owner];
    if (bucket.limit !== null && bucket.admitted >= bucket.limit)
      return owner + " task attempt allowance is exhausted. Review the owner limit before resuming.";
    if (
      this.reviewReserved &&
      !(owner === "pi-daddy" && finalReview) &&
      (this.taskLimit === this.admitted.size + 1 || (owner === "pi-daddy" && bucket.limit === bucket.admitted + 1))
    )
      return "One attempt is reserved for final review of the parent task. Check task controls.";
  }

  admit(attempt: Attempt, liveReview?: () => boolean) {
    if (
      !validScoutKey(attempt) ||
      (attempt.taskId !== undefined && !validText(attempt.taskId, 160)) ||
      !validText(attempt.executionId, 256) ||
      !validText(attempt.sessionId, 256) ||
      !validText(attempt.cwd, 4096)
    )
      throw Error("Invalid task dispatch identity");
    const entry: Control = { action: "admit", attempt };
    this.append(entry, () => {
      // Resolve late, including on a competing writer's retry. A role name never spends this slot.
      delete entry.finalReview;
      if (
        this.reviewReserved &&
        attempt.owner === "pi-daddy" &&
        attempt.taskId === this.taskId &&
        liveReview?.() === true
      )
        entry.finalReview = true;
      // Recheck inside the append loop so two Pi sessions cannot both win.
      if (
        attempt.scoutKey &&
        [...this.pending.values()].some((p) => p.owner === "scout" && p.scoutKey === attempt.scoutKey)
      )
        throw Object.assign(Error("A matching Scout search is pending. Check its original cleanup before retrying."), {
          code: "SCOUT_PENDING",
        });
      this.checkSlot(attempt.owner, entry.finalReview === true);
      if (this.exclusive && this.pending.size)
        throw Error(
          "A writer already owns this working copy. Reuse its result or select a separate registered worktree. " +
            "If no other Pi window works here, an earlier Pi was killed: close all Pi windows and delete the folder " +
            "pi-daddy/task-writers in the Pi profile.",
        );
      if (this.admitted.has(attemptKey(attempt.owner, attempt.executionId)))
        throw Error("Task attempt already reserved. Reconcile the existing execution.");
    });
  }

  settle(owner: DispatchOwner, executionId: string, cleanup: "settled" | "not-started", origin = this.taskId) {
    const entry: Control = { action: "settle", owner, executionId, cleanup, taskId: origin };
    this.append(entry, () => {
      const pending = this.pending.get(attemptKey(owner, executionId));
      if (!pending) return false;
      if ((pending.taskId ?? this.taskId) !== origin) throw Error("Native receipt belongs to a different task");
      return true;
    });
  }

  outstanding(): Attempt[] {
    this.catchUp();
    return [...this.pending.values()];
  }

  /** Return bounded, metadata-only observations of the journal. There is no dispatch path in replay. */
  page(after: number, limit: number, selectedTaskId = this.taskId) {
    if (
      !Number.isSafeInteger(after) ||
      after < 0 ||
      after > Number.MAX_SAFE_INTEGER - 51 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 50
    )
      throw Error("Invalid task history cursor or page size");
    const events: Array<{
      version: 1;
      owner: "pi-daddy";
      operationId: string;
      kind: string;
      state: string;
      label: string;
    }> = [];
    const provenance: { sequence: number; recordedAt: string }[] = [];
    const present = this.readable();
    if (after && (!present || !this.recordAt(after))) throw Error("Task history cursor is unavailable");
    let next = after;
    while (present && next - after < limit) {
      const seq = next + 1,
        record = this.recordAt(seq);
      if (!record) break;
      const event = record.event;
      next = seq;
      const origin =
        event.action === "admit" ? event.attempt?.taskId : event.action === "settle" ? event.taskId : undefined;
      if ((origin ?? this.taskId) !== selectedTaskId) continue;
      let state: string, label: string, identity: string;
      switch (event.action) {
        case "admit":
        case "settle": {
          const owner = event.action === "admit" ? event.attempt?.owner : event.owner;
          const id = event.action === "admit" ? event.attempt?.executionId : event.executionId;
          if (
            !isOwner(owner) ||
            !validText(id, 256) ||
            (event.action === "settle" && !["settled", "not-started"].includes(event.cleanup))
          )
            throw Error("Invalid task dispatch receipt");
          identity = JSON.stringify([owner, id]);
          state = event.action === "admit" ? "admitted" : event.cleanup;
          label =
            event.action === "admit"
              ? event.finalReview
                ? "Final review attempt admitted"
                : owner + " attempt admitted"
              : event.cleanup === "settled"
                ? owner + " cleanup confirmed"
                : owner + " attempt confirmed unstarted";
          break;
        }
        case "budget":
        case "pause":
        case "cancel":
        case "resume":
          if (event.action === "budget" && !validBudget(event.owner, event.limit)) throw Error("Invalid task budget");
          identity = "policy-" + seq;
          state = event.action;
          label =
            event.action === "budget"
              ? event.owner === "with-review"
                ? "Task cap " + event.limit + " including one final review"
                : event.owner + " attempt cap " + (event.limit === null ? "removed" : "set to " + event.limit)
              : event.action === "pause"
                ? "Pause requested"
                : event.action === "cancel"
                  ? "Cancellation requested"
                  : "Dispatch resumed";
          break;
        default:
          throw Error("Unsupported task receipt");
      }
      provenance.push({ sequence: seq, recordedAt: record.at });
      events.push({
        version: 1,
        owner: "pi-daddy",
        operationId: "dispatch-" + artifactHash(JSON.stringify([this.projectId, this.taskId, identity])),
        kind: "dispatch",
        state,
        label,
      });
      next = seq;
    }
    return { after, next, more: present && Boolean(this.recordAt(next + 1)), events, provenance };
  }

  protected apply(event: Control) {
    switch (event?.action) {
      case "admit": {
        const a = event.attempt;
        if (
          !a ||
          !validScoutKey(a) ||
          (a.taskId !== undefined && !validText(a.taskId, 160)) ||
          !validText(a.executionId, 256) ||
          !validText(a.sessionId, 256) ||
          !validText(a.cwd, 4096) ||
          !isOwner(a.owner) ||
          this.admitted.has(attemptKey(a.owner, a.executionId))
        )
          throw Error("Invalid task dispatch reservation");
        if (
          event.finalReview !== undefined &&
          (event.finalReview !== true || !this.reviewReserved || a.owner !== "pi-daddy" || a.taskId !== this.taskId)
        )
          throw Error("Invalid final review reservation");
        this.checkSlot(a.owner, event.finalReview === true);
        if (event.finalReview) {
          this.reviewReserved = false;
          this.previousPolicy = undefined;
          this.policyRevision = this.revision + 1;
        }
        this.admitted.add(attemptKey(a.owner, a.executionId));
        this.pending.set(attemptKey(a.owner, a.executionId), a);
        this.counts[a.owner].admitted++;
        this.counts[a.owner].outstanding++;
        break;
      }
      case "settle":
        if (
          !["settled", "not-started"].includes(event.cleanup) ||
          !isOwner(event.owner) ||
          (this.pending.get(attemptKey(event.owner, event.executionId))?.taskId ?? this.taskId) !==
            (event.taskId ?? this.taskId) ||
          !this.pending.delete(attemptKey(event.owner, event.executionId))
        )
          throw Error("Invalid task dispatch settlement");
        this.counts[event.owner].outstanding--;
        break;
      case "budget":
        this.checkBudget(event.owner, event.limit);
        if (isOwner(event.owner)) this.counts[event.owner].limit = event.limit;
        else {
          this.taskLimit = event.limit;
          this.reviewReserved = event.owner === "with-review";
        }
        break;
      case "pause":
      case "cancel":
        this.mode = event.action;
        break;
      case "resume":
        this.mode = "open";
        break;
      default:
        throw Error("Unknown task dispatch record");
    }
    if (["budget", "pause", "cancel", "resume"].includes(event?.action)) {
      this.previousPolicy = { revision: this.policyRevision, event };
      this.policyRevision = this.revision + 1;
    }
  }
}
