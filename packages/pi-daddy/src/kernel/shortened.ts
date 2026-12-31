/**
 * A text that is too long for its place keeps its start or its end, and one line says how much is missing. `of` names
 * the text and `then` says what to do about the rest.
 */
export function startOf(text: string, room: number, of = "", then = ""): string {
  if (text.length <= room) return text;
  // Half a character would not survive a model provider.
  const kept = text.slice(0, room).replace(/[\uD800-\uDBFF]$/, "");
  return `${kept}\n[Only the first ${room} of ${text.length} characters${of && ` ${of}`} are above.${then && ` ${then}`}]`;
}

export function endOf(text: string, room: number, of = "", then = ""): string {
  if (text.length <= room) return text;
  const kept = text.slice(-room).replace(/^[\uDC00-\uDFFF]/, "");
  return `[Only the last ${room} of ${text.length} characters${of && ` ${of}`} are below.${then && ` ${then}`}]\n${kept}`;
}

/** Below this share a file's part of a diff says too little: a change of so many files is cut at its end instead. */
const LEAST_SHARE = 2_000;

/**
 * A diff that is not longer than `room`, apart from the notes that say what is missing. The parts of short files stay
 * whole and the long ones share what is left, so that a lock file does not hide what changed in the files after it.
 */
export function diffWithin(diff: string, room: number, then: string): string {
  if (diff.length <= room) return diff;
  const parts = diff.split(/^(?=diff --git |--- \/dev\/null$)/m);
  let left = room;
  let share = room;
  parts
    .map((part) => part.length)
    .sort((a, b) => a - b)
    .every((size, at) => {
      share = Math.floor(left / (parts.length - at));
      left -= size;
      return size <= share;
    });
  if (share < LEAST_SHARE || parts.length === 1) return startOf(diff, room, "of this diff", then);
  return parts.map((part) => startOf(part.trimEnd(), share, "of this file's diff", then)).join("\n");
}
