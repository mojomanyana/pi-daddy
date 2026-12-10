/**
 * Standard gives a delivered change one independent check, through Pi's real request path: the `input` and
 * `before_agent_start` hooks, the `tool_call` hook, and the settle continuation (agent_before_settle → continue).
 * Scripted local provider and stub delegation tools; no hosted model, no child process. AGENTS.md decision of
 * 2026-12-03.
 *
 * Production changes that break it: applying Ambitious's round table to Standard again (extensions/review-budget.ts:
 * a model-initiated review at medium would run); no longer arming final sign-off by the delivered change
 * (armByDelivery in extensions/final-review.ts: a two-file change would settle with no independent check at all);
 * arming below two files and 60 changed lines, or by a review that ran during the work; reading Pi's expanded
 * skill or template text, instead of what the user typed, as the user asking for a review (extensions/work-mode.ts).
 * Forced by the 2026-12 benchmark runs: Standard's build, review, fix, sign-off review, fix, fix check took 17 to 18
 * model calls where plain Pi took about 7, and the two reviews contradicted each other.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { Type } from "typebox";
import type { GrantsSession } from "../../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../../extensions/session-auto-mode.ts";
import {
  finalReviewAssignment,
  finalReviewTask,
  noteReviewRequest,
  startIndependentReview,
} from "../../extensions/final-review.ts";
import { initializeWorkMode, registerWorkMode } from "../../extensions/work-mode.ts";
import { nativeOutcome } from "../../test/final-review-harness.ts";
import { cleanupTempDirs } from "../../test/tmp.ts";
import { createFixture } from "./fixture-harness.ts";
import { textStep, toolStep, type Step } from "./scripted-provider.ts";

after(cleanupTempDirs);

const text = (value: unknown) => JSON.stringify(value);
const review = { agent: "review", task: "Review the floor-area change against the request" };
const sized = (size: string, name: string, args: unknown, id: string): Step => ({
  content: [
    { type: "text", text: `Size: ${size}` },
    { type: "toolCall", id, name, arguments: args as never },
  ],
  stopReason: "toolUse",
});
const SKILL =
  "---\nname: floor\ndescription: Floor-area workflow.\n---\n" +
  "Build it, then get an independent review of the change and fix what the reviewer finds.\n";

/** A Standard session of the owning parent in a Git checkout, able to be asked for a sign-off review. */
async function standard(script: (index: number, write: (file: string, body: string) => void) => Step) {
  const owner = {
    episodeId: "standard-signoff",
    ownerBound: true,
    depth: 0,
    mayDelegate: true,
    maxDepth: 3,
    definitions: new Map([["review", { allowedTools: "read, grep, find, ls" }]]),
    reloadLifecycle: { root: {} },
  } as unknown as GrantsSession;
  const ran: string[] = [];
  const assigned: string[] = [];
  const verdicts: string[] = [];
  let cwd = "";
  let starts = 0;
  const f = await createFixture({
    prepare: async (root) => {
      cwd = root;
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
      git("init", "--quiet");
      writeFileSync(join(root, "area.ts"), "export const area = (w: number, d: number) => w * d;\n");
      writeFileSync(join(root, "rooms.ts"), "export const rooms: string[] = [];\n");
      mkdirSync(join(root, "agent", "skills", "floor"), { recursive: true });
      writeFileSync(join(root, "agent", "skills", "floor", "SKILL.md"), SKILL);
      git("add", "-A");
      git("commit", "-qm", "base");
    },
    next: (_request, index) => script(index, (file, body) => writeFileSync(join(cwd, file), body)),
    extension: () => (pi) => {
      registerWorkMode(pi, owner);
      pi.on("session_start", async (event, ctx) => {
        await initializeSessionAutoMode(owner, {}, ctx.sessionManager.getSessionId());
        initializeWorkMode(pi, owner, ctx, event.reason, {});
      });
      pi.on("before_agent_start", () => {
        starts++;
      });
      // Stand-ins for the governed tools, doing what delegation.ts and run-delegation.ts do around a review child:
      // note the review, attach a pending sign-off assignment, and bind the child's verdict to the checkout. The
      // child itself is a captured native session that read every assigned file in full.
      for (const name of ["delegate", "delegate_all", "quick_review"])
        pi.registerTool({
          name,
          label: name,
          description: "fixture review stub",
          parameters: Type.Object({}, { additionalProperties: true }),
          async execute(id, args: { agent?: string; children?: { agent: string }[] }, _signal, _update, ctx) {
            ran.push(id);
            const agent = args.agent ?? args.children?.[0]?.agent ?? "review";
            noteReviewRequest(owner, agent, ctx.cwd);
            const assignment = name === "delegate" ? finalReviewAssignment(owner, agent, ctx.cwd) : undefined;
            const attempt = startIndependentReview(owner, agent, ctx.cwd, ["tool:read"], id, assignment);
            const verdict = verdicts.shift() ?? "VERDICT: PASS";
            if (assignment) {
              assigned.push(finalReviewTask(assignment));
              const files = JSON.parse(assignment.files!.material).readInFull as string[];
              attempt!.finish(await nativeOutcome(ctx.cwd, files, verdict));
            }
            return { content: [{ type: "text", text: verdict }], details: {} };
          },
        });
    },
  });
  // The health line and its chat message follow the verdict once the request settled (decision 2026-12-05).
  const custom = () =>
    f.manager
      .getEntries()
      .map((entry) => (entry as { customType?: string }).customType)
      .filter((type) => !type?.startsWith("pi-daddy-request-health"));
  return {
    f,
    ran,
    assigned,
    verdicts,
    starts: () => starts,
    count: (type: string) => custom().filter((item) => item === type).length,
    last: () => custom().at(-1),
    hold: () =>
      text(f.manager.getEntries().find((e) => (e as { customType?: string }).customType === "pi-daddy-final-review")),
    refusal: (id: string) =>
      text(
        f.requests.at(-1)!.context.messages.find((m) => (m as { role: string; toolCallId?: string }).toolCallId === id),
      ),
    async close() {
      await closeSessionAutoMode(owner);
      await f.close();
    },
  };
}
const AREA = "export const area = (w: number, d: number) => Math.max(0, w) * Math.max(0, d);\n";
const ROOMS = 'export const rooms: string[] = ["hall"];\n';

// Breaks if settleReviewedRequest stops calling armByDelivery (extensions/final-review.ts): with Standard's review
// rounds gone, this two-file change would settle with no independent check at all.
test("Standard, medium, two files, no model-initiated review: one hold, one sign-off review, PASS, settled", async () => {
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      write("rooms.ts", ROOMS);
      return textStep("Size: medium\nBuilt floor area across two files; tests pass.");
    }
    if (index === 1) return toolStep("delegate", review, "signoff-1");
    return textStep("The sign-off review passed. Done.");
  });
  try {
    await s.f.session.prompt("Build floor area for rooms with negative widths clamped to zero");
    assert.equal(s.starts(), 1, "one request: the hold continues it");
    assert.equal(s.count("pi-daddy-final-review"), 1, "exactly one hold");
    assert.match(
      s.hold(),
      /this request changed 2 files \(4 lines added or removed\) and no independent review has seen the change/,
    );
    assert.deepEqual(s.ran, ["signoff-1"], "exactly one review, the sign-off");
    assert.equal(s.assigned.length, 1);
    assert.match(s.assigned[0], /DADDY FINAL SIGN-OFF ASSIGNMENT[\s\S]*"readInFull":\["area\.ts","rooms\.ts"\]/);
    assert.equal(s.count("pi-daddy-final-review-passed"), 1);
    assert.equal(s.last(), "pi-daddy-final-review-passed", "the request settles accepted");
    assert.equal(s.count("pi-daddy-final-review-blocked"), 0);
    assert.equal(s.f.requests.length, 3, "three model calls: build, sign-off delegate, final reply");
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if the tool_call hook applies Ambitious's round table to Standard again (extensions/review-budget.ts), or
// if standardReviewRoundRefusal (src/kernel/work-mode.ts) stops saying that Daddy asks for the sign-off review.
test("Standard, medium: a review the model starts itself is refused and told what happens instead", async () => {
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      write("rooms.ts", ROOMS);
      return sized("medium", "delegate", review, "own-review");
    }
    if (index === 1) return toolStep("quick_review", { role: "review", question: "Is the clamp right?" }, "own-quick");
    if (index === 2) return textStep("Built; tests pass.");
    if (index === 3) return toolStep("delegate", review, "signoff-1");
    return textStep("The sign-off review passed. Done.");
  });
  try {
    await s.f.session.prompt("Build floor area for rooms with negative widths clamped to zero");
    assert.deepEqual(s.ran, ["signoff-1"], "neither of the model's own reviews ran; the sign-off did");
    for (const id of ["own-review", "own-quick"]) {
      assert.match(s.refusal(id), /did not run: in Standard a delivered change gets one independent check/, id);
      assert.match(s.refusal(id), /Daddy asks for one final sign-off review when the change is large enough/, id);
      assert.match(s.refusal(id), /do not start your own/, id);
    }
    assert.equal(s.count("pi-daddy-final-review"), 1, "one hold");
    assert.equal(s.last(), "pi-daddy-final-review-passed");
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if feature `nosignoff` (extensions/features.ts) stops reaching armByDelivery through Pi's real settle path,
// or if the refusal of a review the model starts itself still promises a sign-off. It is the switch the benchmark's
// `standard-guards` arm sets, to measure what pi-daddy does without a reviewer (2026-12-08).
test("Standard with nosignoff named: a two-file change settles with no hold, and the model's own review is refused truthfully", async (t) => {
  const before = process.env.PI_DADDY_FEATURES;
  process.env.PI_DADDY_FEATURES = "editcheck,brief,answer,nosignoff";
  t.after(() => {
    if (before === undefined) delete process.env.PI_DADDY_FEATURES;
    else process.env.PI_DADDY_FEATURES = before;
  });
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      write("rooms.ts", ROOMS);
      return sized("medium", "delegate", review, "own-review");
    }
    return textStep("Built floor area across two files; tests pass.");
  });
  try {
    await s.f.session.prompt("Build floor area for rooms with negative widths clamped to zero");
    assert.deepEqual(s.ran, [], "no review ran: neither the model's own nor a sign-off");
    assert.match(s.refusal("own-review"), /did not run: the sign-off review is switched off in this session/);
    assert.doesNotMatch(s.refusal("own-review"), /Daddy asks for one final sign-off review/);
    for (const type of ["pi-daddy-final-review", "pi-daddy-final-review-passed", "pi-daddy-final-review-blocked"])
      assert.equal(s.count(type), 0, type);
    assert.equal(s.f.requests.length, 2, "two model calls: the refused review, then the final reply");
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if, with feature `probes` named, the user's request stops reaching the sign-off review through Pi's real
// request path (work-mode.ts passes the typed prompt to beginReviewedRequest; final-review.ts gives it to the review
// as ORIGINAL REQUEST), or if it reaches the review without the switch. Decision 2026-12-10, second.
test("Standard with probes named: the sign-off review is given the user's request word for word", async (t) => {
  const before = process.env.PI_DADDY_FEATURES;
  t.after(() => {
    if (before === undefined) delete process.env.PI_DADDY_FEATURES;
    else process.env.PI_DADDY_FEATURES = before;
  });
  const prompt = "Build floor area for rooms with negative widths clamped to zero";
  for (const features of ["fixfirst,editcheck,brief,answer", "fixfirst,editcheck,brief,answer,probes"]) {
    process.env.PI_DADDY_FEATURES = features;
    const s = await standard((index, write) => {
      if (index === 0) {
        write("area.ts", AREA);
        write("rooms.ts", ROOMS);
        return textStep("Size: medium\nBuilt floor area across two files; tests pass.");
      }
      if (index === 1) return toolStep("delegate", review, "signoff-1");
      return textStep("The sign-off review passed. Done.");
    });
    try {
      await s.f.session.prompt(prompt);
      assert.deepEqual(s.ran, ["signoff-1"], features);
      const on = features.endsWith("probes");
      assert.equal(s.assigned[0].includes(`=== ORIGINAL REQUEST (the user's words`), on, features);
      assert.equal(s.assigned[0].includes(prompt), on, features);
      assert.equal(s.last(), "pi-daddy-final-review-passed", features);
      assert.equal(s.f.errors.length, 0, text(s.f.errors));
    } finally {
      await s.close();
    }
  }
});

// Breaks if the arming threshold drops below two files and 60 changed lines (the two constants in
// src/kernel/work-mode.ts that armByDelivery compares with).
test("Standard: a one-file small change settles with no hold and no review", async () => {
  const s = await standard((_index, write) => {
    write("area.ts", AREA);
    return textStep("Size: small\nClamped negative sizes; the covering test passes.");
  });
  try {
    await s.f.session.prompt("Clamp negative widths in area()");
    assert.equal(s.f.requests.length, 1, "one model call: nothing continued the request");
    assert.deepEqual(s.ran, []);
    for (const type of ["pi-daddy-final-review", "pi-daddy-final-review-passed", "pi-daddy-final-review-blocked"])
      assert.equal(s.count(type), 0, type);
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if standardReviewRoundLimit stops allowing one round when asksForReview matches the user's request, allows
// a second, or if noteReviewRequest or startIndependentReview arms sign-off in Standard again.
test("Standard: a prompt that asks for a review gets one round, which does not arm sign-off for a small change", async () => {
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      return sized("medium", "delegate", review, "asked-review");
    }
    if (index === 1)
      return toolStep("delegate_all", { children: [{ agent: "review-security", task: "audit" }] }, "second-review");
    return textStep("Reviewed as asked. Done.");
  });
  try {
    await s.f.session.prompt("Clamp negative widths in area() and have the change reviewed");
    assert.deepEqual(s.ran, ["asked-review"], "the round the user asked for ran; a second did not");
    assert.match(s.refusal("second-review"), /already had 1 review round, all Standard allows/);
    assert.equal(s.count("pi-daddy-final-review"), 0, "one file, two changed lines: no sign-off hold after the review");
    assert.equal(s.f.requests.length, 3);
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if before_agent_start (extensions/work-mode.ts) hands the budget Pi's expanded prompt instead of the text
// the `input` hook saw: every `/skill:name` or workflow-template request would then count as asking for a review.
test("Standard: the words of an expanded skill are not the user asking for a review", async () => {
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      return sized("medium", "delegate", review, "own-review");
    }
    return textStep("Done.");
  });
  try {
    await s.f.session.prompt("/skill:floor Clamp negative widths in area()");
    const sent = text(s.f.requests[0].context.messages);
    assert.match(
      sent,
      /skill name=.{1,8}floor[\s\S]*get an independent review/,
      "Pi expanded the skill into the request",
    );
    assert.deepEqual(s.ran, [], "the review was not run");
    assert.match(s.refusal("own-review"), /Daddy asks for one final sign-off review when the change is large enough/);
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if arming starts to depend on the stated size, or if a delivery-armed hold stops using the existing fix
// check (finalReviewAssignment) after a complete sign-off review reported blockers.
test("Standard: a stated small size does not skip sign-off, and a FAIL then fix gets a fix check of the changed file", async () => {
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      write("rooms.ts", ROOMS);
      return textStep("Size: small\nDone.");
    }
    if (index === 1) return toolStep("delegate", review, "signoff-1");
    if (index === 2) {
      write("area.ts", AREA + "export const empty = 0;\n");
      return textStep("Fixed the blocker; tests pass.");
    }
    if (index === 3) return toolStep("delegate", review, "signoff-2");
    return textStep("The fix check passed. Done.");
  });
  s.verdicts.push("VERDICT: FAIL\n- [BLOCKER] area.ts: no export for the empty room", "VERDICT: PASS");
  try {
    await s.f.session.prompt("Build floor area for rooms with negative widths clamped to zero");
    assert.equal(s.starts(), 1);
    assert.equal(s.count("pi-daddy-final-review"), 2, "the hold, and one more after the fix");
    assert.deepEqual(s.ran, ["signoff-1", "signoff-2"]);
    assert.match(s.assigned[0], /DADDY FINAL SIGN-OFF ASSIGNMENT[\s\S]*"readInFull":\["area\.ts","rooms\.ts"\]/);
    assert.match(s.assigned[1], /DADDY FINAL SIGN-OFF FIX CHECK[\s\S]*empty room[\s\S]*"readInFull":\["area\.ts"\]/);
    assert.equal(s.last(), "pi-daddy-final-review-passed");
    assert.equal(s.count("pi-daddy-final-review-blocked"), 0);
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});
