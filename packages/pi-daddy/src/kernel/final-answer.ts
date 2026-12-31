/**
 * The standard final answer (feature `answer`, AGENTS.md decisions of 2026-12-06 and 2026-12-07): the worker's
 * system prompt, in either work mode. In the quality run of 2026-12-06 it was the one change that made workers name
 * a conflict the request contains (split-bill: 12 of 12 sessions with it, 2 of 6 without).
 */
export const FINAL_ANSWER_GUIDANCE =
  "Final answer. When a request changed files, begin it with one plain sentence: is everything done that the user " +
  "asked for, also before an interruption, or what is still open. Say there what they have now, in everyday words " +
  "and without names of files or code. Then what changed, in a few lines, also what nobody asked for; then, for " +
  "each thing the request asked, the command that shows it, exactly as you ran it after the last change, and the " +
  "line of its output that matters (for a change that you did not check, write `not run`); then any requirements " +
  "that conflict with each other or with the existing code, and the choice you made; then anything not done, or " +
  "wrong beside the request and left alone: name every fault you saw, the way the user meets it. Leave out a part " +
  "that would only say none, and run no check again when nothing changed since. A question to the user comes last, " +
  "in a line of its own, and only when it matters for what they asked. Keep it short and add no other summary.";
