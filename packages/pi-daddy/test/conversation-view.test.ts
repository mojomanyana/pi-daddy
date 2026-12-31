/** What the user sees of Daddy's results and notices: Pi's own components draw what Daddy really registers. */
import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import { stripVTControlCharacters } from "node:util";
import {
  CustomMessageComponent,
  initTheme,
  ToolExecutionComponent,
  type MessageRenderer,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { executionEvidenceContent } from "../extensions/execution-evidence.ts";
import { harness, restoreEnv } from "./delegation-harness.ts";
import { cleanupTempDirs } from "./tmp.ts";

after(cleanupTempDirs);
afterEach(restoreEnv);
initTheme("dark");

const text = (value: string) => ({ type: "text" as const, text: value });

/** The tool's row as Pi draws it 60 columns wide, colours included. */
function row(tool: ToolDefinition, content: ReturnType<typeof text>[], expanded = false) {
  const ui = { requestRender() {} } as never;
  const component = new ToolExecutionComponent(tool.name, "call-1", { agent: "review" }, {}, tool, ui, "/fixture");
  component.updateResult({ content, isError: false });
  component.setExpanded(expanded);
  return component.render(60).join("\n");
}

// Breaks if the JSON written for the model stands in the conversation after every sub-agent, or if nobody can read it.
test("the evidence summary for the model is drawn only in the expanded row", async () => {
  const { tools } = await harness({});
  const outcome = { ok: true, text: "", granted: [], depth: 1, exitCode: 0, work: "succeeded" as const };
  for (const name of ["delegate", "delegate_all"] as const) {
    const tool = tools.get(name) as unknown as ToolDefinition;
    const content = [text("Two findings."), executionEvidenceContent(name, [outcome], 1)];
    const collapsed = stripVTControlCharacters(row(tool, content));
    assert.match(collapsed, /Two findings\./);
    assert.doesNotMatch(collapsed, /evidence|json|more lines/);
    assert.match(
      stripVTControlCharacters(row(tool, content, true)),
      /Two findings\.[^]*Runtime execution evidence summary/,
    );
  }
});

// Breaks if a sub-agent's answer no longer looks like any other tool result: how much of it is shown, the hint at the
// rest, colours, indentation, or an escape sequence in the answer that would reach the user's terminal.
test("a sub-agent's answer is drawn as Pi draws any tool result", async () => {
  const tool = (await harness({})).tools.get("delegate") as unknown as ToolDefinition;
  const answers = [
    "",
    "One line.",
    "A long line. ".repeat(12),
    "\tcode\r\n\n    more\x1b[31m red\x1b[0m\x07 end",
    Array.from({ length: 14 }, (_, i) => `Finding ${i}`).join("\n"),
    "Runtime execution evidence summary: words the sub-agent wrote itself.",
  ];
  for (const answer of answers)
    for (const expanded of [false, true])
      assert.equal(
        row(tool, [text(answer)], expanded),
        row({ ...tool, renderResult: undefined }, [text(answer)], expanded),
        JSON.stringify(answer),
      );
});

// Breaks if a notice for the user starts with the record type that Daddy's code looks for.
test("Daddy's notices carry its name instead of a record type", async () => {
  const { renderers } = await harness({});
  const draw = (customType: string, renderer?: MessageRenderer) =>
    new CustomMessageComponent(
      { role: "custom", customType, content: "BLOCKED - no **review**.", display: true, timestamp: 1 },
      renderer,
      undefined,
      3,
    )
      .render(60)
      .join("\n");
  for (const type of [
    "pi-daddy-final-review-blocked",
    "pi-daddy-final-review-unconfirmed",
    "pi-daddy-request-health-flag",
    "pi-daddy-model-silence-continue",
    "pi-daddy-skill-harness-unresolved",
  ])
    assert.equal(draw(type, renderers.get(type)), draw("Pi Daddy"), type);
});
