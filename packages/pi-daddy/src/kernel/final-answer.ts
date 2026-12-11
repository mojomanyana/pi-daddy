/**
 * The standard final answer (feature `answer`, AGENTS.md decisions of 2026-12-06 and 2026-12-07): the worker's
 * system prompt, in either work mode. In the quality run of 2026-12-06 it was the one change that made workers name
 * a conflict the request contains (split-bill: 12 of 12 sessions with it, 2 of 6 without).
 */
export const FINAL_ANSWER_GUIDANCE =
  "Final answer. When a request changed files, end it with: what changed; then, for each thing the request asked, " +
  "the command you ran that shows it and what it printed (write `not run` where you ran nothing); then any " +
  "requirements that conflict with each other or with the existing code, and the choice you made; then anything " +
  "not done. Keep it short and add no other summary.";
