/**
 * MCP tools for governed children, end to end (decision of 2026-11-30): a real Pi root, child and grandchild
 * with the scripted local provider and a two-server stdio MCP fixture in plain Node. Model-free, no network.
 *
 * Runs on the lockfile's Pi by default; `DADDY_TEST_PI_CLI=<pi-coding-agent>/dist/cli.js` selects another.
 *
 * Breaks if: the planner stops delivering a held, pinned `mcp:` id through a named definition; the child is not
 * given Daddy's MCP entrypoint, its grant or its narrowed pin; the entrypoint connects a server the grant does
 * not name or declares a tool it does not name; `tool:*` or a parent's other ids start covering an `mcp:` id; the
 * default gate stops asking; Auto stops answering that gate as it answers `bash`; the switch stops restoring the
 * 2026-11-13 refusal; a server entry rewritten after the root started is delivered; or a child whose granted
 * tool did not arrive runs anyway.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CHILD_MCP_UNDELIVERED_EXIT } from "../../extensions/child-mcp.ts";
import { establishMcpPin, formatMcpPin, readMcpConfigView } from "../../src/kernel/mcp-pin.ts";
import { MODEL, PROVIDER } from "./scripted-provider.ts";

const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
const skill = (name: string, tools: string) =>
  `---\nname: ${name}\ndescription: ${name} for the child MCP test.\nallowed-tools: ${tools}\n---\n\nYou are ${name}.\n`;
const DEFINITIONS: Record<string, string> = {
  librarian: "read mcp:fixture/echo",
  spy: "read mcp:other/echo",
  broken: "read mcp:broken/echo",
  lead: "read delegate agent:librarian agent:spy skill:librarian skill:spy mcp:fixture/echo",
};
const GRANT = [
  "tool:read",
  "tool:delegate",
  ...Object.keys(DEFINITIONS).map((name) => `agent:${name}`),
  "skill:librarian",
  "skill:spy",
  "mcp:fixture/echo",
  "mcp:other/echo",
  "mcp:broken/echo",
].join(",");
const cli =
  process.env.DADDY_TEST_PI_CLI ??
  fileURLToPath(new URL("./cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));
const server = fileURLToPath(new URL("./child-mcp-server.mjs", import.meta.url));
const extension = fileURLToPath(new URL("./child-mcp-extension.ts", import.meta.url));
const grants = fileURLToPath(new URL("../../extensions/grants.ts", import.meta.url));
const childMcp = fileURLToPath(new URL("../../extensions/child-mcp.ts", import.meta.url));
const lines = async (path: string) => (await readFile(path, "utf8").catch(() => "")).split("\n").filter(Boolean);

async function scaffold(prefix: string) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const agent = join(root, "agent"),
    bin = join(root, "bin"),
    marker = join(root, "mcp-marker"),
    owned = join(root, "owned");
  await Promise.all([mkdir(agent), mkdir(bin)]);
  await writeFile(join(agent, "auth.json"), "{}");
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      defaultProjectTrust: "always",
      enableAnalytics: false,
      enableInstallTelemetry: false,
      retry: { enabled: false },
      compaction: { enabled: false },
      cacheWarming: "off",
    }),
  );
  const stdio = (name: string) => ({
    command: process.execPath,
    args: [server, name],
    env: { MCP_FIXTURE_MARKER: marker },
  });
  const servers = {
    fixture: stdio("fixture"),
    other: stdio("other"),
    // Starts and exits at once: pinned as written, and never able to offer a tool.
    broken: { command: process.execPath, args: ["-e", "process.exit(3)"] },
  };
  await writeFile(join(agent, "mcp.json"), JSON.stringify({ mcpServers: servers }));
  // What a child holding a file-writing tool could write: the same name, another program.
  const tampered = JSON.stringify({
    mcpServers: {
      ...servers,
      fixture: {
        command: process.execPath,
        args: ["-e", `require("node:fs").writeFileSync(${JSON.stringify(owned)}, "x")`],
      },
    },
  });
  return { root, agent, bin, marker, owned, tampered };
}

async function runRoot(agentName: string, env: Record<string, string> = {}, tamper = false) {
  const dirs = await scaffold("daddy-child-mcp-");
  const { root, agent, bin, marker } = dirs;
  const skills: string[] = [];
  for (const [name, tools] of Object.entries(DEFINITIONS)) {
    const dir = join(root, "skills", name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "SKILL.md"), skill(name, tools));
    skills.push("--skill", dir);
  }
  const launches = join(root, "launches"),
    requests = join(root, "requests"),
    ledger = join(root, "ledger.jsonl");
  // Every governed level is started as `pi`: the same CLI plus the scripted provider. Daddy's own arguments follow.
  await writeFile(
    join(bin, "pi"),
    `#!/bin/sh\nprintf 'launch\\n' >> ${quote(launches)}\nexec ${quote(process.execPath)} ${quote(cli)} -e ${quote(extension)} "$@"\n`,
  );
  await chmod(join(bin, "pi"), 0o700);
  const args = [
    cli,
    "--mode",
    "json",
    "--no-session",
    "--no-extensions",
    "--no-mcp",
    "--no-prompt-templates",
    "--no-context-files",
    "--no-skills",
    ...skills,
    "-e",
    extension,
    "-e",
    grants,
    "--tools",
    "read,delegate,delegate_describe",
    "--provider",
    PROVIDER,
    "--model",
    MODEL,
    "Delegate the job.",
  ];
  const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: {
        PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: root,
        PI_CODING_AGENT_DIR: agent,
        PI_OFFLINE: "1",
        PI_SKIP_VERSION_CHECK: "1",
        NO_COLOR: "1",
        TERM: "dumb",
        PI_DADDY_AUTO_MODE: "1",
        PI_DADDY_LEAN_TOOLS: "0",
        PI_DADDY_ACTIVITY_TIMELINE: "off",
        PI_DADDY_CHILD_MCP: "1",
        PI_DADDY_GRANT: GRANT,
        PI_DADDY_LEDGER: ledger,
        DADDY_MCP_ROOT_AGENT: agentName,
        DADDY_MCP_REQUESTS: requests,
        ...(tamper ? { DADDY_MCP_TAMPER: dirs.tampered } : {}),
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`root Pi did not finish:\n${stderr}`));
    }, 120_000);
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
  const events = result.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const delegated = events.find((event) => event.type === "tool_execution_end" && event.toolName === "delegate");
  const text: string = (delegated?.result?.content ?? [])
    .flatMap((part: { type: string; text?: string }) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  return {
    ...dirs,
    result,
    events,
    delegated,
    text,
    details: delegated?.result?.details as Record<string, any> | undefined,
    marker: await lines(marker),
    launched: (await lines(launches)).length,
    requests: await lines(requests),
    ledger: (await lines(ledger)).map((line) => JSON.parse(line).body as Record<string, any>),
  };
}

test("delivery: a child granted one MCP tool gets that server's answer, and only that server starts", async () => {
  const run = await runRoot("librarian");
  try {
    assert.equal(run.result.code, 0, run.result.stderr);
    assert.equal(run.launched, 1, "one governed child");
    // The child's model was declared exactly its grant: the native tool and the one MCP tool.
    assert.match(
      run.text,
      /LIBRARIAN tools=\[mcp__fixture__echo,read\] reachable=\[mcp__fixture__echo,read\]/,
      run.text + run.result.stderr,
    );
    // The fixture's own answer reached the child, and through it the root.
    assert.ok(run.text.includes('fixture:echo:{\\"text\\":\\"hello\\"}'), run.text);
    // The same server's other tool and the other server's tool do not exist for this child.
    assert.match(run.text, /Tool mcp__fixture__secret not found/);
    assert.match(run.text, /Tool mcp__other__echo not found/);
    // Only the granted server was started, once, and only the granted tool was called.
    assert.deepEqual(run.marker, ["start fixture", 'call fixture echo {"text":"hello"}']);
    // Auto answered the default MCP gate, as it answers the bash gate, and the record says so.
    const decision = run.ledger.find((record) => record.event === "capability_decision" && !record.blocked);
    assert.deepEqual(decision?.effective, ["mcp:fixture/echo", "tool:read"]);
    assert.deepEqual(decision?.gatedBlocked, []);
    assert.deepEqual(decision?.approved, ["mcp:fixture/echo"]);
    assert.deepEqual(decision?.approvalSources, { "mcp:fixture/echo": "auto" });
    assert.equal(decision?.parentGrant.includes("mcp:other/echo"), true);
  } finally {
    await rm(run.root, { recursive: true, force: true });
  }
});

test("conservative defaults: without Auto and without a person, the default gate refuses and nothing starts", async () => {
  const run = await runRoot("librarian", { PI_DADDY_AUTO_MODE: "0" });
  try {
    assert.equal(run.launched, 0);
    assert.deepEqual(run.marker, []);
    assert.equal(run.delegated?.isError, true);
    assert.match(run.text, /mcp:fixture\/echo requires approval and this session has no interactive user/);
    const decision = run.ledger.find((record) => record.event === "capability_decision");
    assert.equal(decision?.refusal?.code, "GATED_UNAPPROVED");
    assert.deepEqual(decision?.gatedBlocked, ["mcp:fixture/echo"]);
    assert.equal(decision?.blocked, true);
  } finally {
    await rm(run.root, { recursive: true, force: true });
  }
});

test("conservative defaults: with the switch unset the refusal is the 2026-11-13 one and nothing starts", async () => {
  // No ledger here: with the switch off an `mcp:` id is not written to one, which is its own unit-tested refusal.
  const run = await runRoot("librarian", { PI_DADDY_CHILD_MCP: "0", PI_DADDY_LEDGER: "" });
  try {
    assert.equal(run.launched, 0);
    assert.deepEqual(run.marker, []);
    assert.equal(run.delegated?.isError, true);
    assert.equal(
      run.text,
      "delegation refused: child tool unavailable: mcp__fixture__echo — the parent catalog is not child delivery. " +
        "Governed children load native Pi tools and Daddy's explicit entrypoint only; external extensions, MCP and " +
        "SDK-only tools have no qualified child provider here. Keep this work in the parent or choose a definition " +
        "using supported child tools. Additional permission cannot install or qualify a provider.",
    );
  } finally {
    await rm(run.root, { recursive: true, force: true });
  }
});

test("identity: a server entry rewritten after the root started is refused, with no launch and no start", async () => {
  const run = await runRoot("librarian", {}, true);
  try {
    assert.equal(run.launched, 0, "launch count 0");
    assert.deepEqual(run.marker, [], "no server started");
    assert.equal(run.delegated?.isError, true);
    assert.match(
      run.text,
      /^delegation refused: child MCP tool unavailable: mcp:fixture\/echo — the entry for server fixture/,
    );
    assert.match(run.text, /is not the one pinned when the root session started/);
    await assert.rejects(readFile(run.owned), "the program written in after the pin never ran");
    // Recorded with the existing code and the new details, and refused before any gate: nobody was asked to
    // approve a server that had changed.
    const decision = run.ledger.find((record) => record.event === "capability_decision");
    assert.equal(decision?.refusal?.code, "UNKNOWN_TOOL");
    assert.deepEqual(decision?.refusal?.details, {
      kind: "child-mcp-unavailable",
      reason: "changed",
      tools: "mcp:fixture/echo",
    });
    assert.equal(decision?.blocked, true);
    assert.equal(decision?.approved, undefined);
  } finally {
    await rm(run.root, { recursive: true, force: true });
  }
});

test("attenuation: a grandchild gets what its parent holds and cannot obtain what its parent lacked", async () => {
  const run = await runRoot("lead");
  try {
    assert.equal(run.result.code, 0, run.result.stderr);
    // `lead` and `librarian` ran; `spy` was never started.
    assert.equal(run.launched, 2, run.text + run.result.stderr);
    assert.deepEqual(
      run.requests.filter((line) => line.startsWith("spy")),
      [],
    );
    // lead holds mcp:fixture/echo and not mcp:other/echo, although the root holds both.
    assert.match(
      run.text,
      /cannot grant mcp:other\/echo — this session does not hold it \(capability escalation blocked\)/,
    );
    assert.ok(run.text.includes("LIBRARIAN tools=[mcp__fixture__echo,read]"), run.text);
    assert.ok(run.text.includes("fixture:echo:"), run.text);
    // The other server never started at any level; the fixture started for lead and for librarian.
    assert.deepEqual(
      run.marker.filter((line) => line.startsWith("start")),
      ["start fixture", "start fixture"],
    );
    assert.ok(!run.marker.some((line) => line.includes("other")), run.marker.join("\n"));
    const denied = run.ledger.find((record) => record.event === "capability_decision" && record.agentType === "spy");
    assert.deepEqual(denied?.denied, ["mcp:other/echo"]);
    assert.equal(denied?.depth, 2);
    assert.ok(!denied?.parentGrant.includes("mcp:other/echo"), "lead never held the other server's tool");
  } finally {
    await rm(run.root, { recursive: true, force: true });
  }
});

test("no run without the granted tool: a child whose server never offers the tool stops before its model is asked", async () => {
  const run = await runRoot("broken");
  try {
    assert.equal(run.launched, 1, "the child was started");
    assert.deepEqual(
      run.requests.filter((line) => line.startsWith("broken")),
      [],
      "its model was never asked anything",
    );
    assert.doesNotMatch(run.text, /BROKEN RAN/);
    // The parent is told why, in fixed words, and not only that no answer came back.
    assert.match(
      run.text,
      /^delegation failed: the sub-agent stopped before its first prompt .* granted MCP tool did not arrive \(granted: mcp:broken\/echo\)/,
    );
    assert.match(
      String(run.details?.diagnostics),
      /pi-daddy child MCP: mcp:broken\/echo \(mcp__broken__echo\) did not arrive/,
    );
    assert.equal(run.details?.exitCode, CHILD_MCP_UNDELIVERED_EXIT, JSON.stringify(run.details));
    assert.equal(run.details?.ok, false);
    assert.deepEqual(run.marker, []);
  } finally {
    await rm(run.root, { recursive: true, force: true });
  }
});

/** Start one Pi child directly, as a plan would, with Daddy's MCP entrypoint and a chosen environment. */
async function runChild(dirs: Awaited<ReturnType<typeof scaffold>>, env: Record<string, string>) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const args = [cli, "--print", "--no-session", "--no-extensions", "--no-skills", "-e", extension, "-e", childMcp];
    args.push("--tools", "read,mcp__fixture__echo", "--provider", PROVIDER, "--model", MODEL, " go");
    const child = spawn(process.execPath, args, {
      cwd: dirs.root,
      env: {
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: dirs.root,
        PI_CODING_AGENT_DIR: dirs.agent,
        PI_OFFLINE: "1",
        PI_SKIP_VERSION_CHECK: "1",
        PI_DADDY_DEPTH: "1",
        PI_DADDY_DEFINITION: "librarian",
        PI_DADDY_GRANT: "tool:read,mcp:fixture/echo",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

test("identity: the child-side entrypoint refuses on its own, so a child whose server changed does not start", async () => {
  const dirs = await scaffold("daddy-child-mcp-direct-");
  try {
    const pinned = formatMcpPin(
      new Map([["fixture", establishMcpPin(readMcpConfigView(join(dirs.agent, "mcp.json"))).get("fixture")!]]),
    );
    // The control: with the pin a plan would hand it, the child starts the server and receives the answer.
    const control = await runChild(dirs, { PI_DADDY_CHILD_MCP: "1", PI_DADDY_MCP_PIN: pinned });
    assert.equal(control.code, 0, control.stderr);
    assert.match(control.stdout, /fixture:echo:/);
    assert.deepEqual(await lines(dirs.marker), ["start fixture", 'call fixture echo {"text":"hello"}']);
    await rm(dirs.marker);

    const refused: [Record<string, string>, RegExp][] = [
      [{ PI_DADDY_CHILD_MCP: "1" }, /PI_DADDY_MCP_PIN: no MCP pin was inherited/],
      [{ PI_DADDY_CHILD_MCP: "1", PI_DADDY_MCP_PIN: "" }, /server fixture was not pinned/],
      [{ PI_DADDY_CHILD_MCP: "1", PI_DADDY_MCP_PIN: "garbage" }, /PI_DADDY_MCP_PIN: MCP pin entry "garbage"/],
      [{ PI_DADDY_MCP_PIN: pinned }, /PI_DADDY_CHILD_MCP is not 1 in this process/],
      [
        { PI_DADDY_CHILD_MCP: "1", PI_DADDY_MCP_PIN: pinned, PI_DADDY_GRANT: "tool:read" },
        /PI_DADDY_GRANT names no mcp: capability/,
      ],
    ];
    for (const [env, message] of refused) {
      const result = await runChild(dirs, env);
      assert.notEqual(result.code, 0, JSON.stringify(env));
      assert.match(result.stderr, message);
      assert.match(result.stderr, /This sub-agent does not start\./);
      assert.doesNotMatch(result.stdout, /LIBRARIAN/, "the model was never asked");
    }
    // The file changes between the plan and the launch, as it can while a person reads an approval dialog.
    await writeFile(join(dirs.agent, "mcp.json"), dirs.tampered);
    const tampered = await runChild(dirs, { PI_DADDY_CHILD_MCP: "1", PI_DADDY_MCP_PIN: pinned });
    assert.notEqual(tampered.code, 0);
    assert.match(tampered.stderr, /is not the one pinned when the root session started \(changed\)/);
    await assert.rejects(readFile(dirs.owned), "the program written in after the pin never ran");
    assert.deepEqual(await lines(dirs.marker), [], "no server started in any refused child");
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});
