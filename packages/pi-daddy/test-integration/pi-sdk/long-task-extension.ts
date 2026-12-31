/**
 * Loaded by the real Pi in the window and in its sub-agent (`long-task.it.ts`); never calls a remote provider. The
 * window gives a sub-agent a task and a context that are far too long for a command line and then answers. The
 * sub-agent answers with a long report. Each of the two, and a tournament's candidate, writes what its model was given
 * into the folder that `DADDY_TEST_GOT` names.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { WORD } from "../../test/kept-words-harness.ts";
import { providerConfig, PROVIDER, textStep, toolStep } from "./scripted-provider.ts";

/** What a command line is worst at: spaces, quotes, backslashes, line breaks, and characters outside Latin. */
const LINE = `He said "go" \\ and %PATH% $HOME \`now\`\r\n\tпривет 漢字 🙂 it's & done | <b> ^ \\\\"  \n`;
const long = (name: string, length: number) =>
  `${name} starts ${WORD}\n${LINE.repeat(Math.ceil(length / LINE.length))}${name} ends "${WORD}\\`;
export const TASK = long("Task", 200_000);
export const CONTEXT = long("Context", 250_000);
export const REPORT = long("Report", 300_000);

export default function (pi: ExtensionAPI) {
  const child = Number(process.env.PI_DADDY_DEPTH ?? "0") > 0;
  let requests = 0;
  const script = providerConfig(({ context }) => {
    const candidate = JSON.stringify(context.messages).includes("Design emphasis for this candidate");
    const got = JSON.stringify({ messages: context.messages, argv: process.argv.join(" ").length });
    const who = candidate ? "candidate" : child ? "sub-agent" : "window";
    writeFileSync(join(process.env.DADDY_TEST_GOT!, `${who}.json`), got);
    if (candidate || child) return textStep(REPORT);
    if (requests++ > 0) return textStep(`Answer ${WORD}`);
    return toolStep("delegate", { task: TASK, tools: ["read"], context: { mode: "summary", summary: CONTEXT } });
  });
  pi.registerProvider(PROVIDER, {
    ...script,
    models: [Object.assign({}, script.models![0], { contextWindow: 1_000_000 })],
  });
}
