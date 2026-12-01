/**
 * Scripted provider for extension-usage.it.ts, loaded by the actual Pi CLI beside pi-daddy; never calls a remote
 * provider. The session's own turns: call `quick_review`, then write two files, then answer (and answer again to any
 * continuation). The requests pi-daddy makes itself are told apart by their prompts: `quick_review`'s investigator
 * and the automatic cold review, which passes. Every call carries a fixed usage, a distinct power of two in tokens,
 * so a call counted twice or not at all changes every total.
 */
import { createAssistantMessageEventStream, type TranscriptContext } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ProviderConfig } from "@earendil-works/pi-coding-agent";
import { providerConfig, PROVIDER, textStep, toolStep } from "./scripted-provider.ts";

export const usage = (tokens: number, cost: number) => ({
  input: tokens,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: tokens,
  cost: { input: cost, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
});
/** The two calls pi-daddy makes itself in this script. */
export const QUICK_REVIEW = usage(32, 0.25);
export const COLD_REVIEW = usage(64, 0.125);
/** Every one of the session's own turns. */
export const ROOT_TURN = usage(1, 0.5);

const text = (context: TranscriptContext) => JSON.stringify(context.messages);
const kind = (context: TranscriptContext) =>
  /factual codebase investigator/.test(text(context))
    ? "quick-review"
    : /independent, cold senior engineer reviewing ONLY this git diff/.test(text(context))
      ? "cold-review"
      : "root";

export default function (pi: ExtensionAPI) {
  const body = Array.from({ length: 50 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  let turn = 0;
  const script = providerConfig(({ context }) => {
    const asked = kind(context);
    if (asked === "quick-review") return textStep("The README holds one line.");
    if (asked === "cold-review") return textStep("VERDICT: PASS");
    const index = turn++;
    if (index === 0) return toolStep("quick_review", { role: "investigate", question: "What is in README.md?" }, "qr");
    if (index === 1)
      return {
        stopReason: "toolUse",
        content: [
          { type: "toolCall", id: "w1", name: "write", arguments: { path: "a.mjs", content: body } },
          { type: "toolCall", id: "w2", name: "write", arguments: { path: "b.mjs", content: body } },
        ],
      };
    return textStep("done");
  });
  const scripted: ProviderConfig = {
    ...script,
    streamSimple(model, context, options) {
      const stream = createAssistantMessageEventStream();
      const asked = kind(context);
      const fixed = asked === "quick-review" ? QUICK_REVIEW : asked === "cold-review" ? COLD_REVIEW : ROOT_TURN;
      void (async () => {
        for await (const event of script.streamSimple!(model, context, options)) {
          if (event.type === "done") event.message.usage = structuredClone(fixed);
          stream.push(event);
        }
        stream.end();
      })();
      return stream;
    },
  };
  pi.registerProvider(PROVIDER, scripted);
}
