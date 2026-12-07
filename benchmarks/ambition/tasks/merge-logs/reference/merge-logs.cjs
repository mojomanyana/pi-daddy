"use strict";

function iteratorOf(source, index) {
  if (Array.isArray(source)) return source[Symbol.iterator]();
  if (source && typeof source.next === "function") return source;
  if (source && typeof source[Symbol.iterator] === "function") return source[Symbol.iterator]();
  throw new TypeError(`source ${index} is neither an array nor an iterator`);
}

/** Reads the next entry of one source into `cursor.head`, checking it. False when the source is finished. */
function advance(cursor) {
  const step = cursor.iterator.next();
  if (step.done) return false;
  cursor.position++;
  const entry = step.value;
  const where = `source ${cursor.source}, entry ${cursor.position}`;
  if (typeof entry !== "object" || entry === null) throw new TypeError(`${where} is not an object`);
  if (typeof entry.ts !== "number" || !Number.isFinite(entry.ts)) throw new TypeError(`${where} has no finite ts`);
  if (typeof entry.id !== "string" || entry.id === "") throw new TypeError(`${where} has no id`);
  if (entry.ts < cursor.lastTs) throw new RangeError(`${where} is earlier than the entry before it`);
  cursor.lastTs = entry.ts;
  cursor.head = entry;
  return true;
}

/** Earlier ts first; on equal ts, the earlier source. */
const before = (a, b) => a.head.ts < b.head.ts || (a.head.ts === b.head.ts && a.source < b.source);

function push(heap, cursor) {
  let at = heap.length;
  heap.push(cursor);
  while (at > 0) {
    const parent = (at - 1) >> 1;
    if (!before(cursor, heap[parent])) break;
    heap[at] = heap[parent];
    at = parent;
  }
  heap[at] = cursor;
}

function pop(heap) {
  const top = heap[0];
  const last = heap.pop();
  const size = heap.length;
  if (size) {
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= size) break;
      if (child + 1 < size && before(heap[child + 1], heap[child])) child++;
      if (!before(heap[child], last)) break;
      heap[at] = heap[child];
      at = child;
    }
    heap[at] = last;
  }
  return top;
}

/**
 * Merges sorted sources into one sequence sorted by ts, ties going to the earlier source, dropping any entry
 * whose id was already output. Lazy: holds at most one unread-ahead entry per source.
 */
function* mergeLogs(sources) {
  if (!Array.isArray(sources)) throw new TypeError("sources must be a list");
  const heap = [];
  sources.forEach((source, index) => {
    const cursor = { source: index, iterator: iteratorOf(source, index), position: -1, lastTs: -Infinity, head: null };
    if (advance(cursor)) push(heap, cursor);
  });
  const seen = new Set();
  while (heap.length) {
    const cursor = pop(heap);
    const entry = cursor.head;
    cursor.head = null;
    const fresh = !seen.has(entry.id);
    if (fresh) {
      seen.add(entry.id);
      yield entry;
    }
    if (advance(cursor)) push(heap, cursor);
  }
}

module.exports = { mergeLogs };
