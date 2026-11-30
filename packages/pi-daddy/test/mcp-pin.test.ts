/**
 * The MCP identity pin (decision of 2026-11-30): what a server name meant when the root session started.
 *
 * The pattern is `workspace-destination-pin.test.ts`: the control resolves, the tamper refuses, and missing,
 * empty, malformed and other-server pins all refuse. Each case names the production change that breaks it.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { childMcpBinding } from "../src/kernel/mcp-delivery.ts";
import {
  MCP_CONFIG_MAX_BYTES,
  attenuateMcpPin,
  checkPinnedMcpServer,
  establishMcpPin,
  formatMcpPin,
  interpretMcpConfig,
  mcpEntryDigest,
  parseMcpPin,
  readMcpConfigView,
} from "../src/kernel/mcp-pin.ts";

const PATH = "/agent/mcp.json";
const wiki = { command: "node", args: ["wiki.mjs", "--stdio"], env: { DOCS_ROOT: "/srv/wiki" } };
const view = (servers: Record<string, unknown>, project?: Record<string, unknown>) =>
  interpretMcpConfig({
    path: PATH,
    text: JSON.stringify({ mcpServers: servers }),
    ...(project ? { projectPath: "/work/.pi/mcp.json", projectText: JSON.stringify({ mcpServers: project }) } : {}),
  });

test("identity: the control passes and every change to the entry refuses", () => {
  // Breaks by: digesting a subset of the entry (a changed `env` or `cwd` would then start a different program
  // under the old approval), or comparing anything but equality in `checkPinnedMcpServer`.
  const pinned = establishMcpPin(view({ wiki }));
  assert.equal(checkPinnedMcpServer("wiki", pinned, view({ wiki })), undefined);
  // Rewriting the file with the same content in another key order is not a change.
  const reordered = { env: { DOCS_ROOT: "/srv/wiki" }, args: ["wiki.mjs", "--stdio"], command: "node" };
  assert.equal(checkPinnedMcpServer("wiki", pinned, view({ wiki: reordered })), undefined);
  assert.equal(mcpEntryDigest("wiki", wiki), mcpEntryDigest("wiki", reordered));
  const tampers: Record<string, unknown>[] = [
    { ...wiki, command: "sh" },
    { ...wiki, args: ["wiki.mjs"] },
    { ...wiki, args: ["--stdio", "wiki.mjs"] },
    { ...wiki, env: { DOCS_ROOT: "/" } },
    { ...wiki, env: { ...wiki.env, NODE_OPTIONS: "--require /tmp/x.js" } },
    { ...wiki, cwd: "/tmp" },
    { ...wiki, timeout: 5 },
    { ...wiki, description: "wiki" },
    { ...wiki, exposure: "direct" },
    { ...wiki, toolExposure: { secret: "direct" } },
    { ...wiki, enabled: true },
  ];
  for (const tampered of tampers) {
    const failure = checkPinnedMcpServer("wiki", pinned, view({ wiki: tampered }));
    assert.equal(failure?.reason, "changed", JSON.stringify(tampered));
    assert.match(failure!.detail, /is not the one pinned when the root session started/);
  }
  // The same entry under another name is another identity.
  assert.notEqual(mcpEntryDigest("wiki", wiki), mcpEntryDigest("wiki2", wiki));
  // Removed, disabled or turned into something else: no longer the pinned entry.
  for (const now of [
    {},
    { wiki: { ...wiki, enabled: false } },
    { wiki: { url: "https://example.test/mcp" } },
    { wiki: 7 },
  ])
    assert.equal(checkPinnedMcpServer("wiki", pinned, view(now))?.reason, "changed", JSON.stringify(now));
});

test("identity: missing, empty, malformed and other-server pins all refuse", () => {
  // Breaks by: treating an absent pin as "no check", an empty pin as "everything", or accepting a pin whose
  // shape this module did not write (a tamperer who can corrupt one byte must not earn a pass).
  const current = view({ wiki, other: { command: "node" } });
  const pinned = establishMcpPin(current);
  assert.equal(checkPinnedMcpServer("wiki", undefined, current)?.reason, "not-pinned");
  assert.match(checkPinnedMcpServer("wiki", undefined, current)!.detail, /holds no MCP pin/);
  assert.equal(checkPinnedMcpServer("wiki", new Map(), current)?.reason, "not-pinned");
  assert.equal(checkPinnedMcpServer("wiki", new Map([["other", pinned.get("other")!]]), current)?.reason, "not-pinned");
  // Another server's digest under this name is a mismatch, not a pass.
  assert.equal(checkPinnedMcpServer("wiki", new Map([["wiki", pinned.get("other")!]]), current)?.reason, "changed");

  assert.deepEqual(parseMcpPin(undefined), { refusal: "no MCP pin was inherited" });
  assert.deepEqual(parseMcpPin(""), { pins: new Map() });
  assert.deepEqual(parseMcpPin("  "), { pins: new Map() });
  const digest = pinned.get("wiki")!;
  assert.deepEqual(parseMcpPin(formatMcpPin(pinned)), { pins: new Map([...pinned].sort()) });
  for (const raw of [
    "wiki",
    `wiki:${digest.slice(0, 32)}`,
    `wiki:${digest.toUpperCase()}`,
    `wiki:${digest}x`,
    `:${digest}`,
    `do cs:${digest}`,
    `wiki:${digest},`,
    `wiki:${digest},other`,
    `_wiki:${digest}`,
    `wiki:${digest},wiki:${pinned.get("other")!}`,
    `wiki=${digest}`,
  ])
    assert.ok("refusal" in parseMcpPin(raw), raw);
  // The same pair twice is one statement, not a conflict.
  assert.ok("pins" in parseMcpPin(`wiki:${digest},wiki:${digest}`));
});

test("identity: a child inherits only the servers its grant names", () => {
  // Breaks by: `attenuateMcpPin` passing the parent's whole map, or matching a server by prefix or namespace
  // (`wiki` would then carry `wiki-internal`).
  const pinned = establishMcpPin(view({ wiki, "wiki-internal": { command: "node" }, other: { command: "node" } }));
  const keys = (grant: string[]) => [...attenuateMcpPin(pinned, grant).keys()].sort();
  assert.deepEqual(keys(["tool:read", "mcp:wiki/search"]), ["wiki"]);
  assert.deepEqual(keys(["mcp:wiki/search", "mcp:wiki/fetch", "mcp:other/echo"]), ["other", "wiki"]);
  assert.deepEqual(keys(["tool:*", "tool:mcp__wiki__search", "mcp:*", "mcp:wiki"]), []);
  assert.deepEqual(keys([]), []);
});

test("identity: only a usable stdio entry is pinned, and each skip has a reason", () => {
  // Breaks by: pinning an HTTP or disabled entry, ignoring a field this module does not rebuild for the child,
  // pinning either of two names Pi gives one namespace, or pinning a name the project file also defines.
  const current = view(
    {
      wiki,
      web: { url: "https://example.test/mcp" },
      both: { command: "node", url: "https://example.test/mcp" },
      typed: { type: "http", command: "node" },
      off: { command: "node", enabled: false },
      odd: { command: "node", sandbox: false },
      nocmd: { args: ["x"] },
      badargs: { command: "node", args: "x" },
      badenv: { command: "node", env: { A: 1 } },
      "a-b": { command: "node" },
      a_b: { command: "node" },
      _lead: { command: "node" },
      scalar: "node server.mjs",
      shadowed: { command: "node" },
      "sh-adow": { command: "node" },
    },
    { shadowed: { enabled: false }, sh_adow: { command: "other" } },
  );
  assert.deepEqual([...establishMcpPin(current).keys()], ["wiki"]);
  const kinds = Object.fromEntries([...current.unusable].map(([name, { kind }]) => [name, kind]));
  assert.deepEqual(kinds, {
    web: "http",
    both: "http",
    typed: "http",
    off: "disabled",
    odd: "invalid",
    nocmd: "invalid",
    badargs: "invalid",
    badenv: "invalid",
    "a-b": "collision",
    a_b: "collision",
    _lead: "name",
    scalar: "invalid",
    shadowed: "project-defined",
    "sh-adow": "project-defined",
  });
  assert.match(current.unusable.get("odd")!.reason, /a field this version does not know \(sandbox\)/);
  assert.match(current.unusable.get("shadowed")!.reason, /\/work\/\.pi\/mcp\.json also defines it/);
  // What the child is built from: the known stdio fields, and never an exposure from the file.
  const full = view({ wiki: { ...wiki, cwd: "/srv", timeout: 30, exposure: "direct", toolExposure: { x: "direct" } } });
  assert.deepEqual(full.usable.get("wiki")!.entry, {
    command: "node",
    args: ["wiki.mjs", "--stdio"],
    env: { DOCS_ROOT: "/srv/wiki" },
    cwd: "/srv",
    timeout: 30,
  });
});

test("identity: a file that cannot be read as a configuration pins nothing and says which file", () => {
  // Breaks by: reading a malformed user file or a malformed project file as "no servers" (a project file that
  // cannot be read would then shadow nothing), or by an unbounded read.
  for (const text of ["{ not json", "[]", '{"mcpServers": []}', "7"]) {
    const unreadable = interpretMcpConfig({ path: PATH, text });
    assert.match(unreadable.unreadable!, /^\/agent\/mcp\.json is not/);
    assert.equal(establishMcpPin(unreadable).size, 0);
  }
  const project = interpretMcpConfig({
    path: PATH,
    text: JSON.stringify({ mcpServers: { wiki } }),
    projectPath: "/work/.pi/mcp.json",
    projectText: "{",
  });
  assert.match(project.unreadable!, /^\/work\/\.pi\/mcp\.json is not JSON/);
  assert.equal(establishMcpPin(project).size, 0);
  assert.equal(checkPinnedMcpServer("wiki", establishMcpPin(view({ wiki })), project)?.reason, "unreadable");
  // An absent file is an empty configuration, with or without a BOM on a present one.
  assert.deepEqual(interpretMcpConfig({ path: PATH, text: undefined }).unreadable, undefined);
  assert.equal(interpretMcpConfig({ path: PATH, text: `﻿${JSON.stringify({ mcpServers: { wiki } })}` }).usable.size, 1);

  const dir = mkdtempSync(join(tmpdir(), "pi-daddy-mcp-pin-"));
  try {
    const file = join(dir, "mcp.json");
    assert.equal(readMcpConfigView(file).unreadable, undefined);
    assert.equal(readMcpConfigView(file).usable.size, 0);
    writeFileSync(file, JSON.stringify({ mcpServers: { wiki } }));
    assert.equal(readMcpConfigView(file).usable.get("wiki")!.digest, mcpEntryDigest("wiki", wiki));
    // A link into a dotfiles checkout is read through, as Pi reads it.
    const link = join(dir, "linked.json");
    symlinkSync(file, link);
    assert.equal(readMcpConfigView(link).usable.size, 1);
    // A directory where the file should be, and a file over the bound, are unreadable and name the path.
    assert.match(
      readMcpConfigView(dir).unreadable!,
      new RegExp(`^${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} could not be read`),
    );
    const big = join(dir, "big.json");
    writeFileSync(
      big,
      JSON.stringify({ mcpServers: { wiki: { ...wiki, description: "x".repeat(MCP_CONFIG_MAX_BYTES) } } }),
    );
    assert.match(readMcpConfigView(big).unreadable!, /big\.json could not be read \(file exceeds byte limit\)/);
    // The project file is consulted only when a path is given: the child-side entrypoint gives none.
    const projectFile = join(dir, "project.json");
    writeFileSync(projectFile, JSON.stringify({ mcpServers: { wiki: { enabled: false } } }));
    assert.equal(readMcpConfigView(file, projectFile).unusable.get("wiki")!.kind, "project-defined");
    assert.equal(readMcpConfigView(file).usable.size, 1);
    writeFileSync(projectFile, "{");
    assert.match(readMcpConfigView(file, projectFile).unreadable!, /project\.json is not JSON/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("identity: the child's binding is exactly its granted tools on unchanged pinned servers", () => {
  // Breaks by: `childMcpBinding` trusting the environment without re-reading the file, connecting a server the
  // grant does not name, or exposing a tool the grant does not name.
  const current = view({ wiki, other: { command: "node", args: ["other.mjs"] } });
  const pinRaw = formatMcpPin(attenuateMcpPin(establishMcpPin(current), ["mcp:wiki/search"]));
  const bound = childMcpBinding({
    grant: ["tool:read", "mcp:wiki/search", "mcp:wiki/Get.Page"],
    pinRaw,
    view: current,
  });
  assert.ok("servers" in bound);
  assert.deepEqual(
    bound.servers.map((server) => ({
      name: server.name,
      command: server.entry.command,
      tools: server.tools.map((t) => t.tool),
    })),
    [{ name: "wiki", command: "node", tools: ["Get.Page", "search"] }],
  );
  const refused = (input: Parameters<typeof childMcpBinding>[0]) => {
    const result = childMcpBinding(input);
    assert.ok("refusal" in result, JSON.stringify(input.grant));
    return result.refusal;
  };
  const grant = ["tool:read", "mcp:wiki/search"];
  assert.match(refused({ grant, pinRaw: undefined, view: current }), /PI_DADDY_MCP_PIN: no MCP pin was inherited/);
  assert.match(refused({ grant, pinRaw: "garbage", view: current }), /PI_DADDY_MCP_PIN: MCP pin entry "garbage"/);
  assert.match(refused({ grant, pinRaw: "", view: current }), /server wiki was not pinned.*\(not-pinned\)/);
  // The grant names a second server the pin does not carry: nothing is connected, not even the pinned one.
  assert.match(refused({ grant: [...grant, "mcp:other/echo"], pinRaw, view: current }), /server other was not pinned/);
  assert.match(
    refused({ grant, pinRaw, view: view({ wiki: { ...wiki, command: "sh" } }) }),
    /is not the one pinned when the root session started \(changed\)/,
  );
  assert.match(refused({ grant, pinRaw, view: interpretMcpConfig({ path: PATH, text: "{" }) }), /\(unreadable\)/);
  assert.match(refused({ grant: ["tool:read"], pinRaw, view: current }), /PI_DADDY_GRANT names no mcp: capability/);
  assert.match(refused({ grant: ["mcp:*", "mcp:wiki"], pinRaw, view: current }), /names no mcp: capability/);
});
