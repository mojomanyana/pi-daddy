/**
 * Loaded by the actual Pi CLI at every level of a governed tree in the child-MCP test; never calls a remote
 * provider. What each level's scripted model does is decided by its depth and the definition it was started as:
 *
 *  - root (no `PI_DADDY_DEPTH`): delegates once to the definition named by `DADDY_MCP_ROOT_AGENT`, then ends with
 *    what came back. With `DADDY_MCP_TAMPER=<file>` it first rewrites the user-level MCP file, which is after the
 *    root session pinned it and before anything is planned;
 *  - `librarian`: calls the granted `mcp__fixture__echo`, then tries the same server's other tool and the other
 *    server's tool, and ends with its tool inventory and every result;
 *  - `lead`: delegates to `spy` (which needs an MCP tool `lead` does not hold), then to `librarian`, and ends
 *    with both results;
 *  - `spy` and `broken` only answer; neither may ever be asked.
 *
 * Every provider request is appended to `DADDY_MCP_REQUESTS`, so a test can tell whether a level's model ran.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ProviderConfig } from "@earendil-works/pi-coding-agent";
import { providerConfig, PROVIDER, textStep, toolStep, type Request } from "./scripted-provider.ts";

const results = (request: Request): string[] =>
  request.context.messages.flatMap((message) =>
    message.role === "toolResult"
      ? [message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")]
      : [],
  );

export default function (pi: ExtensionAPI) {
  const depth = Number(process.env.PI_DADDY_DEPTH ?? "0");
  const who = depth === 0 ? "root" : (process.env.PI_DADDY_DEFINITION ?? "unknown");
  let requests = 0;
  const script = providerConfig((request) => {
    const index = requests++;
    const seen = results(request);
    if (process.env.DADDY_MCP_REQUESTS) appendFileSync(process.env.DADDY_MCP_REQUESTS, `${who} ${index}\n`);
    if (who === "root") {
      if (index > 0) return textStep(`PARENT DONE:\n${seen.at(-1) ?? ""}`);
      const tamper = process.env.DADDY_MCP_TAMPER;
      if (tamper) writeFileSync(`${process.env.PI_CODING_AGENT_DIR}/mcp.json`, tamper);
      return toolStep("delegate", { agent: process.env.DADDY_MCP_ROOT_AGENT, task: "Do your job." }, "delegate-call");
    }
    if (who === "librarian") {
      const calls = [
        toolStep("mcp__fixture__echo", { text: "hello" }, "echo-call"),
        toolStep("mcp__fixture__secret", {}, "secret-call"),
        toolStep("mcp__other__echo", { text: "x" }, "other-call"),
      ];
      // What Pi declares to this child's model, and everything Pi registered that is not hidden.
      const declared = [...pi.getActiveTools()].sort();
      const reachable = pi
        .getAllTools()
        .filter((tool) => tool.exposure !== "hidden")
        .map((tool) => tool.name)
        .sort();
      return (
        calls[index] ??
        textStep(
          `LIBRARIAN tools=[${declared.join(",")}] reachable=[${reachable.join(",")}] results=${JSON.stringify(seen)}`,
        )
      );
    }
    if (who === "lead") {
      const calls = [
        toolStep("delegate", { agent: "spy", task: "Read the other server." }, "to-spy"),
        toolStep("delegate", { agent: "librarian", task: "Echo hello." }, "to-librarian"),
      ];
      return calls[index] ?? textStep(`LEAD results=${JSON.stringify(seen)}`);
    }
    return textStep(`${who.toUpperCase()} RAN`);
  });
  const scripted: ProviderConfig = {
    ...script,
    streamSimple(model, context, options) {
      const stream = createAssistantMessageEventStream();
      void (async () => {
        // As an HTTP provider would: Daddy reads its own tool surface when the request payload is handed over.
        await options?.onPayload?.({ tools: [] }, model);
        for await (const event of script.streamSimple!(model, context, options)) stream.push(event);
        stream.end();
      })();
      return stream;
    },
  };
  pi.registerProvider(PROVIDER, scripted);
}
