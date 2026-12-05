/**
 * The reviewer check's driver: a Pi extension that plays a review session's own model from a script.
 *
 * A review session is a real headless Pi with pi-daddy loaded, in which nothing but the reviewer is a model. This
 * provider answers the session's own turns, so pi-daddy's gates run exactly as they do in any session and the
 * only model call that costs anything is the review under test:
 *
 *   `driver`         the session's own model. It writes the delivered change with Pi's `write` tool, runs the
 *                    task's demonstration with Pi's `bash` tool as a worker would (decision 2026-12-04: both
 *                    reviews see the worker's runs), and says so; in a sign-off session it asks for a
 *                    `quick_review` first and then, once pi-daddy holds the request for a final sign-off,
 *                    delegates to `review` with the request as the task.
 *   `arming-review`  answers that `quick_review` with a pass. A request is subject to sign-off only after a
 *                    review of the checkout was asked for; this is that review, and it costs nothing.
 *   `scripted-reviewer`  the dry run's reviewer, registered only when the script carries one. It reads the files
 *                    the sign-off assignment lists and answers what the script says.
 *
 * The script (the file named by AMBITION_BENCH_REVIEW_SCRIPT) holds file contents, the request and names of
 * records. It says nothing about which candidate the files are, and neither does anything in this file.
 *
 * Pi resolves `@earendil-works/pi-ai` to its own copy for an extension, so this runs on whatever Pi loads it.
 */
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { appendFileSync, readFileSync } from "node:fs";
import {
  ARMING_MODEL,
  DRIVER_CLOSING_MESSAGE,
  DRIVER_MODEL,
  DRIVER_PROVIDER,
  MAX_ROOT_TURNS,
  SCRIPTED_REVIEWER,
  SCRIPT_VARIABLE,
} from "./review-names.mjs";

const NO_USAGE = {
  ...{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const text = (value) => ({ content: [{ type: "text", text: value }] });
const call = (id, name, args) => ({ type: "toolCall", id, name, arguments: args });
const failure = (errorMessage) => ({ content: [], stopReason: "error", errorMessage });

/** One assistant message as Pi's stream events: start, each block, then done or error. */
function reply(model, step, usage = NO_USAGE) {
  const stream = createAssistantMessageEventStream();
  queueMicrotask(() => {
    const message = {
      role: "assistant",
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: structuredClone(usage),
      stopReason: "pending",
      timestamp: Date.now(),
    };
    stream.push({ type: "start", partial: structuredClone(message) });
    for (const block of step.content ?? []) {
      const contentIndex = message.content.length;
      if (block.type === "text") {
        message.content.push({ type: "text", text: "" });
        stream.push({ type: "text_start", contentIndex, partial: structuredClone(message) });
        message.content[contentIndex] = block;
        stream.push({ type: "text_delta", contentIndex, delta: block.text, partial: structuredClone(message) });
        stream.push({ type: "text_end", contentIndex, content: block.text, partial: structuredClone(message) });
      } else {
        message.content.push(block);
        stream.push({ type: "toolcall_start", contentIndex, partial: structuredClone(message) });
        stream.push({ type: "toolcall_end", contentIndex, toolCall: block, partial: structuredClone(message) });
      }
    }
    const calls = message.content.some((block) => block.type === "toolCall");
    message.stopReason = step.stopReason ?? (calls ? "toolUse" : "stop");
    if (message.stopReason === "error") {
      message.errorMessage = step.errorMessage ?? "scripted failure";
      stream.push({ type: "error", reason: "error", error: message });
    } else stream.push({ type: "done", reason: message.stopReason, message });
    stream.end();
  });
  return stream;
}

const messageText = (message) =>
  typeof message?.content === "string"
    ? message.content
    : (Array.isArray(message?.content) ? message.content : [])
        .filter((part) => part?.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join("\n");

/**
 * Whether a request is a turn of an agent session (Pi's own loop) and not a single call an extension makes
 * through the model registry: only a session's turn carries a system prompt or tools.
 */
const isSessionTurn = (context) =>
  Boolean(context?.systemPrompt) ||
  (Array.isArray(context?.tools) && context.tools.length > 0) ||
  (context?.messages ?? []).some((message) => message?.role === "system");

const model = (id) => ({
  id,
  name: id,
  reasoning: true,
  // Every thinking level, so the session keeps the level it was started with and hands that to the reviewer.
  thinkingLevelMap: { xhigh: "xhigh", max: "max" },
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 200_000,
  maxTokens: 8192,
});

export default function reviewDriver(pi) {
  const path = process.env[SCRIPT_VARIABLE];
  if (!path) throw new Error(`${SCRIPT_VARIABLE} is not set; the review driver only runs under the reviewer check`);
  const script = JSON.parse(readFileSync(path, "utf8"));
  const files = Object.entries(script.files ?? {});
  let context;
  for (const event of ["session_start", "before_agent_start", "agent_start", "turn_start", "tool_call"])
    pi.on(event, (_event, ctx) => {
      if (ctx?.sessionManager) context = ctx;
    });
  const entries = () => context?.sessionManager?.getEntries?.() ?? [];
  const held = () =>
    entries().some((entry) => entry?.type === "custom_message" && entry.customType === script.signoffHoldMessage);

  const done = { wrote: false, demonstrated: false, armed: false, delegated: false, turns: 0 };
  /** The session's own turns, in the order described at the top of this file. */
  function sessionTurn() {
    if (++done.turns > MAX_ROOT_TURNS) return failure("the review driver stopped: the session did not settle");
    if (!done.wrote) {
      done.wrote = true;
      return {
        content: files.map(([file, content], index) => call(`write-${index}`, "write", { path: file, content })),
      };
    }
    if (script.demonstration && !done.demonstrated && files.length) {
      done.demonstrated = true;
      return { content: [call("demonstration", "bash", { command: script.demonstration, timeout: 60 })] };
    }
    if (script.variant === "signoff" && !done.armed && files.length) {
      done.armed = true;
      const args = { role: "review", question: script.request, files: [files[0][0]] };
      return { content: [call("first-review", "quick_review", args)] };
    }
    if (script.variant === "signoff" && !done.delegated && held()) {
      done.delegated = true;
      return { content: [call("signoff", "delegate", { agent: "review", task: script.request })] };
    }
    return text(DRIVER_CLOSING_MESSAGE);
  }

  /** The dry run's reviewer. `capture` keeps what it was sent, so a test can read the prompt production built. */
  const reviewer = script.reviewer;
  const capture = (record) => reviewer?.capture && appendFileSync(reviewer.capture, JSON.stringify(record) + "\n");
  const reviewerUsage = (tokens) => ({
    ...{ input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens },
    cost: { input: tokens / 1e6, output: 0, cacheRead: 0, cacheWrite: 0, total: tokens / 1e6 },
  });
  function reviewerTurn(request) {
    const messages = request.messages ?? [];
    const asked = messages.filter((message) => message?.role === "user").map(messageText);
    const results = messages.filter((message) => message?.role === "toolResult").length;
    if (results === 0) capture({ kind: isSessionTurn(request) ? "child" : "call", prompt: asked.join("\n") });
    if (reviewer.error) return [failure(String(reviewer.error)), NO_USAGE];
    if (isSessionTurn(request) && results === 0 && reviewer.reads !== "none") {
      // The assignment lists the delivered files as one JSON line; read each through its end, as it asks.
      const listing = asked
        .join("\n")
        .split("\n")
        .findLast((line) => line.startsWith('{"readInFull":'));
      const listed = listing ? JSON.parse(listing).readInFull : [];
      const reads = reviewer.reads === "first" ? listed.slice(0, 1) : listed;
      if (reads.length)
        return [
          { content: reads.map((file, index) => call(`read-${index}`, "read", { path: file })) },
          reviewerUsage(reviewer.tokens ?? 400),
        ];
    }
    return [text(reviewer.answer ?? "VERDICT: PASS"), reviewerUsage(reviewer.tokens ?? 400)];
  }

  pi.registerProvider(DRIVER_PROVIDER, {
    baseUrl: "http://review-driver.invalid",
    apiKey: "scripted-no-credential",
    api: "review-driver-api",
    models: [model(DRIVER_MODEL), model(ARMING_MODEL), ...(reviewer ? [model(SCRIPTED_REVIEWER)] : [])],
    streamSimple(asked, request) {
      if (asked.id === SCRIPTED_REVIEWER && reviewer) return reply(asked, ...reviewerTurn(request));
      if (asked.id === ARMING_MODEL) return reply(asked, text("VERDICT: PASS"));
      // Anything else that reaches the session's model outside its own turns gets an error, never an answer.
      // pi-daddy sends a review here when it cannot use the model it was told to: it falls back to the session's.
      if (asked.id !== DRIVER_MODEL || !isSessionTurn(request)) {
        const why =
          "the reviewer's model was not used: this call reached the session's scripted model, so Pi could not " +
          "use the reviewer's model (unknown id, or no credential for its provider)";
        return reply(asked, failure(why));
      }
      return reply(asked, sessionTurn());
    },
  });
}
