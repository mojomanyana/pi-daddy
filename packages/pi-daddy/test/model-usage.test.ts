/**
 * Model calls pi-daddy makes itself record their usage in the session file and in the tool result (decision
 * 2026-12-01): `quick_review`, a tournament's candidates and judge, and the meter they share
 * (`extensions/model-usage.ts`). The cold review is in `work-mode.test.ts`, a child's reader in
 * `activity-session.test.ts`, and the whole path through a real Pi and the benchmark's reader in
 * `test-integration/pi-sdk/extension-usage.it.ts`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { MODEL_USAGE_ENTRY, usageMeter } from "../extensions/model-usage.ts";
import { candidateOutputReader } from "../extensions/tournament-candidate.ts";
import { registerTournamentTools } from "../extensions/tournament.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);
const posix = process.platform !== "win32";

const usage = (tokens: number, cost: number) => ({
  input: tokens,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: tokens,
  cost: { input: cost, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
});

function host(authority: object = {}) {
  const tools = new Map<string, any>();
  const entries: any[] = [];
  const pi = {
    registerTool: (tool: any) => tools.set(tool.name, tool),
    appendEntry: (customType: string, data: unknown) => {
      assert.equal(customType, MODEL_USAGE_ENTRY);
      entries.push(structuredClone(data));
    },
  };
  const session = {
    ownerBound: true,
    mayDelegate: true,
    ownGrant: ["tool:*"],
    autoMode: { read: async () => ({ enabled: true }) },
    ...authority,
  };
  registerTournamentTools(pi as never, session as never);
  return { tools, entries };
}

const registry = (answer: (calls: number) => Record<string, unknown>) => {
  let calls = 0;
  return {
    find: (provider: string, id: string) => ({ provider, id }),
    streamSimple: () => ({ result: async () => answer(++calls) }),
  };
};

test("quick_review records its call's usage and returns it as the tool result's usage", async () => {
  // Breaks if: quick_review in extensions/tournament.ts stops passing a metered registry to runInProcessReadOnly
  // (no entries), stops returning `usage` (Pi's footer, statistics and a child's ledger usage miss the review), or
  // stops writing its `tool` entry when it throws (a reader cannot tell a finished review from a stopped one).
  const { tools, entries } = host();
  const ctx = {
    cwd: await tempDir("quick-review-usage-"),
    model: { provider: "fixture", id: "active" },
    modelRegistry: registry(() => ({
      provider: "fixture",
      model: "active",
      usage: usage(42, 0.125),
      content: [{ type: "text", text: "VERDICT: PASS" }],
    })),
  };
  const result = await tools
    .get("quick_review")
    .execute("qr-1", { role: "review", question: "ok?" }, undefined, undefined, ctx);
  assert.equal(result.content[0].text, "VERDICT: PASS");
  assert.deepEqual(result.usage, usage(42, 0.125));
  const call = entries[0].call;
  assert.deepEqual(entries, [
    { v: 1, kind: "started", call, purpose: "quick-review", toolCallId: "qr-1" },
    {
      v: 1,
      kind: "call",
      call,
      purpose: "quick-review",
      model: "fixture/active",
      usage: usage(42, 0.125),
      toolCallId: "qr-1",
    },
    { v: 1, kind: "tool", toolName: "quick_review", calls: 1, toolCallId: "qr-1" },
  ]);

  entries.length = 0;
  const failing = {
    ...ctx,
    modelRegistry: {
      ...ctx.modelRegistry,
      streamSimple: () => ({ result: async () => Promise.reject(Error("down")) }),
    },
  };
  await assert.rejects(
    tools.get("quick_review").execute("qr-2", { role: "review", question: "ok?" }, undefined, undefined, failing),
    /down/,
  );
  assert.deepEqual(
    (entries as any[]).map((entry) => [entry.kind, entry.usageUnavailable, entry.calls]),
    [
      ["started", undefined, undefined],
      ["call", "call-failed", undefined],
      ["tool", undefined, 1],
    ],
  );
});

test("quick_review needs the same permission as delegate", async () => {
  // Breaks if: a session that may not delegate can still start a model call of its own through quick_review.
  for (const [authority, reason] of [
    [{ mayDelegate: false }, /does not hold tool:delegate/],
    [{ ownerBound: false }, /ownership is not bound/],
  ] as const) {
    const { tools, entries } = host(authority);
    const ctx = { cwd: "/", modelRegistry: registry(() => assert.fail("no model is called")) };
    await assert.rejects(
      tools.get("quick_review").execute("qr-0", { role: "review", question: "ok?" }, undefined, undefined, ctx),
      reason,
    );
    assert.deepEqual(entries, []);
  }
});

test("a refused tournament still closes with zero calls", async () => {
  // Breaks if: delegate_tournament's `tool` entry moves out of its `finally`; a reader would then count every
  // refused tournament as a tournament whose usage is unknown.
  const { tools, entries } = host();
  await assert.rejects(
    tools.get("delegate_tournament").execute("dt-0", { task: "x" }, undefined, undefined, { cwd: "/" }),
    /approaches is required/,
  );
  assert.deepEqual(entries, [{ v: 1, kind: "tool", toolName: "delegate_tournament", calls: 0, toolCallId: "dt-0" }]);
});

// Stands in for `pi --mode json`: writes its approach, then prints one assistant message_end with fixed usage.
const JSON_PI = `#!/usr/bin/env node
const { writeFileSync } = require("node:fs");
const approach = /Design emphasis for this candidate: (.*)/.exec(process.argv.at(-1))[1];
writeFileSync("answer.txt", approach + "\\n");
const tokens = approach === "first" ? 100 : 200;
console.log(JSON.stringify({ type: "message_update", message: { role: "assistant", content: [] } }));
console.log(JSON.stringify({ type: "message_end", message: {
  role: "assistant", provider: "fixture", model: "worker", stopReason: "stop",
  content: [{ type: "text", text: "built " + approach }],
  usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens,
    cost: { input: tokens / 100, output: 0, cacheRead: 0, cacheWrite: 0, total: tokens / 100 } } } }));
`;

test("a tournament records each candidate process and its judge, and returns their sum", { skip: !posix }, async () => {
  // Breaks if: extensions/tournament-candidate.ts stops running candidates in JSON mode or stops reading their
  // message_end usage (the 300 candidate tokens go missing), the judge's registry is not metered (its 7 tokens go
  // missing), or the tool result's usage stops being the sum Pi adds to the session's totals.
  const repo = await tempDir("tournament-usage-");
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q");
  await writeFile(join(repo, "answer.txt"), "none\n");
  git("add", "-A");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init");
  const bin = await tempDir("tournament-usage-bin-");
  await writeFile(join(bin, "pi"), JSON_PI);
  await chmod(join(bin, "pi"), 0o755);
  const saved = { PATH: process.env.PATH, PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR };
  process.env.PATH = `${bin}${delimiter}${saved.PATH ?? ""}`;
  process.env.PI_CODING_AGENT_DIR = await tempDir("tournament-usage-agent-");
  try {
    const { tools, entries } = host();
    const ctx = {
      cwd: repo,
      model: { provider: "fixture", id: "active" },
      modelRegistry: registry(() => ({
        provider: "fixture",
        model: "judge",
        usage: usage(7, 0.5),
        content: [{ type: "text", text: '{"winner": 2, "inconclusive": false, "rationale": "fixture"}' }],
      })),
    };
    const result = await tools
      .get("delegate_tournament")
      .execute(
        "dt-1",
        { task: "Write the answer", approaches: ["first", "second"], verifyCommand: "true", applyWinner: false },
        undefined,
        undefined,
        ctx,
      );
    assert.equal(result.details.winner, 2, JSON.stringify(result.details));
    assert.deepEqual(result.usage, usage(307, 3.5));
    const ended = entries.filter((entry) => entry.kind === "call");
    assert.deepEqual(
      ended.map((entry) => [entry.purpose, entry.model, entry.usage?.input, entry.usageUnavailable]).sort(),
      [
        ["tournament-candidate", "fixture/worker", 100, undefined],
        ["tournament-candidate", "fixture/worker", 200, undefined],
        ["tournament-judge", "fixture/judge", 7, undefined],
      ],
    );
    assert.equal(entries.filter((entry) => entry.kind === "started").length, 3);
    assert.deepEqual(entries.at(-1), {
      v: 1,
      kind: "tool",
      toolName: "delegate_tournament",
      calls: 3,
      toolCallId: "dt-1",
    });
    assert.ok(entries.every((entry) => entry.toolCallId === "dt-1"));
  } finally {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
});

test("a candidate's output: plain text stays the summary with usage not reported; a stopped one is a lower bound", () => {
  // Breaks if: candidateOutputReader loses the plain-text fallback (older `pi` and test stand-ins lose their
  // summary), counts an answer without usage as known, or calls a stopped candidate's partial usage complete.
  const plain = candidateOutputReader();
  plain.line("built it");
  assert.equal(plain.summary(), "built it");
  assert.deepEqual(plain.outcome(false), { unavailable: "not-reported" });
  const json = candidateOutputReader();
  const end = (message: object) => JSON.stringify({ type: "message_end", message });
  json.line(
    end({ role: "assistant", provider: "p", model: "m", content: [{ type: "text", text: "a" }], usage: usage(5, 1) }),
  );
  json.line(end({ role: "toolResult", content: [{ type: "text", text: "tool output" }] }));
  json.line(
    end({
      role: "assistant",
      provider: "p",
      model: "m",
      content: [{ type: "text", text: "final" }],
      usage: usage(6, 2),
    }),
  );
  assert.equal(json.summary(), "final");
  assert.deepEqual(json.outcome(false), { model: "p/m", usage: usage(11, 3) });
  assert.deepEqual(json.outcome(true), { model: "p/m", usage: usage(11, 3), unavailable: "stopped" });
  json.line(end({ role: "assistant", content: [{ type: "text", text: "no usage" }] }));
  assert.equal(json.outcome(false).unavailable, "not-reported");
});

test("the meter keeps a provider's billed-total flag only when every part has it, and passes other methods through", async () => {
  // Breaks if: the registry proxy in extensions/model-usage.ts stops binding pass-through methods to the real
  // registry (a registry with private state throws), or a sum claims to be provider-billed when one part is not.
  class Registry {
    #secret = "kept";
    find() {
      return this.#secret;
    }
    async classify(model: { provider: string; id: string }) {
      return {
        provider: model.provider,
        model: model.id,
        usage: { ...usage(3, 1), cost: { ...usage(3, 1).cost, totalFromProvider: true } },
      };
    }
  }
  const entries: any[] = [];
  const meter = usageMeter({ appendEntry: (_type: string, data: unknown) => entries.push(data) }, "tc");
  const metered = meter.registry(new Registry(), "classifier-test");
  assert.equal(metered.find(), "kept");
  await metered.classify({ provider: "or", id: "c" });
  assert.equal(meter.usage?.cost.totalFromProvider, true);
  assert.equal(entries[1].model, "or/c");
  const end = meter.start("classifier-test");
  end({ usage: usage(1, 1) });
  end({ usage: usage(1000, 1000) });
  assert.equal(meter.usage?.cost.totalFromProvider, undefined);
  assert.equal(meter.usage?.input, 4, "an end is recorded once");
  assert.equal(meter.calls, 2);
});
