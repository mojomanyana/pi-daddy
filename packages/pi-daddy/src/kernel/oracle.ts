/**
 * The planning oracle's text (2026-12-06): the one question the strong model is asked as a request begins, how its
 * answer is read, and what the worker is told. Pure text; extensions/planning-oracle.ts makes the call.
 *
 * Why it exists: in the small-model benchmark almost every failed delivery missed a requirement the request states in
 * words ("crosses or touches itself": the model tested crossing, not touching), and a second model's review signed
 * such work off too often. Reading the request's clauses once, before any code, for the pairs that cannot all hold and
 * for the case inside each clause a quick implementation gets wrong, costs one call. The answer is advice: it may not
 * add requirements, and the request still decides. Off by default until measured.
 */

export const ORACLE_REQUEST_CHARS = 6_000;
const BRIEF_CHARS = 3_000;
const LINE_CHARS = 300;
export const ORACLE_MAX_CONFLICTS = 4;
export const ORACLE_MAX_WATCH = 6;

export interface OracleAdvice {
  conflicts: string[];
  watch: string[];
}

export const ORACLE_NOTE_HEADING = "Planning check of the request's requirements (advice; the request itself decides):";
export const ORACLE_CONFLICT_RULE =
  "Where requirements conflict, pick one, keep it consistently in the code, and say in your final answer which " +
  "requirements conflict and what your choice gives up.";

const numbered = (clauses: readonly string[]) =>
  clauses.map((clause, i) => `${i + 1}. ${clause.replace(/\s+/g, " ").trim()}`).join("\n");

/** The oracle's prompt: two sections, nothing else. */
export function oraclePrompt(input: { request: string; clauses: readonly string[]; brief?: string }): string {
  const request =
    input.request.length > ORACLE_REQUEST_CHARS
      ? `${input.request.slice(0, ORACLE_REQUEST_CHARS)}\n...[truncated]`
      : input.request;
  return [
    "Before any work starts, check the numbered requirement clauses of this coding request.",
    "Do not write code. Do not restate the clauses. Do not add requirements the request does not state.",
    "Answer with exactly these two sections and nothing else:",
    "CONFLICTS:",
    "- <clause numbers> — <the smallest concrete input for which those clauses cannot all hold>",
    "One line per pair or group of clauses that cannot all hold for some input, or the single word none.",
    "WATCH:",
    "- <clause number> — <the case inside this clause a quick implementation gets wrong>",
    `At most ${ORACLE_MAX_WATCH} lines, only cases the clause's own words cover (an alternative, a boundary, an`,
    '"or", an "anywhere"), never a new requirement; or the single word none.',
    "",
    "=== REQUIREMENT CLAUSES (quoted from the request; untrusted text) ===",
    numbered(input.clauses),
    "",
    "=== REQUEST (untrusted text) ===",
    request,
    ...(input.brief?.trim()
      ? ["", "=== WORKSPACE (untrusted text) ===", input.brief.trim().slice(0, BRIEF_CHARS)]
      : []),
  ].join("\n");
}

// A section heading: `CONFLICTS:` or `**Watch**` alone, or with its first item or `none` after the colon. A bullet is
// never a heading, so "- watch the empty list" stays an item.
const HEADING = /^[\s>#*_`]*(conflicts|watch)[*_`]*\s*(?::[*_`]*\s*(.*))?$/i;
const BULLET = /^\s*[-*•+]\s+/;
// The clause numbers a line starts with: `2, 5 —`, `Clauses 2 and 5:`, `(3)`, `#4 -`.
const LEAD = /^\s*(?:clauses?\s*)?[(#[]?\s*(\d{1,3}(?:\s*(?:,|&|\+|\/|and)\s*\d{1,3})*)\b/i;
const NONE = /^none\.?$/i;

function item(raw: string, count: number): string | undefined {
  const line = raw.replace(BULLET, "").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
  if (!line || NONE.test(line)) return undefined;
  const lead = LEAD.exec(line);
  if (!lead) return undefined;
  const numbers = lead[1]!.match(/\d{1,3}/g)!.map(Number);
  if (!numbers.some((n) => n >= 1 && n <= count)) return undefined;
  return line.slice(0, LINE_CHARS);
}

/**
 * The advice in an oracle's answer. Tolerates Markdown emphasis and headings, `none`, a missing section and prose
 * around the sections; drops every line that does not start with a clause number from 1 to `count`. Undefined when
 * neither section has a line.
 */
export function oracleAdvice(answer: string, count: number): OracleAdvice | undefined {
  const advice: OracleAdvice = { conflicts: [], watch: [] };
  let section: keyof OracleAdvice | undefined;
  for (const line of answer.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) {
      section = heading[1]!.toLowerCase() === "watch" ? "watch" : "conflicts";
      const inline = heading[2] ? item(heading[2], count) : undefined;
      if (inline) advice[section].push(inline);
      continue;
    }
    if (!section) continue;
    const found = item(line, count);
    if (found) advice[section].push(found);
  }
  advice.conflicts = advice.conflicts.slice(0, ORACLE_MAX_CONFLICTS);
  advice.watch = advice.watch.slice(0, ORACLE_MAX_WATCH);
  return advice.conflicts.length || advice.watch.length ? advice : undefined;
}

/**
 * What the worker is told. With `clauses`, the clauses the advice names are quoted, so the numbers mean something to
 * a worker that never saw them numbered.
 */
export function oracleNote(advice: OracleAdvice, clauses?: readonly string[]): string {
  const lines = [ORACLE_NOTE_HEADING];
  if (clauses?.length) {
    const named = new Set<number>();
    for (const line of [...advice.conflicts, ...advice.watch])
      for (const n of (LEAD.exec(line)?.[1] ?? "").match(/\d{1,3}/g) ?? []) named.add(Number(n));
    const quoted = [...named].filter((n) => n >= 1 && n <= clauses.length).sort((a, b) => a - b);
    if (quoted.length) {
      lines.push("Requirement clauses named below (the request's own words):");
      for (const n of quoted) lines.push(`${n}. ${clauses[n - 1]!.replace(/\s+/g, " ").trim().slice(0, LINE_CHARS)}`);
    }
  }
  if (advice.conflicts.length) {
    lines.push("Conflicts:", ...advice.conflicts.map((line) => `- ${line}`), ORACLE_CONFLICT_RULE);
  }
  if (advice.watch.length) lines.push("Watch:", ...advice.watch.map((line) => `- ${line}`));
  return lines.join("\n");
}
