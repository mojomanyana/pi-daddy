/**
 * Scripted provider for model-silence.it.ts, loaded by the actual Pi CLI beside pi-daddy. SILENCE_SCRIPT lists one
 * step per model call: `write` (two 50-line files), `hang` (starts a reply, then sends nothing until the call is
 * aborted), `slow` (a reply whose pieces arrive 700 ms apart for about three seconds), `done` (a short answer) and
 * `error` (fails like a lost network). Calls past the end of the script fail like `error`.
 */
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { providerConfig, PROVIDER, textStep } from "./scripted-provider.ts";

export default function (pi: ExtensionAPI) {
  const script = (process.env.SILENCE_SCRIPT ?? "").split(",").filter(Boolean);
  let request = 0;
  const body = Array.from({ length: 50 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  const base = providerConfig(() => {
    const step = script[request - 1];
    if (step === "write")
      return {
        stopReason: "toolUse",
        content: [
          { type: "toolCall", id: `w1-${request}`, name: "write", arguments: { path: "a.mjs", content: body } },
          { type: "toolCall", id: `w2-${request}`, name: "write", arguments: { path: "b.mjs", content: body } },
        ],
      };
    if (step === "done") return textStep("done");
    return { stopReason: "error", errorMessage: "getaddrinfo EAI_AGAIN chatgpt.com" };
  });
  const message = (model: { api: string; provider: string; id: string }): AssistantMessage => ({
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "pending" as AssistantMessage["stopReason"],
    timestamp: Date.now(),
  });
  pi.registerProvider(PROVIDER, {
    ...base,
    streamSimple(model, context, options) {
      const step = script[request++];
      if (step !== "hang" && step !== "slow") return base.streamSimple!(model, context, options);
      const stream = createAssistantMessageEventStream();
      const partial = message(model as never);
      queueMicrotask(() => stream.push({ type: "start", partial: structuredClone(partial) }));
      const aborted = () => {
        partial.stopReason = "aborted";
        partial.errorMessage = "Request was aborted";
        stream.push({ type: "error", reason: "aborted", error: partial });
        stream.end();
      };
      if (step === "hang") {
        // An open socket keeps a real stalled call's process alive; this handle stands in for it.
        const socket = setInterval(() => {}, 60_000);
        const end = () => {
          clearInterval(socket);
          aborted();
        };
        if (options?.signal?.aborted) queueMicrotask(end);
        else options?.signal?.addEventListener("abort", end, { once: true });
        return stream;
      }
      partial.content.push({ type: "text", text: "" });
      queueMicrotask(() => stream.push({ type: "text_start", contentIndex: 0, partial: structuredClone(partial) }));
      let pieces = 0;
      const timer = setInterval(() => {
        if (options?.signal?.aborted) {
          clearInterval(timer);
          aborted();
          return;
        }
        const delta = `piece ${++pieces} `;
        (partial.content[0] as { text: string }).text += delta;
        stream.push({ type: "text_delta", contentIndex: 0, delta, partial: structuredClone(partial) });
        if (pieces < 5) return;
        clearInterval(timer);
        const text = (partial.content[0] as { text: string }).text;
        stream.push({ type: "text_end", contentIndex: 0, content: text, partial: structuredClone(partial) });
        partial.stopReason = "stop";
        stream.push({ type: "done", reason: "stop", message: structuredClone(partial) });
        stream.end();
      }, 700);
      return stream;
    },
  });
}
