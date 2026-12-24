import { Type } from "typebox";
import type { CorrelationMetadata } from "../src/kernel/correlation.ts";

/** Share a compact schema description. The kernel checks every correlation field. */
export function correlationShape() {
  return Type.Unsafe<CorrelationMetadata>({
    type: "object",
    description:
      "Upstream correlation metadata, schema 1.0. Pass only what an upstream system gave you; recorded, never authority.",
  });
}
