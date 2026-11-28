import { createHash } from "node:crypto";
/** Native read ranges on the active persisted turn. A clipped read establishes only the lines Pi actually delivered. */
export interface CapturedFileRead {
  path: string;
  first: number;
  last: number;
  /** Digest only the file text actually delivered, excluding the native continuation notice. */
  textSha256: string;
}
const object = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);
export function successfulFileReads(messages: readonly unknown[]): readonly CapturedFileRead[] {
  const calls = new Map<string, { path: string; first: number; limit?: number }>();
  const ranges: CapturedFileRead[] = [];
  for (const row of messages) {
    if (!object(row)) continue;
    if (row.role === "assistant" && Array.isArray(row.content)) {
      for (const call of row.content) {
        if (!object(call) || call.type !== "toolCall" || call.name !== "read" || typeof call.id !== "string") continue;
        const args = call.arguments;
        if (!object(args) || typeof args.path !== "string") continue;
        const first = args.offset ?? 1;
        const limit = args.limit ?? undefined;
        if (
          !Number.isSafeInteger(first) ||
          first < 1 ||
          (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
        )
          continue;
        calls.set(call.id, { path: args.path, first, limit });
      }
    }
    if (row.role !== "toolResult" || row.toolName !== "read" || row.isError !== false) continue;
    const call = calls.get(row.toolCallId);
    calls.delete(row.toolCallId);
    if (!call || !Array.isArray(row.content) || row.content.length !== 1 || row.content[0]?.type !== "text") continue;
    const clip = row.details?.truncation;
    if (clip?.firstLineExceedsLimit) continue;
    const count = clip?.truncated ? clip.outputLines : call.limit;
    if (count !== undefined && (!Number.isSafeInteger(count) || count < 1)) continue;
    const text = row.content[0].text;
    if (typeof text !== "string") continue;
    const delivered = count === undefined ? text : text.split("\n").slice(0, count).join("\n");
    ranges.push({
      path: call.path,
      first: call.first,
      last: count === undefined ? Infinity : call.first + count - 1,
      textSha256: createHash("sha256").update(delivered).digest("hex"),
    });
  }
  return Object.freeze(ranges);
}
