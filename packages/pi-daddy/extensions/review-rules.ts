/**
 * What both review gates ask of a reviewer, and how their answers are read (AGENTS.md decision of 2026-12-04).
 *
 * The automatic cold review (`extensions/work-mode.ts`) and the final sign-off review (`extensions/final-review.ts`)
 * share one definition of a blocker. Before it, the cold review was asked to check "boundary/edge cases" and
 * "memory/resource cleanup" with no reference point and the sign-off to pass "only when the whole candidate is
 * acceptable"; in the reviewer check of 2026-12-03 both failed 64 to 77 percent of correct deliveries, mostly on
 * inputs no request mentioned and on runs the reviewer could not see. No imports.
 */

/** The definition of a blocker, with generic examples that are not taken from any benchmark task. */
export const BLOCKER_STANDARD = [
  "What counts as a blocker. A finding is a blocker only if it does one of these five things:",
  "1. It breaks something the request states, including its examples.",
  "2. It breaks existing behaviour that code, tests or callers rely on.",
  "3. It gives a wrong result or crashes on an input a real user of this code would plausibly send, even if the " +
    "request does not list that input.",
  "4. It risks security or data: it leaks a secret, lets untrusted input run commands or reach files it should " +
    "not, or deletes or corrupts data.",
  "5. It makes a change the request did not ask for and does not need: an edit to another file, a change to " +
    "existing behaviour or output, or a clean-up outside the request's scope. Tests for the change and updates the " +
    "change requires of its callers are within scope.",
  "Give each blocker its source: the request sentence it breaks, the file and line it breaks, or a concrete input " +
    "and the wrong output it produces.",
  "Everything else is a note, not a blocker: inputs far outside plausible use (numbers beyond the safe integer " +
    "range, years past 9999, deliberately hostile input to an internal helper), hardening, style, and tests the " +
    "request did not ask for. Notes never fail a review.",
  "If the request contradicts itself or the existing code, say so under REQUEST CONFLICT. A conflict is not a " +
    "defect of the code and does not fail the review on its own.",
  "Examples. Blocker (1): the request says temperatures are rounded to one decimal and toFahrenheit(21.05) " +
    "returns 69.89. Blocker (2): the change renames the exported loadConfig to readConfig while scripts/deploy.js " +
    'still calls loadConfig. Blocker (3): normalizeEmail(" Ann@Example.com ") keeps the spaces that form input ' +
    "routinely has. Blocker (5): asked to add a CSV export, the change also renames variables across the billing " +
    "module. Note, not a blocker: a helper that formats a person's age is not checked against an age of 10**20.",
].join("\n");

/** How the cold review answers: PASS or FAIL, then its sections. */
export const COLD_REVIEW_ANSWER_FORMAT = [
  "Answer in this form. The first line is exactly VERDICT: PASS or VERDICT: FAIL; FAIL only when there is at " +
    "least one blocker.",
  "BLOCKERS: one line each, `- [file:line] the flaw — its source — the minimal fix`, or none",
  "NOTES: at most 5, one line each, or none",
  "REQUEST CONFLICT: where the request contradicts itself or the existing code, or none",
  "You see a diff and the runs below, not the program: a requirement to show a run, or one that no run covers, is " +
    "not a blocker here; list it under NOTES as unconfirmed.",
].join("\n");

/** How a sign-off review answers: one of three verdicts, then its sections. */
export const SIGNOFF_ANSWER_FORMAT = [
  "Answer with one of these first lines, exactly:",
  "VERDICT: PASS when you found no blocker and nothing the request asks remains unconfirmed. A requirement is " +
    "confirmed by a run in the evidence that exercises it, or by code simple enough that reading it settles it. A " +
    "run confirms only the inputs it ran: judge every other case the request names from the code.",
  "VERDICT: FAIL when you found at least one blocker.",
  "VERDICT: UNVERIFIED when you found no blocker but could not confirm something the request asks.",
  "Then these sections: BLOCKERS (FAIL only, one line each with its source), UNCONFIRMED (UNVERIFIED only, one " +
    "line for each thing you could not confirm), NOTES (at most 5, one line each, or none), REQUEST CONFLICT " +
    "(or none). A partial review cannot pass.",
].join("\n");

export type ReviewVerdict = "PASS" | "FAIL" | "UNVERIFIED";

/** The verdict on the answer's first non-empty line, read exactly; undefined when there is none. */
export function reviewVerdict(text: string): ReviewVerdict | undefined {
  const first = text
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  const match = /^VERDICT: (PASS|FAIL|UNVERIFIED)$/.exec(first ?? "");
  return match ? (match[1] as ReviewVerdict) : undefined;
}

const SECTIONS = ["BLOCKERS", "UNCONFIRMED", "NOTES", "REQUEST CONFLICT", "CONTRACT"] as const;
export type ReviewSectionName = (typeof SECTIONS)[number];
const NOTHING = /^(?:[-*]\s*)?(?:none|n\/a|nothing)\.?$/i;

/**
 * The lines of one section (`BLOCKERS:` and what follows it up to the next section heading), with "none" and empty
 * lines dropped. Tolerates Markdown emphasis around a heading and content on the heading's own line.
 */
export function reviewSection(text: string, name: ReviewSectionName): string[] {
  const heading = (line: string) => {
    const bare = line.replace(/[*_#`]/g, "").trim();
    for (const section of SECTIONS) {
      const match = new RegExp(`^${section}\\s*:\\s*(.*)$`, "i").exec(bare);
      if (match) return { section, rest: match[1].trim() };
    }
    return undefined;
  };
  const found: string[] = [];
  let inside = false;
  for (const line of text.split("\n")) {
    const head = heading(line);
    if (head) {
      inside = head.section === name;
      if (inside && head.rest) found.push(head.rest);
      continue;
    }
    if (inside && line.trim()) found.push(line.trim());
  }
  return found.filter((line) => !NOTHING.test(line));
}

/** What a review gave beside its verdict that the user should see: its notes and any request conflict. */
export function reviewRemarks(text: string): string | undefined {
  const notes = reviewSection(text, "NOTES").slice(0, 5);
  const conflict = reviewSection(text, "REQUEST CONFLICT");
  const parts = [
    ...(notes.length
      ? ["Notes (not blocking):", ...notes.map((line) => (line.startsWith("-") ? line : `- ${line}`))]
      : []),
    ...(conflict.length
      ? ["Request conflict:", ...conflict.map((line) => (line.startsWith("-") ? line : `- ${line}`))]
      : []),
  ];
  return parts.length ? parts.join("\n") : undefined;
}
