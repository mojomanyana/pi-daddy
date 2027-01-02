import assert from "node:assert/strict";
import { access, mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type AgentSessionRuntime,
  type ExtensionAPI,
  type ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import {
  PROJECT_MEMORY_OWNER_EVENT,
  PROJECT_MEMORY_OWNER_REQUEST,
  type ProjectMemoryOwner,
} from "../../extensions/project-memory-owner.ts";
import {
  DASHBOARD_SOURCE_EVENT,
  type DashboardSourceRegistrationReply,
} from "../../src/kernel/dashboard-observation.ts";
import { dashboardSessionRequest } from "../../src/products/dashboard-session-client.ts";
import { renderDashboardScreen, dashboardScreenState } from "../../src/products/dashboard-screen.ts";
import grants from "../../extensions/grants.ts";
import { createGrantsSession, type GrantsSession } from "../../extensions/session.ts";
import { closeSessionAutoMode, setAutoApproval } from "../../extensions/session-auto-mode.ts";
import { ensureDashboardSessionServer } from "../../extensions/dashboard-session-server.ts";
import { grantStorePath, projectLedgerPath } from "../../src/governance/grant-store.ts";
import { projectSettingsPath } from "../../src/kernel/project-paths.ts";
import { GRANT_ENV_KEYS } from "../../src/kernel/propagation.ts";
import { createFixture } from "./fixture-harness.ts";
import { workModeSnapshot } from "../../extensions/work-mode.ts";

for (const contribute of [true, false]) {
  test(`interactive startup revalidates selected agents before dispatch ${contribute ? "with late contributions" : "even with identical selected paths"}`, async () => {
    const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE"];
    const saved = new Map(keys.map((key) => [key, process.env[key]]));
    let current: GrantsSession | undefined;
    let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
    try {
      for (const key of keys) delete process.env[key];
      process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
      fixture = await createFixture({
        mode: "tui",
        prepare: async (root) => {
          process.env.PI_CODING_AGENT_DIR = join(root, "agent");
          for (const [where, name] of [
            ["agent/skills", "review"],
            ["agent/skills", "withdrawn"],
            ["contributed", "later"],
          ]) {
            const path = join(root, where, name, "SKILL.md");
            await mkdir(dirname(path), { recursive: true });
            await writeFile(
              path,
              `---\nname: ${name}\ndescription: Fixture\nallowed-tools: Bash\n---\nCheck local facts.\n`,
            );
          }
        },
        extension: (root) => (pi) => {
          current = createGrantsSession(undefined);
          grants(pi, current);
          if (contribute) pi.on("resources_discover", () => ({ skillPaths: [join(root, "contributed", "later")] }));
        },
      });
      assert.equal(current?.grantSource, "default");
      assert.equal(current.governed, true);
      assert.equal(current.mayDelegate, true);
      assert.equal(
        current.definitions.has("review"),
        true,
        "installed role is present before any turn or slash command",
      );
      assert.ok(current.gated.includes("tool:bash"));
      const preview = current.definitions.get("review");
      assert.equal(preview?.allowedTools, "Bash");
      assert.ok(current.definitions.has("withdrawn"));
      assert.equal(current.sessionApprovals.size, 0);
      assert.equal(fixture.requests.length, 0);
      for (const path of [
        grantStorePath(fixture.root),
        projectSettingsPath(fixture.root),
        projectLedgerPath(fixture.root),
      ])
        await assert.rejects(access(path), { code: "ENOENT" });
      const selectedSkills = join(fixture.root, "agent", "skills");
      await writeFile(
        join(selectedSkills, "review", "SKILL.md"),
        "---\nname: review\ndescription: Narrowed fixture\nallowed-tools: Read\n---\nOnly read supplied files.\n",
      );
      await unlink(join(selectedSkills, "withdrawn", "SKILL.md"));
      await fixture.session.prompt("use the synthetic scripted provider");
      assert.equal(current.definitions.has("later"), contribute);
      const bound = current.definitions.get("review");
      assert.equal(bound?.allowedTools, "Read");
      assert.notEqual(bound?.definitionId, preview?.definitionId);
      assert.equal(current.definitions.has("withdrawn"), false);
      assert.equal(current.sessionApprovals.size, 0);
      assert.deepEqual(fixture.errors, []);
    } finally {
      if (current) {
        await (await ensureDashboardSessionServer(current)).close();
        await closeSessionAutoMode(current);
      }
      await fixture?.close();
      for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
    }
  });
}

test("ordinary trusted Pi startup and reload offer Bookie memory with zero prompts or Auto configuration", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
  let emit: ExtensionAPI["events"]["emit"] | undefined;
  try {
    for (const key of keys) delete process.env[key];
    fixture = await createFixture({
      mode: "tui",
      prepare: async (root) => {
        process.env.PI_CODING_AGENT_DIR = join(root, "agent");
      },
      extension: () => (pi) => {
        grants(pi, createGrantsSession(undefined));
        emit = pi.events.emit.bind(pi.events);
      },
    });
    await fixture.session.bindExtensions({ mode: "tui", uiContext: { notify() {} } as unknown as ExtensionUIContext });
    const request = () => {
      let owner: ProjectMemoryOwner | undefined;
      emit!(PROJECT_MEMORY_OWNER_REQUEST, {
        version: 1,
        cwd: fixture!.root,
        sessionId: fixture!.manager.getSessionId(),
        reply(value: ProjectMemoryOwner) {
          owner = value;
        },
      });
      return owner;
    };
    const initial = request();
    assert.ok(initial && initial.isCurrent());
    await fixture.session.reload();
    assert.equal(initial.isCurrent(), false);
    assert.ok(request()?.isCurrent());
    await writeFile(
      join(fixture.root, "agent", "ecosystem.json"),
      JSON.stringify({ bookie: { workspaceMemory: "off" } }),
    );
    await fixture.session.reload();
    assert.equal(request(), undefined);
    assert.deepEqual(fixture.requests, []);
    assert.deepEqual(fixture.errors, []);
  } finally {
    await fixture?.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});

test("interactive trusted parent offers workspace memory and the connected dashboard renders the provider's readiness", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
  let current: GrantsSession | undefined;
  let emit: ExtensionAPI["events"]["emit"] | undefined;
  let owner: ProjectMemoryOwner | undefined;
  try {
    for (const key of keys) delete process.env[key];
    delete process.env.PI_DADDY_AUTO_MODE;
    process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
    fixture = await createFixture({
      mode: "tui",
      prepare: async (root) => {
        process.env.PI_CODING_AGENT_DIR = join(root, "agent");
      },
      extension: () => (pi) => {
        current = createGrantsSession(undefined);
        grants(pi, current);
        pi.events.on(PROJECT_MEMORY_OWNER_EVENT, (value) => {
          owner = value as ProjectMemoryOwner;
        });
        emit = pi.events.emit.bind(pi.events);
      },
    });
    assert.ok(current && emit);
    assert.equal(owner, undefined, "a TUI label without an actual UI must not confer automatic memory");
    await fixture.session.bindExtensions({ mode: "tui", uiContext: { notify() {} } as unknown as ExtensionUIContext });
    const live = owner as ProjectMemoryOwner | undefined;
    assert.ok(live && live.isCurrent());
    assert.equal(live.sessionId, fixture.manager.getSessionId());
    assert.equal(live.cwd, fixture.root);
    const item = { id: "project-memory", kind: "work", state: "observed", label: "Current workspace memory" } as const;
    let registered = false;
    emit(DASHBOARD_SOURCE_EVENT, {
      version: 1,
      sessionId: live.sessionId,
      cwd: live.cwd,
      producer: "bookie-memory",
      producerVersion: "fixture",
      reply(result: DashboardSourceRegistrationReply) {
        assert.ok(result.ok);
        registered = result.publish({ sequence: 0, items: [item] });
      },
    });
    assert.ok(registered);
    const endpoint = await ensureDashboardSessionServer(current);
    const snapshot = await dashboardSessionRequest(endpoint.socketPath, endpoint.token, { action: "get" });
    assert.equal(snapshot.auto.enabled, true);
    assert.equal(snapshot.workspaceMemoryActive, true);
    const frame = renderDashboardScreen({
      width: 86,
      height: 36,
      connected: true,
      session: snapshot,
      items: [],
      screen: { ...dashboardScreenState(), destination: "now" },
    });
    assert.match(frame, /Bookie memory · Ready in this folder/);
    await setAutoApproval(current, true, "dashboard");
    assert.equal(live.isCurrent(), true);
    await fixture.session.prompt("/grants auto off");
    assert.equal(live.isCurrent(), false);
    const paused = await dashboardSessionRequest(endpoint.socketPath, endpoint.token, { action: "get" });
    assert.equal(paused.workspaceMemoryActive, false);
    await fixture.session.prompt("/grants auto on");
    const resumed = await dashboardSessionRequest(endpoint.socketPath, endpoint.token, { action: "get" });
    assert.equal(resumed.workspaceMemoryActive, true);
    assert.deepEqual(fixture.errors, []);
    assert.equal(fixture.requests.length, 0);
  } finally {
    if (current) {
      await (await ensureDashboardSessionServer(current)).close();
      await closeSessionAutoMode(current);
    }
    await fixture?.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});

test("Pi /new in the same folder gets a fresh root, dashboard, delivery guard and Bookie owner", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  const sessions: GrantsSession[] = [];
  const leases: ProjectMemoryOwner[] = [];
  const queryDelivery: Array<(sessionId: string) => { assertMayContinue(): Promise<void> }[]> = [];
  let host: AgentSessionRuntime | undefined;
  let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
  try {
    for (const key of keys) delete process.env[key];
    process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
    process.env.PI_DADDY_FANOUT = "3";
    const offline = (fixture = await createFixture());
    const cwd = offline.root,
      agentDir = join(cwd, "agent");
    process.env.PI_CODING_AGENT_DIR = agentDir;
    const uiContext = { notify() {} } as unknown as ExtensionUIContext;
    host = await createAgentSessionRuntime(
      async ({ sessionManager, sessionStartEvent }) => {
        const services = await createAgentSessionServices({
          cwd,
          agentDir,
          modelRuntime: offline.runtime,
          settingsManager: SettingsManager.inMemory({}, { projectTrusted: true }),
          resourceLoaderOptions: {
            noExtensions: true,
            noSkills: true,
            noPromptTemplates: true,
            noThemes: true,
            noContextFiles: true,
            extensionFactories: [
              (pi) => {
                const session = createGrantsSession(undefined);
                sessions.push(session);
                grants(pi, session);
                pi.events.on(PROJECT_MEMORY_OWNER_EVENT, (value) => leases.push(value as ProjectMemoryOwner));
                queryDelivery.push((sessionId) => {
                  const replies: { assertMayContinue(): Promise<void> }[] = [];
                  pi.events.emit("pi-daddy:delivery-task:v1", {
                    version: 1,
                    sessionId,
                    cwd,
                    reply: (receipt: (typeof replies)[number]) => replies.push(receipt),
                  });
                  return replies;
                });
              },
            ],
          },
        });
        const result = await createAgentSessionFromServices({
          services,
          sessionManager,
          sessionStartEvent,
          model: offline.session.model,
        });
        return { ...result, services, diagnostics: [] };
      },
      { cwd, agentDir, sessionManager: SessionManager.create(cwd, join(agentDir, "sessions")) },
    );
    host.setRebindSession((session) => session.bindExtensions({ mode: "tui", uiContext }));
    await host.session.bindExtensions({ mode: "tui", uiContext });
    const firstDelivery = queryDelivery[0]!(host.session.sessionManager.getSessionId());
    assert.equal(firstDelivery.length, 1);
    await firstDelivery[0]!.assertMayContinue();
    await host.session.prompt("/grants auto on");
    const first = sessions[0]!;
    await host.session.prompt("/work-mode ambitious session depth range");
    assert.equal(workModeSnapshot(first).selection.mode, "ambitious");
    const previousLease = leases.at(-1);
    assert.ok(previousLease && previousLease.isCurrent());
    const old = await ensureDashboardSessionServer(first);
    assert.equal((await dashboardSessionRequest(old.socketPath, old.token, { action: "get" })).auto.enabled, true);

    assert.deepEqual(await host.newSession(), { cancelled: false });
    await assert.rejects(firstDelivery[0]!.assertMayContinue(), /delivery session changed/);
    const freshDelivery = queryDelivery[1]!(host.session.sessionManager.getSessionId());
    assert.equal(freshDelivery.length, 1, "root reconciliation restores the delivery bridge");
    await freshDelivery[0]!.assertMayContinue();
    assert.equal(previousLease.isCurrent(), false);
    const fresh = sessions[1]!;
    assert.deepEqual(workModeSnapshot(fresh).selection, { mode: "standard", emphases: [] });
    assert.equal(workModeSnapshot(fresh).active, undefined);
    assert.equal(fresh.depth, 0, "the replacement chat is a parent in the same folder");
    assert.equal(fresh.capacity.total, 3);
    assert.notEqual(fresh.episodeId, first.episodeId);
    assert.notEqual(fresh.capacity, first.capacity);
    const endpoint = await ensureDashboardSessionServer(fresh);
    assert.notEqual(endpoint.socketPath, old.socketPath);
    await assert.rejects(dashboardSessionRequest(old.socketPath, old.token, { action: "get" }));
    const snapshot = await dashboardSessionRequest(endpoint.socketPath, endpoint.token, { action: "get" });
    assert.equal(snapshot.observation?.sessionId, host.session.sessionManager.getSessionId());
    assert.deepEqual(snapshot.auto, { enabled: true, source: "default" });
    await host.session.prompt("/grants auto on");
    assert.equal(leases.at(-1)?.sessionId, host.session.sessionManager.getSessionId());
    assert.ok(leases.at(-1)?.isCurrent());
    assert.equal(offline.requests.length, 0);
  } finally {
    await host?.dispose();
    for (const session of sessions) await (await ensureDashboardSessionServer(session)).close();
    await fixture?.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});

// Breaks if a conversation that takes over the window is taken for a sub-agent of the one before it, or if it switches
// Auto on again although the user had switched it off.
test("Pi /resume, /clone and /fork leave a parent in the window, also for a conversation of another folder", async () => {
  const keys = [...GRANT_ENV_KEYS, "PI_CODING_AGENT_DIR", "PI_DADDY_ACTIVITY_TIMELINE"];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  const sessions: GrantsSession[] = [];
  const leases: ProjectMemoryOwner[] = [];
  let host: AgentSessionRuntime | undefined;
  let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
  try {
    for (const key of keys) delete process.env[key];
    process.env.PI_DADDY_ACTIVITY_TIMELINE = "off";
    const offline = (fixture = await createFixture());
    const agentDir = join(offline.root, "agent"),
      saves = join(agentDir, "sessions"),
      other = join(offline.root, "other");
    process.env.PI_CODING_AGENT_DIR = agentDir;
    await mkdir(other);
    host = await createAgentSessionRuntime(
      async ({ cwd, sessionManager, sessionStartEvent }) => {
        const services = await createAgentSessionServices({
          cwd,
          agentDir,
          modelRuntime: offline.runtime,
          settingsManager: SettingsManager.inMemory({}, { projectTrusted: true }),
          resourceLoaderOptions: {
            noExtensions: true,
            noSkills: true,
            noPromptTemplates: true,
            noThemes: true,
            noContextFiles: true,
            extensionFactories: [
              (pi) => {
                const session = createGrantsSession(undefined);
                sessions.push(session);
                grants(pi, session);
                pi.events.on(PROJECT_MEMORY_OWNER_EVENT, (value) => leases.push(value as ProjectMemoryOwner));
              },
            ],
          },
        });
        const model = offline.session.model;
        return {
          ...(await createAgentSessionFromServices({ services, sessionManager, sessionStartEvent, model })),
          services,
          diagnostics: [],
        };
      },
      { cwd: offline.root, agentDir, sessionManager: SessionManager.create(offline.root, saves) },
    );
    const live = host;
    const bind = (session: AgentSession) =>
      session.bindExtensions({ mode: "tui", uiContext: { notify() {} } as unknown as ExtensionUIContext });
    live.setRebindSession(bind);
    await bind(live.session);
    const parent = async (after: string, cwd = offline.root, auto = true) => {
      const session = sessions.at(-1)!;
      const id = live.session.sessionManager.getSessionId();
      const panel = await ensureDashboardSessionServer(session);
      const now = {
        depth: session.depth,
        cwd: session.cwd,
        auto: (await session.autoMode!.read()).enabled,
        memory: leases.at(-1)?.sessionId === id && leases.at(-1)!.isCurrent(),
        delegate: live.session.getAllTools().some((tool) => tool.name === "delegate"),
        panel:
          (await dashboardSessionRequest(panel.socketPath, panel.token, { action: "get" })).observation?.sessionId ===
          id,
        owner: session.reloadLifecycle.runtimeSettlement !== undefined,
      };
      const owner = process.platform === "linux" && process.arch === "x64";
      assert.deepEqual(now, { depth: 0, cwd, auto, memory: auto, delegate: true, panel: true, owner }, after);
      assert.equal(new Set(sessions.map((item) => item.episodeId)).size, sessions.length, after);
    };
    await parent("start");
    await live.session.prompt("Remember this folder.");
    const first = live.session.sessionManager.getSessionFile()!;

    await live.fork(live.session.sessionManager.getLeafId()!, { position: "at" });
    await parent("/clone");
    await live.fork(live.session.getUserMessagesForForking()[0]!.entryId);
    await parent("/fork");
    await live.switchSession(first);
    await parent("/resume");
    await live.switchSession(first);
    await parent("/resume of the conversation that is open");

    const elsewhere = SessionManager.create(other, saves);
    elsewhere.appendMessage({ role: "user", content: "Another folder.", timestamp: Date.now() });
    elsewhere.appendMessage(live.session.messages.find((entry) => entry.role === "assistant")!);
    await live.switchSession(elsewhere.getSessionFile()!);
    await parent("/resume of a conversation of another folder", other);
    await live.switchSession(first);
    await parent("/resume back");

    await setAutoApproval(sessions.at(-1)!, false, "command");
    await live.fork(live.session.sessionManager.getLeafId()!, { position: "at" });
    await parent("/clone with Auto off", offline.root, false);
    await live.fork(live.session.getUserMessagesForForking()[0]!.entryId);
    await parent("/fork with Auto off", offline.root, false);
    await live.switchSession(first);
    await parent("/resume with Auto off", offline.root, false);
  } finally {
    await host?.dispose();
    for (const session of sessions) await (await ensureDashboardSessionServer(session)).close();
    await fixture?.close();
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value);
  }
});
