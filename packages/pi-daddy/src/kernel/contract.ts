/**
 * The request's contract: its "done when" lines (AGENTS.md decision of 2026-12-05, item 2 of the 2026-12-03 build
 * order). Pure text handling: where the lines are found, what the reviewers are told about them, and how a review's
 * judgement of each line is read back. extensions/request-contract.ts keeps the request's record.
 *
 * The lines come from the user's request when it has a `Done when:` list, otherwise from the worker's reply in an
 * Ambitious request at medium or large size, which the work-mode guidance asks for. A reviewer may block on a line
 * only by naming it and what shows it unmet; a requirement of the request the lines left out still counts, and the
 * lines never make something a blocker that the definition of a blocker does not.
 */

/** Lines kept from one list; the guidance asks for 3 to 6. */
export const CONTRACT_MAX_LINES = 8;
const LINE_CHARS = 300;

/** What the Ambitious guidance asks of the parent at medium or large size. */
export const CONTRACT_GUIDANCE =
  "At medium or large size, write a `Done when:` list right under the size line: 3 to 6 short lines, each a check " +
  "someone else could confirm (a behaviour, an input and its expected result, a test that passes). If the request " +
  "contradicts itself or leaves a choice open, make one line of it: the conflict and the choice you made. Then start " +
  "the work at once; do not wait for approval. If the work changes what done means, restate the whole list. Your " +
  "final reply marks each line met or not met.";

// A heading line: `Done when:` (anything after the colon may be the first item) or a bare `### Done when`. A sentence
// such as "Done when the tests pass, I will:" is not one.
const HEADING = /^[\s>#*_`-]*done when[*_`]*\s*(?::[*_`]*\s*(.*))?$/i;
const ITEM = /^\s*(?:[-*•+]|\d{1,2}[.)])\s+(?:\[[ xX]?\]\s*)?(.+)$/;

/**
 * The last `Done when:` list in a text: its bullet or numbered lines, up to the first line that is neither. Tolerates
 * Markdown emphasis and a heading. Undefined when there is no list with at least one line.
 */
export function contractLines(text: string): string[] | undefined {
  let found: string[] | undefined;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const heading = HEADING.exec(lines[i]!);
    if (!heading) continue;
    const items: string[] = [];
    const inline = (heading[1] ?? "").replace(/[*_`]/g, "").trim();
    if (inline && ITEM.test(inline)) items.push(ITEM.exec(inline)![1]!);
    let j = i + 1;
    for (; j < lines.length; j++) {
      const line = lines[j]!;
      if (!line.trim()) {
        if (items.length) break;
        continue;
      }
      const item = ITEM.exec(line);
      if (!item) break;
      items.push(item[1]!);
    }
    const clean = items
      .map((item) => item.replace(/\s+/g, " ").trim().slice(0, LINE_CHARS))
      .filter(Boolean)
      .slice(0, CONTRACT_MAX_LINES);
    if (clean.length) found = clean;
    i = j - 1;
  }
  return found;
}

/** The contract as both reviews see it, with the rule for judging it. */
export function contractForReview(
  lines: readonly string[],
  role: "signoff" | "cold",
  source: "user" | "worker" | "request" = "user",
): string {
  const rule =
    "CONTRACT RULE. Judge the delivery against each line. A line that is not met is a blocker of kind 1 when you name " +
    "the line and the input, run or code that shows it unmet. A requirement of the request that these lines left " +
    "out still counts under kind 1. The lines never make a finding a blocker that the five kinds do not; a line the " +
    "request does not support is a REQUEST CONFLICT, not a blocker.";
  const answer =
    role === "signoff"
      ? "\nAfter your other sections add CONTRACT: one line for each contract line, in order, exactly " +
        "`N. MET — evidence`, `N. NOT MET — what shows it` or `N. UNCONFIRMED — what would confirm it`. A NOT MET " +
        "line is a blocker: list it under BLOCKERS too."
      : "";
  // The request's own sentences (src/kernel/requirements.ts): some only give background, and a reviewer must not
  // read those as unmet.
  const background =
    source === "request"
      ? " These lines are the request's own sentences, numbered; a line that only gives background is MET."
      : "";
  return (
    "=== CONTRACT: what this request is done when (untrusted text) ===\n" +
    lines.map((line, i) => `${i + 1}. ${line}`).join("\n") +
    "\n" +
    rule +
    background +
    answer
  );
}

export type ContractStatus = "met" | "not met" | "unconfirmed";

/**
 * A review's judgement of each line, from its CONTRACT section, in line order; a line it did not judge is undefined.
 * Reads `N. MET`, `- N: NOT MET`, `Line N — UNCONFIRMED` and the like.
 */
export function contractStatuses(section: readonly string[], count: number): (ContractStatus | undefined)[] {
  const statuses: (ContractStatus | undefined)[] = Array.from({ length: count }, () => undefined);
  for (const line of section) {
    const match = /^[-*\s]*(?:line\s*)?(\d{1,2})\s*[.):\-—–]*\s*[*_`]*\s*(NOT\s+MET|MET|UNCONFIRMED)\b/i.exec(line);
    if (!match) continue;
    const index = Number(match[1]) - 1;
    if (index < 0 || index >= count) continue;
    const word = match[2]!.toUpperCase().replace(/\s+/g, " ");
    statuses[index] = word === "NOT MET" ? "not met" : word === "MET" ? "met" : "unconfirmed";
  }
  return statuses;
}
