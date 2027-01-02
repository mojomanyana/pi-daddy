/**
 * Loaded by the real Pi in the window and in its sub-agents (`director-here.it.ts`); never calls a remote provider. In
 * the window it stands in for the package Director. It answers on the event bus when `DADDY_TEST_LEADS` is set. Its tools
 * have Director's names, and `subagent` starts two background jobs with `ctx.executeTool`, as Director does, and writes
 * down what comes back. A sub-agent notes its start and reports once the file `release` is there.
 */
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { providerConfig, PROVIDER, textStep, toolStep } from "./scripted-provider.ts";

const NUMBERS = ["director:s:1:1", "director:s:2:1"];

export default function (pi: ExtensionAPI) {
  const folder = process.env.DADDY_TEST_JOBS!;
  if (process.env.PI_DADDY_EXECUTION_ID) {
    const script = providerConfig(() => textStep("The report."));
    pi.registerProvider(PROVIDER, script);
    pi.on("before_agent_start", async () => {
      appendFileSync(join(folder, "started"), "x");
      // The end of the wait is for a test that was stopped.
      for (const end = Date.now() + 60_000; !existsSync(join(folder, "release")) && Date.now() < end;)
        await new Promise((done) => setTimeout(done, 50));
    });
    return;
  }
  let requests = 0;
  pi.registerProvider(
    PROVIDER,
    providerConfig(() => (requests++ === 0 ? toolStep("subagent", {}) : textStep("Both work now."))),
  );
  if (process.env.DADDY_TEST_LEADS)
    pi.events.on("principal:director:v1", (request) =>
      (request as { reply(answer: object): void }).reply({ version: 1, leads: () => true }),
    );
  const tool = (name: string) => ({ name, label: name, description: name, parameters: Type.Object({}) });
  pi.registerTool({ ...tool("steps"), execute: async () => ({ content: [], details: {} }) });
  pi.registerTool({
    ...tool("subagent"),
    async execute(_id, _args, _signal, _update, ctx) {
      for (const operation_id of NUMBERS)
        void ctx
          .executeTool("delegate", { task: "Look", tools: ["read"], operation_id })
          .then((back) => appendFileSync(join(folder, "back"), `${JSON.stringify(back)}\n`));
      return { content: [{ type: "text", text: "started" }], details: {} };
    },
  });
}
