import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, parse, sep } from "node:path";
import { after, test } from "node:test";
import * as paths from "../src/kernel/project-paths.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const packageRoot = join(import.meta.dirname, "..");

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(path)));
    else if (entry.name.endsWith(".ts")) out.push(path);
  }
  return out;
}

// ADR-0076 PR 3c: one module spells the state locations. Production change that breaks this: a `.pi` path
// literal in CODE anywhere else in shipped modules (a new file location nobody put in project-paths.ts).
// Comments are skipped. pi's own locations (`.pi/skills`, `.pi/settings.json`, `~/.pi/agent`) are pi's, not
// ours, and may be named in operator-facing text; they are allowed by the regex below.
const PI_OWN_LOCATION = /\.pi\/(skills|settings\.json|agent)\b|~\/\.pi\b|\.pi\/agent/;
test("no shipped module outside project-paths.ts spells a pi-daddy .pi path", async () => {
  const offenders: string[] = [];
  for (const file of [...(await walk(join(packageRoot, "src"))), ...(await walk(join(packageRoot, "extensions")))]) {
    if (file.endsWith(`kernel${sep}project-paths.ts`) || file.includes(`${sep}vendor${sep}`)) continue;
    const source = await readFile(file, "utf8");
    let inBlock = false;
    source.split("\n").forEach((line, i) => {
      let code = line;
      if (inBlock) {
        const close = code.indexOf("*/");
        if (close === -1) return;
        code = code.slice(close + 2);
        inBlock = false;
      }
      const open = code.indexOf("/*");
      if (open !== -1) {
        const close = code.indexOf("*/", open + 2);
        if (close === -1) {
          inBlock = true;
          code = code.slice(0, open);
        } else code = code.slice(0, open) + code.slice(close + 2);
      }
      code = code.replace(/\/\/.*$/, "");
      if (!/["'`]\.pi["'`/]/.test(code) && !/\.pi\//.test(code)) return;
      if (PI_OWN_LOCATION.test(code) && !/grants|work|learning|activity|pi-daddy/.test(code)) return;
      offenders.push(`${file.slice(packageRoot.length + 1)}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

// Breaks if a home folder under Git counts as a project again: its scan held every request for seconds.
test("a repository around Pi's own profile is not a project; one inside it is", async () => {
  const home = await tempDir("home-repository-");
  const env = { PI_CODING_AGENT_DIR: join(home, "profile", "agent") };
  for (const dir of ["profile/agent", "notes/today", "code/app/.git", "code/app/src"])
    await mkdir(join(home, dir), { recursive: true });
  assert.equal(paths.inHomeRepository(parse(home).root, env), false, "no repository");
  await mkdir(join(home, ".git"));
  for (const dir of [".", "notes/today", "not-there-yet"])
    assert.equal(paths.inHomeRepository(join(home, dir), env), true, dir);
  for (const dir of ["code/app", "code/app/src"])
    assert.equal(paths.inHomeRepository(join(home, dir), env), false, `${dir} has its own`);
  const elsewhere = { PI_CODING_AGENT_DIR: await tempDir("other-profile-") };
  assert.equal(paths.inHomeRepository(join(home, "notes"), elsewhere), false, "Pi's profile is not in it");
});

// Breaks if a folder that the user keeps in the repository of the home folder loses its Git: no state in the brief, and
// every review compares with nothing (2026-12-29).
test("a folder in which the home repository tracks files is a project", async () => {
  const home = await tempDir("home-tracks-");
  const env = { PI_CODING_AGENT_DIR: join(home, "profile", "agent") };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: home, stdio: "ignore" });
  git("init", "-q");
  for (const dir of ["proj/src", "notes"]) {
    await mkdir(join(home, dir), { recursive: true });
    await writeFile(join(home, dir, "a.txt"), "a\n");
  }
  assert.equal(paths.inHomeRepository(join(home, "proj"), env), true, "nothing tracked yet");
  git("add", "proj");
  for (const dir of ["proj", "proj/src"]) assert.equal(paths.inHomeRepository(join(home, dir), env), false, dir);
  assert.equal(paths.inHomeRepository(join(home, "notes"), env), true, "nothing tracked in this one");
});

test("every project path lives under <cwd>/.pi/pi-daddy and every user path under <agent>/pi-daddy", () => {
  const cwd = "/work/proj";
  const env = { PI_CODING_AGENT_DIR: "/home/u/.pi/agent" };
  const projectFns = [paths.projectSettingsPath, paths.projectGitignorePath, paths.projectLedgerPath];
  const seen = new Set<string>();
  for (const fn of projectFns) {
    const p = fn(cwd);
    assert.ok(p.startsWith("/work/proj/.pi/pi-daddy/"), p);
    assert.ok(!seen.has(p), `two helpers share ${p}`);
    seen.add(p);
  }
  assert.ok(
    paths.activityTimelinePath(cwd, env).startsWith("/home/u/.pi/agent/pi-daddy/activity/"),
    paths.activityTimelinePath(cwd, env),
  );
  assert.equal(paths.grantStorePath(cwd, env), `/home/u/.pi/agent/pi-daddy/grants/${paths.projectFileName(cwd)}`);
  assert.equal(paths.approvalsPath(cwd, env), `/home/u/.pi/agent/pi-daddy/approvals/${paths.projectFileName(cwd)}`);
  assert.equal(paths.workspaceLeasesDir(env), "/home/u/.pi/agent/pi-daddy/workspace-leases");
  assert.match(paths.projectFileName("/a/b/cosmic-platform-backend"), /^cosmic-platform-backend-[0-9a-f]{16}\.json$/);
  assert.ok(paths.isUnderPiProjectDir("/x/.pi/pi-daddy/work.jsonl"));
  assert.ok(!paths.isUnderPiProjectDir("/home/u/.local/state/pi-daddy/x"));
  assert.match(paths.PROJECT_GITIGNORE_CONTENT, /^\*$/m);
  assert.match(paths.PROJECT_GITIGNORE_CONTENT, /^!settings\.json$/m);
});
