/**
 * Where a session-owned local socket is bound.
 *
 * A Unix socket path is copied into `sockaddr_un.sun_path`, which holds 108 bytes on Linux and 104 on macOS,
 * terminator included. A longer path cannot be bound: current Node/libuv answers `listen EINVAL`, older ones
 * truncated the path silently and bound a different name from the one the owner then published. The temp directory
 * is operator-controlled (`TMPDIR`), so a long one is ordinary: a benchmark that gives each session its own temp
 * directory produced a 146-byte path, and a root session whose Auto owner cannot listen refuses every approval.
 *
 * The rule here is about length, not about the error: a path of at most `MAX_LOCAL_SOCKET_PATH_BYTES` bytes stays in
 * the temp directory exactly as before. A longer one moves into a directory this process creates with `mkdtemp`
 * under `/tmp`. `mkdtemp` either creates a new directory owned by this uid with mode 0700 or fails, so nothing
 * another user planted in a shared `/tmp` is ever reused, and no other uid can reach the socket inside it. The socket
 * keeps its own unguessable name and the caller still restricts it to 0600 and authenticates every request; the
 * directory is an extra wall, not a replacement for either. The directory holds that one socket and is removed with
 * it.
 *
 * Fails closed and names the variable: when the short directory cannot be created, the caller gets an error that
 * says which path was too long and that `TMPDIR` is the thing to shorten, never a socket somewhere unexpected.
 *
 * Windows named pipes live in their own namespace with no such limit and are returned unchanged.
 */
import { rmdirSync } from "node:fs";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Below both platform limits (107 usable bytes on Linux, 103 on macOS) with room to spare. */
export const MAX_LOCAL_SOCKET_PATH_BYTES = 100;
const SHORT_ROOT = "/tmp";

export interface LocalSocketPlace {
  /** What the owner listens on and every reader connects to. */
  readonly path: string;
  /** Set only when the socket left the temp directory: a 0700 directory of this uid that holds nothing else. */
  readonly directory?: string;
}

/** `at` exists for the tests: production callers pass the socket's name and nothing else. */
export async function placeLocalSocket(
  socketId: string,
  at: { platform?: NodeJS.Platform; shortRoot?: string } = {},
): Promise<LocalSocketPlace> {
  const { platform = process.platform, shortRoot = SHORT_ROOT } = at;
  if (platform === "win32") return { path: `\\\\.\\pipe\\${socketId}` };
  const name = `${socketId}.sock`;
  const direct = join(tmpdir(), name);
  const directBytes = Buffer.byteLength(direct);
  if (directBytes <= MAX_LOCAL_SOCKET_PATH_BYTES) return { path: direct };
  const tooLong = `Local socket path ${direct} is ${directBytes} bytes; at most ${MAX_LOCAL_SOCKET_PATH_BYTES} can be bound`;
  let directory: string;
  try {
    directory = await mkdtemp(join(shortRoot, "pi-daddy-"));
  } catch (error) {
    throw new Error(
      `${tooLong}, and no private directory could be created under ${shortRoot} (${String(error)}). Shorten TMPDIR.`,
    );
  }
  const path = join(directory, name);
  if (Buffer.byteLength(path) > MAX_LOCAL_SOCKET_PATH_BYTES) {
    await rmdir(directory).catch(() => {});
    throw new Error(`${tooLong}, and ${path} is too long as well. Shorten TMPDIR.`);
  }
  return { path, directory };
}

/** After the socket itself is unlinked. Never throws: a directory that still holds something is left for its owner. */
export async function removeSocketDirectory(place: LocalSocketPlace): Promise<void> {
  if (place.directory) await rmdir(place.directory).catch(() => {});
}

/** The same, for a `process.on("exit")` handler, where nothing asynchronous runs. */
export function removeSocketDirectorySync(place: LocalSocketPlace): void {
  if (!place.directory) return;
  try {
    rmdirSync(place.directory);
  } catch {}
}
