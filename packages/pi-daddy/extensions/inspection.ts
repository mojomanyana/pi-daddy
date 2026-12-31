/** A scoped child gets fewer capabilities than a normal read-only child.
 * Only exact, pinned file versions are returned. The observer adds no tools
 * to regular children. No paths or text in the extra environment channel.
 */
import { createHash } from "node:crypto";
import { Type } from "typebox";
import type { ModelCatalogue } from "../src/kernel/model-preflight.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadBoundedWorkspaceFiles } from "../src/executors/inprocess-readonly.ts";

const stamp = (v: string | readonly unknown[]) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
function profileId(row: unknown, effort: string | undefined) {
  const m = row as Record<string, unknown> | undefined;
  if (!m || ![m.provider, m.id, m.api, m.baseUrl, effort].every((x) => typeof x === "string" && x.length > 0)) return;
  return stamp([m.provider, m.id, m.api, m.baseUrl, m.contextWindow, m.maxTokens, effort]);
}
export type InspectionScope = { files: readonly string[]; profile: string };
// Only the currently selected model and effort may consume a Director approval.
// Keep the endpoint in memory. Inspect the exact catalogue row again before launch.
export function pinInspection(
  request: { model?: string; thinking?: string; inspection?: readonly string[] },
  ctx: { model?: { provider: string; id: string }; modelRegistry: ModelCatalogue },
  effort: (() => string) | undefined,
) {
  const { model, thinking, inspection } = request;
  const fail = () => {
    throw new Error("Inspection scope, model or effort changed. Recheck the selection before starting.");
  };
  const initial = profileId(ctx.model, thinking);
  if (inspection && inspection.length > MAX_WINDOW)
    throw new Error(
      `Inspection of ${inspection.length} files did not start: one inspection takes at most ${MAX_WINDOW}. ` +
        "Split the files over several inspections.",
    );
  if (!initial || !validWindow(inspection)) return fail();
  const check = (resolved: { model?: string; thinking?: string } = request) => {
    const current = ctx.model;
    if (
      !current ||
      !thinking ||
      resolved.model !== model ||
      resolved.thinking !== thinking ||
      model !== current.provider + "/" + current.id ||
      profileId(current, effort?.()) !== initial ||
      profileId(ctx.modelRegistry.find(current.provider, current.id), thinking) !== initial
    )
      fail();
  };
  check();
  return { scope: { files: [...inspection], profile: initial }, check };
}
export const inspectionToken = "^[a-f0-9]{64}:[a-f0-9]{64}$";
/** The list goes to the child in one value of the environment. Windows takes 32,767 characters for it. */
const MAX_WINDOW = 200;
export function validWindow(v: unknown): v is string[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.length <= MAX_WINDOW &&
    v.every((s) => typeof s === "string" && new RegExp(inspectionToken).test(s)) &&
    new Set(v.map((s) => s.slice(0, 64))).size === v.length
  );
}
const allowedPath = (p: unknown): p is string =>
  typeof p === "string" &&
  p.length <= 4_096 &&
  p.split("/").every((s) => /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u.test(s) && !/[. ]$/.test(s));
export function inspectionReader(pi: ExtensionAPI, raw = process.env.PI_DADDY_INSPECTION_V1) {
  if (raw === undefined) return;
  let scope: string[] = [],
    profile: string | undefined;
  try {
    const window = JSON.parse(raw);
    if (validWindow(window?.files) && typeof window.profile === "string" && /^[0-9a-f]{64}$/.test(window.profile)) {
      scope = window.files;
      profile = window.profile;
    }
  } catch {
    /* a malformed restriction permits nothing */
  }
  // A child resolves its own catalogue. Check it before each provider turn and before returning a file.
  const selected = (model: unknown) => {
    try {
      if (profile && profileId(model, pi.getThinkingLevel()) === profile) return true;
    } catch {}
    profile = undefined;
    return false;
  };
  pi.on("context_with_system", (_event, ctx) => {
    if (selected(ctx.model)) return;
    ctx.abort();
    return { messages: [] };
  });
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
    parameters: Type.Object({ path: Type.String() }, { additionalProperties: false }),
    async execute(_id, { path }, signal, _update, ctx) {
      signal?.throwIfAborted();
      let unread = "";
      if (!blocked && selected(ctx.model) && matches(path)) {
        const r = await loadBoundedWorkspaceFiles(ctx.cwd, [path]);
        const token = stamp(path) + ":" + r.reviewedDigests[0];
        signal?.throwIfAborted();
        if (r.filesRead.length === 1 && r.skippedFiles.length === 0 && scope.includes(token) && selected(ctx.model)) {
          return { content: [{ type: "text" as const, text: r.blocks[0] }], details: { inspectionRead: token } };
        }
        if (r.skippedFiles.length) unread = ` It could not be read: ${r.skippedFiles[0]}.`;
      }
      blocked = true;
      throw new Error(message + unread);
    },
  });
}
