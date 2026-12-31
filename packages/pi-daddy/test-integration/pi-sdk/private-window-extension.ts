/**
 * Loaded by the real Pi in the window and in its sub-agent (`private-window.it.ts`); never calls a remote provider.
 * The window gives one numbered job away and then answers. The sub-agent reports, or, when `DADDY_TEST_HANGS` names a
 * file, writes its process id there and never answers, like a model that takes its time. Every text carries WORD.
 */
import { writeFileSync } from "node:fs";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { WORD } from "../../test/kept-words-harness.ts";
import { providerConfig, PROVIDER, textStep, toolStep } from "./scripted-provider.ts";

export default function (pi: ExtensionAPI) {
  const child = Number(process.env.PI_DADDY_DEPTH ?? "0") > 0;
  const hangs = child ? process.env.DADDY_TEST_HANGS : undefined;
  let requests = 0;
  const script = providerConfig(() => {
    if (child) return textStep(`Report ${WORD}`);
    if (requests++ > 0) return textStep(`Answer ${WORD}`);
    return toolStep("delegate", { task: `Task ${WORD}`, tools: ["read"], operation_id: "look-1" });
  });
  pi.registerProvider(PROVIDER, {
    ...script,
    streamSimple(model, context, options) {
      if (!hangs) return script.streamSimple!(model, context, options);
      writeFileSync(hangs, String(process.pid));
      // The test ends it. This is for a test that was stopped.
      setTimeout(() => process.exit(1), 60_000);
      return createAssistantMessageEventStream();
    },
  });
}
