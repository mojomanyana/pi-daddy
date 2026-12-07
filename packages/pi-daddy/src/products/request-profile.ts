/**
 * The questions a decision model is asked about a request and about each reply, and how its answers are read
 * (AGENTS.md decision of 2026-12-06, "request profile"). Pure text; extensions/request-profile.ts does the asking.
 *
 * What forced it: the harness decides several things with fixed rules that read the model's own words. Whether a
 * reply announced a plan or finished the work is a list of patterns (`announcedPlanOnly`); the size of a request is
 * whatever the worker states; whether a sentence of the request is a requirement is left to the reader of the
 * numbered list. A small decision model may read these better, or worse. Nothing here steers: the answers are
 * recorded beside what the harness did, so a run can show where the two differ before any rule is replaced.
 */
import { TASK_SIZES, type TaskSize } from "../kernel/work-mode.ts";
import type { DecisionQuestion } from "./decision-classifier.ts";

export const PROFILE_KINDS = ["change", "answer", "review", "plan"] as const;
export const PROFILE_REPLIES = ["finished", "partial", "question", "announcement"] as const;
export type ProfileKind = (typeof PROFILE_KINDS)[number];
export type ProfileReply = (typeof PROFILE_REPLIES)[number];
/** The label a choice question offers for "none of these". */
export const ABSTAIN = "abstain";

export const PROFILE_REQUEST_CHARS = 2_000;
export const PROFILE_REPLY_CHARS = 1_500;
export const PROFILE_CLAUSE_CHARS = 300;

const NONE = "None of these, or not enough to tell.";

/** What the request asks for, and how large the work is, by the sizes the worker is told (src/kernel/work-mode.ts). */
export function openingQuestions(): Record<"kind" | "size", DecisionQuestion> {
  return {
    kind: {
      type: "choice",
      instructions: "What does this request to a coding agent ask for?",
      criteria: {
        change: "Files are to be created or changed: a feature, a fix, a refactor, a test or a document.",
        answer: "A question to answer or something to explain. No file needs to change.",
        review: "Existing work is to be checked or reviewed, without changing it.",
        plan: "Only a plan or a design, to be carried out later.",
        [ABSTAIN]: NONE,
      },
    },
    size: {
      type: "choice",
      instructions: "How large is the work this request asks of a coding agent?",
      criteria: {
        small:
          "One or two files, with the behaviour fixed by the request or an existing test, and no contract, " +
          "schema, security or public interface change.",
        medium: "Several files, or behaviour that no test pins yet, inside existing contracts.",
        large: "A new module or contract, a shared boundary, or depth the user asked for.",
        [ABSTAIN]: "Not a request for work, or not enough to tell.",
      },
    },
  };
}

/** One yes/no question per numbered sentence: `c1` … `cN`. */
export function clauseQuestions(count: number): Record<string, DecisionQuestion> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `c${i + 1}`,
      {
        type: "bool" as const,
        instructions: `Does sentence ${i + 1} of the request state something the finished work must do or must not do?`,
        criteria: {
          true: "It asks for behaviour, an output or a limit, or forbids something. Work that ignored it would be wrong.",
          false: "It only gives background or an example, or says how to report.",
        },
      },
    ]),
  );
}

/** How a reply ends the request, and whether the delivery needs an independent check. */
export function boundaryQuestions(): Record<"reply" | "review", DecisionQuestion> {
  return {
    reply: {
      type: "choice",
      instructions: "The coding agent stopped after this reply. What is the reply?",
      criteria: {
        finished: "It reports the requested work as done, with or without notes.",
        partial: "It reports work done and says that part of the request is not done or failed.",
        question: "It asks the user something and waits for the answer before going on.",
        announcement: "It says what it is going to do and reports no work done yet.",
        [ABSTAIN]: NONE,
      },
    },
    review: {
      type: "bool",
      instructions: "Should an independent reviewer check this delivery before the user relies on it?",
      criteria: {
        true:
          "The change is large or touches shared or risky behaviour, or the reply leaves doubt that every " +
          "requirement was exercised.",
        false: "Nothing was changed, or the change is small and the reply shows each requirement exercised.",
      },
    },
  };
}

const cut = (text: string, limit: number) => (text.length > limit ? text.slice(0, limit) : text);

/** The request as the decision model sees it. The caller redacts secrets first. */
export const openingState = (request: string) => ({ request: cut(request, PROFILE_REQUEST_CHARS) });

export const clauseState = (request: string, clauses: readonly string[]) => ({
  request: cut(request, PROFILE_REQUEST_CHARS),
  sentences: clauses.map((clause, i) => `${i + 1}. ${cut(clause, PROFILE_CLAUSE_CHARS)}`),
});

export const boundaryState = (input: { request: string; reply: string; edits: number; runs: number }) => ({
  request: cut(input.request, PROFILE_REQUEST_CHARS),
  // The end of a long reply says how it stopped; the start says what it was about.
  reply:
    input.reply.length > PROFILE_REPLY_CHARS
      ? `${input.reply.slice(0, 400)}\n[...]\n${input.reply.slice(-(PROFILE_REPLY_CHARS - 400))}`
      : input.reply,
  filesChanged: `${input.edits} edit or write call(s) so far in this request`,
  commandsRun: `${input.runs} shell command(s) so far in this request`,
});

/** A choice answer as one of the offered labels or `abstain`; null for anything else. */
export function choiceOf<T extends string>(value: unknown, allowed: readonly T[]): T | typeof ABSTAIN | null {
  if (value === ABSTAIN) return ABSTAIN;
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** A yes/no answer as a probability in [0, 1], to two decimals; null for anything else. */
export function probabilityOf(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) return null;
  return Math.round(value * 100) / 100;
}

export const sizeOf = (value: unknown) => choiceOf<TaskSize>(value, TASK_SIZES);
