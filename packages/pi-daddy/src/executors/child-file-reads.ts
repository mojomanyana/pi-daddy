/** Native read ranges on the active persisted turn. A clipped read establishes only the lines Pi actually delivered. */
export interface CapturedFileRead {
  path: string;
  first: number;
  last: number;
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
        if (
          !Number.isSafeInteger(first) ||
          first < 1 ||
          (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || args.limit < 1))
        )
          continue;
        calls.set(call.id, { path: args.path, first, limit: args.limit });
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
    ranges.push({ path: call.path, first: call.first, last: count === undefined ? Infinity : call.first + count - 1 });
  }
  return Object.freeze(ranges);
}
