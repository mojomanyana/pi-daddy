/**
 * A command line is limited: on Windows to 32,767 characters for all of it, on Linux to 131,072 bytes for one
 * argument. A task for a sub-agent, its role or the context it gets can be longer. This module takes them around that
 * limit and holds both ends: `longTextsInFiles` runs before a sub-agent starts, the extension below runs inside it.
 *
 * A command line that fits is left as it is. In a longer one the instructions become paths of files, which Pi reads
 * itself. The task becomes one short sentence, and the extension puts the whole text in its place before anything else
 * sees it. A sub-agent that cannot read its task does not start to work.
 *
 * Only the owner can open the files. In a private window they lie in the folder of that window. The sub-agent deletes
 * the task as soon as it has read it; the rest goes when the sub-agent has ended.
 */
import { readFileSync, rmSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { closedFolder } from "../kernel/closed-folder.ts";
import { ENV_TASK_FILE } from "../kernel/env-names.ts";
import { privateFolder } from "../kernel/private-session.ts";

/** What fits. The program that starts the sub-agent adds its own arguments, so this stays well below 32,767. */
const ROOM = 24_000;
const INSTRUCTIONS = ["--append-system-prompt", "--system-prompt"];
const TASK_IN_FILE = "The task of this sub-agent is in a file, because it is too long for a command line.";

/** Pi's arguments end with the task. `env` goes to the sub-agent, and `remove` is called when it has ended. */
export async function longTextsInFiles(
  given: readonly string[],
): Promise<{ args: string[]; env: Record<string, string>; remove: () => Promise<void> }> {
  const args = [...given];
  // On Windows a quote or a backslash may take two characters, and every argument is put in quotes.
  const length = args.reduce((sum, arg) => sum + arg.length + (arg.match(/["\\]/g)?.length ?? 0) + 3, 0);
  if (length <= ROOM) return { args, env: {}, remove: async () => undefined };
  const folder = await closedFolder(privateFolder() ?? tmpdir(), "pi-daddy-texts-");
  const remove = () =>
    rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => undefined);
  const save = async (name: string, text: string) => {
    const path = join(folder, name);
    await writeFile(path, text, { flag: "wx", mode: 0o600 });
    return path;
  };
  try {
    const last = args.length - 1;
    for (let i = 1; i < last; i++)
      if (INSTRUCTIONS.includes(args[i - 1]) && args[i]) args[i] = await save(`instructions-${i}.md`, args[i]);
    const env = { [ENV_TASK_FILE]: await save("task.md", args[last]) };
    args[last] = TASK_IN_FILE;
    const first = args.findIndex((arg, i) => i < last && ["--no-extensions", "-ne", "-e", "--extension"].includes(arg));
    args.splice(first < 0 ? last : first, 0, "-e", fileURLToPath(import.meta.url));
    return { args, env, remove };
  } catch (error) {
    await remove();
    throw error;
  }
}

/** Loaded by the sub-agent, first of all its extensions. */
export default function takeTask(pi: ExtensionAPI): void {
  const file = process.env[ENV_TASK_FILE];
  delete process.env[ENV_TASK_FILE];
  if (!file) return;
  let task: string | undefined;
  try {
    task = readFileSync(file, "utf8");
    rmSync(file);
  } catch (error) {
    throw new Error(`The task for this sub-agent could not be read from its file: ${String(error)}`);
  }
  pi.on("input", ({ text }) => {
    if (task === undefined || !text.includes(TASK_IN_FILE)) return;
    const whole = text.replace(TASK_IN_FILE, () => task!);
    task = undefined;
    return { action: "transform", text: whole };
  });
}
