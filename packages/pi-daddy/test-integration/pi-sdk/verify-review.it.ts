/**
 * The verify review through Pi's real request path: the `input` and `before_agent_start` hooks, the `tool_call` hook,
 * and the settle continuation (agent_before_settle → continue). Scripted local provider and stub delegation tools;
 * no hosted model, no child process. AGENTS.md decision of 2026-12-11 (2.0.0).
 *
 * Production changes that break it: Standard as it ships holding a delivered change again; the feature `verify` no
 * longer reaching armByDelivery (extensions/final-review.ts), so a two-file change with it on settles with no review;
 * arming below two files and 60 changed lines with the switch, or ignoring a request that asks for a review; the
 * verify review losing the user's request word for word; a review the model starts itself running below large work;
 * reading Pi's expanded skill or template text, instead of what the user typed, as the user asking for a review
 * (extensions/work-mode.ts). Forced by the 2026-12 benchmark runs: Standard's sign-off by default cost about three
 * times plain Pi and fixed none of the wrong deliveries it reviewed on gpt-6-luna.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { createWriteToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { GrantsSession } from "../../extensions/session.ts";
import { closeSessionAutoMode, initializeSessionAutoMode } from "../../extensions/session-auto-mode.ts";
import {
  currentSignoff,
  finalReviewAssignment,
  finalReviewTask,
  noteReviewRequest,
  readRequestStart,
  startIndependentReview,
} from "../../extensions/final-review.ts";
import { initializeWorkMode, registerWorkMode } from "../../extensions/work-mode.ts";
import { nativeOutcome } from "../../test/final-review-harness.ts";
import { cleanupTempDirs, tempDir } from "../../test/tmp.ts";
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

const SHIPPED = "editcheck,brief,answer";
const VERIFY = `${SHIPPED},verify`;

/**
 * A Standard session of the owning parent in a Git checkout, able to be asked for a verify review, with `features`
 * as PI_DADDY_FEATURES (Standard as it ships when not given). `write` changes a file behind Pi's back, so the start of
 * the request is read for it here. With `piWrite` the script calls Pi's own write tool, and Daddy's hook reads it.
 */
async function standard(
  script: (index: number, write: (file: string, body: string) => void) => Step,
  features = SHIPPED,
  piWrite = false,
) {
  const before = process.env.PI_DADDY_FEATURES;
  process.env.PI_DADDY_FEATURES = features;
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
        if (!piWrite) return readRequestStart(owner) as Promise<never>;
      });
      if (piWrite) pi.registerTool(createWriteToolDefinition(cwd));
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
            const assignment = name === "delegate" ? finalReviewAssignment(owner, agent, ctx.cwd, id) : undefined;
            const attempt = startIndependentReview(owner, agent, ctx.cwd, ["tool:read"], id, assignment);
            const verdict = verdicts.shift() ?? "VERDICT: PASS";
            if (assignment) {
              assert.ok(
                currentSignoff(owner, assignment, ["tool:read"]),
                "Pi must bind a fresh parent claim to the review call",
              );
              attempt!.launched();
              assert.ok(!currentSignoff(owner, assignment, ["tool:read"]));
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
      if (before === undefined) delete process.env.PI_DADDY_FEATURES;
      else process.env.PI_DADDY_FEATURES = before;
    },
  };
}
const AREA = "export const area = (w: number, d: number) => Math.max(0, w) * Math.max(0, d);\n";
const ROOMS = 'export const rooms: string[] = ["hall"];\n';

const PROMPT = "Build floor area for rooms with negative widths clamped to zero";
const NO_REVIEW_ENTRIES = ["pi-daddy-final-review", "pi-daddy-final-review-passed", "pi-daddy-final-review-blocked"];

// Breaks if Standard as it ships holds a delivered change again (decision 2026-12-11).
test("Standard as it ships, medium, two files: settles with no hold and no review", async () => {
  const s = await standard((index, write) => {
    write("area.ts", AREA);
    write("rooms.ts", ROOMS);
    return textStep("Size: medium\nBuilt floor area across two files; tests pass.");
  });
  try {
    await s.f.session.prompt(PROMPT);
    assert.equal(s.f.requests.length, 1, "one model call: nothing continued the request");
    assert.deepEqual(s.ran, []);
    for (const type of NO_REVIEW_ENTRIES) assert.equal(s.count(type), 0, type);
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if settleReviewedRequest stops calling armByDelivery with the feature `verify` on (extensions/final-review.ts),
// or if the verify review stops being given the user's request word for word (work-mode.ts passes the typed prompt to
// beginReviewedRequest; final-review.ts gives it to the review as ORIGINAL REQUEST).
test("Standard with verify on, medium, two files: one hold, one verify review given the request, PASS, settled", async () => {
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      write("rooms.ts", ROOMS);
      return textStep("Size: medium\nBuilt floor area across two files; tests pass.");
    }
    if (index === 1) return toolStep("delegate", review, "signoff-1");
    return textStep("The verify review passed. Done.");
  }, VERIFY);
  try {
    await s.f.session.prompt(PROMPT);
    assert.equal(s.starts(), 1, "one request: the hold continues it");
    assert.equal(s.count("pi-daddy-final-review"), 1, "exactly one hold");
    assert.match(
      s.hold(),
      /this request changed 2 files \(4 lines added or removed\) and no independent review has seen the change/,
    );
    assert.deepEqual(s.ran, ["signoff-1"], "exactly one review, the verify review");
    assert.equal(s.assigned.length, 1);
    assert.match(s.assigned[0], /DADDY FINAL SIGN-OFF ASSIGNMENT[\s\S]*"readInFull":\["area\.ts","rooms\.ts"\]/);
    assert.ok(s.assigned[0].includes("=== ORIGINAL REQUEST (the user's words"), "the request is given");
    assert.ok(s.assigned[0].includes(PROMPT), "word for word");
    assert.equal(s.count("pi-daddy-final-review-passed"), 1);
    assert.equal(s.last(), "pi-daddy-final-review-passed", "the request settles accepted");
    assert.equal(s.count("pi-daddy-final-review-blocked"), 0);
    assert.equal(s.f.requests.length, 3, "three model calls: build, review delegate, final reply");
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if a request that only answers runs Git commands (each message did, 2026-12-29), or if Pi runs the calls of
// one message before the start of their request was read (the first `tool_call` hook in extensions/work-mode.ts).
test("a question runs no Git command; two writes of one message are measured against the copy they found", async (t) => {
  const written = (path: string, content: string) => toolStep("write", { path, content }, path).content![0];
  const s = await standard(
    (index) => {
      if (index === 0) return textStep("You are welcome.");
      if (index === 1)
        return { content: [written("area.ts", AREA), written("rooms.ts", ROOMS)], stopReason: "toolUse" };
      if (index === 2) return textStep("Built floor area across two files.");
      if (index === 3) return toolStep("delegate", review, "signoff-1");
      return textStep("The verify review passed. Done.");
    },
    VERIFY,
    true,
  );
  const trace = await tempDir("verify-review-trace-");
  process.env.GIT_TRACE2_EVENT = trace;
  t.after(() => delete process.env.GIT_TRACE2_EVENT);
  try {
    await s.f.session.prompt("Thanks!");
    assert.deepEqual(readdirSync(trace), [], "one file for each Git command");
    await s.f.session.prompt(PROMPT);
    assert.notDeepEqual(readdirSync(trace), []);
    assert.match(s.hold(), /this request changed 2 files \(4 lines added or removed\)/);
    assert.equal(s.last(), "pi-daddy-final-review-passed");
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if a review the model starts itself runs below large work again (the round table in src/kernel/work-mode.ts),
// or if reviewRoundRefusal stops saying that Daddy asks for the verify review when it will.
test("Standard with verify on, medium: a review the model starts itself is refused and told what happens instead", async () => {
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      write("rooms.ts", ROOMS);
      return sized("medium", "delegate", review, "own-review");
    }
    if (index === 1) return toolStep("quick_review", { role: "review", question: "Is the clamp right?" }, "own-quick");
    if (index === 2) return textStep("Built; tests pass.");
    if (index === 3) return toolStep("delegate", review, "signoff-1");
    return textStep("The verify review passed. Done.");
  }, VERIFY);
  try {
    await s.f.session.prompt(PROMPT);
    assert.deepEqual(s.ran, ["signoff-1"], "neither of the model's own reviews ran; the verify review did");
    for (const id of ["own-review", "own-quick"]) {
      assert.match(s.refusal(id), /did not run: a review during the work is for large work/, id);
      assert.match(s.refusal(id), /Daddy asks for one final verify review of the delivered change/, id);
      assert.match(s.refusal(id), /do not start your own/, id);
    }
    assert.equal(s.count("pi-daddy-final-review"), 1, "one hold");
    assert.equal(s.last(), "pi-daddy-final-review-passed");
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if, in Standard as it ships, the refusal of a review the model starts itself promises a verify review that
// will not come, or if the change is held after it.
test("Standard as it ships, medium: the model's own review is refused truthfully, and nothing is held", async () => {
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      write("rooms.ts", ROOMS);
      return sized("medium", "delegate", review, "own-review");
    }
    return textStep("Built floor area across two files; tests pass.");
  });
  try {
    await s.f.session.prompt(PROMPT);
    assert.deepEqual(s.ran, [], "no review ran: neither the model's own nor a verify review");
    assert.match(s.refusal("own-review"), /did not run: a review during the work is for large work/);
    assert.doesNotMatch(s.refusal("own-review"), /Daddy asks for one final verify review/);
    for (const type of NO_REVIEW_ENTRIES) assert.equal(s.count(type), 0, type);
    assert.equal(s.f.requests.length, 2, "two model calls: the refused review, then the final reply");
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if the arming threshold with the switch drops below two files and 60 changed lines (the two constants in
// src/kernel/work-mode.ts that armByDelivery compares with).
test("Standard with verify on: a one-file small change settles with no hold and no review", async () => {
  const s = await standard((_index, write) => {
    write("area.ts", AREA);
    return textStep("Size: small\nClamped negative sizes; the covering test passes.");
  }, VERIFY);
  try {
    await s.f.session.prompt("Clamp negative widths in area()");
    assert.equal(s.f.requests.length, 1, "one model call: nothing continued the request");
    assert.deepEqual(s.ran, []);
    for (const type of NO_REVIEW_ENTRIES) assert.equal(s.count(type), 0, type);
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if reviewRoundLimit stops allowing one round when asksForReview matches the user's request or allows a
// second, or if a request that asks for a review stops getting the verify review of its change, however small.
test("Standard as it ships: a prompt that asks for a review gets one round and the verify review of its change", async () => {
  const s = await standard((index, write) => {
    if (index === 0) {
      write("area.ts", AREA);
      return sized("medium", "delegate", review, "asked-review");
    }
    if (index === 1)
      return toolStep("delegate_all", { children: [{ agent: "review-security", task: "audit" }] }, "second-review");
    if (index === 2) return textStep("Reviewed as asked. Done.");
    if (index === 3) return toolStep("delegate", review, "signoff-1");
    return textStep("The verify review passed. Done.");
  });
  try {
    await s.f.session.prompt("Clamp negative widths in area() and have the change reviewed");
    assert.match(s.refusal("second-review"), /already had 1 review round, all it allows/);
    assert.equal(s.count("pi-daddy-final-review"), 1, "one file, two changed lines, and the request asked: held");
    assert.match(s.hold(), /the request asks for a review, this request changed 1 file/);
    assert.deepEqual(s.ran, ["asked-review", "signoff-1"], "the round the user asked for, then the verify review");
    assert.equal(s.last(), "pi-daddy-final-review-passed");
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
    assert.match(s.refusal("own-review"), /did not run: a review during the work is for large work/);
    for (const type of NO_REVIEW_ENTRIES) assert.equal(s.count(type), 0, type);
    assert.equal(s.f.errors.length, 0, text(s.f.errors));
  } finally {
    await s.close();
  }
});

// Breaks if arming starts to depend on the stated size, or if a delivery-armed hold stops using the existing fix
// check (finalReviewAssignment) after a complete verify review reported blockers.
test("Standard with verify on: a stated small size does not skip the review, and a FAIL then fix gets a fix check", async () => {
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
  }, VERIFY);
  s.verdicts.push("VERDICT: FAIL\n- [BLOCKER] area.ts: no export for the empty room", "VERDICT: PASS");
  try {
    await s.f.session.prompt(PROMPT);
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
