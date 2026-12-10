/** Optional working-style guidance. This data never participates in execution authority or task identity. */
export { ENV_WORK_MODE } from "./env-names.ts";
import { CONTRACT_GUIDANCE } from "./contract.ts";
export const WORK_MODE_EMPHASES = ["speed", "altitude", "depth", "range"] as const;
export type WorkModeEmphasis = (typeof WORK_MODE_EMPHASES)[number];
export interface WorkModeSelection {
  mode: "standard" | "ambitious";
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
export const WORK_MODE_LABELS: Record<WorkModeEmphasis, string> = {
  speed: "Faster delivery",
  altitude: "Better outcome",
  depth: "Deeper proof",
  range: "Broader approaches",
};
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
  return {
    mode: input.mode,
    emphases: WORK_MODE_EMPHASES.filter((item) => choices.includes(item)),
  };
}

export function workModeLabel(value: WorkModeSelection): string {
  return value.mode === "standard"
    ? "Standard (current behavior)"
    : `Ambitious · ${value.emphases.length ? value.emphases.map((key) => WORK_MODE_LABELS[key]).join(" + ") : "balanced"}`;
}

const emphases: Record<WorkModeEmphasis, string> = {
  speed:
    "Faster delivery: simplify the approach, reuse valid evidence and completed work, and parallelize useful independent work when worthwhile.",
  altitude:
    "Better outcome: examine the purpose behind the requested artifact and consider a better route to the agreed outcome.",
  depth:
    "Deeper proof: challenge important assumptions using raw evidence, suitable professional instruments and a small decisive experiment.",
  range:
    "Broader approaches: borrow a useful technique from another discipline when it changes the method or result; choose concrete methods, not expert personas.",
};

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

/**
 * Child units an Ambitious parent request may start, by the size the model stated. A request with no stated size
 * is treated as medium, so forgetting the line never removes delegation. `undefined` adds no cap beyond fanout.
 */
export const AMBITIOUS_CHILDREN_BY_SIZE: Record<TaskSize, number | undefined> = {
  small: 0,
  medium: 2,
  large: undefined,
};

/** Child units a delegation tool call would start; undefined for every other tool. */
export function delegationUnits(toolName: string, input: unknown): number | undefined {
  const args = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const count = (value: unknown) => (Array.isArray(value) ? Math.max(1, value.length) : 1);
  if (toolName === "delegate" || toolName === "quick_review") return 1;
  if (toolName === "delegate_all") return count(args.children);
  if (toolName === "delegate_chain") return count(args.steps);
  if (toolName === "delegate_tournament") return count(args.approaches);
  return undefined;
}

/** Review rounds per root request in either mode, counting the automatic cold review; the most any size allows. */
export const MAX_REVIEW_ROUNDS = 2;
/**
 * Review rounds by the size the model (or the prompt) stated: in Ambitious, and in Standard whenever sign-off cannot
 * follow the delivered change (below). A request with no stated size keeps MAX_REVIEW_ROUNDS. The final sign-off
 * review Daddy asks for is not a round; final-review.ts bounds it.
 */
export const REVIEW_ROUNDS_BY_SIZE: Record<TaskSize, number> = { small: 0, medium: 1, large: MAX_REVIEW_ROUNDS };
export const reviewRoundLimit = (size: TaskSize | undefined) =>
  size ? REVIEW_ROUNDS_BY_SIZE[size] : MAX_REVIEW_ROUNDS;

/**
 * Standard gives a delivered change one independent check, the final sign-off review, and Daddy asks for it when the
 * change is at least REVIEW_MIN_FILES files or REVIEW_MIN_LINES changed lines (AGENTS.md decision of 2026-12-03). So
 * review rounds during the work are for large work only; small, medium and unsized requests have none.
 */
export const STANDARD_REVIEW_ROUNDS_BY_SIZE: Record<TaskSize, number> = { small: 0, medium: 0, large: 1 };
/**
 * A change below both gets no automatic review. The cold review counts lines of diff text; Standard's sign-off
 * counts lines added plus lines removed (final-review.ts).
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
/** Standard's review rounds: by size, and one at any size when the user's request itself asks for a review. */
export const standardReviewRoundLimit = (size: TaskSize | undefined, requested: boolean) =>
  Math.max(size ? STANDARD_REVIEW_ROUNDS_BY_SIZE[size] : 0, requested ? 1 : 0);
const REVIEW_AGENTS = new Set(["review", "review-perf", "review-security"]);

/**
 * Whether a tool call starts a review round: a `delegate` to a review definition, a `delegate_all` or `delegate_chain`
 * with one (parallel reviewers are one round), or `quick_review` in its review role.
 */
export function startsReviewRound(toolName: string, input: unknown): boolean {
  const args = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const reviews = (item: unknown) =>
    Boolean(item && typeof item === "object" && REVIEW_AGENTS.has(String((item as { agent?: unknown }).agent)));
  if (toolName === "delegate") return reviews(args);
  if (toolName === "delegate_all") return Array.isArray(args.children) && args.children.some(reviews);
  if (toolName === "delegate_chain") return Array.isArray(args.steps) && args.steps.some(reviews);
  if (toolName === "quick_review") return args.role === "review";
  return false;
}

export function reviewRoundRefusal(toolName: string, used: number, size?: TaskSize): string {
  const limit = reviewRoundLimit(size);
  const allows = size
    ? `\`Size: ${size}\` allows ${limit} review round${limit === 1 ? "" : "s"} per request`
    : `a request allows ${limit} review rounds`;
  return (
    `${toolName} did not run: this request already had ${used} review round${used === 1 ? "" : "s"} and ${allows} ` +
    "(the automatic review counts as one). Do not start another review. " +
    (used
      ? "Fix only the verified blockers the last review reported, rerun the affected tests, and list its remaining " +
        "findings in your final reply. "
      : "Edit directly and run the covering test. ") +
    "A final sign-off review that Daddy asks for is still allowed." +
    (size && size !== "large" ? " If the task is bigger, state the new size on its own line and call again." : "")
  );
}

/**
 * Standard's refusal of a review round says what happens instead, so the model finishes rather than retrying. Unlike
 * reviewRoundRefusal it does not say how to restate the size: in the 2026-12 benchmark runs a Standard session
 * typically started its own review, and a refusal that names the way around it would be followed there.
 */
export function standardReviewRoundRefusal(toolName: string, used: number, signoffOff = false): string {
  // With the sign-off switched off (feature `nosignoff`) no review follows, so the refusal does not promise one.
  const rounds =
    `${toolName} did not run: this request already had ${used} review round${used === 1 ? "" : "s"}, all Standard ` +
    "allows (the automatic review counts as one). Do not start another review. Fix only the verified blockers " +
    "the last review reported, rerun the affected tests, and list its remaining findings in your final reply.";
  if (signoffOff)
    return used
      ? rounds
      : `${toolName} did not run: the sign-off review is switched off in this session, and Standard starts no other ` +
          "review of a change this size. Do not call this again: finish the work, run the covering tests and give " +
          "your final reply.";
  const signoff =
    `Daddy asks for one final sign-off review when the change is large enough (${REVIEW_MIN_FILES} or more files, ` +
    `or ${REVIEW_MIN_LINES} or more changed lines); do not start your own. When Daddy asks, run it as one ` +
    "`delegate` to `review` in this checkout.";
  return used
    ? `${rounds} ${signoff}`
    : `${toolName} did not run: in Standard a delivered change gets one independent check, and Daddy starts it. ` +
        signoff +
        " Do not call this again: finish the work, run the covering tests and give your final reply. A smaller " +
        "change needs no review.";
}

/** A complete sign-off review of this request passed: later changes get a check of only what changed, not a review. */
export function reviewAfterPassRefusal(toolName: string): string {
  return (
    `${toolName} did not run: a complete independent sign-off review of this request already passed. Do not start ` +
    "another review. Rerun the affected tests and give your final reply. If you changed code since that review, " +
    "Daddy asks one reviewer to check only the changed files."
  );
}

/** Ambitious per-request effort bound. Returns a refusal reason, or undefined when the call may run. */
export function ambitiousEffortRefusal(
  size: TaskSize | undefined,
  used: number,
  toolName: string,
  input: unknown,
): string | undefined {
  const units = delegationUnits(toolName, input);
  if (units === undefined) return;
  const effective = size ?? "medium";
  const restate =
    "If the task is bigger than that, or the user asked for this, state the new size on its own line " +
    "(for example `Size: large (user asked for two reviewers)`) and call again.";
  if (toolName === "delegate_tournament" && effective !== "large")
    return `delegate_tournament did not run: Ambitious reserves tournaments for \`Size: large\` work and this request is ${size ? `stated as ${size}` : "unsized, so treated as medium"}. ${restate}`;
  const limit = AMBITIOUS_CHILDREN_BY_SIZE[effective];
  if (limit === undefined || used + units <= limit) return;
  return (
    `${toolName} did not run: ${size ? `\`Size: ${size}\`` : "an unsized request (treated as medium)"} allows ${limit} ` +
    `delegated child${limit === 1 ? "" : "ren"} per request in Ambitious and ${used} already ran; this call needs ${units}. ` +
    (effective === "small" ? "Edit directly and run the covering test. " : "") +
    restate
  );
}

/**
 * Standard is a strict prompt no-op. Concise, non-contradictory guidance for open-weight models. `contract` adds the
 * parent's `Done when:` ask (src/kernel/contract.ts, decision 2026-12-05).
 */
export function workModeGuidance(
  value: WorkModeSelection | undefined,
  role: "parent" | "child",
  options: { contract?: boolean } = {},
): string | undefined {
  if (!value || value.mode === "standard") return;
  const selected = value.emphases;
  const lines = [
    `Working style: ${workModeLabel(value)}.`,
    role === "child"
      ? "Stay strictly within your assigned role and tool ceiling; report concrete evidence."
      : "Own the end-to-end outcome cleanly with zero unnecessary ceremony.",
  ];
  if (role === "parent")
    lines.push(
      "Size the task first and state it on its own line: `Size: small` (one or two files, behaviour fixed by the " +
        "request or an existing test, no contract, schema, security or public API change), `Size: medium` (several " +
        "files, or behaviour no test pins yet, inside existing contracts) or `Size: large` (a new module or contract, " +
        "a shared boundary, or depth the user asked for). Small: edit directly and run the covering test once, " +
        "with no skill file or delegation. Medium: one skill, at most one review. A question needs no size. " +
        "Delegation follows the stated size: none at small, two children at medium or unsized, tournaments only at " +
        "large. Reviews follow it too: none at small, one at medium, two at large. A requested final sign-off review " +
        "is always allowed; after a passing review, a later fix gets a check of only what changed. After a review, " +
        "fix its blockers, rerun the tests and report the rest instead of reviewing again.",
    );
  if (role === "parent" && options.contract) lines.push(CONTRACT_GUIDANCE);
  if (selected.length === 0) {
    lines.push(
      role === "child"
        ? "Balanced ambitious mode: verify root causes, cover edge cases with executable tests, and keep the diff minimal and clean."
        : "Balanced ambitious mode, at large size: add a second reviewer when you can give it a distinct question; " +
            "start a 2-candidate delegate_tournament when competing approaches have a concrete way to judge them; " +
            "run related Skill Harness scenarios on shared skill changes.",
    );
  } else {
    for (const key of selected) lines.push(emphases[key]);
  }
  lines.push("Prove every requirement with actual test/command output; keep reporting concise.");
  return lines.join("\n");
}

/** Adds the guidance as one structured system-prompt section (preserves Pi 1.6 prompt-diff prefix caching). */
export function injectWorkModeGuidance(systemPromptOptions: unknown, guidance: string): void {
  const opts = systemPromptOptions as { forceSystemPrompt?: string; sections?: Record<string, string> } | undefined;
  if (!opts) return;
  if (opts.forceSystemPrompt !== undefined) {
    opts.forceSystemPrompt += `\n\n<pi-daddy-work-mode>\n${guidance}\n</pi-daddy-work-mode>`;
  } else {
    opts.sections = { ...(opts.sections ?? {}), "pi-daddy-work-mode": guidance };
  }
}
