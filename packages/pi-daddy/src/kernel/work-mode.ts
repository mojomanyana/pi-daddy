/**
 * The work mode (AGENTS.md decision of 2026-12-11). Standard: the guards, and a review only when asked for. Ambitious:
 * Standard with the verify review on every change of REVIEW_MIN_FILES files or REVIEW_MIN_LINES lines. This data
 * never participates in execution authority or task identity.
 */
export { ENV_WORK_MODE } from "./env-names.ts";
/**
 * The emphases Ambitious took until 2.0.0. A stored selection that names some still parses; they are dropped, since
 * none was ever measured to help (decision 2026-12-11).
 */
export const WORK_MODE_EMPHASES = ["speed", "altitude", "depth", "range"] as const;
export type WorkModeEmphasis = (typeof WORK_MODE_EMPHASES)[number];
export interface WorkModeSelection {
  mode: "standard" | "ambitious";
  /** Always empty since 2.0.0; kept so a selection stored by an earlier version reads the same. */
  emphases: WorkModeEmphasis[];
}
export interface WorkModeSnapshot {
  available: boolean;
  selection: WorkModeSelection;
  nextRequest?: WorkModeSelection;
  active?: WorkModeSelection;
  inherited: boolean;
  note?: string;
}
export const standardWorkMode = (): WorkModeSelection => ({ mode: "standard", emphases: [] });

/** Accept only bounded enumerated data. No arbitrary prompt can enter through stored state or transport. */
export function parseWorkMode(value: unknown): WorkModeSelection | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => key !== "mode" && key !== "emphases")) return;
  if (input.mode !== "standard" && input.mode !== "ambitious") return;
  const choices = input.emphases;
  if (!Array.isArray(choices) || choices.length > WORK_MODE_EMPHASES.length) return;
  if (choices.some((item) => !WORK_MODE_EMPHASES.includes(item as WorkModeEmphasis))) return;
  if (new Set(choices).size !== choices.length) return;
  if (input.mode === "standard" && choices.length > 0) return;
  return { mode: input.mode, emphases: [] };
}

export function workModeLabel(value: WorkModeSelection): string {
  return value.mode === "standard" ? "Standard" : "Ambitious (verify on every change)";
}

export const TASK_SIZES = ["small", "medium", "large"] as const;
export type TaskSize = (typeof TASK_SIZES)[number];

/** The last `Size: small|medium|large` line in a text, tolerating Markdown emphasis; undefined when none. */
export function statedTaskSize(text: string): TaskSize | undefined {
  let found: TaskSize | undefined;
  for (const match of text.matchAll(/^[\s>*_`-]*size[*_`]*\s*:\s*[*_`]*\s*(small|medium|large)\b/gim))
    found = match[1].toLowerCase() as TaskSize;
  return found;
}

/**
 * Whether a reply only states the size and what the model is about to do: a `Size:` line, a first-person plan
 * ("I'll", "I will", "let me", ...), and no question to the user at its end; or nothing but the size line, with at
 * most a parenthesised reason and a list under it. A request whose only reply is this, with no tool run, has not
 * started; pi-daddy sends it on once (AGENTS.md decisions 2026-12-04 and 2026-12-05). In the first Luna run, 3 of 76
 * Ambitious sessions ended on such a reply and failed; no Standard or plain-Pi session did. In the 2026-12-05 run one
 * more ended on a reply of just `Size: small`.
 */
export function announcedPlanOnly(text: string): boolean {
  if (!statedTaskSize(text)) return false;
  const lines = text.split("\n").filter((line) => line.trim());
  if (/\?[\s*_`)]*$/.test(lines.at(-1) ?? "")) return false;
  // Nothing but the size line, perhaps with a list under it: the 2026-12-05 run had a reply of just `Size: small`.
  if (lines.some((line) => SIZE_ONLY.test(line)) && lines.every((line) => SIZE_ONLY.test(line) || LIST_LINE.test(line)))
    return true;
  return /\b(i['’]ll|i will|i am going to|i['’]m going to|let me|i['’]m about to)\b/i.test(text);
}
/** A line that states the size and at most a parenthesised reason. */
const SIZE_ONLY = /^[\s>*_`-]*size[*_`]*\s*:\s*[*_`]*\s*(?:small|medium|large)\b[*_`]*\s*(?:\([^)]*\))?[\s.*_`]*$/i;
/** A `Done when` heading or a bullet or numbered item. */
const LIST_LINE = /^[\s>#*_`-]*done when\b|^\s*(?:[-*•+]|\d{1,2}[.)])\s+/i;

/** Child units a delegation tool call would start; undefined for every other tool. */
export function delegationUnits(toolName: string, input: unknown): number | undefined {
  const args = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const count = (value: unknown) => (Array.isArray(value) ? Math.max(1, value.length) : 1);
  if (toolName === "delegate" || toolName === "quick_review") return 1;
  if (toolName === "delegate_all") return count(args.children);
  if (toolName === "delegate_tournament") return count(args.approaches);
  return undefined;
}

/**
 * Reviews the model may start itself during the work, by the size it stated, in either mode (decisions of 2026-12-03
 * and 2026-12-11): one for large work, none below. The verify review Daddy asks for at the end is not a round;
 * final-review.ts bounds it.
 */
export const REVIEW_ROUNDS_BY_SIZE: Record<TaskSize, number> = { small: 0, medium: 0, large: 1 };
/**
 * With verify on by its switch or in Ambitious, a change below both gets no review. Lines are lines added plus lines
 * removed (final-review.ts).
 */
export const REVIEW_MIN_FILES = 2;
export const REVIEW_MIN_LINES = 60;
/**
 * Whether the user's own request asks for a review: it contains the word review, reviews, reviewed, reviewer,
 * reviewers or reviewing as a whole word, in any case ("preview" and "review_queue" do not count). Deliberately
 * narrow and literal, so the rule can be stated to a user in one sentence.
 */
export function asksForReview(text: string): boolean {
  return /\breview(?:s|ed|er|ers|ing)?\b/i.test(text);
}
/** Review rounds the model may start: by size, and one at any size when the user's request itself asks for a review. */
export const reviewRoundLimit = (size: TaskSize | undefined, requested: boolean) =>
  Math.max(size ? REVIEW_ROUNDS_BY_SIZE[size] : 0, requested ? 1 : 0);
const REVIEW_AGENTS = new Set(["review", "review-perf", "review-security"]);
/** Whether a tool call starts a review round: a review delegate, a parallel call with one, or a review quick_review. */
export function startsReviewRound(toolName: string, input: unknown): boolean {
  const args = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const reviews = (item: unknown) =>
    Boolean(item && typeof item === "object" && REVIEW_AGENTS.has(String((item as { agent?: unknown }).agent)));
  if (toolName === "delegate") return reviews(args);
  if (toolName === "delegate_all") return Array.isArray(args.children) && args.children.some(reviews);
  if (toolName === "quick_review") return args.role === "review";
  return false;
}

/**
 * A review the model started past its rounds. `verify` says whether Daddy will ask for the verify review of the
 * delivered change itself (its switch, Ambitious, or a request that asks for a review).
 */
export function reviewRoundRefusal(toolName: string, used: number, verify: boolean): string {
  const signoff = verify
    ? " Daddy asks for one final verify review of the delivered change; do not start your own. When Daddy asks, run " +
      "it as one `delegate` to `review` in this checkout."
    : "";
  return used
    ? `${toolName} did not run: this request already had ${used} review round${used === 1 ? "" : "s"}, all it ` +
        "allows. Do not start another review. Fix only the verified blockers the last review reported, rerun the " +
        `affected tests, and list its remaining findings in your final reply.${signoff}`
    : `${toolName} did not run: a review during the work is for large work, or one when the user's request asks ` +
        `for a review.${signoff} Do not call this again: finish the work, run the covering tests and give your final ` +
        "reply.";
}

/** A complete sign-off review of this request passed: later changes get a check of only what changed, not a review. */
export function reviewAfterPassRefusal(toolName: string): string {
  return (
    `${toolName} did not run: a complete independent sign-off review of this request already passed. Do not start ` +
    "another review. Rerun the affected tests and give your final reply. If you changed code since that review, " +
    "Daddy asks one reviewer to check only the changed files."
  );
}
