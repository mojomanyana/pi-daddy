/**
 * A session-owned socket must be bindable whatever the temp directory is called.
 *
 * The defect these cases pin: `TMPDIR` pointed at a per-session scratch directory, the Auto owner's socket path came
 * to 146 bytes, `listen` answered EINVAL, and a print-mode session refused every approval for its whole life. Older
 * Node/libuv builds truncate such a path instead of refusing it, so nothing here depends on the error: the cases
 * assert the length of the path that is published, which is wrong on every build without the placement rule.
 *
 * Production changes that break them: binding under `tmpdir()` unconditionally again (the published path exceeds the
 * limit); creating the short directory with anything other than `mkdtemp` (it is no longer 0700, or is reused);
 * dropping the `chmod` of the socket; leaving the directory behind on close; or moving a path that already fits.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { parseAutoModeRef } from "../src/kernel/auto-mode.ts";
import { connectAutoMode, createAutoModeAuthority } from "../src/governance/auto-mode-policy.ts";
import { MAX_LOCAL_SOCKET_PATH_BYTES, placeLocalSocket } from "../src/governance/local-socket.ts";
import { ensureDashboardSessionServer } from "../extensions/dashboard-session-server.ts";
import { dashboardSessionRequest } from "../src/products/dashboard-session-client.ts";
import type { GrantsSession } from "../extensions/session.ts";

const posix = process.platform !== "win32";

/** A real temp directory whose name alone is longer than any socket path may be, shaped like the one that failed. */
async function withLongTmpdir<T>(run: (longDirectory: string) => Promise<T>): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), "pi-daddy-long-tmp-"));
  const long = join(root, "scratch-20261203-1228-rc-smoke-gpt-6-luna", "pi-sessions-F3vZXD", "0beb1c60e74aad7e", "tmp");
  mkdirSync(long, { recursive: true });
  const before = process.env.TMPDIR;
  process.env.TMPDIR = long;
  try {
    assert.equal(tmpdir(), long);
    assert.ok(Buffer.byteLength(long) > MAX_LOCAL_SOCKET_PATH_BYTES - 40, "the fixture must force the long branch");
    return await run(long);
  } finally {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(root, { recursive: true, force: true });
  }
}

test("a path that fits stays in the temp directory, and a Windows pipe is never moved", async () => {
  const before = process.env.TMPDIR;
  if (posix) process.env.TMPDIR = "/tmp";
  try {
    const place = await placeLocalSocket("daddy-auto-1-0123456789abcdef");
    if (posix) assert.deepEqual(place, { path: "/tmp/daddy-auto-1-0123456789abcdef.sock" });
  } finally {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
  }
  await withLongTmpdir(async () => {
    assert.deepEqual(await placeLocalSocket("daddy-auto-1-0123456789abcdef", { platform: "win32" }), {
      path: "\\\\.\\pipe\\daddy-auto-1-0123456789abcdef",
    });
  });
});

test("the limit counts bytes, and a placement that cannot be made is refused by name", { skip: !posix }, async () => {
  // 3 bytes per character: 30 characters is 90 bytes, which a count of characters would wave through.
  const root = mkdtempSync(join(tmpdir(), "pi-daddy-wide-tmp-"));
  const wide = join(root, "\u6f22".repeat(30));
  const shortRoot = mkdtempSync(join(tmpdir(), "pd-"));
  mkdirSync(wide);
  const before = process.env.TMPDIR;
  process.env.TMPDIR = wide;
  try {
    assert.ok(join(wide, "s.sock").length < MAX_LOCAL_SOCKET_PATH_BYTES);
    const place = await placeLocalSocket("s", { shortRoot });
    assert.ok(place.directory, "a 90-byte directory name leaves no room, whatever its length in characters");
    assert.equal(dirname(place.path), place.directory);
    assert.equal(dirname(place.directory), shortRoot);
    rmSync(place.directory, { recursive: true });
    // A name too long for any directory: refused, naming the variable, and nothing is left behind.
    await assert.rejects(
      placeLocalSocket("x".repeat(120), { shortRoot }),
      /bytes; at most 100 can be bound.*too long as well\. Shorten TMPDIR/s,
    );
    assert.deepEqual(readdirSync(shortRoot), []);
    // No usable short root: refused the same way rather than bound somewhere unexpected.
    await assert.rejects(
      placeLocalSocket("s", { shortRoot: join(shortRoot, "missing") }),
      /bytes; at most 100 can be bound, and no private directory could be created under .*ENOENT.*Shorten TMPDIR/s,
    );
  } finally {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(root, { recursive: true, force: true });
    rmSync(shortRoot, { recursive: true, force: true });
  }
});

test(
  "under a long temp directory the Auto owner listens on a short private socket a child can reach",
  { skip: !posix },
  async () => {
    await withLongTmpdir(async (long) => {
      const authority = await createAutoModeAuthority({ enabled: false, source: "default" });
      const { socketPath } = authority.reference;
      const directory = dirname(socketPath);
      try {
        assert.ok(
          Buffer.byteLength(socketPath) <= MAX_LOCAL_SOCKET_PATH_BYTES,
          `${socketPath} is ${Buffer.byteLength(socketPath)} bytes`,
        );
        assert.ok(!socketPath.startsWith(long), "the socket is not under the long temp directory");
        assert.match(socketPath, /^\/tmp\/pi-daddy-[A-Za-z0-9]{6}\/daddy-auto-\d+-[a-f0-9]{16}\.sock$/);
        // The directory is this uid's alone, the socket keeps its own 0600, and nothing else shares the directory.
        const held = lstatSync(directory);
        assert.ok(held.isDirectory());
        assert.equal(held.mode & 0o777, 0o700);
        assert.equal(held.uid, process.getuid!());
        const socket = lstatSync(socketPath);
        assert.ok(socket.isSocket());
        assert.equal(socket.mode & 0o777, 0o600);
        assert.equal(socket.uid, process.getuid!());
        assert.deepEqual(readdirSync(directory), [socketPath.slice(directory.length + 1)]);
        // What a governed child does with the reference it inherits: parse it (which refuses a long path), then ask.
        const reader = connectAutoMode(parseAutoModeRef(JSON.stringify(authority.reference)));
        try {
          assert.equal(await reader.admit(), false);
          authority.set(true, "session");
          assert.equal(await reader.admit(), true);
          const foreign = connectAutoMode({ ...authority.reference, token: "0".repeat(48) });
          await assert.rejects(foreign.admit(), /Unauthorized/);
          await foreign.close();
        } finally {
          await reader.close();
        }
      } finally {
        await authority.close();
      }
      assert.equal(existsSync(socketPath), false);
      assert.equal(existsSync(directory), false, "the private directory is removed with the socket");
    });
  },
);

test("an owner that exits without closing takes its private socket directory with it", { skip: !posix }, async () => {
  await withLongTmpdir(async () => {
    const moduleUrl = new URL("../src/governance/auto-mode-policy.ts", import.meta.url).href;
    const script = `import { createAutoModeAuthority } from ${JSON.stringify(moduleUrl)};
      const authority = await createAutoModeAuthority({ enabled: false, source: "default" });
      console.log(authority.reference.socketPath);
      process.exit(0);`;
    const child = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    const socketPath = child.stdout.trim();
    assert.match(socketPath, /^\/tmp\/pi-daddy-[A-Za-z0-9]{6}\//);
    assert.equal(existsSync(dirname(socketPath)), false);
  });
});

test("the dashboard's session socket follows the same rule", { skip: !posix }, async () => {
  await withLongTmpdir(async (long) => {
    const session = { ownerBound: true, reloadLifecycle: { root: {} } } as unknown as GrantsSession;
    const endpoint = await ensureDashboardSessionServer(session);
    const directory = dirname(endpoint.socketPath);
    try {
      assert.ok(Buffer.byteLength(endpoint.socketPath) <= MAX_LOCAL_SOCKET_PATH_BYTES);
      assert.ok(!endpoint.socketPath.startsWith(long));
      assert.equal(lstatSync(directory).mode & 0o777, 0o700);
      assert.equal(lstatSync(endpoint.socketPath).mode & 0o777, 0o600);
      // A wrong token is still refused over the moved socket: the directory adds a wall, it replaces nothing.
      await assert.rejects(dashboardSessionRequest(endpoint.socketPath, "0".repeat(48), { action: "get" }));
    } finally {
      await endpoint.close();
    }
    assert.equal(existsSync(directory), false);
  });
});
