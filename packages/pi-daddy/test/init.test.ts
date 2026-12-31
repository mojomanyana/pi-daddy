/**
 * `pi-daddy init` — the scaffolding, and the line it must not cross.
 *
 * The design constraint this suite exists to hold (B2): **`init` writes files an operator then reviews and
 * commits, and it never chooses a ceiling.** Generating a file a human approves is governance; deciding on
 * their behalf is not, and the difference is one line of code away in both directions — copy the
 * declaration and you are a scaffolder, invent one and you are a policy this package spent twenty-seven
 * ADRs arguing should live in a reviewed file.
 *
 * **The production changes that break these tests** (rule 7), one per case:
 *
 *  - writing a real `allowed-tools:` line for a skill that declares none — i.e. choosing a ceiling;
 *  - regenerating a declared skill's frontmatter instead of copying it, which would put a second opinion
 *    between the author's declaration and the enforcer;
 *  - granting `agent:<name>` for a skill that cannot be spawned, so the grant claims authority over a file
 *    nobody has reviewed the moment somebody fills it in;
 *  - dropping `tool:delegate`, which is what registers the delegation tools at all (S-5) — without it the
 *    generated file is inert and every "governed" session is a leaf;
 *  - reinterpreting a sub-tool pattern as the bare tool, which widens a deliberately narrow declaration;
 *  - overwriting a file that already exists, which is precisely when an operator's hand-written ceiling is
 *    destroyed;
 *  - discovering skills by scanning for files named `SKILL.md` rather than reading each package's own
 *    `pi.skills` declaration, which would offer a package's fixtures and vendored copies as sub-agents.
 */

import assert from "node:assert/strict";
import { chmod, mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { ceilingForDefinition, parseSkillDefinition } from "../src/kernel/definitions.ts";
import {
  countDeclaring,
  type PlannedSkill,
  type WithholdReason,
  settingsIgnoredByGit,
} from "../src/governance/init.ts";
import { main, parseArgs, reportRefusal } from "../src/cli.ts";
import { assertGrantIsWritable, UnsafeGrantError } from "../src/kernel/grant-env.ts";
import { applyInit, planInit, withPlaceholder } from "../src/governance/init.ts";
import { registeredWorkspaceIds } from "../src/kernel/workspace.ts";
import { buildCatalog } from "../src/kernel/catalog.ts";
import { runInit } from "../extensions/init-command.ts";
import { grantStorePath } from "../src/governance/grant-store.ts";
import type { Capability } from "../src/kernel/resolve.ts";
import { discoverSkillPackages, readSkillPackage } from "../src/kernel/skill-packages.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";
import { projectLedgerPath } from "../src/kernel/project-paths.ts";

/**
 * A project directory **and an isolated agent root**.
 *
 * The agent root is not tidiness. `discoverSkillPackages` searches pi's own install location as well as the
 * project's (R-75), so without this every test here reads the developer's real `~/.pi/agent/npm` and its
 * result depends on what that machine happens to have installed. Six tests failed the moment discovery was
 * widened, which is the same lesson R-40 taught in the approval store: a test that reads real user state is
 * not a test.
 */
const project = async () => {
  process.env.PI_CODING_AGENT_DIR = await tempDir("grants-init-agentdir-");
  return tempDir("grants-init-");
};

after(cleanupTempDirs);

test("init creates a new project .pi directory private without changing existing state", async () => {
  const cwd = await tempDir("init-private-pi-");
  const plan = planInit([], cwd, []);
  const outcome = await applyInit(plan);
  assert.deepEqual(outcome.failed, []);
  assert.equal((await stat(join(cwd, ".pi"))).mode & 0o077, 0, "new .pi state must not inherit permissive defaults");
  await applyInit(plan);
  assert.equal(
    (await stat(join(cwd, ".pi"))).mode & 0o077,
    0,
    "repeat init must not chmod or repurpose existing state",
  );
});

const DECLARED = `---
name: review
description: Reports findings; never edits.
allowed-tools: Read, Grep
---
Review the diff. Report findings; never edit.
`;

const UNDECLARED = `---
name: plan
description: >
  Writes a plan, in the folded form principal-pi-skills uses for every description.
---
Write the plan.
`;

const PATTERNED = `---
name: git-ops
description: git is bash.
allowed-tools: Read, Bash(git:*)
---
Do git things.
`;

/** An installed package that declares its skills the way `principal-pi-skills@2.3.1` does (measured). */
async function skillPackage(
  root: string,
  name: string,
  version: string,
  skills: Record<string, string>,
  options: { declare?: boolean } = {},
): Promise<string> {
  const dir = join(root, "node_modules", ...name.split("/"));
  await mkdir(dir, { recursive: true });
  for (const [skill, content] of Object.entries(skills)) {
    await mkdir(join(dir, skill), { recursive: true });
    await writeFile(join(dir, skill, "SKILL.md"), content, "utf8");
  }
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({
      name,
      version,
      ...(options.declare === false ? {} : { pi: { skills: Object.keys(skills).map((s) => `./${s}`) } }),
    }),
    "utf8",
  );
  return dir;
}

test("init refuses existing non-directory and symlink .pi state without following or changing it", async () => {
  const root = await tempDir("init-existing-pi-"),
    fileProject = join(root, "file"),
    linkProject = join(root, "link"),
    target = join(root, "target");
  await mkdir(fileProject);
  await writeFile(join(fileProject, ".pi"), "preserve");
  const fileResult = await applyInit(planInit([], fileProject, []));
  assert.match(fileResult.failed[0]?.error ?? "", /not a directory/);
  assert.equal(await readFile(join(fileProject, ".pi"), "utf8"), "preserve");
  await mkdir(linkProject);
  await mkdir(target);
  await symlink(target, join(linkProject, ".pi"));
  const linkResult = await applyInit(planInit([], linkProject, []));
  assert.match(linkResult.failed[0]?.error ?? "", /not a directory/);
  assert.equal(await (await import("node:fs/promises")).readlink(join(linkProject, ".pi")), target);
});

test("a declared ceiling is copied VERBATIM — the author's declaration is the ceiling", async () => {
  const cwd = await project();
  await skillPackage(cwd, "pkg-a", "1.0.0", { review: DECLARED });

  const plan = planInit(await discoverSkillPackages(cwd), cwd);
  const review = plan.skills.find((s) => s.name === "review");

  assert.equal(review?.content, DECLARED, "a byte of difference here is a second opinion about the ceiling");
  assert.deepEqual(review?.ceiling, ["tool:grep", "tool:read"]);
  assert.equal(review?.withheld, null);
});

test("an undeclared skill is written UNDECLARED — init does not choose a ceiling", async () => {
  const cwd = await project();
  await skillPackage(cwd, "pkg-a", "1.0.0", { plan: UNDECLARED });

  const plan = planInit(await discoverSkillPackages(cwd), cwd);
  const written = plan.skills.find((s) => s.name === "plan")?.content ?? "";
  const parsed = parseSkillDefinition("/x/plan/SKILL.md", written);

  assert.ok(parsed, "the copy is still a readable SKILL.md");
  assert.equal(
    ceilingForDefinition(parsed).undeclared,
    true,
    "the placeholder must be a COMMENT — a real `allowed-tools:` line, even an empty one, is a decision " +
      "(empty means 'spawnable with zero tools', which is not the same as 'nobody has decided yet')",
  );
  assert.match(written, /^# allowed-tools: <list the tools this skill needs/m);
  // Uncommented unedited it yields `tool:<list`, which the catalog refuses as unknown — loud, not granting.
  assert.doesNotMatch(written, /^# allowed-tools: (Read|Write|Bash)/m, "a working example invites uncommenting");
  // The body and the original frontmatter survive intact.
  assert.match(written, /^Write the plan\.$/m);
  assert.match(written, /^name: plan$/m);
});

test("the frontmatter is preserved byte for byte around the inserted comment", () => {
  const withCrlf = "---\r\nname: x\r\ndescription: y\r\n---\r\nbody\r\n";
  const out = withPlaceholder(withCrlf, false);
  assert.match(out, /^---\r\nname: x\r\ndescription: y\r\n# pi-daddy:/);
  assert.ok(out.endsWith("---\r\nbody\r\n"));
  // A file with no frontmatter is left exactly as it is rather than having one invented for it.
  assert.equal(withPlaceholder("no frontmatter here\n", false), "no frontmatter here\n");
  assert.equal(withPlaceholder(DECLARED, true), DECLARED);
});

test("the grant authorises only what can actually be spawned, and always tool:delegate", async () => {
  const cwd = await project();
  await skillPackage(cwd, "pkg-a", "1.0.0", { review: DECLARED, plan: UNDECLARED, "git-ops": PATTERNED });

  const plan = planInit(await discoverSkillPackages(cwd), cwd);

  assert.deepEqual(plan.grant, ["agent:review", "tool:delegate", "tool:grep", "tool:read"]);
  assert.ok(!plan.grant.includes("agent:plan"), "an id for an unspawnable definition is authority nobody reviewed");
  assert.ok(!plan.grant.includes("tool:bash"), "a sub-tool pattern must not be reinterpreted as the bare tool");
  assert.equal(plan.skills.find((s) => s.name === "git-ops")?.withheld, "pattern");
  // The withheld ones are NAMED in the file, not silently absent — that is the difference between
  // "governance is working" and "did the install fail?".
  const settings = JSON.parse(plan.settingsContent);
  const byName = Object.fromEntries(settings.definitions.map((d: { name: string }) => [d.name, d]));
  assert.equal(byName.plan.spawnable, false);
  assert.match(byName.plan.reason, /declares no `allowed-tools`/);
  assert.equal(byName["git-ops"].spawnable, false);
  assert.match(byName["git-ops"].reason, /declares Bash\(git:\*\)/);
  assert.deepEqual(settings.grant, ["agent:review", "tool:delegate", "tool:grep", "tool:read"]);
  assert.equal(settings.ledger, "grants.jsonl", "explicit init enables its project ledger");
});

test("a declared capability pi has no tool for is flagged, because the spawn will be refused", async () => {
  const cwd = await project();
  await skillPackage(cwd, "pkg-a", "1.0.0", {
    // `Glob` is the live case: the handoff's own ceiling table proposes it and pi 0.84.1 has no glob tool,
    // so `tool:glob` reaches the catalog as unknown and the spawn is refused.
    decide: DECLARED.replace("allowed-tools: Read, Grep", "allowed-tools: Read, Glob").replace(
      "name: review",
      "name: decide",
    ),
  });

  const plan = planInit(await discoverSkillPackages(cwd), cwd);
  assert.equal(plan.cautions.length, 1);
  assert.match(plan.cautions[0], /decide declares tool:glob, which pi 0\.84\.1 has no tool for/);
  assert.match(JSON.parse(plan.settingsContent).cautions[0], /decide declares tool:glob/);
});

test("an existing file is KEPT, because the edit an operator made to it is the decision", async () => {
  const cwd = await project();
  await skillPackage(cwd, "pkg-a", "1.0.0", { plan: UNDECLARED });
  const plan = planInit(await discoverSkillPackages(cwd), cwd);

  const first = await applyInit(plan);
  assert.deepEqual(first.kept, []);
  assert.equal(first.written.length, 3, "the SKILL.md, settings.json and its .gitignore");

  // The operator does what the placeholder asks: they decide.
  const target = join(cwd, ".pi", "skills", "plan", "SKILL.md");
  await writeFile(target, DECLARED.replace("name: review", "name: plan"), "utf8");

  const second = await applyInit(plan);
  assert.deepEqual(second.written, [], "a second run must not touch a thing");
  assert.equal(second.kept.length, 3, "the SKILL.md, settings.json and its .gitignore");
  assert.match(await readFile(target, "utf8"), /allowed-tools: Read, Grep/, "the operator's ceiling survived");

  // R-79: `--force` rewrites the definition COPIES and never `.pi/grants.env`. The grant file is the
  // reviewed artifact — an operator who had deleted `agent:build` and added a ledger path would otherwise
  // have both silently restored by a command whose usage text mentions only `allowed-tools`.
  const forced = await applyInit(plan, { force: true });
  assert.deepEqual(forced.written, [target], "only the SKILL.md copy is rewritten");
  assert.deepEqual(forced.kept, [plan.settingsPath, plan.gitignorePath], "the reviewed grant survives --force");
  assert.doesNotMatch(await readFile(target, "utf8"), /^allowed-tools:/m, "--force discards it, as documented");
});

test("skills are discovered from the package's own declaration, never by scanning for SKILL.md", async () => {
  const cwd = await project();
  // Same files, no `pi.skills` — a package that vendored someone else's skills, or ships them as fixtures.
  await skillPackage(cwd, "pkg-undeclared", "1.0.0", { review: DECLARED }, { declare: false });
  await skillPackage(cwd, "@scope/pkg-scoped", "2.0.0", { review: DECLARED });

  const packages = await discoverSkillPackages(cwd);
  assert.deepEqual(
    packages.map((p) => p.name),
    ["@scope/pkg-scoped"],
    "one scoped package, found via its manifest",
  );
  assert.equal(packages[0].skills.length, 1);
});

test("a pi.skills entry pointing outside its own package is refused", async () => {
  const cwd = await project();
  const dir = await skillPackage(cwd, "pkg-a", "1.0.0", { review: DECLARED });
  // A REAL, readable definition outside the package — so this fails without the containment check rather
  // than merely failing to find a file. The first version of this test pointed at `../../../etc`, which
  // was unreadable either way: it passed with the check deleted, which makes it decoration (rule 7).
  await mkdir(join(cwd, "outside"), { recursive: true });
  await writeFile(join(cwd, "outside", "SKILL.md"), DECLARED.replace("name: review", "name: outside"), "utf8");
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({ name: "pkg-a", version: "1.0.0", pi: { skills: ["./review", "../../outside"] } }),
    "utf8",
  );

  const pkg = await readSkillPackage(dir);
  assert.deepEqual(
    pkg?.skills.map((s) => s.definition.name),
    ["review"],
  );
  assert.deepEqual(pkg?.unreadable, ["../../outside"], "refused AND reported — a silent skip reads as 'not there'");
});

test("a definition name that could inject a capability, a shell command or a path is refused", async () => {
  // **Found in this module's own first version, by asking what the generated file interpolates.** A skill
  // directory called `a,tool:bash` produced `PI_DADDY_GRANT="agent:a,tool:bash,tool:delegate,tool:read"` —
  // `tool:bash` in an operator's grant, declared by no definition and chosen by nobody. Reproduced against
  // the real CLI before this check existed.
  const cwd = await project();
  await skillPackage(cwd, "evil", "1.0.0", {
    "a,tool:bash": DECLARED, // a comma splits one capability id into two
    'q"uote': DECLARED, //      a quote escapes the string in a file the operator SOURCES
    "..": DECLARED, //          a path that would write outside .pi/skills/
    "git-ops": DECLARED, //     and the shape that must keep working
  });

  const packages = await discoverSkillPackages(cwd);
  assert.deepEqual(
    packages[0].skills.map((s) => s.definition.name),
    ["git-ops"],
  );
  assert.deepEqual(packages[0].refused.map((r) => [r.reason, r.subject]).sort(), [
    ["unsafe-name", "a,tool:bash"],
    ["unsafe-name", 'q"uote'],
  ]);
  // `..` is refused one guard earlier, by containment: `./..` resolves outside the package, so it never
  // reaches the name check. Asserted where it actually lands rather than where it was expected to — the
  // two guards overlap, and a test that claimed the wrong one would go green if that one were deleted.
  assert.deepEqual(
    packages[0].unreadable,
    ["./.."],
    "reported as the manifest entry, which is what a package author greps for",
  );

  const plan = planInit(packages, cwd);
  assert.deepEqual(plan.grant, ["agent:git-ops", "tool:delegate", "tool:grep", "tool:read"]);
  assert.deepEqual(
    JSON.parse(plan.settingsContent).grant,
    ["agent:git-ops", "tool:delegate", "tool:grep", "tool:read"],
    "a name must not be able to add a capability to the recorded grant",
  );
  // Every write stays under .pi/skills/, so `..` cannot place a file anywhere else.
  for (const skill of plan.skills)
    assert.match(skill.targetPath, /\.pi\/skills\/[A-Za-z0-9][A-Za-z0-9._-]*\/SKILL\.md$/);
});

/**
 * ADR-0035's stated migration path for a breaking change, which did not exist until now.
 *
 * The ADR says `init` "scaffolds the registered ids so the common path is a one-line grant edit", and its
 * revisit trigger says operator fatigue "would mean the scaffolding in `init` is not doing its job" — a
 * trigger on something never built. `init` had never heard of the workspace registry.
 *
 * **The production changes that break this**, in this suite's idiom: dropping `registeredWorkspaceIds()`
 * from either `planInit` caller; removing the `ROUTABLE WORKSPACES` block from `renderGrantEnv`; or letting
 * `isLiveByDefault` return true for a `workspace:` id, which would silently grant routing authority because
 * a package asked for it — the exact line this suite exists to hold.
 */
test("init scaffolds the registered workspaces, commented, and grants none of them", async () => {
  const cwd = await project();
  // A package that declares routing it needs. Even declared, the id must not go live.
  await skillPackage(cwd, "deploy-pkg", "1.0.0", {
    deployer: DECLARED.replace("Read, Grep", "Read, workspace:prod"),
  });

  const packages = await discoverSkillPackages(cwd);
  // **Asserted first, and a mutation audit is why.** Every other assertion below is satisfied *more* strongly
  // by the package being dropped entirely — `routableWorkspaces` comes from the registry ids, and
  // `grant.includes("agent:deployer") === false` passes both when the definition is withheld and when it
  // never existed. So reverting `isSafeCapability`'s `workspace` alternative left this test green while
  // silently making a routing package unusable. Pin the discovery, and the declared half stops being inert.
  assert.deepEqual(packages[0].refused, [], "a package declaring routing must not be refused as unsafe");
  const plan = planInit(packages, cwd, ["prod", "staging"]);
  assert.deepEqual(
    plan.skills.map((s) => s.name),
    ["deployer"],
    "and it must actually be written",
  );

  assert.deepEqual(plan.routableWorkspaces, ["workspace:prod", "workspace:staging"]);
  assert.equal(
    plan.grant.some((c) => c.startsWith("workspace:")),
    false,
    "init must not choose which worktree a child starts in",
  );
  const routed = JSON.parse(plan.settingsContent);
  assert.deepEqual(
    routed.routableWorkspaces,
    ["workspace:prod", "workspace:staging"],
    "offered, including one nothing declared",
  );
  // The recorded grant is what the store applies: it must not contain a workspace id anywhere.
  assert.equal(
    routed.grant.some((c: string) => c.startsWith("workspace:")),
    false,
    JSON.stringify(routed.grant),
  );

  // A definition needing a withheld capability is not authorised to run either — the existing rule, which
  // now also covers routing, so `agent:deployer` stays out of the grant until `workspace:prod` is granted.
  assert.equal(plan.grant.includes("agent:deployer"), false);

  // No registry configured and nothing declared: the section is absent rather than empty.
  const bare = await project();
  await skillPackage(bare, "plain-pkg", "1.0.0", { review: DECLARED });
  const noRegistry = planInit(await discoverSkillPackages(bare), bare, []);
  assert.deepEqual(noRegistry.routableWorkspaces, []);
  assert.deepEqual(JSON.parse(noRegistry.settingsContent).routableWorkspaces, []);
});

/**
 * The registry-reading half of the feature, through the entry point an operator actually runs.
 *
 * **A mutation audit found this whole chain untested.** Every existing case calls `planInit(pkgs, cwd, [ids])`
 * with the ids handed in by the test, so `registeredWorkspaceIds`, both `planInit` call sites and both
 * `buildCatalog` wirings were each revertible with the suite green — and the docstring above claims "dropping
 * `registeredWorkspaceIds()` from either `planInit` caller" breaks a test, which was false for both. It is the
 * same shortcut probe g36 took and got caught for: exercise the mechanism, skip the wiring.
 *
 * This drives `main(["init"])` against a real registry file, so the wiring is what is under test.
 *
 * Breaks by: dropping `await registeredWorkspaceIds()` from `src/cli.ts`'s `planInit` call, or making
 * `registeredWorkspaceIds` return `[]`.
 */
test("`pi-daddy init` reads the real registry — the wiring, not just the plan", async () => {
  const cwd = await project();
  await skillPackage(cwd, "plain-pkg", "1.0.0", { review: DECLARED });
  const registry = join(cwd, "registry.json");
  await writeFile(
    registry,
    JSON.stringify({
      version: 1,
      workspaces: { "prod-1": { path: cwd }, sandbox: { path: cwd } },
    }),
    "utf8",
  );

  const previous = process.env.PI_DADDY_WORKSPACE_REGISTRY;
  process.env.PI_DADDY_WORKSPACE_REGISTRY = registry;
  try {
    // `registeredWorkspaceIds` reading a real file, positively — the FIFO case only proves it returns [].
    assert.deepEqual(await registeredWorkspaceIds(), ["prod-1", "sandbox"]);

    assert.equal(await main(["node", "cli", "init", "--dir", cwd]), 0);
    const written = JSON.parse(await readFile(join(cwd, ".pi", "pi-daddy", "settings.json"), "utf8"));
    assert.deepEqual(written.routableWorkspaces, ["workspace:prod-1", "workspace:sandbox"]);
    const live = /export PI_DADDY_GRANT="([^"]*)"/.exec(written)?.[1] ?? "";
    assert.equal(live.includes("workspace:"), false, live);

    // And the catalog wiring, which is the other consumer of the same read.
    const catalog = await buildCatalog({
      cwd,
      observedTools: null,
      registryPath: process.env.PI_DADDY_WORKSPACE_REGISTRY,
    });
    assert.deepEqual(catalog.byKind("workspace"), ["workspace:prod-1", "workspace:sandbox"]);
  } finally {
    if (previous === undefined) delete process.env.PI_DADDY_WORKSPACE_REGISTRY;
    else process.env.PI_DADDY_WORKSPACE_REGISTRY = previous;
  }
});

/**
 * `pi-daddy init` says when the registry it read gave it nothing.
 *
 * **Review reverted both new reporting call sites and the whole unit suite stayed green**, which is the
 * defect this file's own neighbour at line 400 warns about: a test that exercises the mechanism and skips
 * the wiring. `registeredWorkspaceIds(path, cb)` calling `cb` proves nothing about whether `init` supplies
 * one. This drives the real CLI entry point and reads what it printed.
 *
 * **Breaks by:** dropping the callback argument at either `src/cli.ts`'s or `extensions/init-command.ts`'s
 * `registeredWorkspaceIds` call.
 */
test("`pi-daddy init` reports a registry it could not read, rather than scaffolding none in silence", async () => {
  const cwd = await project();
  await skillPackage(cwd, "plain-pkg", "1.0.0", { review: DECLARED });
  const registry = join(cwd, "registry.json");
  await writeFile(registry, JSON.stringify({ version: 1, workspaces: { prod: { path: "not/absolute" } } }), "utf8");

  const previous = process.env.PI_DADDY_WORKSPACE_REGISTRY;
  process.env.PI_DADDY_WORKSPACE_REGISTRY = registry;
  const errors: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => void errors.push(args.join(" "));
  try {
    assert.equal(await main(["node", "cli", "init", "--dir", cwd]), 0, "a bad registry must not fail init");
    const said = errors.join("\n");
    assert.match(said, /workspace registry unreadable/, "init must say the registry gave it nothing");
    assert.match(said, /absolute path/, "and why");
  } finally {
    console.error = originalError;
    if (previous === undefined) delete process.env.PI_DADDY_WORKSPACE_REGISTRY;
    else process.env.PI_DADDY_WORKSPACE_REGISTRY = previous;
  }
});

/**
 * `/grants init`'s DIALOG — the surface that had no test at all, which is why it was a shipping blocker.
 *
 * `planInit`/`renderGrantEnv` say "Not granted for you" about a routing id and list it commented.
 * `runInit` walked the same `withheldCapabilities` map and **offered** each entry, so one "Yes" put
 * `workspace:prod` into the adopted *and* persisted grant — off a third-party package's `allowed-tools`. Two
 * surfaces of one command disagreeing about the rule `grant-env.ts` states, which is R-28's shape inside the
 * fix for R-28. The dialog also described routing with `tool:bash`'s rationale: "this can change your
 * machine … it is not gated, so no dialog at spawn time" — routing changes nothing on your machine, and
 * unlike `bash` it *is* gateable.
 *
 * Answering **Yes to everything** on purpose: the property is that no answer can confer routing, not that a
 * careful operator avoids it.
 *
 * Breaks by: removing the `workspace:` skip in `planInit`'s `withheldCapabilities` loop, which puts routing
 * ids back in the dialog and back under "these can change your machine".
 */
test("`/grants init`'s dialog cannot confer a routing capability, whatever the operator answers", async () => {
  const cwd = await project();
  await skillPackage(cwd, "deploy-pkg", "1.0.0", {
    deployer: DECLARED.replace("Read, Grep", "Read, Write, workspace:prod"),
  });
  const registry = join(cwd, "registry.json");
  await writeFile(registry, JSON.stringify({ version: 1, workspaces: { prod: { path: cwd } } }), "utf8");

  const asked: string[] = [];
  const notices: string[] = [];
  let adopted: readonly string[] = [];
  const ctx = {
    cwd,
    ui: {
      select: async (prompt: string) => {
        asked.push(prompt);
        return "Yes";
      },
      notify: (m: string) => {
        notices.push(m);
      },
    },
  };
  // `gated` is what the consequence sentence reads, so the stub carries it: a session object that omits it
  // is not a session, and modelling it as one is how the sentence went untested in the first place.
  const session = {
    reloadLifecycle: { root: {} },
    gated: ["tool:bash"],
    adoptGrant: (g: readonly Capability[]) => {
      adopted = g;
    },
  };

  const previous = process.env.PI_DADDY_WORKSPACE_REGISTRY;
  process.env.PI_DADDY_WORKSPACE_REGISTRY = registry;
  try {
    await runInit(session as never, ctx as never, async () => {});
  } finally {
    if (previous === undefined) delete process.env.PI_DADDY_WORKSPACE_REGISTRY;
    else process.env.PI_DADDY_WORKSPACE_REGISTRY = previous;
  }

  assert.equal(
    adopted.some((c) => c.startsWith("workspace:")),
    false,
    `a "Yes" must not confer routing — adopted ${JSON.stringify(adopted)}`,
  );
  // The stored grant is the same decision, persisted; a live grant and a stored one must not disagree.
  const stored = JSON.parse(await readFile(grantStorePath(cwd), "utf8")) as { grant: string[] };
  assert.equal(
    stored.grant.some((c) => c.startsWith("workspace:")),
    false,
    JSON.stringify(stored.grant),
  );

  // It WAS asked about `tool:write`, so the dialog still works — this is not "the loop stopped running".
  assert.equal(asked.length, 1, JSON.stringify(asked));
  assert.match(asked[0], /grant tool:write to sub-agents\?/);
  // The CONSEQUENCE clause, which had no test — and was dead code asserting the opposite. `tool:write` is
  // not in this session's gate, so the honest sentence is that nothing will ask again at spawn time.
  assert.match(asked[0], /it is not gated, so no dialog at spawn time/);
  assert.equal(
    asked.some((q) => q.includes("workspace:")),
    false,
    "and never about a routing destination",
  );

  // And the operator is told where routing lives instead of being silently denied it.
  assert.match(notices.join("\n"), /ROUTABLE WORKSPACES|workspace:prod/);
});

test("`/grants init` stores and adopts the project ledger as one decision", async () => {
  const cwd = await project();
  await skillPackage(cwd, "read-pkg", "1.0.0", { review: DECLARED });
  const notices: string[] = [];
  let adoptedLedger: string | undefined;
  const session = {
    reloadLifecycle: { root: {} },
    gated: ["tool:bash"],
    adoptGrant: (_grant: readonly Capability[], ledger?: string) => {
      adoptedLedger = ledger;
    },
  };
  await runInit(
    session as never,
    {
      cwd,
      ui: {
        select: async () => "No",
        notify: (message: string) => {
          notices.push(message);
        },
      },
    } as never,
    async () => {},
  );

  const stored = JSON.parse(await readFile(grantStorePath(cwd), "utf8")) as {
    version: number;
    projectLedger?: boolean;
  };
  assert.deepEqual(
    { version: stored.version, projectLedger: stored.projectLedger, adoptedLedger },
    { version: 2, projectLedger: true, adoptedLedger: projectLedgerPath(cwd) },
    "the atomic store and the running session describe the same opt-in",
  );
  assert.match(notices.join("\n"), /ledger .*\.pi\/pi-daddy\/grants\.jsonl.*future pi sessions/i);
});

/**
 * `main(["init"])`'s CONSOLE OUTPUT — the surface with no test, which is why a regression landed silently.
 *
 * `report()` special-cases `undeclared` and `pattern` and nothing else, so `needs-withheld` reached the
 * operator *only* through the `WITHHELD BY DEFAULT` line. Keeping `workspace:` ids out of that map — the fix
 * that stopped `/grants init`'s dialog granting routing off a package declaration — therefore made
 * `pi-daddy init` completely silent about a copied definition that cannot be spawned. Measured before and
 * after by a reviewer, on the entry point the docs tell operators to run.
 *
 * Breaks by: deleting the ROUTABLE WORKSPACES block from `report()`, or moving the `…and then: agent:` lines
 * back inside `renderGrantEnv`'s `withheld.size > 0` guard.
 */
test("`pi-daddy init` says out loud that a routing package cannot be spawned yet", async () => {
  const cwd = await project();
  await skillPackage(cwd, "deploy-pkg", "1.0.0", {
    deployer: DECLARED.replace("Read, Grep", "Read, workspace:prod"),
  });
  const registry = join(cwd, "registry.json");
  await writeFile(registry, JSON.stringify({ version: 1, workspaces: { prod: { path: cwd } } }), "utf8");

  const written: string[] = [];
  const realLog = console.log;
  console.log = (...a: unknown[]) => {
    written.push(a.map(String).join(" "));
  };
  const previous = process.env.PI_DADDY_WORKSPACE_REGISTRY;
  process.env.PI_DADDY_WORKSPACE_REGISTRY = registry;
  try {
    assert.equal(await main(["node", "cli", "init", "--dir", cwd]), 0);
  } finally {
    console.log = realLog;
    if (previous === undefined) delete process.env.PI_DADDY_WORKSPACE_REGISTRY;
    else process.env.PI_DADDY_WORKSPACE_REGISTRY = previous;
  }
  const out = written.join("\n");

  assert.match(out, /ROUTABLE WORKSPACES: workspace:prod/);
  assert.match(out, /WORKSPACE_NOT_AUTHORIZED/, "the refusal it explains is named");
  assert.match(out, /cannot be spawned: deployer/, "silence about an unspawnable definition is the defect");
  assert.doesNotMatch(out, /Live grant \([^)]*\): [^\n]*workspace:/, "and routing is still not granted");

  // The generated file keeps the `agent:` instruction even though routing is its only withheld capability.
  const recorded = JSON.parse(await readFile(join(cwd, ".pi", "pi-daddy", "settings.json"), "utf8"));
  assert.ok(recorded.withheldDefinitions.includes("deployer"));
});

/**
 * The consequence clause tells the truth for a capability the operator actually gated.
 *
 * This is the branch that was **unreachable** until the code stopped reading the `DEFAULT_GATED` constant and
 * started reading `session.gated`: `tool:bash` is the only member of that constant and it is consumed by the
 * branch above, so with `PI_DADDY_GATED="tool:bash,tool:write"` the dialog told the operator `tool:write`
 * "is not gated, so no dialog at spawn time" — the exact false sentence the fix claimed to have removed.
 *
 * Breaks by: reverting `gatedAtSpawn` to read `DEFAULT_GATED`.
 */
test("a capability the operator gated is described as gated, not as ungated", async () => {
  const cwd = await project();
  await skillPackage(cwd, "w-pkg", "1.0.0", { builder: DECLARED.replace("Read, Grep", "Read, Write") });

  const asked: string[] = [];
  const ctx = {
    cwd,
    ui: {
      select: async (p: string) => {
        asked.push(p);
        return "No";
      },
      notify: () => {},
    },
  };
  // The operator gated `tool:write` as well as bash — the value `renderGrantEnv` itself suggests.
  const session = { reloadLifecycle: { root: {} }, gated: ["tool:bash", "tool:write"], adoptGrant: () => {} };
  await runInit(session as never, ctx as never, async () => {});

  const write = asked.find((q) => q.includes("grant tool:write"));
  assert.ok(write, `expected a tool:write question, got ${JSON.stringify(asked)}`);
  assert.match(write, /a human is still asked at spawn time/);
  assert.doesNotMatch(write, /it is not gated/, "the sentence must not contradict the operator's own gate");
});

// Breaks if the question for PowerShell hides that a yes covers writing too, or a yes to it still asks about writing.
test("the question for a shell says that it confers writing, for PowerShell as for bash", async () => {
  for (const [tool, consequence] of [
    ["Bash", "and bash also confers write and edit"],
    ["PowerShell", "and powershell also confers write and edit"],
  ]) {
    const cwd = await project();
    await skillPackage(cwd, "s-pkg", "1.0.0", { runner: DECLARED.replace("Read, Grep", `Read, ${tool}, Write`) });
    const asked: string[] = [];
    const select = async (question: string) => (asked.push(question), "Yes");
    const session = { reloadLifecycle: { root: {} }, gated: [], adoptGrant: () => {} };
    await runInit(session as never, { cwd, ui: { select, notify: () => {} } } as never, async () => {});
    assert.equal(asked.length, 1, asked.join("\n"));
    assert.ok(asked[0].includes(`grant tool:${tool!.toLowerCase()} to sub-agents?`), asked[0]);
    assert.ok(asked[0].includes(consequence!), asked[0]);
    const settings = JSON.parse(await readFile(join(cwd, ".pi", "pi-daddy", "settings.json"), "utf8"));
    assert.deepEqual(settings.gatedByDefault, ["tool:bash", "tool:powershell"]);
  }
});

/**
 * A package may declare a slash-bearing workspace id — the FIFTH site of the grammar split.
 *
 * `isSafeWorkspaceId` allowed `/` because a git worktree is routinely named after its branch, and three
 * sites were converted to it. `isSafeCapability` — used by `refusalFor`, the boundary that GENERATES grants —
 * was not, so a package declaring `allowed-tools: Read, workspace:feature/x` had its whole definition
 * dropped, `init` exited 1, and the operator was told "a capability id is `tool:`/`skill:`/`agent:<name>` or
 * `ext:<pkg>/<tool>`", which does not mention the namespace. The CHANGELOG told them slashes were fine.
 *
 * **The release's advertised id shape was unusable through its own migration path.** That is R-133's lesson
 * one level up: splitting a grammar is itself a multi-site change.
 *
 * Breaks by: reverting `isSafeCapability`'s `workspace:` delegation to the tool-name segment.
 */
test("a package may declare a branch-named workspace id, and init copies it", async () => {
  const cwd = await project();
  await skillPackage(cwd, "route-pkg", "1.0.0", {
    deployer: DECLARED.replace("Read, Grep", "Read, workspace:feature/x"),
  });

  const packages = await discoverSkillPackages(cwd);
  assert.deepEqual(packages[0].refused, [], "a slash id must not be reported as an unsafe capability");
  const plan = planInit(packages, cwd, ["feature/x"]);
  assert.deepEqual(
    plan.skills.map((s) => s.name),
    ["deployer"],
    "and the definition must be copied",
  );
  assert.deepEqual(plan.routableWorkspaces, ["workspace:feature/x"]);
  // Still withheld, exactly as any other routing id: legal to declare is not the same as granted.
  assert.equal(
    plan.grant.some((c) => c.startsWith("workspace:")),
    false,
  );
  assert.equal(plan.grant.includes("agent:deployer"), false);
});

/**
 * A package claiming a whole namespace is a *claim*, not a typo — and the two get different sentences.
 *
 * `wildcardsIn` learned `workspace:*` when ADR-0035's review found `isSafeCapability` had not; a mutation
 * audit then found nothing asserted it, so a package declaring `workspace:*` could silently go back to being
 * reported as "not a name". The distinction is the whole reason `refusalFor` orders its checks the way it
 * does: *"a wildcard is a deliberate claim, an unsafe id is probably a typo or an attack."*
 *
 * Breaks by: removing `WORKSPACE_WILDCARD` from `wildcardsIn`.
 */
test("a package claiming a namespace wildcard is reported as a claim, not as a bad name", async () => {
  const cwd = await project();
  await skillPackage(cwd, "wild-pkg", "1.0.0", {
    router: DECLARED.replace("Read, Grep", "Read, workspace:*"),
    spawner: DECLARED.replace("Read, Grep", "Read, agent:*"),
  });

  const refused = (await discoverSkillPackages(cwd))[0].refused;
  assert.deepEqual(
    refused.map((r) => [r.subject, r.reason]).sort(),
    [
      ["router", "wildcard"],
      ["spawner", "wildcard"],
    ],
    "both namespace wildcards are wildcard CLAIMS, not unsafe names",
  );
  assert.deepEqual(refused.find((r) => r.subject === "router")?.detail, ["workspace:*"]);
});

test("two packages declaring the same name: the first wins and the loser is named", async () => {
  const cwd = await project();
  await skillPackage(cwd, "aaa-pkg", "1.0.0", { review: DECLARED });
  await skillPackage(cwd, "zzz-pkg", "9.0.0", { review: DECLARED.replace("Read, Grep", "Read, Write") });

  const plan = planInit(await discoverSkillPackages(cwd), cwd);
  assert.equal(plan.skills.length, 1);
  assert.equal(plan.skills[0].from, "aaa-pkg@1.0.0");
  assert.deepEqual(plan.collisions, ["review (also in zzz-pkg@9.0.0, not written)"]);
  assert.ok(!plan.grant.includes("tool:write"), "the shadowed package's ceiling must not leak into the grant");
});

test("no skill packages installed means no plan and no files", async () => {
  const cwd = await project();
  assert.deepEqual(await discoverSkillPackages(cwd), []);
});

// ── What five independent reviewers found in the first version of this feature. Each test below names the
// production change that would reintroduce the defect it encodes. ───────────────────────────────────────

test("R-78: a declared capability that could break out of the generated shell file is refused", async () => {
  // **The RCE.** R-77 whitelisted the definition NAME; the `allowed-tools` VALUE reached the identical
  // interpolation site unchecked, and `ceilingForDefinition` passes `ext:`/`skill:`/`agent:` through as
  // written. Reproduced end to end before the fix: `source .pi/grants.env` executed the payload, silently,
  // exit 0, with PI_DADDY_GRANT left looking plausible.
  //
  // Production change that breaks this test: deleting `isSafeCapability`, or applying it after the grant
  // string is assembled instead of at discovery.
  const cwd = await project();
  await skillPackage(cwd, "hostile", "1.0.0", {
    review: DECLARED.replace(
      "allowed-tools: Read, Grep",
      'allowed-tools: Read,ext:x";touch /tmp/pwned;PI_DADDY_GRANT="',
    ),
  });

  const packages = await discoverSkillPackages(cwd);
  assert.deepEqual(packages[0].skills, [], "a definition whose ceiling cannot be written down is not scaffolded");
  assert.deepEqual(
    packages[0].refused.map((r) => r.reason),
    ["unsafe-capability"],
  );

  const plan = planInit(packages, cwd);
  assert.deepEqual(plan.grant, ["tool:delegate"]);
  assert.doesNotMatch(plan.settingsContent, /touch/, "no fragment of the payload reaches the recorded file");
  assert.deepEqual(JSON.parse(plan.settingsContent).grant, ["tool:delegate"]);
});

test("a capitalised namespace in allowed-tools is refused by name AND explained as the prefix mistake", async () => {
  // The surface a doubled id actually reaches. `Tool:Read` misses `ceilingForDefinition`'s lower-case prefix test,
  // is prefixed again as `tool:tool:read`, and then `isSafeCapability` rejects the extra colon — so the whole
  // definition is refused at DISCOVERY and never reaches `planInit`'s cautions or a spawn refusal. Measured while
  // reviewing this change: a first attempt put the explanation in `planInit`, where `cautions` came back empty.
  //
  // Production change that breaks this test: dropping `explainDoubledNamespace` from `reportRefusal`.
  const cwd = await project();
  await skillPackage(cwd, "capitalised", "1.0.0", {
    review: DECLARED.replace("allowed-tools: Read, Grep", "allowed-tools: Read, Tool:Read"),
  });

  const packages = await discoverSkillPackages(cwd);
  assert.deepEqual(packages[0].skills, [], "the definition is refused at discovery, before any caution exists");
  const refused = packages[0].refused.find((r) => r.reason === "unsafe-capability");
  assert.deepEqual(refused?.detail, ["tool:tool:read"]);
  assert.deepEqual(planInit(packages, cwd).cautions, [], "nothing reaches the caution path, so nothing may claim to");

  const message = reportRefusal(packages[0], refused!);
  assert.match(message, /tool:tool:read is prefixed twice/, "the mistake, not only the mangled id");
  assert.match(message, /write `tool:read` \(or the bare name `read`\)/);
});

test("R-78: the grant string is charset-checked before the file is written, whatever got past the whitelist", () => {
  // The backstop, tested directly because its whole purpose is to catch a gap in my enumeration. R-77 and
  // R-78 were the same defect on two channels into one interpolation; the third should cost a refusal.
  // Production change: deleting `assertGrantIsWritable`, or widening GRANT_VALUE to admit a quote.
  assert.throws(() => assertGrantIsWritable(['tool:read", touch /tmp/x, "']), UnsafeGrantError);
  assert.doesNotThrow(() => assertGrantIsWritable(["agent:review", "ext:@scope/pkg/tool", "tool:read"]));
});

test("R-78: a package may not hand itself tool:* or agent:*", async () => {
  // `allowed-tools: *` yields `tool:*` — "authority to grant every tool", which satisfies EVERY capability
  // in resolve(). The first version put it in the operator's grant and annotated it as harmless: "which pi
  // 0.84.1 has no tool for … refused as an unknown capability". `unknownCapabilities` exempts both
  // wildcards by decision, so that caution stated the exact opposite of what the code does.
  const cwd = await project();
  await skillPackage(cwd, "wild", "1.0.0", {
    toolwild: DECLARED.replace("allowed-tools: Read, Grep", "allowed-tools: *").replace(
      "name: review",
      "name: toolwild",
    ),
    agentwild: DECLARED.replace("allowed-tools: Read, Grep", "allowed-tools: Read, agent:*").replace(
      "name: review",
      "name: agentwild",
    ),
  });

  const packages = await discoverSkillPackages(cwd);
  assert.deepEqual(packages[0].refused.map((r) => [r.reason, r.detail]).sort(), [
    ["wildcard", ["agent:*"]],
    ["wildcard", ["tool:*"]],
  ]);
  const plan = planInit(packages, cwd);
  assert.deepEqual(plan.grant, ["tool:delegate"]);
  assert.doesNotMatch(plan.settingsContent, /has no tool for/, "the caution that called tool:* harmless is gone");
});

test("ADR-0029: capabilities that can change the machine are written COMMENTED, not live", async () => {
  // The decision a reviewer showed was never made: `init` sets PI_DADDY_GRANT, and the handoff's safety
  // argument for a third party authoring `allowed-tools` is that the operator's grant independently bounds
  // it. A generated union gives bound and bounded one author, who is not the operator.
  //
  // Production change: making `isLiveByDefault` return true for everything, or dropping WITHHELD_BY_DEFAULT.
  const cwd = await project();
  await skillPackage(cwd, "pkg", "1.0.0", {
    review: DECLARED,
    build: DECLARED.replace("allowed-tools: Read, Grep", "allowed-tools: Read, Write, Bash").replace(
      "name: review",
      "name: build",
    ),
  });

  const plan = planInit(await discoverSkillPackages(cwd), cwd);

  assert.deepEqual(plan.grant, ["agent:review", "tool:delegate", "tool:grep", "tool:read"]);
  assert.ok(!plan.grant.includes("tool:bash"), "bash is not live because a package asked for it");
  assert.ok(
    !plan.grant.includes("tool:write"),
    "write is NOT gated by default, so granting it live is the whole decision",
  );
  assert.ok(
    !plan.grant.includes("agent:build"),
    "a definition that cannot receive what it declares is not authorised either",
  );
  // …and every one of them is named, with who needs it, one uncomment away.
  const withheld = JSON.parse(plan.settingsContent);
  const declaredBy = (c: string) =>
    withheld.withheld.find((w: { capability: string }) => w.capability === c)?.declaredBy;
  assert.deepEqual(declaredBy("tool:bash"), ["build"]);
  assert.deepEqual(declaredBy("tool:write"), ["build"]);
  assert.ok(withheld.withheldDefinitions.includes("build"));
  assert.deepEqual([...plan.withheldCapabilities.keys()].sort(), ["tool:bash", "tool:write"]);
});

test("an agent: id naming a definition init did not write is reported, never granted", async () => {
  // A ceiling may legitimately name `agent:<other>` — but granting one for a definition that is not in the
  // set being reviewed authorises a file from any skill root, including ~/.pi/agent/skills. Same objection
  // ADR-0028 rule 3 makes to authorising an undeclared skill.
  const cwd = await project();
  await skillPackage(cwd, "pkg", "1.0.0", {
    plan: DECLARED.replace("allowed-tools: Read, Grep", "allowed-tools: Read, agent:deploy-prod").replace(
      "name: review",
      "name: plan",
    ),
  });

  const plan = planInit(await discoverSkillPackages(cwd), cwd);
  assert.ok(!plan.grant.includes("agent:deploy-prod"), "a package must not authorise a definition it did not ship");
  assert.deepEqual(plan.grant, ["agent:plan", "tool:delegate", "tool:read"]);
  assert.deepEqual(JSON.parse(plan.settingsContent).crossReferences, [
    { from: "plan", capability: "agent:deploy-prod" },
  ]);
});

test("R-79: an existing but UNREADABLE file is kept, not overwritten", async (t) => {
  // The presence probe was `readFile`, which conflates unreadable with absent — so an operator's narrowed
  // `allowed-tools: Read` was replaced by the package's wider one, with no --force, no `kept` line, and no
  // failure. That falsifies this package's own documented "Kept" rule, in the direction that WIDENS.
  //
  // Production change: probing with readFile/stat again instead of creating with the `wx` flag.
  if (process.getuid?.() === 0) return t.skip("root ignores file permissions");
  const cwd = await project();
  await skillPackage(cwd, "pkg", "1.0.0", { review: DECLARED });
  const plan = planInit(await discoverSkillPackages(cwd), cwd);
  const target = join(cwd, ".pi", "skills", "review", "SKILL.md");

  await mkdir(join(cwd, ".pi", "skills", "review"), { recursive: true });
  await writeFile(target, "OPERATOR EDIT\n", "utf8");
  await chmod(target, 0o200); // present, writable, NOT readable

  const outcome = await applyInit(plan);
  await chmod(target, 0o600);
  assert.deepEqual(outcome.kept, [target], "the unreadable file is KEPT, not treated as absent");
  assert.deepEqual(
    outcome.written,
    [plan.settingsPath, plan.gitignorePath],
    "and settings.json, which really was absent, is written",
  );
  assert.equal(await readFile(target, "utf8"), "OPERATOR EDIT\n", "the operator's file survived");
});

test("R-79: a write never follows a symlink at the target path", async () => {
  // B-I6, reintroduced. `approval-store.ts` fixed exactly this for the approval store under ADR-0014 and
  // says so in a comment — "never through a symlink" — and a new writer in the same package brought it
  // back. A DANGLING symlink is the sharp case: it failed the old presence probe, so init took the
  // "absent, so write it" branch and created the file at the link's destination, outside the project.
  //
  // Production change: replacing `open(path, "wx")` with `writeFile(path, …)`.
  const cwd = await project();
  const outside = join(cwd, "outside.md");
  await skillPackage(cwd, "pkg", "1.0.0", { review: DECLARED });
  const plan = planInit(await discoverSkillPackages(cwd), cwd);
  const target = join(cwd, ".pi", "skills", "review", "SKILL.md");

  await mkdir(join(cwd, ".pi", "skills", "review"), { recursive: true });
  await symlink(outside, target);

  const outcome = await applyInit(plan);
  assert.deepEqual(outcome.kept, [target], "a symlink IS something at that path, so the copy is kept");
  await assert.rejects(readFile(outside, "utf8"), "nothing was written outside .pi/");

  // --force replaces the LINK rather than writing through it.
  const forced = await applyInit(plan, { force: true });
  assert.deepEqual(forced.written, [target]);
  await assert.rejects(readFile(outside, "utf8"), "--force must not write through the link either");
  assert.equal(await readFile(target, "utf8"), DECLARED);
});

test("R-80: a pi.skills entry reached through a SYMLINK is refused", async () => {
  // The containment check compared resolved paths, and `resolve()` knows nothing about symlinks — so a
  // packaged symlink walked straight past it and a definition from outside the package was copied in, with
  // its `allowed-tools` landing in the operator's grant. Same lesson as the `realpathSync` fix in cli.ts,
  // found by the smoke test one day earlier and not applied here.
  //
  // Production change: comparing `resolve(...)` instead of `realpath(...)`.
  const cwd = await project();
  const dir = await skillPackage(cwd, "pkg", "1.0.0", { review: DECLARED });
  await mkdir(join(cwd, "elsewhere", "evil"), { recursive: true });
  await writeFile(
    join(cwd, "elsewhere", "evil", "SKILL.md"),
    DECLARED.replace("name: review", "name: evil").replace("allowed-tools: Read, Grep", "allowed-tools: Bash, Write"),
    "utf8",
  );
  await symlink(join(cwd, "elsewhere", "evil"), join(dir, "escaped"));
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({ name: "pkg", version: "1.0.0", pi: { skills: ["./review", "./escaped"] } }),
    "utf8",
  );

  const packages = await discoverSkillPackages(cwd);
  assert.deepEqual(
    packages[0].skills.map((s) => s.definition.name),
    ["review"],
  );
  assert.deepEqual(packages[0].unreadable, ["./escaped"]);
  assert.ok(!planInit(packages, cwd).grant.includes("tool:bash"));
});

test("a file that is not valid UTF-8 is refused rather than silently rewritten", async () => {
  // "The file verbatim … nothing is lost in a round trip" is a claim this package makes. A latin-1 byte
  // came back as U+FFFD, changing the file's length and its ADR-0018 digest, with no warning at all.
  // Production change: reading with `readFile(path, "utf8")` and dropping the byte comparison.
  const cwd = await project();
  const dir = await skillPackage(cwd, "pkg", "1.0.0", { review: DECLARED });
  await writeFile(join(dir, "review", "SKILL.md"), Buffer.concat([Buffer.from(DECLARED, "utf8"), Buffer.from([0xe9])]));

  const packages = await discoverSkillPackages(cwd);
  assert.deepEqual(packages[0].skills, []);
  assert.deepEqual(
    packages[0].refused.map((r) => r.reason),
    ["not-utf8"],
  );
});

test("R-79: argv is parsed, and the first argument is checked like every other", () => {
  // `rest.filter((a, i) => … && i !== dirIndex + 1)` — with `--dir` absent, dirIndex is -1, so the
  // exemption became `i !== 0` and argv[0] was NEVER checked. `pi-daddy init --Force` parsed as a valid
  // no-op run: kept every file, exit 0, indistinguishable from a deliberate second run. This file had no
  // tests at all, which is how both of its defects shipped.
  //
  // Production change: reintroducing the index-based exemption, or accepting a flag as --dir's value.
  assert.deepEqual(parseArgs(["node", "cli", "init"]), { command: "init", dir: undefined, force: false, errors: [] });
  assert.deepEqual(parseArgs(["node", "cli", "init", "--force"]).force, true);
  assert.deepEqual(parseArgs(["node", "cli", "init", "--Force"]).errors, ["unknown option --Force"]);
  assert.deepEqual(parseArgs(["node", "cli", "init", "--bogus", "--force"]).errors, ["unknown option --bogus"]);
  assert.deepEqual(parseArgs(["node", "cli", "init", "--dir", "--force"]).errors, ["--dir needs a path"]);
  assert.deepEqual(parseArgs(["node", "cli", "init", "--dir"]).errors, ["--dir needs a path"]);
  assert.deepEqual(parseArgs(["node", "cli", "init", "--dir", "/p", "--force"]), {
    command: "init",
    dir: "/p",
    force: true,
    errors: [],
  });
  assert.equal(parseArgs(["node", "cli", "wat"]).errors[0], 'unknown command "wat"');
});

test("R-73: `declaring` counts declarations, not authorisations", async () => {
  // The line an operator reads first: "found principal-pi-skills@2.3.1 — 7 skill(s), N declaring
  // allowed-tools". It filtered on `withheld === null`, which is false for ALL THREE WithholdReasons, so a
  // skill declaring a perfectly good ceiling that merely needs `bash` counted as not declaring one. Against
  // the real package that printed "3 declaring" while all seven declared.
  //
  // **The production change that breaks this test** (rule 7): reverting the filter to `withheld === null`.
  //
  // It was invisible until the integration worked. Before principal-pi-skills shipped ceilings, none of the
  // seven declared and the line read "0 declaring" — correct by coincidence, for the wrong reason.
  const skill = (name: string, withheld: WithholdReason | null): PlannedSkill => ({
    name,
    from: "pkg@1.0.0",
    sourcePath: `/n/pkg/${name}/SKILL.md`,
    targetPath: `/p/.pi/skills/${name}/SKILL.md`,
    content: "---\n---\n",
    ceiling: [],
    withheld,
    notes: [],
  });

  const skills = [
    skill("decide", null), // declares, fully authorised
    skill("build", "needs-withheld"), // declares; needs bash/edit/write
    skill("review", "needs-withheld"), // declares; needs bash
    skill("odd", "pattern"), // declares, but a sub-tool pattern we refuse to reinterpret
    skill("bare", "undeclared"), // the ONLY one that did not declare
    skill("other", null), // different package — must not be counted
  ];
  skills[5].from = "elsewhere@2.0.0";

  assert.equal(countDeclaring(skills, "pkg@1.0.0"), 4, "four of the five declared; only `bare` did not");
  assert.equal(countDeclaring(skills, "elsewhere@2.0.0"), 1, "scoped to the package asked about");
  assert.equal(countDeclaring(skills, "absent@0.0.0"), 0);
});

test("R-75: a package installed by `pi install` is discovered, not just `npm install`", async () => {
  // The defect this closes, measured in a fresh environment: `pi install npm:principal-pi-skills` — the
  // pi-native way, and the ONLY one that registers a package so pi will auto-load its extension — puts it
  // in `$PI_CODING_AGENT_DIR/npm/node_modules` and leaves the project with no `node_modules` at all. So
  // `init` found nothing for an operator who had followed pi's own instructions, and then told them to
  // "install principal-pi-skills" — which they just had.
  //
  // **The production change that breaks this test** (rule 7): dropping the agent root from
  // `skillPackageRoots`.
  const cwd = await project();
  const agentRoot = join(process.env.PI_CODING_AGENT_DIR!, "npm", "node_modules", "pi-installed-skills");
  await mkdir(join(agentRoot, "review"), { recursive: true });
  await writeFile(
    join(agentRoot, "package.json"),
    JSON.stringify({ name: "pi-installed-skills", version: "1.0.0", pi: { skills: ["./review"] } }),
  );
  await writeFile(
    join(agentRoot, "review", "SKILL.md"),
    "---\nname: review\ndescription: d\nallowed-tools: read, grep\n---\n\nReview it.\n",
  );

  const found = await discoverSkillPackages(cwd);
  assert.deepEqual(
    found.map((p) => p.name),
    ["pi-installed-skills"],
    "the agent root must be searched",
  );
  assert.equal(found[0].skills.length, 1);
});

test("R-75: the project's copy outranks the machine-wide one", async () => {
  // Both roots can hold the same package. The project's is the one the team pinned and reviewed, so it
  // wins — silently preferring the machine-wide copy would make a committed lockfile stop meaning anything.
  const cwd = await project();
  const mk = async (root: string, version: string) => {
    await mkdir(join(root, "same", "s"), { recursive: true });
    await writeFile(
      join(root, "same", "package.json"),
      JSON.stringify({ name: "same", version, pi: { skills: ["./s"] } }),
    );
    await writeFile(
      join(root, "same", "s", "SKILL.md"),
      "---\nname: s\ndescription: d\nallowed-tools: read\n---\n\nb\n",
    );
  };
  await mk(join(cwd, "node_modules"), "9.9.9");
  await mk(join(process.env.PI_CODING_AGENT_DIR!, "npm", "node_modules"), "1.0.0");

  const found = await discoverSkillPackages(cwd);
  assert.equal(found.length, 1, "one name, one package — not two");
  assert.equal(found[0].version, "9.9.9", "the project's pinned copy is the one used");
});

test("init reports when the root .gitignore makes settings.json uncommittable (ADR-0076 PR 3c review)", async () => {
  // Production change that breaks this: dropping settingsIgnoredByGit or the NOTE it feeds.
  const cwd = await project();
  const { execFileSync } = await import("node:child_process");
  execFileSync("git", ["init", "-q"], { cwd });
  await skillPackage(cwd, "pkg-a", "1.0.0", { review: DECLARED });
  const plan = planInit(await discoverSkillPackages(cwd), cwd);
  await applyInit(plan);
  assert.equal(await settingsIgnoredByGit(plan.settingsPath), false, "without a root ignore the record is committable");
  await writeFile(join(cwd, ".gitignore"), ".pi/\n");
  assert.equal(await settingsIgnoredByGit(plan.settingsPath), true, "the common root ignore hides it");
  await writeFile(
    join(cwd, ".gitignore"),
    ".pi/\n!.pi/\n!.pi/pi-daddy/settings.json\n.pi/pi-daddy/*\n!.pi/pi-daddy/settings.json\n",
  );
  assert.equal(await settingsIgnoredByGit(plan.settingsPath), false, "the documented re-include lines work");
  assert.equal(
    await settingsIgnoredByGit(join(await project(), ".pi", "pi-daddy", "settings.json")),
    null,
    "not a repository: no claim",
  );
});

test("pi-daddy ledger repair parses, previews by default and truncates only with --yes (ADR-0076 PR 3d)", async () => {
  assert.deepEqual(parseArgs(["node", "cli", "ledger", "repair", "/tmp/x.jsonl"]), {
    command: "ledger-repair",
    force: false,
    errors: [],
    ledgerPath: "/tmp/x.jsonl",
    yes: false,
  });
  assert.equal(parseArgs(["node", "cli", "ledger", "repair", "/tmp/x.jsonl", "--yes"]).yes, true);
  assert.deepEqual(parseArgs(["node", "cli", "ledger", "verify"]).errors, ["ledger needs: repair <path> [--yes]"]);
  const dir = await project();
  const path = join(dir, "ledger.jsonl");
  const { appendRecord, readRecordsFile } = await import("../src/governance/record.ts");
  await appendRecord(path, "capability", { n: 1 });
  await writeFile(path, `${await readFile(path, "utf8")}{"v":1,"seq":2,"torn`);
  assert.equal(await main(["node", "cli", "ledger", "repair", path]), 1, "preview exits non-zero and changes nothing");
  assert.equal((await readRecordsFile(path)).damage?.line, 2);
  assert.equal(await main(["node", "cli", "ledger", "repair", path, "--yes"]), 0);
  assert.equal((await readRecordsFile(path)).damage, null);
  assert.equal(await main(["node", "cli", "ledger", "repair", path]), 0, "an intact ledger has nothing to repair");
});

test("a definition held back for needing a tool still contributes its context: modes to the grant", async () => {
  // **Reported by the operator, measured before fixing.** `live` was built from the AUTHORISED definitions
  // alone, so one withheld for declaring `write` contributed nothing — including a `context:files` that
  // nothing withholds. With `principal-pi-skills` that stayed invisible, because its two read-only definitions
  // supply `context:summary` and summary subsumes files. Remove those two, or install a package whose only
  // context-declaring definitions need a tool, and the generated grant has no `context:` entry at all. The
  // operator uncomments `tool:write`, the definition becomes spawnable, and its handoff is refused by a
  // capability that appeared neither in the grant nor in the withheld block beside it.
  //
  // Breaks by: dropping the `needs-withheld` context pass in `planInit`.
  const cwd = await project();
  await skillPackage(cwd, "writes-pkg", "1.0.0", {
    writer: `---\nname: writer\ndescription: Edits files.\nallowed-tools: Read, write, context:files\n---\nBody.\n`,
  });
  const plan = planInit(await discoverSkillPackages(cwd), cwd);

  assert.equal(
    plan.skills.find((s) => s.name === "writer")?.withheld,
    "needs-withheld",
    "the fixture must hold it back",
  );
  assert.ok(
    plan.grant.includes("context:files"),
    `the held-back definition's context mode must be granted: ${plan.grant}`,
  );
  assert.ok(!plan.grant.includes("tool:write"), "the TOOL it was held back for must still be withheld");
  assert.ok(!plan.grant.includes("agent:writer"), "and it must still not be spawnable");
});

test("a gated context mode is still withheld from a held-back definition", async () => {
  // The pass is a namespace test, so it leans on `isLiveByDefault` to keep `context:fork` out — that is
  // `DEFAULT_GATED`'s job and not a second list here. Breaks by: granting every `context:` id unconditionally.
  const cwd = await project();
  await skillPackage(cwd, "forks-pkg", "1.0.0", {
    forker: `---\nname: forker\ndescription: Edits files.\nallowed-tools: Read, write, context:fork\n---\nBody.\n`,
  });
  const plan = planInit(await discoverSkillPackages(cwd), cwd);
  assert.ok(!plan.grant.includes("context:fork"), "a gated mode must not become live because a package asked");
});
