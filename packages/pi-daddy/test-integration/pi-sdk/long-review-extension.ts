/**
 * Loaded by the real Pi in the window and in its reviewer (`long-review.it.ts`); never calls a remote provider. The
 * window writes a long file, answers, and calls the review that Daddy then asks for. The reviewer reads every file it
 * is told to read, through its end, and accepts. It writes what its model was given first into the file that
 * `DADDY_TEST_GOT` names.
 */
import { writeFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { providerConfig, PROVIDER, textStep, toolStep, type Request } from "./scripted-provider.ts";

/** Lines that differ, so that nothing can make them small, with characters of one to four bytes. */
export const LONG = Array.from(
  { length: 4_500 },
  (_, i) => `line ${i} says "привет", 漢字 and 🙂 \\ <${i * 7}>\n`,
).join("");
/** A second model, which holds 32,000 tokens. */
export const SMALL = "small";
export const FILES = { "long.txt": LONG, "z-last.txt": "the last file of the change\n" };

/** The reviewer: one file after the other, a page at a time. */
function reviewer(messages: Request["context"]["messages"]) {
  const assignment = JSON.stringify(messages.filter(({ role }) => role === "user"));
  const files = JSON.parse(`"${/\{\\"readInFull\\":(\[.*?\])/.exec(assignment)![1]}"`) as string;
  const list = JSON.parse(files) as string[];
  const answers = messages.flatMap((message) => (message.role === "toolResult" ? [JSON.stringify(message)] : []));
  const read = answers.filter((text) => !text.includes("to continue")).length;
  if (read === list.length) return textStep("VERDICT: PASS\n\nNOTES: none");
  const more = /Use offset=(\d+) to continue/.exec(answers.at(-1) ?? "");
  return toolStep("read", { path: list[read], offset: Number(more?.[1] ?? 1) }, `read-${answers.length}`);
}

export default function (pi: ExtensionAPI) {
  const child = Number(process.env.PI_DADDY_DEPTH ?? "0") > 0;
  const writes = Object.entries(FILES);
  let requests = 0;
  const script = providerConfig(({ context }) => {
    const at = requests++;
    if (child) {
      if (at === 0) writeFileSync(process.env.DADDY_TEST_GOT!, JSON.stringify(context.messages));
      return reviewer(context.messages);
    }
    if (at < writes.length) return toolStep("write", { path: writes[at][0], content: writes[at][1] }, `write-${at}`);
    if (at === writes.length + 1)
      return toolStep("delegate", { agent: "review", task: "Review the delivery" }, "review");
    return textStep("Both files are written.");
  });
  const model = (more: object) => Object.assign({}, script.models![0], more);
  pi.registerProvider(PROVIDER, {
    ...script,
    models: [model({ contextWindow: 1_000_000 }), model({ id: SMALL, contextWindow: 32_000 })],
  });
}
