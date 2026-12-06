/**
 * One review budget per user request, through Pi's real settle continuation (agent_before_settle → continue).
 * Scripted local provider and stub delegation tools; no hosted model, no child process.
 *
 * Production changes that break it: resetting the round count when a continuation runs (it must survive until the
 * request settles); exempting a pending sign-off `delegate` to `review` from every bound again (work-mode.ts
 * tool_call hook, before claimSignoffReview in final-review.ts); or no longer counting sign-off review calls toward
 * MAX_SIGNOFF_REVIEWS. Forced by the 2026-12-01 release benchmark: Standard floor-area ran five review delegates in
 * one request although 1.4.0 allowed two rounds.
 *
 * A sign-off call that fails before a review child is launched (the tools-list refusal of the 2026-12-03 live smoke
 * run) gives its sign-off review back: refusedSignoff below. Breaks if tool_execution_end stops releasing such a
 * claim (work-mode.ts → review-budget.ts toolEnded → releaseSignoffClaim in final-review.ts).
 *
 * Since the decision of 2026-12-03 this budget is Ambitious's, and Standard's only where Daddy has no `review` child
 * to ask for sign-off; both run here and must behave alike. A Standard session that can be asked has no rounds below
 * large and one sign-off armed by its delivery: standard-signoff.it.ts. Breaks too if that rule leaks into either.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Type } from "typebox";
import type { GrantsSession } from "../../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../../extensions/session-auto-mode.ts";
import { noteReviewRequest } from "../../extensions/final-review.ts";
import { initializeWorkMode, registerWorkMode, setWorkMode } from "../../extensions/work-mode.ts";
import { createFixture } from "./fixture-harness.ts";
import { textStep, toolStep, type Step } from "./scripted-provider.ts";

const text = (value: unknown) => JSON.stringify(value);

const reviewer = {
  mayDelegate: true,
  maxDepth: 3,
  definitions: new Map([["review", { allowedTools: "read, grep, find, ls" }]]),
};
const cases = [
  { label: "Ambitious", ambitious: true, extra: reviewer },
  { label: "Standard without a review definition", ambitious: false, extra: { ...reviewer, definitions: new Map() } },
];
for (const mode of cases)
  test(`${mode.label}: review rounds and sign-off reviews are bounded across the settle continuation`, () =>
    bounded(mode));

async function bounded(mode: (typeof cases)[number]) {
  const owner = {
    episodeId: "review-budget",
    ownerBound: true,
    depth: 0,
    reloadLifecycle: { root: {} },
    ...mode.extra,
  } as unknown as GrantsSession;
  const ran: string[] = [];
  let starts = 0;
  let cwd = "";
  const review = { agent: "review", task: "Review the floor-area change against the request" };
  // What the model asks for, turn by turn. The settle hold arrives after turn 2.
  const script: Step[] = [
    toolStep("delegate", review, "round-1"),
    toolStep("delegate", review, "round-2"),
    textStep("Size: medium\nDone."),
    toolStep("delegate", review, "signoff-1"),
    toolStep("delegate", review, "signoff-2"),
    toolStep("delegate", review, "signoff-3"),
    toolStep("delegate_all", { children: [{ agent: "review-security", task: "audit" }] }, "round-3"),
  ];
  const f = await createFixture({
    prepare: async (root) => {
      cwd = root;
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
      git("init", "--quiet");
      writeFileSync(join(root, "area.ts"), "export const area = 0;\n");
      git("add", "area.ts");
      git("commit", "-qm", "base");
    },
    next: (_request, index) => {
      // The model edits before every review it asks for, as in the benchmark sessions.
      writeFileSync(join(cwd, "area.ts"), `export const area = ${index};\n`);
      return script[index] ?? textStep("Blocked review reported.");
    },
    extension: () => (pi) => {
      registerWorkMode(pi, owner);
      pi.on("session_start", async (event, ctx) => {
        await initializeSessionAutoMode(owner, {}, ctx.sessionManager.getSessionId());
        initializeWorkMode(pi, owner, ctx, event.reason, {});
        // "Broader approaches" alone changes no thinking level and exposes no tool this fixture lacks.
        if (mode.ambitious) setWorkMode(owner, { mode: "ambitious", emphases: ["range"] }, "session");
      });
      pi.on("before_agent_start", () => {
        starts++;
      });
      // Stubs for the governed tools: a review that marks the checkout as reviewed and returns no verdict Daddy can
      // bind (no captured child session), like a reviewer that did not read every delivered file.
      for (const name of ["delegate", "delegate_all"])
        pi.registerTool({
          name,
          label: name,
          description: "fixture review stub",
          parameters: Type.Object({}, { additionalProperties: true }),
          async execute(id, args: { agent?: string }, _signal, _update, ctx) {
            ran.push(id);
            noteReviewRequest(owner, args.agent ?? "review-security", ctx.cwd);
            return {
              content: [{ type: "text", text: "VERDICT: FAIL\n- [BLOCKER] area: negative widths" }],
              details: {},
            };
          },
        });
    },
  });
  try {
    await f.session.prompt("Build floor area for rooms with negative widths rejected");
    assert.equal(starts, 1, "the settle continuation is the same request: before_agent_start runs once");
    // The health line and its chat message follow the verdict once the request settled (decision 2026-12-05).
    const entries = f.manager
      .getEntries()
      .map((entry) => (entry as { customType?: string }).customType)
      .filter((type) => !type?.startsWith("pi-daddy-request-health"));
    assert.equal(entries.filter((type) => type === "pi-daddy-final-review").length, 1, "one settle hold");
    assert.deepEqual(ran, ["round-1", "round-2", "signoff-1", "signoff-2"], "two rounds and two sign-off reviews");
    const results = f.requests.at(-1)!.context.messages.filter((m) => (m as { role: string }).role === "toolResult");
    const reason = (id: string) => text(results.find((m) => (m as { toolCallId: string }).toolCallId === id));
    assert.match(reason("signoff-3"), /every final sign-off review this request allows has run/);
    assert.match(reason("round-3"), /already had 2 review rounds/);
    assert.equal(entries.at(-1), "pi-daddy-final-review-blocked", "the request settles BLOCKED, fail-closed");
    assert.equal(f.errors.length, 0, text(f.errors));
  } finally {
    await closeSessionAutoMode(owner);
    await f.close();
  }
}

test("Ambitious: a sign-off call refused before launch gives its sign-off review back across the continuation", () =>
  refusedSignoff());

async function refusedSignoff() {
  const owner = {
    episodeId: "review-budget-refused",
    ownerBound: true,
    depth: 0,
    reloadLifecycle: { root: {} },
    ...reviewer,
  } as unknown as GrantsSession;
  const ran: string[] = [];
  let cwd = "";
  const review = { agent: "review", task: "Review the floor-area change against the request" };
  const script: Step[] = [
    toolStep("delegate", review, "round-1"),
    textStep("Size: medium\nDone."),
    // The hold arrives here. The first sign-off call passes a tools list and is refused before launch.
    toolStep("delegate", { ...review, tools: ["read", "bash"] }, "signoff-refused"),
    toolStep("delegate", review, "signoff-1"),
    toolStep("delegate", review, "signoff-2"),
    toolStep("delegate", review, "signoff-3"),
  ];
  const f = await createFixture({
    prepare: async (root) => {
      cwd = root;
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
      git("init", "--quiet");
      writeFileSync(join(root, "area.ts"), "export const area = 0;\n");
      git("add", "area.ts");
      git("commit", "-qm", "base");
    },
    next: (_request, index) => {
      writeFileSync(join(cwd, "area.ts"), `export const area = ${index};\n`);
      return script[index] ?? textStep("Blocked review reported.");
    },
    extension: () => (pi) => {
      registerWorkMode(pi, owner);
      pi.on("session_start", async (event, ctx) => {
        await initializeSessionAutoMode(owner, {}, ctx.sessionManager.getSessionId());
        initializeWorkMode(pi, owner, ctx, event.reason, {});
        setWorkMode(owner, { mode: "ambitious", emphases: ["range"] }, "session");
      });
      pi.registerTool({
        name: "delegate",
        label: "delegate",
        description: "fixture review stub",
        parameters: Type.Object({}, { additionalProperties: true }),
        async execute(id, args: { agent?: string; tools?: unknown }, _signal, _update, ctx) {
          // As run-delegation refuses a definition named with a tools list: an error, and nothing launched.
          if (args.tools !== undefined)
            throw new Error('agent "review" was named with a tools list. Nothing was launched.');
          ran.push(id);
          noteReviewRequest(owner, args.agent ?? "review", ctx.cwd);
          return { content: [{ type: "text", text: "VERDICT: FAIL\n- [BLOCKER] area: negative widths" }], details: {} };
        },
      });
    },
  });
  try {
    await f.session.prompt("Build floor area for rooms with negative widths rejected");
    assert.deepEqual(ran, ["round-1", "signoff-1", "signoff-2"], "the refused call left both sign-off reviews");
    const results = f.requests.at(-1)!.context.messages.filter((m) => (m as { role: string }).role === "toolResult");
    const reason = (id: string) => text(results.find((m) => (m as { toolCallId: string }).toolCallId === id));
    assert.match(reason("signoff-refused"), /tools list/);
    assert.match(reason("signoff-3"), /every final sign-off review this request allows has run/);
    // The health line and its chat message follow the verdict once the request settled (decision 2026-12-05).
    const entries = f.manager
      .getEntries()
      .map((entry) => (entry as { customType?: string }).customType)
      .filter((type) => !type?.startsWith("pi-daddy-request-health"));
    assert.equal(entries.at(-1), "pi-daddy-final-review-blocked", "two failed sign-offs still settle BLOCKED");
  } finally {
    await closeSessionAutoMode(owner);
    await f.close();
  }
}
