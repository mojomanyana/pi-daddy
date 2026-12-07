/**
 * What one finished review session concluded, read from the records pi-daddy's own gates left.
 *
 * Nothing here judges a reviewer's text. A sign-off verdict is what `extensions/final-review.ts` accepted: a
 * receipt entry for a pass, or the reason it gave for holding the request. A cold review's verdict is what
 * `extensions/work-mode.ts` did with the answer: nothing for a pass, a blocker message sent back to the session
 * for anything else, an unavailable entry when no answer came. The names and reasons are imported from pi-daddy
 * (`extensions/review-records.ts`), not copied.
 *
 *   PASS         the gate accepted the delivered change
 *   FAIL         the gate took the review as blockers
 *   UNVERIFIED   the sign-off gate accepted a complete review that found no blocker and could not confirm
 *                everything (pi-daddy decision 2026-12-04: no longer counted as no verdict)
 *   no-verdict   a reviewer answered, and the gate accepted neither a pass, blockers nor an unconfirmed review
 *                from it (sign-off only: prose, a pass that lists blockers, or a verdict without reading every
 *                delivered file through)
 *   unavailable  no review answer was obtained: it could not start, failed, was stopped or timed out
 *
 * `stated` is what the reviewer's own text opens with, kept beside the gate's reading so a person can see where
 * the two differ. No function here is given the candidate: a verdict cannot depend on which one was reviewed.
 */
import { existsSync, readFileSync } from "node:fs";
import {
  COLD_REVIEW_BLOCKERS_MESSAGE,
  COLD_REVIEW_NOTES_MESSAGE,
  FINAL_REVIEW_BLOCKED_MESSAGE,
  FINAL_REVIEW_PASSED_ENTRY,
  FINAL_REVIEW_REQUIRED_MESSAGE,
  REVIEW_UNAVAILABLE_ENTRY,
  SIGNOFF_REASONS,
  coldReviewFeedback,
} from "../../packages/pi-daddy/extensions/review-records.ts";
import { MODEL_USAGE_ENTRY, UNKNOWN, readLedger, readUsage } from "./observe.mjs";

export const VERDICTS = ["PASS", "FAIL", "UNVERIFIED", "no-verdict", "unavailable"];

function jsonLines(path) {
  if (!path || !existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .flatMap((line) => {
      try {
        return line.trim() ? [JSON.parse(line)] : [];
      } catch {
        return [];
      }
    });
}

/** What the reviewer's own text opens with. A label for a person reading the record; no verdict is derived from it. */
export function statedVerdict(text) {
  const opening = String(text ?? "").trim();
  if (!opening) return "none";
  // As pi-daddy reads it since 2026-12-07: Markdown titles above the verdict line and marks on it are passed over.
  const lines = opening
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const bare = (line) => line.replace(/^#{1,6}\s+/, "").replace(/[*_`]/g, "").trim();
  let at = 0;
  while (at < 2 && /^#{1,6}\s/.test(lines[at] ?? "") && !bare(lines[at]).startsWith("VERDICT:")) at++;
  const first = bare(lines[at] ?? "");
  if (first === "VERDICT: PASS") return "PASS";
  if (first.startsWith("VERDICT: FAIL")) return "FAIL";
  if (first.startsWith("VERDICT: UNVERIFIED")) return "UNVERIFIED";
  return "other";
}

const sumKnown = (usages, field) =>
  usages.length && usages.every((usage) => usage[field] !== UNKNOWN)
    ? usages.reduce((total, usage) => total + usage[field], 0)
    : UNKNOWN;
const clip = (value, length = 400) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, length);
const isCustom = (entry, type, customType) => entry?.type === type && entry.customType === customType;
const milliseconds = (from, to) => {
  const span = Date.parse(to) - Date.parse(from);
  return Number.isFinite(span) && span >= 0 ? span : UNKNOWN;
};

/**
 * The final sign-off of a review session: the driver's one `delegate` to `review` and what the gate recorded next.
 * Usage is the governed child's own, from the ledger (two executions when pi-daddy retried a failed reviewer once).
 */
function observeSignoff(entries, ledger, ended) {
  const at = entries.findIndex(
    (entry) =>
      entry?.type === "message" && entry.message?.role === "toolResult" && entry.message.toolName === "delegate",
  );
  const children = ledger.children;
  const usages = children.map((child) => readUsage(child.terminal ? child.usage : null));
  const facts = {
    model: children.at(-1)?.model ?? null,
    thinking: ledger.thinking ?? null,
    attempts: children.length,
    usage: { tokens: sumKnown(usages, "tokens"), costUsd: sumKnown(usages, "costUsd") },
  };
  if (at < 0) {
    // The request was never held for sign-off, or the session ended first: the reviewer was not asked.
    const hold = entries.findLast((entry) => isCustom(entry, "custom_message", FINAL_REVIEW_REQUIRED_MESSAGE));
    const why = ended.timedOut
      ? "the session reached its time limit before a sign-off review was started"
      : hold
        ? "pi-daddy held the request for sign-off and no review was started"
        : "pi-daddy did not hold the request for a final sign-off, so no review was started";
    return { ...facts, verdict: "unavailable", why, stated: "none", text: "", wallMs: UNKNOWN };
  }
  const result = entries[at].message;
  const details = result.details && typeof result.details === "object" ? result.details : {};
  const answered = details.final?.state === "complete" && typeof details.final.text === "string";
  const text = answered ? details.final.text : "";
  const observed = {
    ...facts,
    stated: statedVerdict(text),
    text,
    wallMs: Number.isFinite(result.durationMs) ? result.durationMs : UNKNOWN,
  };
  const after = entries.slice(at + 1);
  if (after.some((entry) => isCustom(entry, "custom", FINAL_REVIEW_PASSED_ENTRY)))
    return { ...observed, verdict: "PASS", why: "pi-daddy accepted the sign-off and recorded its receipt" };
  const gate = after.find(
    (entry) =>
      isCustom(entry, "custom_message", FINAL_REVIEW_REQUIRED_MESSAGE) ||
      isCustom(entry, "custom_message", FINAL_REVIEW_BLOCKED_MESSAGE),
  );
  const reason = gate?.details?.reason;
  if (reason === SIGNOFF_REASONS.blockers) return { ...observed, verdict: "FAIL", why: reason };
  if (reason === SIGNOFF_REASONS.unconfirmed) return { ...observed, verdict: "UNVERIFIED", why: reason };
  // The reviewer's own failure, as the delegation reported it: a refusal, a provider error, a timeout.
  const failure = clip(details.reason ?? details.refusal?.message ?? (result.isError ? result.content?.[0]?.text : ""));
  if (!answered) {
    const why = failure || (gate ? String(reason) : "the session ended before pi-daddy recorded the review's outcome");
    return { ...observed, verdict: "unavailable", why };
  }
  if (!gate) {
    const why = ended.timedOut
      ? "the session reached its time limit before pi-daddy recorded the review's outcome"
      : "the session ended before pi-daddy recorded the review's outcome";
    return { ...observed, verdict: "unavailable", why };
  }
  // A reviewer answered and the gate took it neither as a pass nor as blockers; `why` is the gate's own reason.
  return { ...observed, verdict: "no-verdict", why: String(reason ?? "pi-daddy gave no reason") };
}

/**
 * The automatic cold review of a review session: its one model call (`pi-daddy:model-usage:v1`, purpose
 * `cold-review`) and what pi-daddy did with the answer. A pass leaves no text beyond the verdict line, which is the
 * only answer pi-daddy takes as a pass; blockers are kept as pi-daddy keeps them, the first 2,500 characters.
 */
function observeCold(entries, ended) {
  const records = entries.filter(
    (entry) => isCustom(entry, "custom", MODEL_USAGE_ENTRY) && entry.data?.purpose === "cold-review",
  );
  const started = records.find((entry) => entry.data.kind === "started");
  const call = records.find((entry) => entry.data.kind === "call");
  const usage = call && !call.data.usageUnavailable ? readUsage(call.data.usage) : readUsage(null);
  const facts = {
    model: typeof call?.data.model === "string" ? call.data.model : null,
    thinking: null,
    attempts: started ? 1 : 0,
    usage,
    wallMs: started && call ? milliseconds(started.timestamp, call.timestamp) : UNKNOWN,
  };
  const blockers = entries.find((entry) => isCustom(entry, "custom_message", COLD_REVIEW_BLOCKERS_MESSAGE));
  if (blockers) {
    const content = typeof blockers.content === "string" ? blockers.content : "";
    const text = coldReviewFeedback(content) ?? content;
    return {
      ...facts,
      verdict: "FAIL",
      why: "pi-daddy sent the review's answer back as blockers",
      stated: statedVerdict(text),
      text,
    };
  }
  const unavailable = entries.find(
    (entry) => isCustom(entry, "custom", REVIEW_UNAVAILABLE_ENTRY) && entry.data?.purpose === "cold-review",
  );
  if (unavailable) {
    const why = `pi-daddy recorded the review as unavailable: ${unavailable.data.reason}${unavailable.data.detail ? ` (${clip(unavailable.data.detail, 300)})` : ""}`;
    return { ...facts, verdict: "unavailable", why, stated: "none", text: "" };
  }
  if (call) {
    // The call ended, nothing was sent back and nothing was recorded as unavailable: pi-daddy read a pass. Its notes
    // and request conflict, when it gave any, are what pi-daddy showed the user (decision 2026-12-04).
    const notes = entries.find((entry) => isCustom(entry, "custom_message", COLD_REVIEW_NOTES_MESSAGE));
    const remarks = typeof notes?.content === "string" ? notes.content.replace(/^Automatic review passed\.\n?/, "") : "";
    const text = remarks ? `VERDICT: PASS\n${remarks}` : "VERDICT: PASS";
    return {
      ...facts,
      verdict: "PASS",
      why: "pi-daddy took the review's answer as a pass",
      stated: statedVerdict(text),
      text,
    };
  }
  const why = started
    ? ended.timedOut
      ? "the session reached its time limit while the review was running"
      : "the review call started and its end was never recorded"
    : "pi-daddy started no automatic review of this change";
  return { ...facts, verdict: "unavailable", why, stated: "none", text: "" };
}

/** The thinking level pi-daddy started the last governed child on, from its ledger records. */
function ledgerThinking(path) {
  const level = jsonLines(path)
    .map((line) => (line?.body && typeof line.body === "object" ? line.body : line))
    .filter((body) => body?.event === "child_lifecycle")
    .map((body) => body.thinkingLevel?.level)
    .findLast((value) => typeof value === "string");
  return level ?? null;
}

/**
 * Read one review session. `process` is how the session's own process ended (runProcess's result). The result
 * names the variant and never a candidate.
 */
export function observeReview({ variant, sessionFile, ledgerPath, process = {} }) {
  if (process.spawnError) {
    return {
      ...{ variant, verdict: "unavailable", why: `Pi could not be started: ${clip(process.spawnError)}` },
      ...{ stated: "none", text: "", model: null, thinking: null, attempts: 0 },
      ...{ usage: readUsage(null), wallMs: UNKNOWN, textClipped: false },
    };
  }
  const entries = jsonLines(sessionFile);
  const ended = { timedOut: process.timedOut === true };
  const observed =
    variant === "signoff"
      ? observeSignoff(entries, { ...readLedger(ledgerPath), thinking: ledgerThinking(ledgerPath) }, ended)
      : observeCold(entries, ended);
  return {
    variant,
    ...observed,
    // pi-daddy keeps 2,500 characters of a cold review's blockers; a text of that length was probably longer.
    textClipped: variant === "cold" && observed.text.length >= 2500,
  };
}
