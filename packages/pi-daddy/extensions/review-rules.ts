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

/** A line with its Markdown marks taken off: heading marks in front, emphasis and code marks anywhere. */
const bareLine = (line: string) =>
  line
    .replace(/^#{1,6}\s+/, "")
    .replace(/[*_`]/g, "")
    .trim();
const VERDICT_LINE = /^VERDICT: (PASS|FAIL|UNVERIFIED)$/;
/** A review may open with a title; one that opens with more than this many is not opening with its verdict. */
const TITLE_LINES = 2;

/**
 * The verdict the answer opens with, read exactly: the line says `VERDICT: PASS`, `VERDICT: FAIL` or
 * `VERDICT: UNVERIFIED` and nothing else; undefined when it does not.
 *
 * Two things around that line say nothing about the verdict and are passed over (decision 2026-12-07): Markdown
 * headings above it, which are a title, and Markdown marks on it. A local model's sign-off review opened with
 * `## Review: ...` and then `VERDICT: FAIL` with a blocker that was right, and read by its very first line it was no
 * verdict. Prose before the verdict line still makes the answer no verdict, and so do words after the verdict.
 */
export function reviewVerdict(text: string): ReviewVerdict | undefined {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  let at = 0;
  while (at < TITLE_LINES && /^#{1,6}\s/.test(lines[at] ?? "") && !VERDICT_LINE.test(bareLine(lines[at]))) at++;
  const match = VERDICT_LINE.exec(bareLine(lines[at] ?? ""));
  return match ? (match[1] as ReviewVerdict) : undefined;
}

const SECTIONS = ["BLOCKERS", "UNCONFIRMED", "NOTES", "REQUEST CONFLICT", "CONTRACT"] as const;
export type ReviewSectionName = (typeof SECTIONS)[number];
/** A line that is only "none", "n/a" or "nothing": dropped wherever it stands in a section. */
const NOTHING = /^(?:[-*]\s*)?(?:none|n\/a|nothing)\.?$/i;
/**
 * A section's first words saying it is empty: "none", "n/a", "nothing" or "no blockers", alone or with the reason
 * after it ("none. Every stated requirement is exercised by a passing run", "None — no rule is broken", "none
 * found"). "None of the error paths release the lock" is a finding and does not match.
 */
const SAYS_NOTHING =
  /^(?:[-*]\s*)?\(?(?:none|n\/a|nothing|no blockers?)\)?(?:$|\s*[.,;:(—–]|\s+-\s|\s+(?:found|identified|material|remaining|noted|blocking|to report|at all)\b)/i;

/**
 * The lines of one section (`BLOCKERS:` and what follows it up to the next section heading), with "none" and empty
 * lines dropped. Tolerates Markdown emphasis around a heading and content on the heading's own line.
 *
 * A heading is also the section's name alone on its line, with no colon (decision 2026-12-07). The sign-off answer
 * form names its sections without one, and a local model wrote `BLOCKERS` and under it the blocker, so the rules
 * that turn on a listed blocker (a PASS that lists one is no verdict, an UNVERIFIED that lists one is a FAIL) did
 * not see it. A name followed by anything but a colon is still an ordinary line.
 *
 * A section that opens by saying it is empty is empty, and ends there (decision 2026-12-08). A section ran to the
 * next heading, so `BLOCKERS: none.` followed by the reviewer's own account of what it traced, under no heading,
 * was a PASS that lists blockers, which is no verdict. In one run on a local model six of fourteen complete PASS
 * reviews were dropped for that, and three correct deliveries settled BLOCKED after reviews that passed them.
 */
export function reviewSection(text: string, name: ReviewSectionName): string[] {
  const bare = (line: string) => line.replace(/[*_#`]/g, "").trim();
  const heading = (line: string) => {
    for (const section of SECTIONS) {
      const match = new RegExp(`^${section}\\s*(?::\\s*(.*))?$`, "i").exec(bare(line));
      if (match) return { section, rest: (match[1] ?? "").trim() };
    }
    return undefined;
  };
  const found: string[] = [];
  let inside = false;
  let opening = false; // the next content is the section's first
  for (const line of text.split("\n")) {
    const head = heading(line);
    if (head) {
      inside = head.section === name;
      opening = inside;
      if (!inside || !head.rest) continue;
      opening = false;
      if (SAYS_NOTHING.test(head.rest)) inside = false;
      else found.push(head.rest);
      continue;
    }
    if (!inside || !line.trim()) continue;
    if (opening && SAYS_NOTHING.test(bare(line))) {
      inside = false;
      continue;
    }
    opening = false;
    found.push(line.trim());
  }
  return found.filter((line) => !NOTHING.test(line));
}
/**
 * What a sign-off answer comes to at the gate. A PASS that lists blockers says two things and is no verdict; an
 * UNVERIFIED that lists blockers is a FAIL. `alsoBlocked` is a blocker found outside the BLOCKERS section: a
 * contract line the review judged NOT MET (decision 2026-12-05).
 */
export function signoffVerdict(answer: string, alsoBlocked = false): ReviewVerdict | undefined {
  const said = reviewVerdict(answer);
  const blockers = alsoBlocked || reviewSection(answer, "BLOCKERS").length > 0;
  return said === "PASS" && blockers ? undefined : said === "UNVERIFIED" && blockers ? "FAIL" : said;
}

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
