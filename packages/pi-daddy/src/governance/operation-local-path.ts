import { win32 } from "node:path";

export function localOperationPath(path: string): boolean {
  if (process.platform !== "win32") return path.startsWith("/");
  if (!/^[A-Za-z]:\\/.test(path) || win32.normalize(path) !== path) return false;
  return (
    path.length === 3 ||
    path
      .slice(3)
      .split("\\")
      .every(
        (part) =>
          part.length > 0 &&
          !/[<>:"/|?*\x00-\x1f]|[. ]$/.test(part) &&
          !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part),
      )
  );
}
