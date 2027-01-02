/** Small display cache: bounded metadata reads, no filesystem traversal or durable writes. */
import { constants } from "node:fs";
import { open, stat } from "node:fs/promises";
import { readBoundedTextSync } from "../kernel/bounded-read-sync.ts";
import { parseActivityTimeline, detailForTimeline } from "./activity-timeline.ts";
/**
 * A project's activity file grows by about 65 KB with each request and nothing shortens it. The view is drawn again
 * and again while Pi works, so it reads the newest part of a large file, which is more than one session writes. Until
 * 2026-12-29 a file over 2 MiB, about thirty requests, was not shown at all.
 */
const MAX_BYTES = 8 * 1024 * 1024;
const files = new Map<
  string,
  {
    checked: number;
    identity: string;
    text: string;
    /** Bytes before `text` that were not read. */
    older: number;
    timeline?: ReturnType<typeof parseActivityTimeline>;
  }
>();
/** The end of the file from the start of a line. */
async function newest(path: string, size: number): Promise<{ text: string; older: number }> {
  if (size <= MAX_BYTES) return { text: readBoundedTextSync(path, { maxBytes: MAX_BYTES }).text, older: 0 };
  const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const bytes = Buffer.alloc(MAX_BYTES);
    const { bytesRead } = await handle.read(bytes, 0, MAX_BYTES, size - MAX_BYTES);
    const start = bytes.indexOf("\n") + 1;
    return { text: bytes.toString("utf8", start, bytesRead), older: size - MAX_BYTES + start };
  } finally {
    await handle.close();
  }
}
export async function dashboardFile(path: string, now = Date.now()): Promise<string> {
  const cached = files.get(path);
  if (cached && now - cached.checked < 1000) return cached.text;
  const s = await stat(path);
  if (!s.isFile()) throw Error("Dashboard metadata is not in a regular file");
  const identity = `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
  if (cached?.identity === identity) {
    cached.checked = now;
    return cached.text;
  }
  const { text, older } = await newest(path, s.size);
  files.set(path, { checked: now, identity, text, older });
  while (files.size > 4) files.delete(files.keys().next().value!);
  return text;
}
/** How much of the file, before the text that `dashboardFile` gave for it, was not read. */
export const dashboardOlder = (path: string) => files.get(path)?.older ?? 0;
export function dashboardTimeline(path: string, text: string) {
  const cached = files.get(path);
  if (cached?.text === text) return (cached.timeline ??= parseActivityTimeline(text, cached.older > 0));
  return parseActivityTimeline(text);
}

// One explicit selection, read once. A fresh p/f selection obtains a new checked snapshot.
let detail: { selection: object; source: string; key: string; value: ReturnType<typeof detailForTimeline> } | undefined;
export function dashboardSelectedDetail(selection: { field: "prompt" | "final" }, source: string, key: string) {
  if (detail?.selection !== selection || detail.source !== source || detail.key !== key)
    detail = { selection, source, key, value: detailForTimeline(source, key, selection.field) };
  return detail.value;
}
