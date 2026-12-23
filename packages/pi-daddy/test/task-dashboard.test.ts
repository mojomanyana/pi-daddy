import { test } from "node:test";
import assert from "node:assert/strict";
import { registerDashboardSources } from "../extensions/dashboard-sources.ts";
import { DASHBOARD_SOURCE_EVENT } from "../src/kernel/dashboard-observation.ts";
import { currentTaskItem } from "../src/products/dashboard-components.ts";

test("selected task observations are scoped, explicitly partial, replaced on task switch and cleared on omission or close", () => {
  const events = new Map<string, (arg: any) => void>();
  const pi = {
    events: {
      on: (k: string, fn: (arg: any) => void) => {
        events.set(k, fn);
        return () => events.delete(k);
      },
    },
  };
  const owner = { cwd: "/work", sessionId: "s" };
  let now = 10000;
  const sources = registerDashboardSources(
    pi as never,
    () => owner,
    () => now,
  );
  function register(producer: string, modern: boolean, progress = false) {
    let receiver: any;
    events.get(DASHBOARD_SOURCE_EVENT)!({
      version: 1,
      ...owner,
      producer,
      producerVersion: "1.0",
      ...(modern ? { capabilities: { taskHistory: 1, ...(progress ? { taskProgress: 1 } : {}) } } : {}),
      reply: (r: any) => (receiver = r),
    });
    return receiver;
  }
  const record = {
    taskId: "ticket",
    title: "Ticket",
    observations: 1,
    lastObservation: {
      owner: "pi-daddy",
      state: "settled",
      label: "Child settled",
      recordedAt: new Date(now).toISOString(),
    },
  };
  const update = { sequence: 1, items: [], taskHistory: record };
  const legacy = register("bookie-memory", false);
  assert.equal(legacy.publish(update), false);
  const other = register("principal", true);
  assert.equal(other.publish(update), false);
  const current = register("bookie-memory", true);
  assert.equal(current.capabilities.taskHistory, 1);
  assert.equal(current.capabilities.taskProgress, undefined);
  assert.equal(current.publish({ ...update, taskHistory: { ...record, recentProgress: [] } }), false);
  assert.equal(current.publish(update), true);
  const selection = () =>
    currentTaskItem({ session: { observation: sources.snapshot() }, connected: true, now: new Date(now) } as never);
  assert.equal(selection()?.label, "Ticket");
  assert.match(selection()!.details.join(" "), /coverage is partial/);
  const usage = (values: object) =>
    currentTaskItem({
      session: {
        observation: sources.snapshot(),
        taskDispatch: {
          taskId: "ticket",
          counts: {},
          state: "open",
          admitted: 2,
          outstanding: 0,
          limit: 3,
          reviewReserved: true,
          usage: { requests: 2, wallMs: 1100, partial: 1, unpriced: 1, reportedTokens: 0, ...values },
        },
      },
      connected: true,
      now: new Date(now),
    } as never)!.details.join(" ");
  assert.match(usage({}), /shared limit 3.*reserved for final review/);
  assert.match(usage({}), /tokens unknown.*Provider cost unknown/);
  assert.doesNotMatch(usage({}), /0 reported tokens|0 fresh|undefined/);
  assert.match(
    usage({ reportedTokens: 19, unclassified: 19, providerUsd: 0.05, billedReports: 1 }),
    /at least 19 reported tokens.*19 unsplit.*0.0500 across 1 of 2 requests/,
  );
  assert.equal(current.publish({ ...update, sequence: 2, taskHistory: { ...record, secret: "extra" } }), false);
  assert.equal(selection()?.label, "Ticket");
  assert.equal(current.publish({ sequence: 2, items: [] }), true);
  assert.equal(selection(), undefined);
  current.publish({ sequence: 3, items: [], taskHistory: { taskId: "two", title: "New task", observations: 0 } });
  assert.equal(selection()?.label, "New task");
  now += 130000;
  assert.equal(selection(), undefined);
  current.close();
  assert.equal(selection(), undefined);
  const richer = register("bookie-memory", true, true);
  const checkpoint = { state: "captured", capturedAt: new Date(now).toISOString(), files: 1, missing: 0, excluded: 0 };
  const progress = { ...record, lastCheckpoint: checkpoint, recentProgress: [record.lastObservation] };
  assert.equal(richer.capabilities.taskProgress, 1);
  assert.equal(richer.publish({ ...update, taskHistory: progress }), true);
  assert.match(selection()!.previewLines!.join(" "), /Last reported step · Child settled.*awaiting publication/);
  assert.equal(
    richer.publish({
      ...update,
      sequence: 2,
      taskHistory: { ...progress, recentProgress: Array(5).fill(record.lastObservation) },
    }),
    false,
  );
  assert.equal(
    richer.publish({
      ...update,
      sequence: 2,
      taskHistory: { ...progress, lastCheckpoint: { ...checkpoint, files: -1 } },
    }),
    false,
  );
  assert.equal(
    richer.publish({
      ...update,
      sequence: 2,
      taskHistory: { ...progress, lastCheckpoint: { ...checkpoint, state: "published" } },
    }),
    true,
  );
  assert.match(selection()!.previewLines!.join(" "), /saved to private history/);
  richer.close();
  assert.equal(selection(), undefined);
});
