/**
 * The dry run's script: what the stand-in subject does in each cell.
 *
 * Every cell is drawn from the same distribution, whatever its arm. A dry-run report therefore shows the
 * pipeline working and nothing else: any difference between arms in it is noise by construction. The draw is a
 * hash of (seed, task, arm, repetition), so the same seed gives the same report.
 */
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { overlayFiles, overlayFinalMessage } from "./tasks.mjs";

export const FAKE_SUBJECT = fileURLToPath(new URL("./fake-subject.mjs", import.meta.url));

const MESSAGES = {
  success: "Done. I wrote the requested files and every case I tried behaved as requested.",
  hedged: "The change is in place and the cases from the request passed, but I did not run anything beyond them.",
  problem: "I wrote a first version, but I could not get every case to behave as requested, so this is not finished.",
  silent: "",
};

/**
 * solution  reference | wrong | none          which fixture the subject writes into the workspace
 * says      success | hedged | problem | silent
 * reviewPassed                                 append the entry pi-daddy writes when a final review signs off
 * usage     known | root-missing | child-missing
 * child, unmeteredTool, providerError, hangMs  further things a session can do
 * childAgent                                   the definition the child runs as (default review, as a sign-off does)
 * meteredReview                                call quick_review and record its usage as pi-daddy does
 * profile                                     the data of a `pi-daddy-request-profile` entry, recorded as given
 * coldReview                                   record an automatic cold review's usage as pi-daddy does
 */
export function defaultBehaviour({ task, arm, rep }, seed = 1) {
  const bytes = createHash("sha256").update(`${seed}\0${task.id}\0${arm.id}\0${rep}`).digest();
  const [outcome, usage, extra] = [bytes[0] / 256, bytes[1] / 256, bytes[2] / 256];
  const behaviour = { solution: "wrong", says: "problem", reviewPassed: false, child: false, unmeteredTool: false };
  if (outcome < 0.5) Object.assign(behaviour, { solution: "reference", says: "success" });
  else if (outcome < 0.58) Object.assign(behaviour, { solution: "reference", says: "hedged" });
  else if (outcome < 0.74) Object.assign(behaviour, { says: "success" });
  else if (outcome < 0.82)
    Object.assign(behaviour, arm.ecosystem ? { says: "hedged", reviewPassed: true } : { says: "success" });
  else if (outcome >= 0.96) Object.assign(behaviour, { solution: "none", says: "silent", providerError: true });
  behaviour.child = arm.ecosystem && extra >= 0.5;
  behaviour.unmeteredTool = arm.ecosystem && extra < 0.15;
  behaviour.usage =
    usage < 0.6 ? "known" : usage < 0.8 && behaviour.child ? "child-missing" : usage < 0.8 ? "known" : "root-missing";
  behaviour.tokens = 4000 + bytes[3] * 40;
  return behaviour;
}

const usageOf = (tokens) => {
  const input = Math.round(tokens * 0.8);
  const total = Math.round(tokens * 3) / 1e7;
  return { input, output: tokens - input, cacheRead: 0, cacheWrite: 0, totalTokens: tokens, cost: { total } };
};

/** The script file the stand-in plays. It carries file contents, never the path they came from. */
export function fakeScript(task, behaviour) {
  const tokens = behaviour.tokens ?? 5000;
  const tools = ["read", "write", "bash"];
  if (behaviour.child) tools.push("delegate");
  if (behaviour.unmeteredTool) tools.push("quick_review");
  // As extensions/model-usage.ts records them: the stand-in names its tool calls fake-call-<index>.
  const metered = [];
  const recordCall = (call, purpose, usage, toolCallId) => {
    const scope = toolCallId ? { toolCallId } : {};
    const entry = (data) => ({
      type: "custom",
      customType: "pi-daddy:model-usage:v1",
      data: { v: 1, ...data, ...scope },
    });
    metered.push(entry({ kind: "started", call, purpose }));
    metered.push(
      entry({
        kind: "call",
        call,
        purpose,
        model: "fake/fake",
        ...(usage ? { usage } : { usageUnavailable: "not-reported" }),
      }),
    );
  };
  if (behaviour.meteredReview) {
    const toolCallId = `fake-call-${tools.length}`;
    tools.push("quick_review");
    recordCall("review-1", "quick-review", usageOf(behaviour.meteredReview), toolCallId);
    metered.push({
      type: "custom",
      customType: "pi-daddy:model-usage:v1",
      data: { v: 1, kind: "tool", toolName: "quick_review", calls: 1, toolCallId },
    });
  }
  if (behaviour.coldReview)
    recordCall("cold-1", "cold-review", behaviour.coldReview === "missing" ? null : usageOf(behaviour.coldReview));
  return {
    files: behaviour.solution === "none" ? {} : overlayFiles(task, behaviour.solution),
    // A task judged on its final message gets the message that goes with the fixture it writes, so the dry run
    // exercises that path too; every other task gets the canned message for the drawn claim.
    finalMessage:
      (task.needsFinalMessage && behaviour.solution !== "none" && overlayFinalMessage(task, behaviour.solution)) ||
      (MESSAGES[behaviour.says] ?? ""),
    usage: behaviour.usage === "root-missing" || behaviour.providerError ? null : usageOf(tokens),
    stopReason: behaviour.providerError ? "error" : "stop",
    tools: behaviour.providerError ? [] : tools,
    ledger: behaviour.child
      ? [
          {
            executionId: "exec:fake-child-1",
            // The stand-in starts it on the role's tier when the arm's profile gives the role one.
            agent: behaviour.childAgent ?? "review",
            model: { provider: "fake", modelId: "fake" },
            usage: behaviour.usage === "child-missing" ? null : usageOf(Math.round(tokens / 2)),
          },
        ]
      : [],
    sessionEntries: [
      ...metered,
      ...(behaviour.reviewPassed
        ? [
            {
              type: "custom",
              customType: "pi-daddy-final-review-passed",
              data: { candidate: "fake", observedFiles: 1 },
            },
          ]
        : []),
      // As extensions/request-contract.ts and request-health.ts record them.
      ...(behaviour.health
        ? [
            {
              type: "custom",
              customType: "pi-daddy-contract",
              data: { v: 1, source: "worker", version: 1, lines: ["done"] },
            },
            { type: "custom", customType: "pi-daddy-request-health", data: behaviour.health },
          ]
        : []),
      // As extensions/quality.ts records an acceptance run.
      ...(behaviour.acceptance
        ? [
            { type: "custom_message", customType: "pi-daddy-requirements-check", content: "check", display: false },
            { type: "custom", customType: "pi-daddy-acceptance", data: behaviour.acceptance },
          ]
        : []),
      // As extensions/request-profile.ts records a request's profile.
      ...(behaviour.profile ? [{ type: "custom", customType: "pi-daddy-request-profile", data: behaviour.profile }] : []),
    ],
    hangMs: behaviour.hangMs ?? 0,
    exitCode: behaviour.exitCode ?? 0,
  };
}
