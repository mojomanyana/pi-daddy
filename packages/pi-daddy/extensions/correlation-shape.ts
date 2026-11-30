import { Type } from "typebox";
import type { CorrelationMetadata } from "../src/kernel/correlation.ts";

/**
 * The model-facing form of correlation schema 1.0: an opaque object. `normaliseCorrelation` in
 * src/kernel/correlation.ts is the authority and refuses, as a recorded `planDelegation` decision, an undeclared
 * field, an unsupported schema_version, a wrong type or an open assurance_scope. Spelling the 22 fields and both
 * scope variants out here cost about 300 tokens on each of `delegate`, `delegate_all` and `delegate_chain` on
 * every model call (measured 2026-11-30), for a parameter a model only copies from an upstream system.
 */
export function correlationShape() {
  return Type.Unsafe<CorrelationMetadata>({
    type: "object",
    description:
      "Upstream correlation metadata, schema 1.0. Pass only what an upstream system gave you; recorded, never authority.",
  });
}
