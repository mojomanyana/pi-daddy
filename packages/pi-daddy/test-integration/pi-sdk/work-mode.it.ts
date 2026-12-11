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

// Breaks if a one-shot Ambitious selection made by the real command is not the next request's mode alone, or if
// either mode changes the system prompt (since 2.0.0 Ambitious adds nothing to it; decision 2026-12-11).
test("native command and request hooks consume a one-shot Ambitious selection and leave the prompt alone", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
  let current: GrantsSession | undefined;
  const modes: (string | undefined)[] = [];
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
      next: (_request, index) => {
        modes.push(workModeSnapshot(current!).active?.mode);
        return index === 1 ? { stopReason: "error", errorMessage: "scripted failure" } : textStep("done");
      },
    });
    assert.equal(fixture.requests.length, 0);
    await fixture.session.prompt("a Standard request");
    const baseline = getCurrentSystemPrompt(fixture.requests[0].context.messages);
    assert.doesNotMatch(baseline, /pi-daddy-work-mode/);
    assert.equal(workModeSnapshot(current!).active, undefined);
    await fixture.session.prompt("/work-mode ambitious next");
    assert.equal(fixture.requests.length, 1, "operator selection does not invoke a provider");
    await fixture.session.prompt("the selected one-shot request fails");
    assert.equal(getCurrentSystemPrompt(fixture.requests[1].context.messages), baseline);
    assert.equal(workModeSnapshot(current!).nextRequest, undefined);
    await fixture.session.prompt("the next request stays Standard");
    assert.equal(getCurrentSystemPrompt(fixture.requests[2].context.messages), baseline);
    assert.deepEqual(modes, ["standard", "ambitious", "standard"]);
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
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE"];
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

// Breaks if the user's own `Done when:` lines (decisions 2026-12-05 and 2026-12-11) stop being read from a real
// Pi request, recorded in the session or carried into the health record; or if the worker is asked for a list again,
// or a list in its reply is read as the contract.
test("the user's own Done when lines are recorded and carried into health; the worker's are not asked for or read", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  const reply = "Size: medium\n\nDone when:\n- the reply's own line\n\nI ran the check: it passes.";
  const asked = "Split the bill\n\nDone when:\n- totals add up to the bill\n- an empty list gives 0";
  try {
    for (const prompt of [asked, "Split the bill"]) {
      for (const key of keys) delete process.env[key];
      process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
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
        await fixture.session.prompt(prompt);
        const system = getCurrentSystemPrompt(fixture.requests[0].context.messages);
        assert.doesNotMatch(system, /write a `Done when:` list/);
        const entries = fixture.session.sessionManager.getEntries() as any[];
        const recorded = entries.filter((entry) => entry.customType === "pi-daddy-contract").map((entry) => entry.data);
        const health = entries.filter((entry) => entry.customType === "pi-daddy-request-health").at(-1)?.data;
        if (prompt === asked) {
          assert.deepEqual(recorded, [
            { v: 1, source: "user", version: 1, lines: ["totals add up to the bill", "an empty list gives 0"] },
          ]);
          assert.equal(health?.contract?.lines, 2);
          assert.equal(health?.contract?.judged, false);
          assert.match(health?.line, / · contract: 2 lines, not judged$/);
        } else {
          assert.deepEqual(recorded, [], "the reply's list is not the contract");
          assert.equal(health?.contract, undefined);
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

// Breaks if a feature name removed in 2.0.0 (`ledger`, decision 2026-12-11) is acted on again, or stops the names
// named beside it from applying; or if the shipped defaults stop applying when nothing is named.
test("a removed feature name is ignored, and the names beside it still apply", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE", "PI_DADDY_FEATURES"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  const prompt = "Write note.txt with the word ready. It must end with a line break. Show me what you ran.";
  try {
    // Named with the removed ledger; nothing named, so the shipped defaults apply; and named as none.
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
        assert.equal(fixture.requests.length, 2, `${features}: the write and the reply, nothing held`);
        assert.doesNotMatch(said(1), /REQUIREMENTS CHECK/);
        // The final-answer shape is a shipped default (decision 2026-12-07); an empty list turns it off.
        const system = getCurrentSystemPrompt(fixture.requests[0].context.messages);
        if (features === "") assert.doesNotMatch(system, /Final answer\. When a request changed files/);
        else assert.match(system, /Final answer\. When a request changed files/, String(features));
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
