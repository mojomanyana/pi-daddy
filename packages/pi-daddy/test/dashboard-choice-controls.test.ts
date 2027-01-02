import assert from "node:assert/strict";
import { test } from "node:test";
import { registerDashboardSources } from "../extensions/dashboard-sources.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../extensions/session-auto-mode.ts";
import { ensureDashboardSessionServer } from "../extensions/dashboard-session-server.ts";
import {
  DASHBOARD_CHOICE_EVENT,
  type DashboardChoiceRegistration,
  type DashboardChoiceDetail,
} from "../src/kernel/dashboard-choice.ts";
import { DASHBOARD_SOURCE_EVENT, type DashboardSourceRegistrationReply } from "../src/kernel/dashboard-observation.ts";
import { newEpisodeId } from "../src/kernel/episode-id.ts";
import { createDashboardConnection, dashboardSessionRequest } from "../src/products/dashboard-session-client.ts";
import { choiceKey } from "../src/products/dashboard-choice-picker.ts";
import type { DashboardScreenState } from "../src/products/dashboard-screen.ts";

const revision = "sha256:" + "a".repeat(64);
const id = "open-choice-abcd";
const row = { id, kind: "work" as const, state: "observed" as const, label: "Which color?" };
const detail: DashboardChoiceDetail = {
  id,
  label: row.label,
  title: "Color review",
  revision,
  options: ["Red", "Blue"],
};
function fixture() {
  const events = new Map<string, (value: unknown) => void>();
  let owner = { sessionId: "one", cwd: "/project" },
    time = Date.now();
  const display = registerDashboardSources(
    {
      events: {
        on(name: string, listener: (x: unknown) => void) {
          events.set(name, listener);
          return () => events.delete(name);
        },
      },
    } as never,
    () => owner,
    () => time,
  );
  function publisher(producer = "bookie-memory") {
    let value!: DashboardSourceRegistrationReply;
    events.get(DASHBOARD_SOURCE_EVENT)!({
      version: 1,
      ...owner,
      producer,
      producerVersion: "1",
      reply: (v: DashboardSourceRegistrationReply) => {
        value = v;
      },
    });
    assert.ok(value.ok);
    value.publish({ sequence: 0, items: [row] });
    return value;
  }
  function bind(sourceGeneration: string, fields: Partial<DashboardChoiceRegistration> = {}) {
    let value!: Parameters<DashboardChoiceRegistration["reply"]>[0];
    events.get(DASHBOARD_CHOICE_EVENT)!({
      version: 1,
      ...owner,
      sourceGeneration,
      inspect: async () => detail,
      answer: async () => "saved",
      ...fields,
      reply: (v: typeof value) => {
        value = v;
      },
    });
    return value;
  }
  return {
    display,
    publisher,
    bind,
    replaceOwner: () => {
      owner = { ...owner };
    },
    advance: (ms: number) => {
      time += ms;
    },
    expire: () => {
      time += 120001;
    },
  };
}

test("choice reclassification is optional, revision-bound and serialized with answers", async () => {
  const f = fixture(),
    old = f.publisher();
  f.bind(old.generation);
  assert.equal(f.display.choices.controls()?.reclassify, undefined);
  assert.equal(await f.display.choices.reclassify(old.generation, id, revision, () => {}), "refused");
  const source = f.publisher();
  let release!: () => void,
    entered!: () => void,
    corrections = 0,
    answers = 0;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  f.bind(source.generation, {
    async answer() {
      answers++;
      return "saved";
    },
    async reclassify(gotId, gotRevision, fence) {
      assert.equal(gotId, id);
      assert.equal(gotRevision, revision);
      entered();
      await gate;
      fence();
      corrections++;
      return "saved";
    },
  });
  assert.equal(f.display.choices.controls()?.reclassify, true);
  assert.equal(await f.display.choices.reclassify(source.generation, id, "wrong", () => {}), "refused");
  const pending = f.display.choices.reclassify(source.generation, id, revision, () => {});
  await started;
  assert.equal(await f.display.choices.answer(source.generation, id, revision, { option: "Red" }, () => {}), "refused");
  assert.equal(await f.display.choices.reclassify(source.generation, id, revision, () => {}), "refused");
  release();
  assert.equal(await pending, "saved");
  assert.equal(corrections, 1);
  assert.equal(answers, 0);
  f.expire();
  assert.equal(await f.display.choices.reclassify(source.generation, id, revision, () => {}), "refused");
  f.display.close();
});

test("choice reclassification socket confirms correction separately and keeps private failures hidden", async () => {
  const f = fixture(),
    source = f.publisher();
  const session = {
    episodeId: newEpisodeId(),
    ownerBound: true,
    reloadLifecycle: { root: {} },
    definitions: new Map(),
    definitionRuntimeSettings: { definitions: new Map(), defaults: {} },
    definitionRuntimeOverrides: new Map(),
    dashboardObservations: f.display.snapshot,
    dashboardChoices: f.display.choices,
  } as unknown as GrantsSession;
  await initializeSessionAutoMode(session, {}, "choice-correction-test");
  const endpoint = await ensureDashboardSessionServer(session);
  try {
    let calls = 0,
      fail = false;
    f.bind(source.generation, {
      async reclassify(_id, rev, fence) {
        calls++;
        fence();
        if (rev !== revision) return "refused";
        if (fail) throw Error("PRIVATE source contents");
        return "saved";
      },
    });
    const send = (q: Parameters<typeof dashboardSessionRequest>[2]) =>
      dashboardSessionRequest(endpoint.socketPath, endpoint.token, q);
    const connection = createDashboardConnection(send);
    await connection.refresh();
    assert.equal(connection.state.snapshot!.choiceControls?.reclassify, true);
    const owner = connection.state.snapshot!.observation!;
    const action = {
      action: "reclassify-choice" as const,
      choiceId: id,
      sourceGeneration: source.generation,
      revision,
      expectedOwner: { sessionId: owner.sessionId, cwd: owner.cwd, generation: owner.generation },
    };
    await assert.rejects(send({ ...action, answer: { custom: "fake answer" } } as never));
    assert.equal(calls, 0);
    assert.equal(await connection.change({ ...action, revision: "sha256:" + "b".repeat(64) }), false);
    assert.equal(connection.state.acknowledgment?.state, "refused");
    assert.ok(connection.state.snapshot, "explicit refusal retains the current snapshot");
    const saved = await send(action);
    assert.equal(saved.choiceReclassified, true);
    assert.equal(saved.choiceSaved, undefined);
    assert.equal(await connection.change(action), true);
    assert.equal(connection.state.acknowledgment?.state, "applied");
    assert.match(connection.state.acknowledgment!.effect, /original note/);
    fail = true;
    assert.equal(await connection.change(action), false);
    assert.equal(connection.state.acknowledgment?.state, "unconfirmed");
    assert.doesNotMatch(JSON.stringify(connection.state), /PRIVATE/);
    let missingAcknowledgments = 0;
    const incomplete = createDashboardConnection(async (request) => {
      if (request.action === "reclassify-choice") missingAcknowledgments++;
      return send({ action: "get" });
    });
    await incomplete.refresh();
    assert.equal(await incomplete.change(action), false);
    assert.equal(incomplete.state.acknowledgment?.state, "unconfirmed");
    assert.equal(incomplete.state.snapshot, undefined);
    assert.equal(missingAcknowledgments, 1, "no implicit retry follows a missing acknowledgment");
  } finally {
    await endpoint.close();
    await closeSessionAutoMode(session);
    f.display.close();
  }
});

// Breaks if a question of Bookie with a long text, long options or long reasons cannot be opened in the dashboard
// again, or if an answer of more than 240 characters is refused while it is typed or on its way to Bookie.
test("a long question arrives whole in the dashboard, and so does a long answer", async () => {
  const f = fixture(),
    source = f.publisher();
  const session = {
    episodeId: newEpisodeId(),
    ownerBound: true,
    reloadLifecycle: { root: {} },
    definitions: new Map(),
    definitionRuntimeSettings: { definitions: new Map(), defaults: {} },
    definitionRuntimeOverrides: new Map(),
    dashboardObservations: f.display.snapshot,
    dashboardChoices: f.display.choices,
  } as unknown as GrantsSession;
  await initializeSessionAutoMode(session, {}, "long-choice-test");
  const endpoint = await ensureDashboardSessionServer(session);
  try {
    const words = (count: number) => "слово 東京 ".repeat(count).trim();
    const long: DashboardChoiceDetail = {
      id,
      label: words(400),
      title: words(200),
      revision,
      options: Array.from({ length: 30 }, (_, i) => `${i} ${words(50)}`),
      recommendation: { option: `7 ${words(50)}`, reason: words(400), evidence: words(400) },
    };
    // A row of the dashboard has room for 240 characters, so Bookie sends the start of the question for it.
    source.publish({ sequence: 1, items: [{ ...row, label: long.label.slice(0, 239).trimEnd() + "…" }] });
    const got: unknown[] = [];
    f.bind(source.generation, {
      inspect: async () => long,
      answer: async (_id, _revision, answer) => {
        got.push(answer);
        return "saved";
      },
    });
    const connection = createDashboardConnection((q) =>
      dashboardSessionRequest(endpoint.socketPath, endpoint.token, q),
    );
    await connection.refresh();
    const { sessionId, cwd, generation } = connection.state.snapshot!.observation!;
    const target = {
      choiceId: id,
      sourceGeneration: source.generation,
      expectedOwner: { sessionId, cwd, generation },
    };
    assert.deepEqual(await connection.inspectChoice(target), long);
    const screen = {
      items: [{ key: "row", choice: target }],
      selectedKey: "row",
      picker: { target, phase: "custom", index: 30, draft: "", detail: long },
    } as unknown as DashboardScreenState;
    const answer = `"${words(395)}"`;
    for (const character of answer) choiceKey(screen, "", character);
    assert.equal(screen.picker?.draft, answer);
    assert.equal(screen.picker?.error, undefined);
    choiceKey(screen, "", "x".repeat(4_000));
    assert.equal(
      screen.picker?.error,
      "An answer can have up to 4,000 characters. Save a longer text as a file and name it here.",
    );
    assert.equal(screen.picker?.draft, answer);
    assert.equal(
      await connection.change({ action: "answer-choice", ...target, revision, answer: { custom: answer } }),
      true,
    );
    assert.deepEqual(got, [{ custom: answer }]);
    // A question that does not begin like the row is another one.
    long.label = "Другой вопрос";
    await assert.rejects(connection.inspectChoice(target), /no longer available/);
  } finally {
    await endpoint.close();
    await closeSessionAutoMode(session);
    f.display.close();
  }
});

test("answer and correction cannot overlap, and a revoked correction does not write", async () => {
  for (const pendingKind of ["answer", "correction"] as const) {
    const f = fixture(),
      source = f.publisher();
    let release!: () => void,
      writes = 0;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const write = async (fence: () => void) => {
      await gate;
      fence();
      writes++;
      return "saved" as const;
    };
    f.bind(source.generation, {
      answer: async (_id, _revision, _answer, fence) => write(fence),
      reclassify: async (_id, _revision, fence) => write(fence),
    });
    const answer = () => f.display.choices.answer(source.generation, id, revision, { option: "Red" }, () => {});
    const correction = () => f.display.choices.reclassify(source.generation, id, revision, () => {});
    const pending = pendingKind === "answer" ? answer() : correction();
    assert.equal(await answer(), "refused");
    assert.equal(await correction(), "refused");
    source.close();
    release();
    assert.equal(await pending, "unconfirmed");
    assert.equal(writes, 0);
    f.display.close();
  }
});

test("choice controls require a separate Bookie registration on the exact live display publisher", async () => {
  const f = fixture(),
    other = f.publisher("scout-local"),
    source = f.publisher();
  assert.equal(f.display.choices.controls(), undefined);
  assert.equal(f.bind(other.generation).ok, false);
  assert.equal(f.bind(source.generation, { cwd: "/other" }).ok, false);
  assert.equal(f.bind(source.generation).ok, true);
  assert.equal(f.bind(source.generation).ok, false);
  assert.equal(f.display.choices.controls()?.sourceGeneration, source.generation);
  const noClientCheck = () => {};
  assert.deepEqual(await f.display.choices.inspect(source.generation, id, noClientCheck), detail);
  assert.equal(await f.display.choices.inspect(source.generation, "open-choice-absent", noClientCheck), undefined);
  assert.equal(
    await f.display.choices.answer(source.generation, id, revision, { custom: "a", option: "b" }, noClientCheck),
    "refused",
  );
  f.expire();
  assert.equal(f.display.choices.controls(), undefined);
  assert.equal(
    await f.display.choices.answer(source.generation, id, revision, { custom: "a" }, noClientCheck),
    "refused",
  );
  source.publish({ sequence: 1, items: [row] });
  assert.deepEqual(await f.display.choices.inspect(source.generation, id, noClientCheck), detail);
  const replacement = f.publisher();
  assert.equal(
    await f.display.choices.answer(source.generation, id, revision, { custom: "a" }, noClientCheck),
    "refused",
  );
  assert.equal(f.display.choices.controls(), undefined);
  assert.equal(f.bind(replacement.generation).ok, true);
  f.replaceOwner();
  assert.equal(f.display.choices.controls(), undefined);
  f.display.close();
});

test("an open picker can renew near expiry without trusting old rows, polling an idle list, or duplicating a slow scan", async () => {
  const f = fixture(),
    source = f.publisher();
  let renewals = 0,
    release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.bind(source.generation, {
    async renew() {
      renewals++;
      await gate;
      source.publish({ sequence: renewals, items: [row] });
    },
  });
  assert.equal(f.display.choices.requestRenewal(), false);
  f.advance(106_000);
  assert.equal(f.display.choices.controls()?.sourceGeneration, source.generation);
  assert.equal(renewals, 0);
  assert.equal(f.display.choices.requestRenewal(), true);
  assert.equal(f.display.choices.requestRenewal(), true);
  await Promise.resolve();
  assert.equal(renewals, 1);
  f.advance(16_000);
  assert.equal(f.display.choices.controls(), undefined);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.display.choices.controls()?.sourceGeneration, source.generation);
  assert.equal(f.display.choices.requestRenewal(), false);
  source.publish({ sequence: 2, items: [] });
  f.expire();
  assert.equal(f.display.choices.requestRenewal(), false);
  f.display.close();
});

test("in-flight reads and writes honor source revocation, concurrent submissions and the private provider boundary", async () => {
  const f = fixture(),
    source = f.publisher();
  let release!: () => void, started!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  let writes = 0;
  f.bind(source.generation, {
    async inspect() {
      await gate;
      return { ...detail, privateField: "private" };
    },
    async answer(_id, _rev, _answer, assertCurrent) {
      started();
      await gate;
      assertCurrent();
      writes++;
      return "saved";
    },
  });
  const inspect = f.display.choices.inspect(source.generation, id, () => {});
  const send = () => f.display.choices.answer(source.generation, id, revision, { custom: "one" }, () => {});
  const pending = send();
  await entered;
  assert.equal(await send(), "refused");
  source.close();
  release();
  assert.equal(await inspect, undefined);
  assert.equal(await pending, "unconfirmed");
  assert.equal(writes, 0);
  const next = f.publisher();
  f.bind(next.generation, {
    async inspect() {
      return { ...detail, privateField: "hidden" };
    },
  });
  assert.equal(await f.display.choices.inspect(next.generation, id, () => {}), undefined);
  f.display.close();
});

test("the authenticated owner socket pins both selection and save, strips transient content and only acknowledges a confirmed save", async () => {
  const f = fixture(),
    source = f.publisher();
  const session = {
    episodeId: newEpisodeId(),
    ownerBound: true,
    reloadLifecycle: { root: {} },
    definitions: new Map(),
    definitionRuntimeSettings: { definitions: new Map(), defaults: {} },
    definitionRuntimeOverrides: new Map(),
    dashboardObservations: f.display.snapshot,
    dashboardChoices: f.display.choices,
  } as unknown as GrantsSession;
  await initializeSessionAutoMode(session, {}, "choice-test");
  const endpoint = await ensureDashboardSessionServer(session);
  try {
    const send = (q: Parameters<typeof dashboardSessionRequest>[2]) =>
      dashboardSessionRequest(endpoint.socketPath, endpoint.token, q);
    const connection = createDashboardConnection(send);
    await connection.refresh();
    assert.equal(connection.state.snapshot?.choiceControls, undefined);
    let calls = 0,
      renewals = 0;
    const registered = f.bind(source.generation, {
      async renew() {
        renewals++;
        source.publish({ sequence: renewals, items: [row] });
      },
      async answer(_id, rev, answer, fence) {
        calls++;
        fence();
        if (rev !== revision || ("option" in answer && !detail.options.includes(answer.option))) return "refused";
        if ("custom" in answer && answer.custom === "ambiguous") throw Error("PRIVATE vault path and answer");
        return "saved";
      },
    });
    assert.ok(registered.ok);
    await connection.refresh();
    const seen = connection.state.snapshot!.observation!;
    const target = {
      choiceId: id,
      sourceGeneration: source.generation,
      expectedOwner: { sessionId: seen.sessionId, cwd: seen.cwd, generation: seen.generation },
    };
    const save = {
      ...target,
      action: "answer-choice" as const,
      revision,
      answer: { custom: "private dashboard reply" },
    };
    const view = await connection.inspectChoice(target);
    assert.deepEqual(view, detail);
    assert.doesNotMatch(JSON.stringify(connection.state), /Color review/);
    await assert.rejects(dashboardSessionRequest(endpoint.socketPath, "wrong", save));
    await assert.rejects(send({ ...save, expectedOwner: undefined } as never));
    await assert.rejects(
      send({ ...save, action: "inspect-choice", expectedOwner: { ...target.expectedOwner, cwd: "/other" } } as never),
    );
    await assert.rejects(send({ ...save, untrustedToolInput: "extra" } as never));
    assert.equal(calls, 0);
    assert.equal(
      await connection.change({ ...save, expectedOwner: { ...target.expectedOwner, generation: "old" } }),
      false,
    );
    assert.equal(calls, 0);
    assert.equal(await connection.change({ ...save, answer: { option: "not offered" } }), false);
    assert.equal(connection.state.acknowledgment?.state, "refused");
    assert.equal(await connection.change(save), true);
    assert.equal(connection.state.acknowledgment?.state, "applied");
    assert.doesNotMatch(JSON.stringify(connection.state), /private dashboard reply|Color review/);
    assert.equal(await connection.change({ ...save, answer: { custom: "ambiguous" } }), false);
    assert.equal(connection.state.acknowledgment?.state, "unconfirmed");
    assert.doesNotMatch(JSON.stringify(connection.state), /PRIVATE/);
    f.expire();
    await assert.rejects(dashboardSessionRequest(endpoint.socketPath, "bad", { action: "get", refreshChoices: true }));
    await connection.refresh("list");
    assert.equal(renewals, 0);
    connection.requestChoiceRefresh();
    await connection.refresh("list");
    await connection.refresh("list");
    assert.equal(renewals, 1);
    f.expire();
    await connection.refresh("list");
    assert.equal(renewals, 1);
    await connection.refresh("picker");
    assert.equal(renewals, 2);
    registered.close();
    assert.equal((await send({ action: "get" })).choiceControls, undefined);
    await assert.rejects(send(save));
    assert.equal(calls, 3);
  } finally {
    await endpoint.close();
    await closeSessionAutoMode(session);
    f.display.close();
  }
});
