/** Trusted Bookie selection identifies the task. Daddy retains authority over only its own dispatch. */
import {
  TaskDispatch,
  type DispatchEdit,
  type DispatchView,
  type DispatchOwner,
  isDispatchEdit,
} from "../src/governance/task-dispatch.ts";
import type { SettledUsage } from "../src/governance/task-usage.ts";
import { claimTaskWriter } from "./task-worktree-writer.ts";
import { agentDir } from "../src/kernel/project-paths.ts";
import {
  readRuntimeExecutionSettlement,
  pinPrelaunchOwner,
  type RuntimeSettlement,
} from "../src/governance/runtime-settlement.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Counts are alternatives against the same root. Only native admission spends a slot.
function remaining(view: DispatchView) {
  const reserve = Number(!!view.reviewReserved);
  const sharedLeft = view.limit === null ? null : view.limit - view.admitted;
  const slots = (owner: "pi-daddy" | "scout") => {
    if (view.state !== "open") return 0;
    const bucket = view.counts[owner];
    const shared = sharedLeft === null ? Infinity : sharedLeft - reserve;
    const own =
      bucket.limit === null ? Infinity : bucket.limit - bucket.admitted - (owner === "pi-daddy" ? reserve : 0);
    const left = Math.max(0, Math.min(shared, own));
    return Number.isFinite(left) ? left : null;
  };
  return {
    state: view.state,
    sharedLeft,
    workersLeft: slots("pi-daddy"),
    scoutLeft: slots("scout"),
    outstanding: view.outstanding,
    reviewReserved: !!view.reviewReserved,
    inherited: !!view.inherited,
  };
}

interface TaskScope {
  projectId: string;
  budgetRootTaskId?: string;
  taskId: string;
  revision: number;
  assertCurrent(): Promise<void>;
}
type Host = { cwd: string; sessionId: string };
export type AdmittedAttempt = {
  beforeRuntimeBegin?: (runtime: RuntimeSettlement | undefined) => void;
  signal: AbortSignal;
  finish(cleanup: "settled" | "not-started" | "unknown"): void;
};
export type TaskDispatchAdmission = {
  (executionId: string, writerFolder?: string, liveReview?: () => boolean, scoutKey?: string): Promise<AdmittedAttempt>;
  assertAvailable(finalReview?: boolean): Promise<void>;
  reconcile(executionId: string, cleanup: "settled" | "not-started"): Promise<void>;
};
export function createTaskDispatchController(
  bus: ExtensionAPI["events"],
  current: () => Host | undefined,
  directory = agentDir,
  nativeOwner?: () => RuntimeSettlement | undefined,
) {
  let lastBoundHost: Host | undefined;
  let previous: TaskDispatch | undefined;
  let lastDisplay:
    | { host: Host; project: string; task: string; root: string; revision: number; checked: number; view: DispatchView }
    | undefined;
  const storeFor = (scope: TaskScope) => {
    const rootId = scope.budgetRootTaskId ?? scope.taskId;
    if (!previous || previous.projectId !== scope.projectId || previous.taskId !== rootId)
      previous = new TaskDispatch(directory(), scope.projectId, rootId);
    return previous;
  };

  function select(purpose: "dispatch" | "replay" | "usage" = "dispatch") {
    const host = current();
    if (!host) return;
    const response: { scope?: TaskScope; unavailable?: boolean } = {};
    let accepting = true;
    try {
      bus?.emit?.("pi.task-history.v1.scope", {
        version: 1,
        cwd: host.cwd,
        sessionId: host.sessionId,
        unavailable() {
          if (accepting) response.unavailable = true;
        },
        accept(candidate: TaskScope) {
          if (!accepting) return;
          if (response.scope) {
            response.unavailable = true;
            return;
          }
          if (
            candidate &&
            typeof candidate.projectId === "string" &&
            typeof candidate.taskId === "string" &&
            (candidate.budgetRootTaskId === undefined || typeof candidate.budgetRootTaskId === "string") &&
            Number.isSafeInteger(candidate.revision) &&
            typeof candidate.assertCurrent === "function"
          )
            response.scope = candidate;
          else response.unavailable = true;
        },
      });
    } catch {
      response.unavailable = true;
    } finally {
      accepting = false;
    }
    if (response.unavailable || (!response.scope && lastBoundHost === host)) {
      if (purpose !== "dispatch") return;
      throw Error("Task scope is temporarily unavailable. Reopen its history before dispatch.");
    }
    if (!response.scope) return;
    if (purpose !== "usage") lastBoundHost = host;
    const chosen = response.scope;
    const assertCurrent = async () => {
      if (current() !== host) throw Error("Task session changed");
      await chosen.assertCurrent();
      if (current() !== host) throw Error("Task session changed");
    };
    return { scope: chosen, assertCurrent, host, store: storeFor(chosen) };
  }

  // Recover an interrupted predecessor without replacing its occurrence ID. Missing or ambiguous receipts stay pending.
  async function reconcilePredecessor(binding: NonNullable<ReturnType<typeof select>>) {
    const runtime = nativeOwner?.();
    if (!runtime) return;
    for (const attempt of binding.store.outstanding()) {
      if (attempt.owner !== "pi-daddy" || !attempt.beforeLaunch || attempt.beforeLaunch.ownerId === runtime.ownerId)
        continue;
      const state = await readRuntimeExecutionSettlement(
        directory(),
        attempt.sessionId,
        attempt.cwd,
        attempt.executionId,
        attempt.beforeLaunch,
      ).catch(() => "unknown" as const);
      if (state !== "unknown") {
        await binding.assertCurrent();
        binding.store.settle(attempt.owner, attempt.executionId, state, attempt.taskId ?? binding.store.taskId);
      }
    }
  }

  // Count only a participating root. Missing, conflicting or private listeners opt out.
  let closed = false;
  type Terminal = { owner: unknown; cwd: string; sessionId: string };
  function observing(terminal?: Terminal) {
    if (
      closed ||
      process.env.PRINCIPAL_SESSION_PRIVATE ||
      process.env.PRINCIPAL_DIRECTOR_OFF ||
      process.env.PRINCIPAL_TODAY_OFF
    )
      return false;
    let count = 0;
    try {
      bus?.emit?.("principal:observation-check:v1", {
        ...terminal,
        allow(matched?: boolean) {
          if (!terminal || matched === true) count++;
        },
      });
    } catch {
      return false;
    }
    return count === 1;
  }
  function currentUsage(binding: NonNullable<ReturnType<typeof select>>, terminal?: Terminal) {
    const live = select("usage");
    return (
      observing(terminal) &&
      live?.host === binding.host &&
      live.store === binding.store &&
      live.scope.taskId === binding.scope.taskId &&
      live.scope.revision === binding.scope.revision
    );
  }
  const controller = {
    // No settlement, reservation, dashboard cache or token history in this preview.
    async reviewBlock() {
      try {
        const binding = select();
        if (!binding) return;
        await binding.assertCurrent();
        return binding.store.reviewBlock(binding.scope.taskId === binding.store.taskId);
      } catch {
        return "The task allowance could not be confirmed. Reopen the selected task before requesting review.";
      }
    },
    captureUsage() {
      if (!observing()) return;
      const binding = select("usage");
      if (!binding) return;
      let used = false;
      return async (health: SettledUsage) => {
        if (used) return;
        used = true;
        if (!observing()) return;
        await binding.assertCurrent();
        if (!currentUsage(binding)) return;
        binding.store.usage.record(health);
        lastDisplay = undefined;
      };
    },
    /** Capture the current inline scope without enrolling a new execution or spending an attempt. */
    captureDelivery() {
      const host = current();
      try {
        const binding = select();
        const validate = async () => {
          if (closed || !host || current() !== host) throw Error("The delivery session changed.");
          const selected = select();
          if (
            selected?.scope.projectId !== binding?.scope.projectId ||
            selected?.scope.taskId !== binding?.scope.taskId ||
            selected?.store.taskId !== binding?.store.taskId ||
            selected?.scope.revision !== binding?.scope.revision
          )
            throw Error("The selected delivery task changed.");
          if (binding) {
            await binding.assertCurrent();
            if (closed || current() !== host) throw Error("The delivery session changed.");
          }
        };
        return {
          taskId: binding?.scope.taskId,
          async capacity() {
            if (!binding || !observing()) return;
            await validate();
            if (!closed && current() === host && observing())
              return remaining(binding.store.snapshot(binding.scope.revision, binding.scope.taskId));
          },
          async assertMayContinue(delegation = false, size = 1) {
            await validate();
            if (binding) {
              if (delegation && size > 1) {
                const left = remaining(
                  binding.store.snapshot(binding.scope.revision, binding.scope.taskId),
                ).workersLeft;
                if (left !== null && left < size) throw Error("The group exceeds the available worker allowance.");
              } else if (delegation) binding.store.assertAvailable("pi-daddy");
              else binding.store.assertOpen();
            }
          },
        };
      } catch (error) {
        return {
          async assertMayContinue() {
            throw error;
          },
        };
      }
    },
    /** An inline effect's owner can consult the shared pause state without spending a delegated attempt. */
    captureInline(): (() => Promise<void>) | undefined {
      let binding: ReturnType<typeof select>;
      try {
        binding = select();
      } catch (error) {
        return async () => {
          throw error;
        };
      }
      if (!binding) return;
      return async () => {
        await binding.assertCurrent();
        binding.store.assertOpen();
      };
    },
    capture(owner: DispatchOwner = "pi-daddy", expectedHost?: Host): TaskDispatchAdmission | undefined {
      if (expectedHost && (current()?.cwd !== expectedHost.cwd || current()?.sessionId !== expectedHost.sessionId))
        return;
      let binding: ReturnType<typeof select>;
      try {
        binding = select();
      } catch (error) {
        const unavailable = async (): Promise<never> => {
          throw error;
        };
        return Object.assign(unavailable, { assertAvailable: unavailable, reconcile: unavailable });
      }
      if (
        !binding ||
        (expectedHost && (binding.host.cwd !== expectedHost.cwd || binding.host.sessionId !== expectedHost.sessionId))
      )
        return;
      const admit = async (
        executionId: string,
        writerFolder?: string,
        liveReview?: () => boolean,
        scoutKey?: string,
      ): Promise<AdmittedAttempt> => {
        const { host, scope, store } = binding;
        await binding.assertCurrent();
        const native = owner === "pi-daddy" ? nativeOwner?.() : undefined;
        if (owner === "pi-daddy" && nativeOwner && !native)
          throw Error("Native owner is unavailable before task admission");
        const beforeLaunch = native ? pinPrelaunchOwner(native, host.sessionId, host.cwd) : undefined;
        const writer =
          owner === "pi-daddy" && writerFolder
            ? await claimTaskWriter(directory(), writerFolder, host, executionId, beforeLaunch)
            : undefined;
        let reserved = false;
        try {
          await binding.assertCurrent();
          store.admit(
            {
              owner,
              executionId,
              taskId: scope.taskId,
              cwd: host.cwd,
              sessionId: host.sessionId,
              ...(beforeLaunch ? { beforeLaunch } : {}),
              ...(scoutKey !== undefined ? { scoutKey } : {}),
            },
            writerFolder === undefined ? liveReview : undefined,
          );
          reserved = true;
          await binding.assertCurrent();
        } catch (error) {
          try {
            if (reserved) store.settle(owner, executionId, "not-started", scope.taskId);
          } finally {
            writer?.("not-started");
          }
          throw error;
        }
        const controller = new AbortController();
        const checkCancel = () => {
          try {
            if (store.snapshot(scope.revision).state === "cancelling") controller.abort();
          } catch {
            // An unreadable journal does not authorize signalling the running worker.
          }
        };
        checkCancel();
        const timer = setInterval(checkCancel, 2000);
        timer.unref();
        return {
          signal: controller.signal,
          ...(owner === "pi-daddy"
            ? {
                beforeRuntimeBegin(runtime: RuntimeSettlement | undefined) {
                  if (runtime !== native || runtime !== nativeOwner?.() || closed || current() !== host)
                    throw Error("Task reservation's native owner changed before executor entry");
                },
              }
            : {}),
          finish(cleanup) {
            clearInterval(timer);
            if (cleanup === "settled" || cleanup === "not-started") {
              try {
                store.settle(owner, executionId, cleanup, scope.taskId);
              } finally {
                writer?.(cleanup);
              }
            } else if (cleanup !== "unknown") throw Error("Unsupported task cleanup status");
          },
        };
      };
      return Object.assign(admit, {
        assertAvailable: async (finalReview = false) => {
          await binding.assertCurrent();
          await reconcilePredecessor(binding);
          binding.store.assertAvailable(owner, finalReview && binding.scope.taskId === binding.store.taskId);
        },
        reconcile: async (executionId: string, cleanup: "settled" | "not-started") => {
          if (cleanup !== "settled" && cleanup !== "not-started") throw Error("A native terminal receipt is required");
          await binding.assertCurrent();
          const pending = binding.store.outstanding().find((a) => a.owner === owner && a.executionId === executionId);
          if (!pending) return;
          if (pending.cwd !== binding.host.cwd) throw Error("Original execution folder changed");
          binding.store.settle(owner, executionId, cleanup, binding.scope.taskId);
        },
      });
    },
    async snapshot(reuseDisplayed = false): Promise<DispatchView | undefined> {
      const binding = select();
      if (!binding) return;
      const { scope, host, store } = binding;
      if (
        reuseDisplayed &&
        lastDisplay &&
        lastDisplay.host === host &&
        lastDisplay.root === store.taskId &&
        lastDisplay.project === scope.projectId &&
        lastDisplay.task === scope.taskId &&
        lastDisplay.revision === scope.revision &&
        Date.now() >= lastDisplay.checked &&
        Date.now() - lastDisplay.checked < 1000
      ) {
        const cached = lastDisplay.view;
        if (!cached.usage && !cached.usageUnavailable) return cached;
        if (!observing()) return { ...cached, usage: undefined, usageUnavailable: undefined };
      }
      await binding.assertCurrent();
      const checked = Date.now(),
        view = store.snapshot(scope.revision, scope.taskId);
      if (!view.inherited && observing()) {
        try {
          const usage = store.usage.snapshot();
          if (usage) view.usage = usage;
        } catch {
          view.usageUnavailable = true;
        }
      }
      view.observedAt = new Date(checked).toISOString();
      lastDisplay = {
        host,
        project: scope.projectId,
        task: scope.taskId,
        root: store.taskId,
        revision: scope.revision,
        checked,
        view,
      };
      return view;
    },
    async change(edit: DispatchEdit, checkClient: () => void): Promise<DispatchView> {
      const b = select();
      const expected = edit.expected;
      if (
        !b ||
        !expected ||
        b.scope.projectId !== expected.projectId ||
        b.scope.taskId !== expected.taskId ||
        b.scope.revision !== expected.selectionRevision ||
        !Number.isSafeInteger(expected.revision)
      )
        throw Error("Selected task changed. Inspect the current task before applying this control.");
      if (b.store.taskId !== b.scope.taskId) throw Error("Select the parent task to change shared dispatch controls.");
      if (!isDispatchEdit(edit)) throw Error("Invalid task control");
      await b.assertCurrent();
      checkClient();
      // The operator acts on the state displayed. Reconciliation itself is safe to repeat.
      if (edit.action === "resume") {
        for (const attempt of b.store.outstanding()) {
          if (attempt.owner !== "pi-daddy") continue;
          const state = await readRuntimeExecutionSettlement(
            directory(),
            attempt.sessionId,
            attempt.cwd,
            attempt.executionId,
            attempt.beforeLaunch,
          ).catch(() => "unknown" as const);
          if (state !== "unknown")
            b.store.settle("pi-daddy", attempt.executionId, state, attempt.taskId ?? b.store.taskId);
        }
      }
      await b.assertCurrent();
      checkClient();
      lastDisplay = undefined;
      b.store.change(edit.action, edit.limit ?? null, expected.revision, edit.owner);
      return b.store.snapshot(b.scope.revision);
    },
  };
  const unsubscribe = bus?.on?.("pi.task-dispatch.v1.bind", (raw: unknown) => {
    const req = raw as {
      version?: unknown;
      owner?: unknown;
      cwd?: unknown;
      sessionId?: unknown;
      accept?: (admit: unknown) => void;
      preview?: (check: (size?: number) => Promise<boolean>) => void;
      capacity?: (read: () => Promise<ReturnType<typeof remaining> | undefined>) => void;
    };
    if (req?.version !== 1 || typeof req.cwd !== "string" || typeof req.sessionId !== "string") return;
    // A Director preview can only withhold work. The actual delegate owns its admission.
    if (req.owner === "pi-daddy") {
      if (typeof req.preview !== "function") return;
      const host = current();
      const scope =
        host?.cwd === req.cwd && host.sessionId === req.sessionId ? controller.captureDelivery() : undefined;
      if (typeof req.capacity === "function")
        req.capacity(async () => {
          try {
            return await scope?.capacity?.();
          } catch {
            return;
          }
        });
      req.preview(async (size = 1) => {
        if (!scope || !Number.isSafeInteger(size) || size < 1 || size > 8) return false;
        try {
          await scope.assertMayContinue(true, size);
          return !closed && current() === host;
        } catch {
          return false;
        }
      });
      return;
    }
    if (
      typeof req.owner !== "string" ||
      !["scout", "harness", "jev"].includes(req.owner) ||
      typeof req.accept !== "function"
    )
      return;
    const admit = controller.capture(req.owner as DispatchOwner, { cwd: req.cwd, sessionId: req.sessionId });
    if (!admit) return;
    req.accept(
      Object.assign(
        async (input: { operationId: string; scoutKey?: string }) => {
          if (!input || typeof input.operationId !== "string") throw Error("Missing native attempt id");
          return admit(input.operationId, undefined, undefined, input.scoutKey);
        },
        {
          reconcile: async (input: { operationId: string; cleanup: "settled" | "not-started" }) => {
            if (!input || typeof input.operationId !== "string") throw Error("Missing native attempt id");
            await admit.reconcile(input.operationId, input.cleanup);
          },
        },
      ),
    );
  });
  // One terminal-only reader. Capture the selected parent now and check it
  // again at display time. No writer ticket, admission or history on this channel.
  const stopUsage = bus?.on?.("principal:task-usage:v1", (raw: unknown) => {
    const q = raw as {
      version?: unknown;
      owner?: unknown;
      cwd?: unknown;
      sessionId?: unknown;
      reply?: (v: unknown) => void;
    };
    const host = current();
    if (
      !host ||
      q?.version !== 1 ||
      !q.owner ||
      typeof q.reply !== "function" ||
      q.cwd !== host.cwd ||
      q.sessionId !== host.sessionId
    )
      return;
    const terminal = { owner: q.owner, cwd: host.cwd, sessionId: host.sessionId };
    if (!observing(terminal)) return;
    const binding = select("usage");
    if (!binding || binding.host !== host || binding.scope.taskId !== binding.store.taskId) return;
    let used = false;
    q.reply(async () => {
      if (used || closed) return;
      used = true;
      try {
        await binding.assertCurrent();
        if (currentUsage(binding, terminal)) return binding.store.usage.snapshot();
      } catch {
        return;
      }
    });
  });
  const stopReplay = bus?.on?.("pi.task-history.v1.replay", (raw: unknown) => {
    const req = raw as {
      version?: unknown;
      owner?: unknown;
      cwd?: unknown;
      sessionId?: unknown;
      projectId?: unknown;
      taskId?: unknown;
      after?: unknown;
      limit?: unknown;
      accept?: (read: () => Promise<ReturnType<TaskDispatch["page"]>>) => void;
    };
    const host = current();
    if (
      !req ||
      !host ||
      req.version !== 1 ||
      req.owner !== "pi-daddy" ||
      req.cwd !== host.cwd ||
      req.sessionId !== host.sessionId ||
      typeof req.accept !== "function" ||
      typeof req.after !== "number" ||
      typeof req.limit !== "number"
    )
      return;
    const binding = select("replay");
    if (!binding || req.projectId !== binding.scope.projectId || req.taskId !== binding.scope.taskId) return;
    const after = req.after,
      limit = req.limit;
    req.accept(async () => {
      await binding.assertCurrent();
      const page = binding.store.page(after, limit, binding.scope.taskId);
      await binding.assertCurrent();
      return page;
    });
  });
  return Object.assign(controller, {
    close: () => {
      closed = true;
      unsubscribe?.();
      stopUsage?.();
      stopReplay?.();
    },
  });
}
