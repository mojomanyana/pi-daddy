import { createHash } from "node:crypto";
export interface InspectionResult {
  requested: number;
  matched: number;
  failed: number;
  complete: boolean;
}
// Only a paired result from the current physical branch counts. A worker's
// prose, usage counters and unrelated tool calls are never proof of a read.
export function inspectBranch(expected: readonly string[]) {
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const open = new Map<string, string>(),
    seen = new Set<string>(),
    read = new Set<string>();
  let failed = 0;
  return {
    observe(m: Record<string, unknown>) {
      if (m.role === "assistant" && Array.isArray(m.content))
        for (const call of m.content) {
          if (call?.type !== "toolCall") continue;
          const path = call.arguments?.path;
          if (
            call.name !== "read" ||
            typeof call.id !== "string" ||
            !call.id.trim() ||
            seen.has(call.id) ||
            typeof path !== "string"
          ) {
            failed++;
            continue;
          }
          seen.add(call.id);
          open.set(call.id, path);
        }
      if (m.role === "toolResult") {
        const id = typeof m.toolCallId === "string" ? m.toolCallId : "";
        const path = open.get(id);
        open.delete(id);
        const text =
          Array.isArray(m.content) && m.content.length === 1 && m.content[0]?.type === "text"
            ? m.content[0].text
            : undefined;
        const header = "=== FILE: " + path + " ===\n";
        const receipt = (m.details as { inspectionRead?: unknown } | undefined)?.inspectionRead;
        if (
          path &&
          m.toolName === "read" &&
          m.isError === false &&
          typeof receipt === "string" &&
          expected.includes(receipt) &&
          typeof text === "string" &&
          text.startsWith(header) &&
          receipt === hash(JSON.stringify(path)) + ":" + hash(text.slice(header.length))
        )
          read.add(receipt);
        else failed++;
      }
    },
    result(): InspectionResult {
      const missing = failed + open.size;
      return {
        requested: expected.length,
        matched: read.size,
        failed: missing,
        complete: missing === 0 && expected.length > 0 && read.size === expected.length,
      };
    },
  };
}
