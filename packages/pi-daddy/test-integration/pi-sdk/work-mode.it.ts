/** Real Pi hooks and scripted inference only: no HTTP, credentials or hosted model calls. */
import assert from "node:assert/strict";
import test from "node:test";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import { join } from "node:path";
import { createFixture } from "./fixture-harness.ts";
import grants from "../../extensions/grants.ts";
import { createGrantsSession, type GrantsSession } from "../../extensions/session.ts";
import { GRANT_ENV_KEYS } from "../../src/kernel/propagation.ts";
import { closeSessionAutoMode } from "../../extensions/session-auto-mode.ts";
import { PLAN_NOT_STARTED_MESSAGE, workModeSnapshot } from "../../extensions/work-mode.ts";
import { textStep, toolStep } from "./scripted-provider.ts";

test("native command and request hooks keep Standard unchanged, consume one-shot guidance and restore the base prompt", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
  let current: GrantsSession | undefined;
  try {
    for (const key of keys) delete process.env[key];
    process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
    fixture = await createFixture({
      prepare: async (root) => {
        process.env.PI_CODING_AGENT_DIR = join(root, "agent");
      },
      extension: () => (pi) => {
        current = createGrantsSession(undefined);
        grants(pi, current);
      },
      next: (_request, index) =>
        index === 1 ? { stopReason: "error", errorMessage: "scripted failure" } : textStep("done"),
    });
    assert.equal(fixture.requests.length, 0);
    await fixture.session.prompt("a Standard request");
    const baseline = getCurrentSystemPrompt(fixture.requests[0].context.messages);
    assert.doesNotMatch(baseline, /pi-daddy-work-mode/);
    assert.equal(workModeSnapshot(current!).active, undefined);
    await fixture.session.prompt("/work-mode ambitious next depth");
    assert.equal(fixture.requests.length, 1, "operator selection does not invoke a provider");
    await fixture.session.prompt("the selected one-shot request fails");
    assert.match(getCurrentSystemPrompt(fixture.requests[1].context.messages), /pi-daddy-work-mode/);
    assert.match(getCurrentSystemPrompt(fixture.requests[1].context.messages), /Deeper proof/);
    assert.equal(workModeSnapshot(current!).nextRequest, undefined);
    await fixture.session.prompt("the next request stays Standard");
    assert.equal(getCurrentSystemPrompt(fixture.requests[2].context.messages), baseline);
    assert.equal(fixture.requests.length, 3, "no hidden research, judge or other model invocations");
    assert.equal((await current!.autoMode!.read()).enabled, false);
    assert.deepEqual(fixture.errors, []);
  } finally {
    if (current) await closeSessionAutoMode(current);
    await fixture?.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});

// Breaks if Pi stops carrying pi-daddy's send-on through a real settle boundary: a reply that only states the size
// and a plan, with no tool run, must reach the model once more with the instruction, and a second such reply must
// settle. AGENTS.md decision 2026-12-04 (3 of 76 Ambitious sessions of the first Luna run stopped this way).
test("an Ambitious request whose only reply announces its plan is sent on once through Pi's settle boundary", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE", "PI_DADDY_AUTO_REVIEW"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
  let current: GrantsSession | undefined;
  const plan = "Size: small (one file). I’ll add `lru.cjs` and run a quick demonstration.";
  try {
    for (const key of keys) delete process.env[key];
    process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
    fixture = await createFixture({
      prepare: async (root) => {
        process.env.PI_CODING_AGENT_DIR = join(root, "agent");
      },
      extension: () => (pi) => {
        current = createGrantsSession(undefined);
        grants(pi, current);
      },
      next: () => textStep(plan),
    });
    await fixture.session.prompt("/work-mode ambitious next");
    await fixture.session.prompt("Write lru.cjs");
    assert.equal(fixture.requests.length, 2, "sent on once, then settled");
    const second = JSON.stringify(fixture.requests[1].context.messages);
    assert.match(second, /nothing has run yet in this request/);
    assert.doesNotMatch(JSON.stringify(fixture.requests[0].context.messages), /nothing has run yet/);
    assert.ok(
      fixture.session.sessionManager
        .getEntries()
        .some((entry: any) => entry.type === "custom_message" && entry.customType === PLAN_NOT_STARTED_MESSAGE),
    );
    assert.deepEqual(fixture.errors, []);
  } finally {
    if (current) await closeSessionAutoMode(current);
    await fixture?.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});

// Breaks if the request contract (decision 2026-12-05) stops being asked for in a real Ambitious system prompt with
// PI_DADDY_CONTRACT=ask, read from a real Pi assistant message at message_end, recorded in the session, or carried
// into the health record; or if the worker's list is asked for or read without it.
test("with the contract asked for, an Ambitious reply's Done when list is recorded and carried into health", async () => {
  const keys = [
    ...GRANT_ENV_KEYS,
    "PI_CODING_AGENT_DIR",
    "PI_DADDY_ACTIVITY_TIMELINE",
    "PI_DADDY_AUTO_REVIEW",
    "PI_DADDY_CONTRACT",
  ];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  const reply =
    "Size: medium\n\nDone when:\n- totals add up to the bill\n- an empty list gives 0\n\nI ran the check: it passes.";
  try {
    for (const contract of ["ask", undefined, "0"]) {
      for (const key of keys) delete process.env[key];
      process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
      if (contract) process.env.PI_DADDY_CONTRACT = contract;
      let current: GrantsSession | undefined;
      const fixture = await createFixture({
        prepare: async (root) => {
          process.env.PI_CODING_AGENT_DIR = join(root, "agent");
        },
        extension: () => (pi) => {
          current = createGrantsSession(undefined);
          grants(pi, current);
        },
        next: () => textStep(reply),
      });
      try {
        await fixture.session.prompt("/work-mode ambitious next");
        await fixture.session.prompt("Split the bill");
        const prompt = getCurrentSystemPrompt(fixture.requests[0].context.messages);
        const entries = fixture.session.sessionManager.getEntries() as any[];
        const recorded = entries.filter((entry) => entry.customType === "pi-daddy-contract").map((entry) => entry.data);
        const health = entries.filter((entry) => entry.customType === "pi-daddy-request-health").at(-1)?.data;
        if (contract !== "ask") {
          // Off by default since the 2026-12-05 run; PI_DADDY_CONTRACT=0 turns off the user's list as well.
          assert.doesNotMatch(prompt, /Done when:/);
          assert.deepEqual(recorded, []);
          assert.equal(health?.contract, undefined);
        } else {
          assert.match(prompt, /write a `Done when:` list right under the size line/);
          assert.deepEqual(recorded, [
            { v: 1, source: "worker", version: 1, lines: ["totals add up to the bill", "an empty list gives 0"] },
          ]);
          assert.deepEqual(health?.contract, {
            lines: 2,
            source: "worker",
            met: 0,
            notMet: 0,
            unconfirmed: 0,
            judged: false,
          });
          assert.match(health?.line, / · contract: 2 lines, not judged$/);
        }
        assert.deepEqual(fixture.errors, []);
      } finally {
        if (current) await closeSessionAutoMode(current);
        await fixture.close();
      }
    }
  } finally {
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});

// Breaks if the requirements check (feature `ledger`, decision 2026-12-06) stops holding a real Pi request that
// changed a file once before it ends, shows the request's own sentences, or fires without the feature named.
test("with the ledger named, a request that changed a file is held once for the requirements check", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE", "PI_DADDY_FEATURES"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  const prompt = "Write note.txt with the word ready. It must end with a line break. Show me what you ran.";
  try {
    // Named with the ledger; nothing named, so the shipped defaults apply; and named as none.
    for (const features of ["ledger,answer", undefined, ""]) {
      for (const key of keys) delete process.env[key];
      process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
      process.env.PI_DADDY_GRANT = "tool:read,tool:write";
      if (features !== undefined) process.env.PI_DADDY_FEATURES = features;
      let current: GrantsSession | undefined;
      const fixture = await createFixture({
        prepare: async (root) => {
          process.env.PI_CODING_AGENT_DIR = join(root, "agent");
        },
        extension: () => (pi) => {
          current = createGrantsSession(undefined);
          grants(pi, current);
        },
        next: (_request, index) =>
          index === 0 ? toolStep("write", { path: "note.txt", content: "ready\n" }, "w1") : textStep("Wrote note.txt."),
      });
      try {
        await fixture.session.prompt(prompt);
        const said = (index: number) => JSON.stringify(fixture.requests[index]?.context.messages ?? []);
        if (features) {
          assert.equal(fixture.requests.length, 3, "the write, the reply, and the reply after the check");
          assert.match(said(2), /REQUIREMENTS CHECK \(once, before this request ends\)/);
          assert.match(said(2), /2\. It must end with a line break\./);
          assert.doesNotMatch(said(1), /REQUIREMENTS CHECK/);
          assert.match(
            getCurrentSystemPrompt(fixture.requests[0].context.messages),
            /Final answer\. When a request changed files/,
          );
        } else {
          assert.equal(fixture.requests.length, 2);
          assert.doesNotMatch(said(1), /REQUIREMENTS CHECK/);
          // The final-answer shape is a shipped default (decision 2026-12-07); an empty list turns it off.
          const system = getCurrentSystemPrompt(fixture.requests[0].context.messages);
          if (features === undefined) assert.match(system, /Final answer\. When a request changed files/);
          else assert.doesNotMatch(system, /Final answer\. When a request changed files/);
        }
        assert.deepEqual(fixture.errors, []);
      } finally {
        if (current) await closeSessionAutoMode(current);
        await fixture.close();
      }
    }
  } finally {
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});

// Breaks if the request profile (feature `profile`, decision 2026-12-06) stops being written once per request of a
// real Pi session before the health line that counts its calls, reads a stop it should not, changes what the model
// is sent, or is written without the feature named.
test("with the profile named, a real request is read in shadow and recorded once, before its health line", async () => {
  const keys = [
    ...GRANT_ENV_KEYS,
    "PI_CODING_AGENT_DIR",
    "PI_DADDY_ACTIVITY_TIMELINE",
    "PI_DADDY_FEATURES",
    "PI_DADDY_PROFILE_MODEL",
  ];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  const prompt = "Write note.txt with the word ready. It must end with a line break.";
  const run = async (features: string | undefined, model: string | undefined) => {
    for (const key of keys) delete process.env[key];
    process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
    process.env.PI_DADDY_GRANT = "tool:read,tool:write";
    if (features) process.env.PI_DADDY_FEATURES = features;
    if (model) process.env.PI_DADDY_PROFILE_MODEL = model;
    let current: GrantsSession | undefined;
    const asked: any[] = [];
    const fixture = await createFixture({
      prepare: async (root) => {
        process.env.PI_CODING_AGENT_DIR = join(root, "agent");
      },
      extension: () => (pi) => {
        // Pi's own registry, answering as a classifier would: the fixture has no decision model to call.
        pi.on("before_agent_start", (_event, ctx) => {
          const registry = ctx.modelRegistry as any;
          registry.getModelOfType = (_type: string, provider: string, id: string) => ({ provider, id });
          registry.classify = async (_model: unknown, context: any) => {
            asked.push(context);
            const answers =
              "reply" in context.questions
                ? { reply: { type: "choice", choice: "finished" }, review: { type: "bool", probability: 0.25 } }
                : "kind" in context.questions
                  ? { kind: { type: "choice", choice: "change" }, size: { type: "choice", choice: "small" } }
                  : { c1: { type: "bool", probability: 0.75 }, c2: { type: "bool", probability: 0.5 } };
            return { provider: "llama", model: "kev", stopReason: "stop", answers };
          };
        });
        current = createGrantsSession(undefined);
        grants(pi, current);
      },
      next: (_request, index) =>
        index === 0 ? toolStep("write", { path: "note.txt", content: "ready\n" }, "w1") : textStep("Wrote note.txt."),
    });
    try {
      await fixture.session.prompt(prompt);
      assert.deepEqual(fixture.errors, []);
      const entries = fixture.session.sessionManager.getBranch() as any[];
      const custom = entries.filter((entry) => entry.type === "custom").map((entry) => entry.customType as string);
      const profile = entries.find((entry) => entry.customType === "pi-daddy-request-profile")?.data;
      return { requests: fixture.requests.length, custom, profile, asked };
    } finally {
      if (current) await closeSessionAutoMode(current);
      await fixture.close();
    }
  };
  try {
    const off = await run(undefined, "llama/kev");
    assert.equal(off.profile, undefined);
    assert.equal(off.asked.length, 0);

    const on = await run("profile", "llama/kev");
    assert.equal(on.requests, off.requests, "the model is asked nothing more and nothing less");
    assert.equal(on.custom.filter((type) => type === "pi-daddy-request-profile").length, 1);
    assert.ok(
      on.custom.indexOf("pi-daddy-request-profile") < on.custom.indexOf("pi-daddy-request-health"),
      "the record comes before the health line",
    );
    assert.deepEqual(
      [on.profile.kind, on.profile.size, on.profile.clauses, on.profile.unavailable],
      ["change", "small", [0.75, 0.5], []],
    );
    assert.deepEqual(on.profile.boundaries, [{ reply: "finished", review: 0.25, harness: "settled" }]);
    assert.deepEqual(on.profile.facts, { edits: 1, runs: 0, statedSize: null, clauseCount: 2 });
    assert.equal(on.asked.length, 3);
    assert.equal(on.asked[2].state.reply, "Wrote note.txt.");

    const unnamed = await run("profile", undefined);
    assert.deepEqual(
      [unnamed.profile.model, unnamed.profile.unavailable, unnamed.asked.length],
      [null, ["no-model"], 0],
    );
  } finally {
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});
