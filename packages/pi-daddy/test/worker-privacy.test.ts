import { strict as assert } from "node:assert";
import { test } from "node:test";
import { registerWorkerContext } from "../extensions/worker-context.ts";
import { beginEfficiency, allowReviewFocus } from "../extensions/context-efficiency.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const isolated = (t: { after: (f: () => void) => void }) => {
  for (const k of ["PI_DADDY_CONTEXT", "PI_DADDY_WORKER_CONTEXT", "PI_DADDY_REVIEW_FOCUS"]) {
    const saved = process.env[k];
    t.after(() => {
      if (saved === undefined) delete process.env[k];
      else process.env[k] = saved;
    });
    delete process.env[k];
  }
};

test("worker reports default to observation, with no extra guidance, tool filtering or retention of text", (t) => {
  isolated(t);
  const on = new Map<string, Function>();
  const entries: unknown[] = [];
  registerWorkerContext({
    on(name: string, fn: Function) {
      on.set(name, fn);
    },
    appendEntry(type: string, data: unknown) {
      entries.push({ type, data });
    },
  } as unknown as ExtensionAPI);
  const event = { systemPromptOptions: { sections: { origin: "unchanged" } } };
  const long = "payload is unchanged ".repeat(68);
  const pair = (id: string) => [
    {
      role: "assistant",
      usage: { input: 1, cacheWrite: 1 },
      content: [
        {
          type: "toolCall",
          id,
          name: "read",
          arguments: { path: "private-example.txt" },
        },
      ],
    },
    {
      role: "toolResult",
      toolName: "read",
      toolCallId: id,
      isError: false,
      content: [{ type: "text", text: long }],
    },
  ];
  const messages = [{ role: "user", content: "inspect" }, ...pair("a"), ...pair("b")];
  const before = JSON.stringify(messages);
  on.get("before_agent_start")!(event);
  assert.deepEqual(event.systemPromptOptions.sections, { origin: "unchanged" });
  on.get("message_end")!({ message: messages[1] });
  for (const id of ["a", "b"]) on.get("tool_execution_start")!({ toolCallId: id, toolName: "read" });
  assert.equal(on.get("context_with_system")!({ messages }, { model: { contextWindow: 110 } }), undefined);
  assert.equal(JSON.stringify(messages), before);
  on.get("agent_settled")!({});
  assert.equal(entries.length, 1);
  assert.deepEqual((entries[0] as any).data.counters, {
    calls: 1,
    opening: 2,
    reads: 2,
    searches: 0,
    repeatReads: 1,
    omittedTokens: 0,
  });
  assert.doesNotMatch(JSON.stringify(entries), /private-example|unchanged|inspect/);
  assert.equal(beginEfficiency({})?.auto, true);
});

test("review guidance and duplicate reuse have independent, explicit opt-ins and the global opt-out always wins", (t) => {
  isolated(t);
  const focus = () => allowReviewFocus("review", false);
  assert.equal(focus(), false);
  for (const value of ["true", "auto", "on", "1 ", "0"]) {
    process.env.PI_DADDY_REVIEW_FOCUS = value;
    assert.equal(focus(), false);
  }
  process.env.PI_DADDY_REVIEW_FOCUS = "1";
  assert.equal(focus(), true);
  assert.equal(allowReviewFocus("build", false), false);
  assert.equal(allowReviewFocus("review", true), false);
  assert.equal(beginEfficiency({}, true)?.auto, false);
  process.env.PI_DADDY_WORKER_CONTEXT = "auto";
  assert.equal(beginEfficiency({}, true)?.auto, true);
  for (const value of ["off", "observe", "unrecognized"]) {
    process.env.PI_DADDY_CONTEXT = value;
    assert.equal(focus(), false);
    assert.ok(!beginEfficiency({}, true)?.auto);
  }
});
