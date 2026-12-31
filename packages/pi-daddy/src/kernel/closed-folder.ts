/**
 * A new folder that other accounts of the computer cannot open. A Windows folder inherits its parent's permissions,
 * and a temp folder may be open to other accounts (Codex adds its sandbox users there), so there it is closed to them
 * before anything is written. Elsewhere `mkdtemp` makes it private.
 */
import { execFile } from "node:child_process";
import { mkdtemp, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

export async function closedFolder(parent: string, name: string): Promise<string> {
  if (process.platform !== "win32") return mkdtemp(join(parent, name));
  const folder = await mkdtemp(join(await realpath(parent), name));
  const icacls = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe");
  // S-1-3-4 is whoever owns the folder, S-1-5-18 is Windows itself.
  const onlyOwner = [folder, "/inheritance:r", "/grant:r", "*S-1-3-4:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"];
  await promisify(execFile)(icacls, onlyOwner, { windowsHide: true, timeout: 10_000 });
  return folder;
}
