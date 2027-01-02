/**
 * How Daddy's results and notices look in Pi's conversation. Only the drawing: the content that the model receives and
 * the session keeps is not touched here.
 */
import { stripVTControlCharacters } from "node:util";
import {
  CustomMessageComponent,
  truncateToVisualLines,
  type ExtensionAPI,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { EVIDENCE_TITLE } from "./execution-evidence.ts";
import { MODEL_SILENCE_MESSAGE } from "./model-silence.ts";
import { REQUEST_HEALTH_MESSAGE } from "./request-health.ts";
import { FINAL_REVIEW_BLOCKED_MESSAGE, FINAL_REVIEW_UNCONFIRMED_MESSAGE } from "./review-records.ts";

/** What Pi shows of a tool result until the user expands it. */
const PREVIEW_LINES = 10;

/** A delegation's result as Pi draws any other, but the summary written for the model waits for the expanded row. */
export const drawDelegation: NonNullable<ToolDefinition["renderResult"]> = (result, { expanded }, theme, context) => {
  const blocks = result.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
  const text = blocks.filter((block, i) => expanded || i === 0 || !block.startsWith(EVIDENCE_TITLE)).join("\n");
  // The answer is a sub-agent's text: no control character in it may reach the terminal.
  const lines = stripVTControlCharacters(text)
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .split("\n");
  const shown = expanded ? lines : lines.slice(0, PREVIEW_LINES);
  const more = lines.length - shown.length;
  let colored = text && shown.map((line) => theme.fg("toolOutput", line)).join("\n");
  if (more)
    colored +=
      theme.fg("muted", `\n... (${more} more lines,`) +
      ` ${context.keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
  let drawn: string[] = [];
  let drawnFor: number | undefined;
  return {
    // Pi asks for every row on every frame.
    render: (width) => {
      if (width !== drawnFor) drawn = [...truncateToVisualLines(colored, Infinity, width).visualLines];
      drawnFor = width;
      return drawn;
    },
    invalidate: () => void (drawnFor = undefined),
  };
};

/** Every message Daddy shows the user. The type is for Daddy's own code; Pi would print it as the heading. */
const NOTICES = [
  FINAL_REVIEW_BLOCKED_MESSAGE,
  FINAL_REVIEW_UNCONFIRMED_MESSAGE,
  REQUEST_HEALTH_MESSAGE,
  MODEL_SILENCE_MESSAGE,
  "pi-daddy-skill-harness-unresolved",
];

export function registerNotices(pi: ExtensionAPI): void {
  for (const type of NOTICES)
    pi.registerMessageRenderer?.(type, (message, { outputPad }) => {
      const notice = new CustomMessageComponent(
        { ...message, customType: "Pi Daddy" },
        undefined,
        undefined,
        outputPad,
      );
      // Pi has already drawn the empty line above the message.
      return { render: (width) => notice.render(width).slice(1), invalidate: () => notice.invalidate() };
    });
}
