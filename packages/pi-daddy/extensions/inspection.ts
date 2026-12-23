/** A scoped child gets fewer capabilities than a normal read-only child.
 * Only exact, pinned file versions are returned. The observer adds no tools
 * to regular children. No paths or text in the extra environment channel.
 */
import { createHash } from "node:crypto";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadBoundedWorkspaceFiles } from "../src/executors/inprocess-readonly.ts";

const stamp = (v: string) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const inspectionToken = "^[a-f0-9]{64}:[a-f0-9]{64}$";
export function validWindow(v: unknown): v is string[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.length <= 4 &&
    v.every((s) => typeof s === "string" && new RegExp(inspectionToken).test(s)) &&
    new Set(v.map((s) => s.slice(0, 64))).size === v.length
  );
}
const allowedPath = (p: unknown): p is string =>
  typeof p === "string" &&
  p.length <= 360 &&
  p.split("/").every((s) => /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u.test(s) && !/[. ]$/.test(s));
export function inspectionReader(pi: ExtensionAPI, raw = process.env.PI_DADDY_INSPECTION_V1) {
  if (raw === undefined) return;
  let scope: string[] = [];
  try {
    const window = JSON.parse(raw);
    if (validWindow(window)) scope = window;
  } catch {
    /* a malformed restriction permits nothing */
  }
  const matches = (p: unknown) => allowedPath(p) && scope.some((item) => item.startsWith(stamp(p) + ":"));
  const message = "Outside the assigned file versions. Stop and report an incomplete inspection.";
  let blocked = false;
  pi.on("tool_call", (event) => {
    if (blocked || event.toolName !== "read" || !matches((event.input as { path?: unknown })?.path)) {
      blocked = true;
      return { block: true, reason: message };
    }
  });
  // Override the built-in read for this leaf only. Return bytes from the
  // checked descriptor, not a second open of a path that could have changed.
  pi.registerTool({
    name: "read",
    label: "Read assigned file",
    description: "Read a complete assigned text file by its exact relative path. No other paths are available.",
    parameters: Type.Object({ path: Type.String({ maxLength: 360 }) }, { additionalProperties: false }),
    async execute(_id, { path }, signal, _update, ctx) {
      signal?.throwIfAborted();
      if (!blocked && matches(path)) {
        const r = await loadBoundedWorkspaceFiles(ctx.cwd, [path]);
        const token = stamp(path) + ":" + r.reviewedDigests[0];
        signal?.throwIfAborted();
        if (r.filesRead.length === 1 && r.skippedFiles.length === 0 && scope.includes(token)) {
          return { content: [{ type: "text" as const, text: r.blocks[0] }], details: { inspectionRead: token } };
        }
      }
      blocked = true;
      throw new Error(message);
    },
  });
}
