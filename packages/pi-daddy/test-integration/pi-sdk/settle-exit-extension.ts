/**
 * Scripted provider for settle-exit.it.ts and verify-review-cli.it.ts, loaded by the actual Pi CLI beside pi-daddy.
 * The first call writes two 50-line files, the second answers; every later call (the continuation of the verify
 * review's hold, and its retry) fails the way a lost network does.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { providerConfig, PROVIDER, textStep } from "./scripted-provider.ts";

export default function (pi: ExtensionAPI) {
  let request = 0;
  const body = Array.from({ length: 50 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  pi.registerProvider(
    PROVIDER,
    providerConfig(() => {
      const index = request++;
      if (index === 0)
        return {
          stopReason: "toolUse",
          content: [
            { type: "toolCall", id: "w1", name: "write", arguments: { path: "a.mjs", content: body } },
            { type: "toolCall", id: "w2", name: "write", arguments: { path: "b.mjs", content: body } },
          ],
        };
      if (index === 1) return textStep("done");
      return { stopReason: "error", errorMessage: "getaddrinfo EAI_AGAIN chatgpt.com" };
    }),
  );
}
