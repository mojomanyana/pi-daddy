import { Type } from "typebox";

/**
 * A string enum in the shape Pi's own StringEnum helper emits. A union of literals spells `{"type":"string",
 * "const":…}` once per value; this is about half the tool text, and Pi validates both the same way.
 */
export function stringEnum<T extends string>(values: readonly T[], options: { description?: string } = {}) {
  return Type.Unsafe<T>({ type: "string", enum: [...values], ...options });
}

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export function thinkingShape() {
  return Type.Optional(
    stringEnum(THINKING_LEVELS, {
      description: "Requested Pi thinking level; unsupported model/level combinations fail in the child.",
    }),
  );
}

export function accessShape() {
  return stringEnum(["read", "write"] as const);
}
