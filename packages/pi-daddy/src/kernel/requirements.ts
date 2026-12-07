/**
 * The request's own requirement clauses, quoted (AGENTS.md decision of 2026-12-06). Pure text handling.
 *
 * What forced it: in the two full benchmark runs of December 2026, 45 of 53 failed sessions had run a command after
 * their last edit and still missed a requirement the request states in words ("crosses or touches itself anywhere",
 * "keeps its place", "must not be modified"). A list the worker writes itself can drop such a clause, and did (the
 * contract run of 2026-12-05); a list cut from the request's own sentences cannot. So nothing here interprets: the
 * request is split into its sentences, list items and semicolon parts, and every word of it stays in some clause.
 * Whether a clause asks for something or only gives background is left to the reader of the list.
 */

/** More clauses than this are merged back into fewer; a request with more sentences than MAX_SENTENCES gets none. */
export const REQUIREMENTS_MAX = 16;
const MAX_SENTENCES = 30;
const MAX_CHARS = 6_000;
const MIN_WORDS = 3;

const ABBREVIATION = /(?:\b(?:e\.g|i\.e|etc|vs|approx|no|fig|mr|mrs|dr|st)|\b[a-z])$/i;
const LIST_ITEM = /^\s*(?:[-*•+]|\d{1,2}[.)])\s+(?:\[[ xX]?\]\s*)?/;
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** Positions where `text` may be cut: outside backticks, double quotes and parentheses. */
function cuts(text: string, at: (char: string, index: number) => boolean): number[] {
  const found: number[] = [];
  let code = false;
  let quote = false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "`") code = !code;
    else if (code) continue;
    else if (char === '"' || char === "“" || char === "”") quote = char === "“" ? true : char === "”" ? false : !quote;
    else if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (!quote && depth === 0 && at(char, i)) found.push(i);
  }
  return found;
}

function pieces(text: string, positions: number[]): string[] {
  const out: string[] = [];
  let start = 0;
  for (const position of positions) {
    out.push(text.slice(start, position + 1));
    start = position + 1;
  }
  out.push(text.slice(start));
  return out.map(tidy).filter(Boolean);
}

/** A paragraph's sentences: cut after `.`, `?` or `!` when white space and a capital, digit, quote or backtick follow. */
function sentences(paragraph: string): string[] {
  return pieces(
    paragraph,
    cuts(paragraph, (char, i) => {
      if (char !== "." && char !== "?" && char !== "!") return false;
      const rest = paragraph.slice(i + 1);
      if (!/^\s+[A-Z0-9`"“(]/.test(rest)) return false;
      return char !== "." || !ABBREVIATION.test(paragraph.slice(0, i));
    }),
  );
}

/** A sentence's parts at its semicolons, when every part is long enough to stand alone; otherwise the sentence. */
function semicolonParts(sentence: string): string[] {
  const parts = pieces(
    sentence,
    cuts(sentence, (char) => char === ";"),
  ).map((part) => part.replace(/;$/, "").trim());
  return parts.length > 1 && parts.every((part) => words(part) >= MIN_WORDS) ? parts : [sentence];
}

/** Fold a clause too short to stand alone into the one before it, so no word of the request is lost. */
function fold(units: string[]): string[] {
  const out: string[] = [];
  for (const unit of units) {
    if (out.length && words(unit) < MIN_WORDS) out[out.length - 1] += " " + unit;
    else out.push(unit);
  }
  return out;
}

/**
 * The request as numbered clauses, in order: each sentence, each list item and each semicolon part, verbatim apart
 * from white space, list markers and the semicolons themselves. Fenced code blocks are examples and are left out.
 * Empty when the request has fewer than two clauses (nothing to list), more than MAX_SENTENCES sentences or MAX_CHARS
 * characters (a pasted specification, which a list of sixteen lines would misrepresent).
 */
export function requirementClauses(request: string): string[] {
  const text = request.replace(/\r\n?/g, "\n").replace(/^```[\s\S]*?^```[^\n]*$/gm, "\n");
  if (text.length > MAX_CHARS) return [];
  const whole: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) whole.push(...sentences(paragraph.join(" ")));
    paragraph = [];
  };
  for (const line of text.split("\n")) {
    if (!line.trim()) flush();
    else if (LIST_ITEM.test(line)) {
      flush();
      whole.push(tidy(line.replace(LIST_ITEM, "")));
    } else paragraph.push(line);
  }
  flush();
  const base = fold(whole.filter(Boolean));
  if (base.length > MAX_SENTENCES) return [];
  let clauses = fold(base.flatMap(semicolonParts));
  if (clauses.length > REQUIREMENTS_MAX) clauses = base;
  // Still too many: join the shortest neighbours until the list fits. Nothing is dropped.
  while (clauses.length > REQUIREMENTS_MAX) {
    let at = 0;
    for (let i = 1; i < clauses.length - 1; i++)
      if (clauses[i]!.length + clauses[i + 1]!.length < clauses[at]!.length + clauses[at + 1]!.length) at = i;
    clauses.splice(at, 2, clauses[at] + " " + clauses[at + 1]);
  }
  return clauses.length >= 2 ? clauses : [];
}

/** What the worker is told once, before a request that changed files may end. */
export function requirementsCheck(clauses: readonly string[]): string {
  return [
    "REQUIREMENTS CHECK (once, before this request ends). These are the request's own sentences, numbered:",
    ...clauses.map((clause, i) => `${i + 1}. ${clause}`),
    "For each line that asks for something, name the command you ran that exercises it and what it printed. Where a " +
      'line joins conditions or alternatives ("A or B", "before and after", a list of cases), each one needs its ' +
      "own run. Run now what you have not run, and fix what fails; do not weaken a requirement to make a check " +
      "pass. A line that only gives background needs nothing. Then give your final answer again: what changed, the " +
      "evidence for each numbered line, any requirements that conflict and the choice you made, and anything not done.",
  ].join("\n");
}

/** The standard final answer (feature `answer`): the worker's system prompt, in either work mode. */
export const FINAL_ANSWER_GUIDANCE =
  "Final answer. When a request changed files, end it with: what changed; then, for each thing the request asked, " +
  "the command you ran that shows it and what it printed (write `not run` where you ran nothing); then any " +
  "requirements that conflict with each other or with the existing code, and the choice you made; then anything " +
  "not done. Keep it short and add no other summary.";
