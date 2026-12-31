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
/** What the user's own words say about a review of the work. */
export type ReviewWish = "asked" | "mentioned" | "refused" | "none";
const REVIEW_WORD = /\breview(?:s|ed|er|ers|ing)?\b|\bsecond opinion\b/i;
/** Between two clauses. Not a dot in a file name; "built and reviewed" and "so far" stay together. */
const CLAUSE_BREAK =
  /[.!?;:,](?=\s|$)|[\n()]|\s[-–—+&/]\s|\s(?=(?:and|but|then|so|or|because|und|aber|dann)\s(?!reviewed\b|far\b))/i;
/** What may come before an instruction: "then please", "can you", "I'd like you to", "once it works". */
const LEAD = new RegExp(
  "^[^\\w'\"`“‘]*(?:(?:and|but|then|so|or|und|aber|dann|please|pl[sz]|bitte|also|just|now|first|\\w+ly|afterwards|next|instead|" +
    "you(?: can| could| should| must)?|(?:can|could|would|will) (?:you|I|we|someone)|(?:I )?(?:need|have) to|let['’]s|" +
    "(?:I|we)(?:['’]d| would)? (?:want|need|like) you to|(?:be sure|remember|(?:don['’]?t|do not|never) forget) to|" +
    "make sure(?: to| that)?|this time|(?:at|in) the end|(?:when|once) (?:(?:you|it|that|all|everything)(?:['’]| )\\w+ ?)?(?:done|finished|ready)?)\\s+)*",
  "i",
);
/** After "a review". Another noun there ("a review page", "the review score") makes it a part of the product. */
const END =
  "(?=$| (?:of|by|from|for|before|after|when|once|until|at|on|in|with|that|to|first|again|please|too|now|this|" +
  "afterwards|here|if|myself|machen|davon|nötig|needed|necessary|required)\\b)";
const WORDS = "(?:(?!(?:of|in|for|to|from|on|with|without|until|before|that|who|not|skip)\\b)\\S+ ){0,4}?";
const A_REVIEW =
  `${WORDS}(?:(?:\\w+-)?review(?:er)?(?: agent| step| report)?|second opinion|two reviews|reviews(?= from \\w+ agents)|` +
  `(?<=\\b(?:do|get|run) )one)${END}`;
const AN_AGENT = "(?:(?:an?|another|the) (?:[\\w-]+ )?(?:agent|reviewer|model)|someone(?: else)?)";
const THE_WORK =
  "(?:it|this|that|them|everything|(?:the|your|my|our|all|any)(?: [\\w-]+)?? (?:code|changes?|diff|pr|patch|result|work|fix))\\b";
const WE = "(?:(?:I|we|it|this|that)(?:['’](?:ll|d)| will| would)? )?";
const NOT = "(?:(?:I|we) )?(?:do not|don['’]?t|never|can(?:not|['’]?t)|must not|nothing|no|nicht)";
const DELIVER = "(?:merg|commit|push|ship|releas|deploy|deliver|finish|stop)\\w*";
/** "fix the login form": a piece of work. Not "show the order", "add a product", "fix cards": those may have a review. */
const WORK =
  `(?:implement|build|fix|refactor|rework|add|write|create|change|rename|migrate|port|do(?= (?:it|th\\w+) )|${DELIVER}) ` +
  "(?:(?!(?:an?|each|every|of|in|on|for|from|when|that)\\b)\\S+ ){1,5}?(?<!\\w[^\\Wsiu]s )";
const starts = (ways: string[]) => new RegExp(`^(?:${ways.join("|")})`, "i");
/** How a clause starts that asks for a review of the work. */
const ASKS = starts([
  // "review it", "review src/foo.ts"; not "review.ts crashes", "Review form does not submit", "Review comments: ..."
  "(?:(?:mind|start) reviewing|(?:do |help (?:me )?)?(?:re-?)?review)\\b(?![-_\\\\]|\\.\\w|/\\S*[./]| (?:comments?|feedback|" +
    "findings|notes)$| found\\b|(?: (?!the|my|what|how)[\\w-]+){1,2} (?:is|are|does|has|can|should|must|shows|fails|\\w+n['’]t)\\b)",
  // "do a final review", "it needs review", "finish with a review", "use a reviewer agent", "get a second opinion"
  `(?:do|run|start|perform|make|get|have|give|request|ask (?:${AN_AGENT} )?for|${WE}(?:needs?|want|like)|use|spawn|mach|` +
    `(?:(?:start|(?:double-)?check|${DELIVER}) ${WORDS})?with) ${A_REVIEW}`,
  // "implement the export with a final review at the end"; not "fix the card with a review that has no author"
  `${WORK}with ${A_REVIEW}(?=$| (?:at the end|before|after|when|once|afterwards)\\b| (?:by|from) ${AN_AGENT}| of ${THE_WORK})`,
  // "a code review please", "just a quick review of the diff"
  `(?:(?:an?|ein|code|pr|peer|quick|final|full) )*review (?:please|machen|of ${THE_WORK})`,
  // "have the change reviewed", "I want this reviewed before I merge", "it's reviewed"
  `${WE}(?:have|get|want|need|let|it['’]s) (?:\\S+ ){0,7}?reviewed${END}`,
  // "let another agent review it", "make the reviewer check the tests"
  `(?:have|let|get|ask|make|need) ${AN_AGENT} (?:to )?(?:review|check|look|go over)\\b`,
  // "never merge without a review", "don't stop until a reviewer approves", "don't skip the review"
  `${NOT} (?:\\w+ ){0,3}?(?:(?:skip|forget) ${A_REVIEW}|ohne review|` +
    `${DELIVER} (?:\\S+ ){0,4}?(?:without|until|before) (?:\\S+ ){0,4}?review)`,
  // "we will ship after a review", "after the review, commit", "let me know when the review is done"
  `${WE}${DELIVER} (?:\\S+ ){0,4}?(?:after|once|when) (?:\\S+ ){0,3}?review(?:ed)?${END}`,
  `(?:after|${WE}wait for|let me know when) the review(?: is done)?$`,
]);
/** How a clause starts that turns one down, or in which the user does it. */
const REFUSES = starts([
  // "no review needed", "skip the review", "there is no need to have it reviewed", "leave the review to me"
  `(?:there is |${WE}needs? )?(?:no|kein|skip|leave|never mind|no need (?:for|to)) (?!(?:a )?second)${WORDS}` +
    `(?:\\w+-)?review(?:s|er|ed)?${END}|not a review\\b`,
  // "without a review", "fix the typo without a code review"; not "hide the product without a review"
  `(?:\\w+ (?:(?:it|this|that) )?|${WORK})?(?:without|ohne) ${WORDS}review${END}`,
  // "don't review it", "this doesn't need a review", "you don't need to review it", "do not start a reviewer"
  `${WE}(?:do(?:es)? not|do(?:es)?n['’]?t|need not|never|nobody needs) (?:(?:need|have|want|to|be|run|start|do|use|ask for|bother with|spend time on|` +
    `an?|any|the|this|code|further) )*review(?:s|er|ers|ed)?(?: ${THE_WORK}|${END})`,
  // "a review is not necessary", "review not needed"
  "(?:an? |the )?reviews? (?:is |are )?(?:not|isn['’]?t|aren['’]?t) (?:needed|necessary|required)",
  // "I'll review it myself", "let me review it", "we will do the review"
  "(?:I|we|let me)(?:['’](?:ll|d)|['’]m going| will| can| want| would)?(?: like| rather)?(?: to)? " +
    `(?:do the review\\b|review(?: ${THE_WORK}|$))`,
]);
/**
 * Reads the user's own request clause by clause. One that starts with a review as the thing to do ("review it", "have it
 * reviewed", "never merge without a review") asks for it; one that starts by turning it down ("no review needed", "I'll
 * review it myself") refuses it. Every other use of the word ("add a reviewer field", "products without reviews") only
 * mentions it: the model may start one review, none is demanded. A review command always asks.
 */
export function reviewWish(text: string): ReviewWish {
  if (!REVIEW_WORD.test(text)) return "none";
  if (/(?:^|\s)\/(?:skill:review|principal-review-branch)/i.test(text)) return "asked";
  const clauses = text.split(CLAUSE_BREAK).map((clause) => clause.replace(LEAD, "").replace(/\s+/g, " ").trim());
  const left = clauses.filter((clause) => !REFUSES.test(clause));
  if (left.some((clause) => ASKS.test(clause))) return "asked";
  return left.length < clauses.length ? "refused" : "mentioned";
}
/** Whether the user's own request asks for a review of the work, so that the delivery is held until one ran. */
export const asksForReview = (text: string): boolean => reviewWish(text) === "asked";
/**
 * Review rounds the model may start: by the size it stated, one when it stated none, and one at any size when the
 * user's request speaks of a review. (A refused review is none: review-budget.ts.)
 */
export const reviewRoundLimit = (size: TaskSize | undefined, requested: boolean) =>
  requested || !size ? 1 : REVIEW_ROUNDS_BY_SIZE[size];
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
