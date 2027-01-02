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
const REVIEW_WORD = /\b(?:ge)?review(?:s|ed|er|ers|ing|e|en|t)?\b|\bsecond opinion\b/i;
const SENTENCE_BREAK = /[.!?;:]+(?=\s|$)|[\n()]/;
/** Between two clauses of a sentence. Not a dot in a file name; "built and reviewed" and "so far" stay together. */
const CLAUSE_BREAK =
  /,(?=\s|$)|\s[-–—+&/]\s|\s(?=(?:and|but|then|so|or|nor|because|und|oder|aber|dann)\s(?!reviewed\b|far\b))/i;
/** What may come before an instruction: "then please", "can you", "I'd like you to", "once it works". */
const LEAD = new RegExp(
  "^[^\\w'\"`“‘]*(?:(?:and|but|then|so|or|nor|und|oder|aber|dann|please|pl[sz]|bitte|also|just|now|first|\\w+ly|afterwards|next|" +
    "instead|danach|anschließend|you(?: can| could| should| must| are required to)?|(?:can|could|would|will) (?:you|I|we|someone)|" +
    "(?:I )?(?:need|have) to|let['’]s|(?:I|we)(?:['’]d| would)? (?:want|need|like|expect|require) (?:you to|to(?= (?:have|get)\\b))|" +
    "(?:I|we) (?:require|expect|insist|demand) that|(?:note|remember) that|" +
    "we (?:can|could|should|must)(?! review)|it would be \\w+ to|(?:I|we)['’]d be \\w+ if you(?: could| would)?|(?:finish|end) by|" +
    "(?:be sure|remember|(?:don['’]?t|do not|never) forget) to|(?:make sure|ensure)(?: to| that)?|this time|" +
    "(?:at|in) the (?:very )?end|am ende|(?:when|once) (?:(?:you|it|that|all|everything)(?:['’]| )\\w+ ?)?(?:done|finished|ready)?)\\s+)*",
  "i",
);
/** A moment in the life of the product, not of the work: "when a ticket is closed", "after a purchase". */
const PRODUCT_MOMENT =
  "(?:when(?:ever)?|if|once|after|before|until|as soon as) (?:(?:an?|each|every|any) " +
  "(?!(?:[\\w-]+ )?(?:build|change|commit|fix|run|step|task|test|phase|deploy\\w*|review\\w*)\\b)|" +
  "(?:the )?(?:customer|user|order|guest)s?\\b)";
/** After "a review". Another noun there ("a review page", "the review score") makes it a part of the product. */
const END =
  `(?! ${PRODUCT_MOMENT})(?=$| (?:(?:of|for)(?! (?:(?:an?|each|every|the|our) )?(?:product|order|customer|user|item)s?\\b)|` +
  "by(?! (?:its |the )?id\\b)|before|after|when|once|until|since|as(?= (?:soon|well|it|this|that)\\b)|at|on|over|with|that|to|" +
  "in(?! (?:the|our) (?!end\\b|background\\b))|" +
  "from(?! (?:the |our )?(?:api|database|server|file|list|table|customer|user|guest)s?\\b)|first|again|please|too|now|this|" +
  "afterwards|here|if|myself|bitte|machen|davon|nötig|needed|necessary|required)\\b)";
const WORDS =
  "(?:(?!(?:of|in|for|to|from|on|with|without|until|before|that|who|not|no|except|keine?|ohne|at|skip|each|per|products?|users?|customers?|" +
  "write|leave|post|submit|read|see|show)\\b)\\S+ ){0,4}?";
const SEVERAL = "(?:two|three|several|both|multiple|[2-9])";
const A_REVIEW =
  `(?:at least )?${WORDS}(?:(?:\\w+-)?review(?:er)?(?: (?:sub-?)?agent| step| report| skill| pass| round)?|second opinion|` +
  `${SEVERAL} (?:[\\w-]+ )?(?:reviews|reviewers|review agents)|reviews(?= from \\w+ agents))${END}`;
const AN_AGENT =
  `(?:(?:at least )?(?:an?|one|another|the|your|${SEVERAL}) (?:[\\w-]+ ){0,2}?(?:(?:sub-?)?agent|reviewer|model)s?|` +
  "some(?:one|body)(?: else| independent)?|(?:claude|opus|sonnet|fable|gemini|codex|gpt)[\\w.-]*|eine[mnr]?(?: \\S+)? (?:agent|reviewer)(?:en)?)";
const THE_WORK =
  "(?:it|this|that|them|everything|anything|es|das|alles|(?:the|your|my|our|all|any|each|every|den|die|der)(?: [\\w-]+){0,2}? " +
  "(?:code|changes?|diff|pr|patch|result|work|fix|implementation|solution|migration|commits?|änderung(?:en)?))\\b";
/** As the subject of a sentence also "this change". */
const THIS_WORK = `(?:${THE_WORK}|(?:this|these) (?:code|changes?|diff|pr|patch|work|fix|migration)\\b)`;
const WE = "(?:(?:I|we|it|this(?: one)?|that)(?:['’](?:ll|d)| will| would| could)? )?";
const NOT = "(?:(?:I|we) )?(?:do not|don['’]?t|never|can(?:not|['’]?t)|must not|nothing|no|nicht)";
const DELIVER = "(?:merg|commit|push|ship|releas|deploy|deliver|finish|stop)\\w*";
/** "the unit tests", "your last change": a part of the work. Not "the order", "the build order". */
const part = (nouns: string) =>
  "(?:(?:the|all|your|our|every|each|any|an?|these|last) ){0,3}(?:(?!(?:I|you|we|it|they|the|all)\\b)[\\w-]+ (?!(?:change|work)s$))??" +
  `(?:${nouns})s?(?=$| (?:is|are|has|have|does|do|gets?|still|fail|pass|work|run|compile|land|goes)(?:e?s|ing)?\\b)`;
const WORK_PART = part(
  "change|fix|work|code|test|build|ci|lint|implementation|task|feature|api|refactoring|migration|step",
);
/** The state of the work: "the tests are green", "it compiles", "you have fixed the lint errors", "done". */
const READY =
  "(?:done|ready|finish(?:es|ed)?|completed?|final|green|fix(?:ed)?|implemented|written|tested|in place|ran|works?|compiles?|builds?|" +
  "runs?|pass(?:es|ed)?)\\b";
const WORK_STATE =
  `(?:(?:(?:it|that|this|all|everything|${WORK_PART})(?:['’]s| is| are| has| have| has been| have been)?|` +
  `you(?:['’](?:re|ve)| are| have)?) )?(?:(?:all|really|\\w+ly) )?${READY}`;
const NOT_READY = `(?:it|${WORK_PART})(?:['’]s| is| are)?(?: still)? (?:(?:fail|crash)\\w*|red|broken|(?:(?:do(?:es)?|is|are) ?)?(?:not|n['’]t) ${READY})`;
/** What the work goes into. */
const DELIVERY = part("merge|commit|release|deployment|diff|patch|pr|pull request|end");
/** A moment in the work: "when you are done", "before we merge", "once the PR is open". Not "when the amount is over 500". */
const WORK_MOMENT =
  `(?:before|after|when|once) (?:${WORK_STATE}|${WORK_PART}|${DELIVERY}|` +
  "that$|anything else|(?:it|this|that|all|everything|anything)(?:['’]s| is| gets)? (?:(?:merg|committ|push|shipp|releas|deploy|deliver)ed(?! to\\b)|" +
  "lands?|goes (?:live|out|in|into|to (?:main|production)))\\b|" +
  `(?:I|you|we) (?:${DELIVER}|open|hand|say|tell|report|answer|see|look|go live)\\b(?! (?:the |an? )?(?:order|product|invoice|item|form)s?\\b)|` +
  "(?:merg|committ|push|shipp|releas|deploy|deliver|finish|open|hand)ing\\b|going live)";
/** "fix the login form": a piece of work. Not "show the order", "add a product", "fix cards": those may have a review. */
const WORK =
  `(?:implement|build|fix|refactor|rework|add|write|create|change|rename|migrate|port|do(?= (?:it|th\\w+) )|${DELIVER}) ` +
  "(?:(?!(?:an?|each|every|of|in|on|for|from|when|that)\\b)\\S+ ){1,5}?(?<!\\w[^\\Wsiu]s )";
const KINDS = "(?:(?:an?|ein|the|code|pr|peer|quick|final|full|independent|thorough|careful|proper|security) )*";
/** "review page": a part of the product. */
const REVIEW_PART =
  "(?:comments?|feedback|findings|notes|date|title|text|score|stars?|count|rating|author|page|form|button|list|table|status)";
const LOOKS = "(?:review|(?:double[- ])?check|look|read|inspect|approve|go(?:es)? (?:over|through))s?\\b";
const starts = (ways: string[]) => new RegExp(`^(?:${ways.join("|")})`, "i");
/** How a clause starts that asks for a review of the work. */
const ASKS = starts([
  // "review it", "review src/foo.ts"; not "review.ts crashes", "Review form does not submit", "Review comments: ..."
  "(?:(?:mind|start) reviewing|(?:do |help (?:me )?)?(?:re-?)?reviewe?)\\b(?![-_\\\\]|\\.\\w|/\\S*[./]|" +
    ` ${REVIEW_PART}$|(?: not)? found\\b|` +
    "(?: (?!the|my|what|how)[\\w-]+){1,2} (?:is|are|does|has|can|should|must|shows|fails|\\w+n['’]t)\\b)",
  // "do a final review", "it needs review", "finish with a review", "launch a reviewer", "get a second opinion"
  "(?:do(?! (?:I|we|you|they|it)\\b)|run|start|perform|make|get|have|give|request|use|spawn|launch|call|trigger|delegate|order|" +
    "arrange|initiate|kick off|carry out|bring in|remember|including|mach|mache|starte|hol|" +
    `ask (?:${AN_AGENT} )?for|${WE}(?:(?:do|also|still|always|really) )?(?:needs?|want|like|love|appreciate|expect|insist on|use|` +
    `requires?|demand|must have)|(?:I|we)(?:['’](?:m|re)| am| are) (?:asking for|expecting)|${THIS_WORK} (?:needs?|requires?)|` +
    "(?:ich|wir) (?:will|wollen|möchten?|brauchen?|verlangen?|erwarten?)|" +
    `(?:(?:start|(?:double[- ])?check|end|conclude|close|wrap up|follow up|${DELIVER}) ${WORDS})?(?:with|mit)) ${A_REVIEW}`,
  // "schedule a review with a sub-agent"; not "for each contract", "after 30 days", "every year", "with the customer"
  `schedule ${A_REVIEW}(?! (?:for|of) (?:an?|each|every)\\b)` +
    "(?!.* (?:every|each|yearly|monthly|weekly|daily|\\w+ (?:day|week|month|year)s?|(?:the |an? )?(?:customer|client|user|trial|contract)s?)\\b)",
  // "implement the export with a final review at the end"; not "fix the card with a review that has no author"
  `${WORK}(?:with|including) ${A_REVIEW}(?=$| (?:at the end|before|after|when|once|afterwards)\\b| (?:by|from) ${AN_AGENT}| of ${THE_WORK})`,
  // "a code review please", "just a quick review of the diff", "a review is required before we merge"
  `${KINDS}review(?: (?:please|bitte|machen|at the end|am ende|` +
    `of ${THE_WORK}|by ${AN_AGENT}$)|(?: by ${AN_AGENT})?(?: is| would be| ist)? (?:required|needed|necessary|mandatory|a must|great|good|nice|` +
    "welcome|nötig|notwendig)(?=$| (?:here|too|please|at the end|for (?:it|this))\\b| (?:before|after|when|once) (?:I|we|you|it|\\w+ing)\\b))",
  // "run review-security on it", "send it to a reviewer", "submit this for review"
  "(?:run|use|start|call|launch) (?:the )?review-(?:security|perf)(?![\\w./-])",
  `(?:send|give|hand|pass|submit|put) ${THE_WORK} (?:\\w+ )?(?:to (?:an?|the|another) (?:[\\w-]+ )?reviewer|for (?:a )?review)` +
    `(?: ${WORK_MOMENT}|(?! (?:before|after|when|once)\\b)${END})`,
  // "have the change reviewed", "I want this reviewed before I merge", "it's reviewed", "have it checked by a reviewer"
  `${WE}(?:have|get|want|need|let|it['’]s) (?:\\S+ ){0,7}?(?:reviewed${END}|\\w+ed by (?:an?|the|another) (?:[\\w-]+ )?reviewer\\b)`,
  // "I expect it to be reviewed"; not "we expect orders to be reviewed"
  `(?:I|we) (?:require|expect|demand) ${THIS_WORK} (?:to be |be )?reviewed${END}`,
  "lass\\w* (?:\\S+ ){1,8}?reviewen",
  // "let another agent review it", "make the reviewer check the tests", "use a sub-agent for the review"
  `(?:have|having|let|get|ask|make|tell|${WE}(?:need|want|like)) ` +
    `(?:${AN_AGENT} (?:to )?${LOOKS}|(?:an?|the|another) (?:[\\w-]+ )?reviewer (?:to )?do (?:it|this|that)\\b)`,
  `(?:use|start|spawn|launch|run) ${AN_AGENT} (?:(?:to|that|who) review|for (?:an?|the) (?:[\\w-]+ )?review${END})`,
  // "a second agent should review it"; not "a reviewer should see all requests"
  `(?!the )${AN_AGENT} (?:should|must|has to|needs to) (?:also )?${LOOKS}(?: at| over)? ${THE_WORK}`,
  // "it must be reviewed by another agent"; not "orders must be reviewed", "it must be reviewed by a manager"
  `(?:(?:${THE_WORK}|everything you \\w+) )?(?:must|should|has to|have to|needs? to) (?:be|get) (?:\\w+ )?reviewed(?! ${PRODUCT_MOMENT})(?=$| by ${AN_AGENT}|` +
    ` ${WORK_MOMENT}| (?:first|again|too|now|here|at the end)\\b)`,
  "(?:es|das|alles) (?:muss|soll|sollte) (?:\\S+ ){0,5}?(?:ge)?review(?:t|ed) werden",
  // "never merge without a review", "don't stop until a reviewer approves", "don't skip the review"
  `${NOT} (?:\\w+ ){0,3}?(?:(?:skip|forget)(?: about)? ${A_REVIEW}|ohne review|` +
    `(?:${DELIVER}|(?:report|say|claim|tell me)|(?:call|consider|mark|hand|submit) (?:it|this|the (?:task|work))) ` +
    "(?:\\S+ ){0,4}?(?:without|until|before) (?:\\S+ ){0,4}?review)",
  "vergiss (?:\\S+ ){0,2}?review nicht|(?:without|ohne) (?:an? )?review (?:nothing|nichts|you|darf)",
  // "you're not done until a review has passed"
  "(?:(?:you|it|this|we)(?:['’]re|['’]s| is| are) |is |are )?not (?:done|finished|ready|complete) (?:until|before|without) " +
    "(?:\\S+ ){0,4}?review",
  // "we will ship after a review", "after the review, commit", "let me know when the review is done"
  `${WE}(?:${DELIVER}|close) (?:\\S+ ){0,4}?(?:after|once|when) (?:\\S+ ){0,3}?review(?:ed)?${END}`,
  `(?:after|${WE}wait for|let me know when) the review(?: is done)?$`,
]);
/** The same after "make sure" and under "Done when": "the change gets reviewed", "a reviewer looks at it". */
const ENSURED = starts([
  `${THE_WORK} (?:is|are|be|gets?|was|has been|have been) (?:\\w+ )?reviewed\\b`,
  `(?!the )${AN_AGENT} (?:has )?(?:${LOOKS}|(?:review|check|approv)ed\\b)(?: at| over)?(?:$| ${THE_WORK})`,
]);
/** What only puts a review off: "until the tests are green", "if the build is broken". Not "until I say so", "unless ...". */
const PUT_OFF = `(?:(?:until|before) (?:${WORK_STATE}|the end\\b)|(?:if|when|while|as long as) ${NOT_READY})`;
/** After a review that is turned down. "in the export" or "of the product" makes it a part of the product. */
const REFUSED_END =
  `(?! ${PRODUCT_MOMENT})(?! ${PUT_OFF})(?=$| (?:again|please|bitte|too|(?:right )?now|yet|first|this|afterwards|here|either|anyway|myself|yourself|` +
  "today|mehr|machen|fertig|nötig|notwendig|needed|necessary|required|at (?:all|the end|this|any)|(?:on your own|by yourself)|" +
  "unless|until|before|without (?:\\w+ing|my)|(?:if|after|when|once|while) (?:I|you|we|it(?! (?:has|was)\\b)|this|that|all|everything|done|" +
  `finished|ready|complete|possible|${WORK_PART}|${DELIVERY}|\\w+ing)|(?:of|by|from|for|on|in|with|to) (?:${THE_WORK}|${AN_AGENT}|me|now))\\b)`;
/** What may stand between a "do not" and the review: starting one, never showing or deleting one. */
const STARTING =
  "(?:(?:need|have|having|has|want|think|to|be|get|getting|let|letting|start|starting|run|running|do|doing|make|request|requesting|perform|launch|spawn|" +
  "require|expect|involve|dare|trigger|call|use|using|invoke|order|begin|delegate|schedule|bother|supposed|wait|waiting|pay|waste|spend|time|budget|tokens|money|" +
  "effort|with|about|on|ask|asking|for|(?:the|your|my) (?:changes?|code|work|fix|diff)|" +
  "end|finish|conclude|just(?= (?:start|run|launch)\\b)|tested|or|an?|any|the|this|that|it|them|more|further|another|extra|additional|your|own|code|final|sign-off|" +
  "(?:second|other|separate|different|fresh|new)(?= (?:[\\w-]+ )?(?:sub-?)?agents?\\b)|second(?= model\\b)|" +
  "independent|full|peer|quick|security|kind|sort|of|you|we|anyone|anybody|someone|(?:sub-?)?agents?|model|even|ever) ){0,10}";
const REVIEWS = "(?:second opinion|review(?:s|er|ers|ed|ing)?(?: agents?| skill| pass| step)?)";
/** How a clause starts that turns one down, or in which the user does it. */
const REFUSES = starts([
  // "no review needed", "skip the review", "there's no need to have it reviewed", "leave the review to me", "I want no
  // review"; not "there is no reviewer for this", "no one will review it"
  `(?!(?:there(?: is|['’]s)|I have|we have) no (?:\\w+ )?review\\w*\\b(?! (?:needed|necessary|required)))` +
    `(?:there(?: is|['’]s) |${WE}(?:needs?|requires?|want|prefer|expect|have) )?(?:no|skip|leave|drop|forget(?: about)?|never mind|cancel|turn off|hold off on|` +
    `no (?:need|reason|point) (?:for (?:\\w+|${AN_AGENT}) to|for|to|in)|no (?:time|budget|tokens|money) for|no time to(?! \\S+ ${THE_WORK})) ` +
    `(?!(?:a )?second (?!opinion)|one |\\w+ (?:will|can|has)\\b)${WORDS}(?:\\w+-)?${REVIEWS}(?: it)?${REFUSED_END}|not a review\\b|stop (?:the )?reviewing`,
  "(?:(?:ich|wir|das|es|mach\\w*|brauch\\w*|will|wollen|möchten?|starte|hier|heute) ){0,3}(?:keine? (?:\\S+ )?(?:\\w+-)?review|" +
    "nicht reviewen)|lass\\w* (?:\\S+ ){0,3}?nicht (?:\\S+ ){0,6}?reviewen",
  // "without a review", "fix the typo without a code review"; not "hide the product without a review"
  `(?:\\w+ (?:(?:it|this|that|das|es) )?|${WORK})?(?:without|ohne|with no) ${STARTING}review(?:ed)?${REFUSED_END}`,
  `(?:(?:do|make|fix|finish|commit|merge|push|work|go|proceed|continue|mach) (?:(?:it|this|that|das|everything|the \\w+) )?)?` +
    `(?:without|ohne|with no|except(?: for)?) ${STARTING}${REVIEWS}(?: ${THE_WORK}(?! ${PUT_OFF})|${REFUSED_END})`,
  // "no second agent to review it", "no other agent should review this"
  `no (?:[\\w-]+ )?(?:sub-?)?agents? (?:(?:(?:is|are|has|have|needs?) )?to|should|must|may|for (?:an?|the)) (?:[\\w-]+ )?review(?: ${THE_WORK})?${REFUSED_END}`,
  // "do not send it to a reviewer", "don't submit it for review"
  `(?:do(?: not|n['’]?t)|(?:should|must)(?: not|n['’]?t)|never|no need to) (?:send|give|hand|pass|submit|put) ${THE_WORK} (?:\\w+ )?` +
    `(?:(?:to (?:an?|the|another) (?:[\\w-]+ )?(?:reviewer|agent(?: (?:to|for)(?: (?:an?|the))? review)))|for (?:a )?review)${REFUSED_END}`,
  // "ask me before you start a review", "make sure no review is started"
  `(?:ask|check with|wait for) m[ey]\\b (?:\\w+ )?before ${STARTING}${REVIEWS}${REFUSED_END}|no ${REVIEWS} (?:is|are|gets?) (?:started|run)$`,
  // "don't review it", "this doesn't need a review", "you must not launch a reviewer", "avoid reviews"; not "I don't have
  // time to review it", "I don't want to review it myself", "I will not review it", "don't start with the review"
  "(?!(?:I|we) do(?: not|n['’]?t) (?:review\\b|want to review (?:\\S+ )?(?:myself|by hand)\\b|" +
    "have (?!to\\b|(?:\\w+ )?(?:time|budget|tokens|money) for\\b)))" +
    `(?:(?:${WE}|${THE_WORK} )(?:do(?:es)?|should|must|need)(?: not|n['’]?t)|(?:are |${WE}(?:like|want|prefer|ask) you )?not(?: allowed)?|` +
    `can(?:not|['’]?t)(?! review\\b)|may not|never|avoid|refrain from|under no circumstances|` +
    `(?:there(?: is|['’]s) )?no need to|(?:nobody|no one)(?: else)? (?:needs|has to|should)) (?!(?:start|begin) with\\b)${STARTING}${REVIEWS}` +
    `(?: ${THE_WORK}(?! ${PUT_OFF})|${REFUSED_END})`,
  // "it isn't necessary to review it", "not worth a review", "this is too small for a review"
  `(?:(?:it|this|that)(?:['’]s| is|(?= isn))? ?)?(?:(?:not|isn['’]?t) (?:necessary|needed|required|worth)|too (?:small|simple|trivial|minor)) ` +
    `${STARTING}${REVIEWS}(?: ${THE_WORK}(?! ${PUT_OFF})|${REFUSED_END})`,
  // "a review is not necessary", "review not needed", "the review can be skipped", "reviewing it is my job"
  "(?:(?:an?|the|any|code|das|ein) )*review(?:s|er|ers|ing it)? (?:is |are |would be |can be |ist )?(?:really )?(?:(?:not|isn['’]?t|aren['’]?t|nicht) " +
    "(?:needed|necessary|required|allowed|wanted|worth it|nötig|notwendig)|overkill|forbidden|unnecessary|unnötig|a waste|skipped|my job|on me|(?:mache|übernehme) ich)" +
    "(?=$| (?:here|for (?:it|this)|of|this|at all|now|selbst|(?:before|after) (?:I|you|we|\\w+ing|the (?:merge|commit|release)))\\b)",
  // "I'll review it myself", "let me review it", "we will do the review", "I can review the diff on my own"
  "(?:I|we|let me|ich|wir)(?:['’](?:ll|d)|['’]m going| will| can| want| would)?(?: like| rather)?(?: to)? " +
    `(?:(?:do|handle|take care of) the (?:code )?review(?:ing)?\\b|reviewe?(?: ${THE_WORK}|$))|` +
    // "I'll have it reviewed by Anna"
    "(?:I|we)(?:['’]ll| will) (?:have|get) (?:\\S+ ){1,4}?reviewed\\b|(?:ich|wir) (?:mache|übernehme)n? das review\\b",
]);
const ONE = `(?:(?:an?|the|any|more|another|further|code|final) )*${REVIEWS}`;
/** "export all fields but omit reviews" is about a product. */
const NOT_MANY = "(?!(?:the )?review(?:er)?s\\b)";
/** Other everyday ways to turn one down. They count only where no other clause speaks of a review: see reviewWish. */
const REFUSES_TOO = new RegExp(
  "^(?:" +
    [
      // "you may skip the review", "I'd rather not have a review", "leave the review out"
      `(?:I(?:['’]d| would) (?:rather|like to|prefer to) |(?:(?:you|we) )?(?:may|can) |feel free to )?(?:(?:skip|not have) |(?:omit|drop|leave out) ${NOT_MANY})${ONE}`,
      `leave ${NOT_MANY}${ONE} out`,
      `(?:I said )?no ${ONE}(?: is (?:needed|necessary|required|wanted))?`,
      `(?:do not|don['’]?t) review(?: (?:it|this|that))?`,
      `I (?:do not|don['’]?t) think (?:${ONE} is|(?:this|it|that|we) needs? ${ONE})(?: (?:needed|necessary|required))?`,
      `(?:I|we) (?:can['’]?t|cannot|won['’]?t|will not) (?:afford|pay for) ${ONE}`,
      `I want (?:it|this|that) (?:\\w+ )?without ${ONE}`,
    ].join("|") +
    ")(?: (?:pl[sz]|thx|thanks|thank you|please))?$",
  "i",
);
/** "do one anyway", "my boss wants one", after a clause with the word. */
const ONE_MORE = /\b(?:do|run|get|start|have|wants?|needs?) one\b/i;
/** Only "a review", "final review" or "review": an item of a list. */
const BARE = new RegExp(`^${KINDS}(?:\\w+-)?review$`, "i");
/** The clause before it, when the list is one of things to do. */
const BEFORE_BARE = {
  /** "with tests, docs and a review" */
  work: /\b(?:tests?|docs|documentation|changelog|lint\w*|types)$/i,
  /** "name, rating and review" */
  product:
    /\b(?:ratings?|comments?|stars?|titles?|names?|texts?|prices?|scores?|authors?|dates?|photos?|images?|users?|orders?|products?)$/i,
  /** One word that is no instruction, as in "- summary - review" */
  noun: /^(?!(?:build|test|fix|implement|code|commit|lint|run|plan|format|refactor|document|write|check|design|verify)$)\S+$/i,
};
/** After an "or": "a review", "reviews", "review the code", "do a review"; not "the review page". */
const OR_REVIEWS = new RegExp(`^(?:${STARTING}${REVIEWS}${REFUSED_END}|review(?:ing)? (?!${REVIEW_PART}$))`, "i");
/** A clause that lists what to leave out. Not "do not change the API", "with no new packages". */
const LEAVES_OUT = new RegExp(
  "^(?:skip|leave|drop|no|without|avoid|ohne|keine?|(?:do not|don['’]?t|never) (?:run|start|use|launch|call|do|need|want))\\b|" +
    `\\b(?:no|without|ohne|keine?) (?:\\w+ )?${BEFORE_BARE.work.source}`,
  "i",
);
const TURNS_DOWN = /\b(?:no|not|nobody|never|without|skip|avoid|neither|cannot|dont|\w+n['’]t|ohne|keine?)\b/i;
/** What the next clause can say that makes a refusal a mention: [in the refusal, in the next clause]. */
const EXPLAINED: ReadonlyArray<readonly [RegExp, RegExp]> = [
  // "don't review it yet, the tests are still red"
  [/\b(?:yet|first)$/i, /\b(?:tests?|build)\b/i],
  // "don't review your own work, use another agent"
  [/\b(?:yourself$|your own\b)/i, /^(?!or\b).*\b(?:another|second|different|independent) (?:agent|reviewer|model)\b/i],
  // "don't just run a review, fix what it finds"
  [/\bjust\b/i, /./],
];
const I_WILL = /^(?:I|we)(?:['’]ll|['’]m going to| will| am going to)\b/i;
/** "only start a review if I ask for one": until then there is none. */
const MY_WORD =
  /\b(?:if|when|once|after|until|unless) I(?:['’]ve| have)? (?:\w+ )?(?:ask|say|said|tell|told|want|request|approve|agree|confirm|decide|allow|give)/i;
const IN_PRODUCT = new RegExp(`^(?:and |but )?${PRODUCT_MOMENT}`, "i");

/**
 * What one clause says. `before` is the clause before it, `together` the one before it in the same sentence, `next` the
 * one after it there. `turned` says that the sentence has turned something down, `contract` that a `Done when` stands above.
 */
function clauseWish(
  raw: string,
  {
    before,
    together,
    next,
    turned,
    contract,
  }: Record<"before" | "together" | "next", string> & Record<"turned" | "contract", boolean>,
): "asked" | "refused" | "doubted" | undefined {
  const lead = LEAD.exec(raw)?.[0] ?? "";
  const clause = raw.slice(lead.length);
  if (/^n?or\b|^oder\b/i.test(raw) && turned) {
    // "don't commit or merge without a review"
    if (ASKS.test(`${together.replace(LEAD, "")} ${raw}`)) return "asked";
    // not "users without a rating or review"
    const product = /\b(?:no|without) (?:an? )?\w+$/i.test(together) && BEFORE_BARE.product.test(together);
    return !product && OR_REVIEWS.test(clause) ? "refused" : undefined;
  }
  // "I'll have a look and review it later"
  if (/^and\b/i.test(raw) && I_WILL.test(together) && /^review\b/i.test(clause)) return "refused";
  if (REFUSES.test(clause))
    return EXPLAINED.some(([said, why]) => said.test(clause) && why.test(next)) ? undefined : "refused";
  if (REFUSES_TOO.test(clause)) return "doubted";
  // "no tests and review needed"
  if (
    /^and review (?:needed|necessary|required)$/i.test(raw) &&
    LEAVES_OUT.test(together) &&
    BEFORE_BARE.work.test(together)
  )
    return "refused";
  if (BARE.test(clause)) {
    if (/\b(?:please|bitte|then|danach|dann)\b/i.test(lead)) return "asked";
    // "skip tests and review", "skip the lint step and the review"; "no new packages and review" can mean both
    if (LEAVES_OUT.test(together.replace(LEAD, "")))
      return /^and the\b/i.test(raw) || BEFORE_BARE.work.test(together) ? "refused" : undefined;
    if (BEFORE_BARE.work.test(before)) return "asked";
    if (/^review$/i.test(clause))
      return BEFORE_BARE.product.test(before) || BEFORE_BARE.noun.test(before) ? undefined : "asked";
    return before && /\b(?:final|independent)\b/i.test(clause) ? "asked" : undefined;
  }
  if (IN_PRODUCT.test(together)) return undefined;
  if (ASKS.test(clause) && MY_WORD.test(clause)) return "refused";
  if (
    ASKS.test(clause) ||
    ((contract || /\b(?:make sure|ensure|(?:require|expect|insist|demand) that)\b/i.test(lead)) && ENSURED.test(clause))
  )
    return "asked";
  // "refactor the parser, reviewed by a sub-agent"
  return together && REVIEWED_BY.test(clause) ? "asked" : undefined;
}
const REVIEWED_BY = new RegExp(`^(?:\\w+ and )?reviewed by ${AN_AGENT}`, "i");
/**
 * What a user shows and does not say: code blocks, quoted lines, words in quotes, headings and the words of a heading to
 * write. "# Done when" is no such heading.
 */
const SHOWN = new RegExp(
  [
    "^[ \\t]*(```|~~~).*\\n[\\s\\S]*?^[ \\t]*\\1.*$",
    "^[ \\t]*>.*$",
    "^ {0,3}#{1,6}[ \\t]+(?![Dd]one [Ww]hen\\b).*$",
    "^[^.,:;!?\\n]+\\n(?:={3,}|-{4,})[ \\t]*$",
    "\\b(?:[Hh]eading|[Hh]eadline|[Tt]itle|[Cc]aption)s?(?: to| is| should be| reads?)?:[ \\t]*[A-Z][^.,!?;\\n]*",
    '"[^"\\n]*(?:\\n(?!\\s*\\n)[^"\\n]*)*"|“[^“”]*”|„[^„“”]*[“”]|`[^`\\n]+`',
    "(?<!\\w)'(?=\\S)[^'\\n]*'(?!\\w)",
  ].join("|"),
  "gm",
);
/**
 * Reads the user's own request clause by clause. One that starts with a review as the thing to do ("review it", "have it
 * reviewed", "it must be reviewed", "never merge without a review") asks for it; one that starts by turning it down ("no
 * review needed", "I'll review it myself") refuses it. Every other use of the word ("add a reviewer field", "products
 * without reviews"), and whatever is not clear, only mentions it: the model may start one review, none is demanded. When
 * a request says both, it asks. "I don't think it needs a review, but do one anyway" only mentions it, too. A review
 * command always asks. What the user only shows, such as a heading of a document, asks for nothing, unless the whole
 * request looks like that.
 */
export function reviewWish(text: string): ReviewWish {
  if (!REVIEW_WORD.test(text)) return "none";
  if (/(?:^|\s)\/(?:skill:review|principal-review-branch)/i.test(text)) return "asked";
  const said = text.replace(SHOWN, '""');
  if (said === text || !/\p{L}/u.test(said)) return wishIn(text);
  const wish = wishIn(said);
  // "# Fix the typo, no review" turns one down all the same.
  return wish === "mentioned" && wishIn(text) === "refused" ? "refused" : wish;
}
function wishIn(text: string): "asked" | "refused" | "mentioned" {
  let refused = false;
  let doubted = false;
  let spoken = false;
  let contract = false;
  let before = "";
  const plain = text.replace(/\bincl\./gi, "including").replace(/\b(skip|without|no):/gi, "$1");
  for (const sentence of plain.split(SENTENCE_BREAK)) {
    let together = "";
    let turned = false;
    const clauses = sentence.split(CLAUSE_BREAK).map((part) => part.replace(/\s+/g, " ").trim());
    for (const [index, clause] of clauses.entries()) {
      if (!/[a-z]/i.test(clause)) continue;
      // "do not start one"
      const raw = REVIEW_WORD.test(before)
        ? clause.replace(/\b(do|get|run|start|with) one(?=$| (?:now|please|this time)\b)/i, "$1 a review")
        : clause;
      const wish = clauseWish(raw, { before, together, next: clauses[index + 1] ?? "", turned, contract });
      if (wish === "asked") return "asked";
      refused ||= wish === "refused";
      doubted ||= wish === "doubted";
      spoken ||= !wish && (REVIEW_WORD.test(raw) || (REVIEW_WORD.test(before) && ONE_MORE.test(raw)));
      contract ||= /^\W*done when\b/i.test(raw);
      turned = TURNS_DOWN.test(raw) || (turned && !/^(?:but|then|so|aber|dann)\b/i.test(raw));
      before = raw;
      // "skip the tests, docs and review": a single word goes on with the list
      if (!together || /\s/.test(raw)) together = raw;
    }
  }
  return refused || (doubted && !spoken) ? "refused" : "mentioned";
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
