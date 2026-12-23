/** Compare visible lookup calls only. This never replaces a result or issues a lookup. */
export type LookupCounts = { calls: number; repeated: number; identical: number };
export function lookupOwner(name: string) {
  if (name === "bookie_search" || name === "bookie_read") return "bookie";
  if (name === "scout_research") return "scout";
  return undefined;
}
export function lookupKey(name: string, args: Record<string, unknown>) {
  let budget = 128;
  function normalize(value: unknown, depth: number): unknown {
    if (depth > 4 || --budget < 0) throw Error();
    if (value === null || typeof value === "boolean" || Number.isFinite(value)) return value;
    if (typeof value === "string" && value.length <= 8192) return value;
    if (Array.isArray(value) && value.length <= 32) return value.map((x) => normalize(x, depth + 1));
    if (typeof value !== "object" || Array.isArray(value)) throw Error();
    const keys = Object.keys(value).sort();
    if (keys.length > 32 || keys.some((k) => k.length > 256)) throw Error();
    return Object.fromEntries(keys.map((k) => [k, normalize((value as Record<string, unknown>)[k], depth + 1)]));
  }
  try {
    const key = JSON.stringify([name, normalize(args, 0)]);
    if (key.length <= 8192) return key;
  } catch {
    // Ignore malformed or unusually large calls.
  }
}
export function lookupText(name: string, text: unknown) {
  if (typeof text !== "string" || !text || text.length > 65536) return;
  if (name === "scout_research") return text;
  try {
    // Bookie's disclosure filter substitutes a notice for retracted results.
    const data = JSON.parse(text);
    if (data?.tool === name && data.result && typeof data.result === "object" && !Array.isArray(data.result))
      return text;
  } catch {
    // Withheld and clipped results cannot establish equality.
  }
}
