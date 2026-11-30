/**
 * The model-facing shape of a context handoff request (ADR-0078), shared by `delegate`, `delegate_all` and
 * `delegate_chain` so the three cannot describe the same parameter differently.
 *
 * Validation is NOT here. `parseContextRequest` in the kernel is the authority, because a schema the model sees and
 * a rule the planner enforces are two things, and this package's record is full of the second drifting from the
 * first. This shape exists to tell the model what the parameter is for.
 */
import { Type } from "typebox";
import { stringEnum } from "./schema-enum.ts";
import {
  CONTEXT_MODES,
  DEFAULT_CONTEXT_TURNS,
  MAX_CONTEXT_FILES,
  MAX_CONTEXT_TURNS,
} from "../src/kernel/context-handoff.ts";

const MODE_DESCRIPTION =
  "What of YOUR session this sub-agent receives. none: nothing beyond its definition and the task. " +
  "files: the contents of paths you name. pruned: recent turns plus turns naming those files. " +
  "summary: your 'summary'. fork: your whole session (needs a human's approval). The definition's " +
  "allowed-tools caps this. A child with read tools in this workspace: prefer none and let it inspect the checkout.";

/** `described: false` for the per-item copies in `delegate_all` and `delegate_chain`, which point at `delegate`. */
export function contextShape({ described = true } = {}) {
  const text = (description: string) => (described ? { description } : {});
  return Type.Object({
    mode: stringEnum(CONTEXT_MODES, text(MODE_DESCRIPTION)),
    files: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        maxItems: MAX_CONTEXT_FILES,
        ...text(`At most ${MAX_CONTEXT_FILES} repository-relative paths, for files and pruned.`),
      }),
    ),
    summary: Type.Optional(Type.String(text("What the sub-agent needs to know, in your own words."))),
    turns: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: MAX_CONTEXT_TURNS,
        ...text(`For pruned: how many recent turns to keep. Default ${DEFAULT_CONTEXT_TURNS}.`),
      }),
    ),
  });
}
