/**
 * The person goes on working while a tournament runs. Its winner is written only where their folder still holds what the
 * candidates started from, all of it or nothing, and "applied" means that the files are there. No model runs. Each test
 * names the change that breaks it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import fsp, { mkdir, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { applyWorktreeChanges } from "../src/executors/tournament-apply.ts";
import { runWorktreeTournament, type TournamentOutcome } from "../src/executors/worktree-tournament.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const windows = process.platform === "win32";
const gitIn = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const commitIn = (repo: string, message = "work") => {
  gitIn(repo, "add", "-A");
  gitIn(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", message);
};
type Files = Record<string, string | undefined>;
/** Writes files, or deletes those without a text. */
async function put(folder: string, files: Files) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await (text === undefined ? rm(join(folder, name)) : writeFile(join(folder, name), text));
  }
}
/** Everything in a folder except Git's own files: names, and the text of each file. */
async function all(folder: string, below = ""): Promise<Files> {
  const found: Files = {};
  for (const entry of await readdir(join(folder, below), { withFileTypes: true })) {
    const name = below + entry.name;
    if (name === ".git") continue;
    if (entry.isDirectory()) Object.assign(found, { [`${name}/`]: "" }, await all(folder, `${name}/`));
    else found[name] = await readFile(join(folder, name), "utf8");
  }
  return found;
}
async function makeRepo(files: Files) {
  const repo = await tempDir("conflict-tournament-");
  gitIn(repo, "init", "-q");
  gitIn(repo, "config", "core.autocrlf", "false");
  await put(repo, files);
  commitIn(repo);
  return repo;
}
/** A tournament whose two candidates make the same change. `meanwhile` runs while the judge compares them. */
const tournament = (repo: string, change: Files | ((worktree: string) => unknown), meanwhile: () => unknown) =>
  runWorktreeTournament({
    repoRoot: repo,
    task: "x",
    approaches: ["a", "b"],
    runCandidate: async ({ worktree }) => {
      await (typeof change === "function" ? change(worktree) : put(worktree, change));
      return { ok: true, summary: "" };
    },
    judgeWinner: async () => {
      await meanwhile();
      return { winnerIndex: 0, rationale: "The first is better." };
    },
  });
/** The winner was not applied, the result names `files`, and the patch is where the result says. */
async function refused(outcome: TournamentOutcome, files: string, patch: RegExp) {
  assert.deepEqual([outcome.winnerIndex, outcome.applied, outcome.needsDecision], [0, false, true], outcome.rationale);
  const kept = outcome.preservedPatches!.find((item) => item.candidateIndex === 0)!.patchPath;
  assert.equal(
    outcome.rationale,
    "The first is better. The winner could not be written into your folder, and nothing there was changed (these files " +
      `there are not what the candidates started from: ${files}). Its patch is kept: ${kept}`,
  );
  assert.match(await readFile(kept, "utf8"), patch);
  await rm(outcome.preservedPatchesDir!, { recursive: true });
}

test("a file that the person changed, deleted or made while the tournament ran stays as they left it", async () => {
  // Breaks when: the winner is written without a look at what is there now. The newer text of the person was lost, with
  // "applied: true". `uncommitted` is a file that the person had changed before the start, too.
  const start = { "page.txt": "plain\n", "uncommitted.txt": "committed\n" };
  const cases: Array<[what: string, winner: Files, meanwhile: Files, conflict: string]> = [
    ["changed", { "page.txt": "winner\n" }, { "page.txt": "mine\n" }, "page.txt"],
    ["changed again", { "uncommitted.txt": "winner\n" }, { "uncommitted.txt": "mine again\n" }, "uncommitted.txt"],
    // The commit has this text, but the candidates did not start with it.
    ["changed back", { "uncommitted.txt": "winner\n" }, { "uncommitted.txt": "committed\n" }, "uncommitted.txt"],
    ["deleted", { "page.txt": "winner\n" }, { "page.txt": undefined }, "page.txt"],
    ["deleted, not committed", { "note.txt": "winner\n" }, { "note.txt": undefined }, "note.txt"],
    ["made", { "new.txt": "winner\n" }, { "new.txt": "mine\n" }, "new.txt"],
    ["changed where the winner deletes", { "page.txt": undefined }, { "page.txt": "mine\n" }, "page.txt"],
  ];
  for (const [what, winner, meanwhile, conflict] of cases) {
    const repo = await makeRepo(start);
    await put(repo, { "uncommitted.txt": "mine\n", "note.txt": "my note\n" });
    let mine: Files = {};
    const outcome = await tournament(repo, winner, async () => {
      await put(repo, meanwhile);
      mine = await all(repo);
    });
    assert.deepEqual(await all(repo), mine, what);
    await refused(
      outcome,
      conflict,
      winner["page.txt"] === undefined && what.includes("where") ? /^-plain$/m : /winner/,
    );
  }
});

test("one file in conflict keeps every file of the winner out, and the result names all that are", async () => {
  // Breaks when: the files are looked at one by one while they are written. Those before the first conflict would then be
  // the winner's and the rest the person's, and a folder made for a new file would stay.
  const repo = await makeRepo({ "a.txt": "plain\n", "b.txt": "plain\n", "c.txt": "plain\n", "z.txt": "plain\n" });
  await put(repo, { "own.txt": "mine\n" });
  const winner = {
    "a.txt": "winner\n",
    "a/deep/new.txt": "winner\n",
    "b.txt": "winner\n",
    "c.txt": undefined,
    "made.txt": "winner\n",
    "own.txt": "winner\n",
    "z.txt": "winner\n",
  };
  let mine: Files = {};
  const outcome = await tournament(repo, winner, async () => {
    await put(repo, { "b.txt": "mine\n", "c.txt": "mine\n", "made.txt": "mine\n" });
    mine = await all(repo);
  });
  assert.deepEqual(await all(repo), mine);
  await refused(outcome, "b.txt, c.txt, made.txt", /^\+winner$/m);
});

test("work of the person that does not touch the winner's files does not stop the winner", async () => {
  // Breaks when: any change in the folder counts as a conflict, a commit of the same contents does, or a file where the
  // person did just what the winner does.
  const repo = await makeRepo({
    "page.txt": "plain\n",
    "other.txt": "plain\n",
    "old.txt": "plain\n",
    "same.txt": "a\n",
  });
  await put(repo, { "own.txt": "mine\n", "old.txt": undefined });
  const winner = { "page.txt": "winner\n", "own.txt": "winner\n", "old.txt": undefined, "same.txt": "b\n" };
  const outcome = await tournament(repo, winner, async () => {
    commitIn(repo, "the person commits");
    await utimes(join(repo, "page.txt"), new Date(), new Date());
    await put(repo, { "other.txt": "mine\n", "new of mine.txt": "mine\n", "same.txt": "b\n" });
  });
  assert.equal(outcome.applied, true, outcome.rationale);
  assert.equal(outcome.preservedPatchesDir, undefined);
  assert.deepEqual(await all(repo), {
    "new of mine.txt": "mine\n",
    "other.txt": "mine\n",
    "own.txt": "winner\n",
    "page.txt": "winner\n",
    "same.txt": "b\n",
  });
});

test("a file of the person that Git does not show as changed is not replaced either", async () => {
  // Breaks when: git status decides what is the person's. It is silent about ignored files and about files that it was
  // told not to look at, and so the candidates did not get them.
  const repo = await makeRepo({ ".gitignore": "local.txt\n", "settings.txt": "plain\n" });
  gitIn(repo, "config", "core.ignoreStat", "true");
  gitIn(repo, "update-index", "--assume-unchanged", "settings.txt");
  await put(repo, { "local.txt": "mine\n", "settings.txt": "mine\n" });
  const winner = async (worktree: string) => {
    await put(worktree, { "local.txt": "winner\n", "settings.txt": "winner\n" });
    gitIn(worktree, "update-index", "--no-assume-unchanged", "settings.txt");
    gitIn(worktree, "add", "-f", "local.txt", "settings.txt");
  };
  const outcome = await tournament(repo, winner, () => {});
  assert.equal(await readFile(join(repo, "local.txt"), "utf8"), "mine\n");
  assert.equal(await readFile(join(repo, "settings.txt"), "utf8"), "mine\n");
  await refused(outcome, "local.txt, settings.txt", /^\+winner$/m);
});

test("other line ends than a fresh checkout has are no change", async () => {
  // Breaks when: the file on disk is compared with a new checkout or with the commit byte by byte. Where Git converts
  // line ends, as it usually does on Windows, an editor's file with other ones is not changed for Git.
  const repo = await makeRepo({ "lf.txt": "one\ntwo\n", "crlf.txt": "one\r\ntwo\r\n" });
  gitIn(repo, "config", "core.autocrlf", "true");
  gitIn(repo, "config", "diff.autoRefreshIndex", "false");
  const winner = { "lf.txt": "winner\n", "crlf.txt": "winner\r\n" };
  const outcome = await tournament(repo, winner, () => {});
  assert.equal(outcome.applied, true, outcome.rationale);
  assert.deepEqual(await all(repo), winner);
});

test("a change in the moment before the first file is replaced is seen too", async () => {
  // Breaks when: the files are not looked at again after they were compared and copied.
  const repo = await makeRepo({ "a.txt": "plain\n", "b.txt": "plain\n" });
  await put(repo, { "a.txt": "mine\n", "b.txt": "mine\n" });
  const worktree = await tempDir("conflict-tournament-winner-");
  await put(worktree, { "a.txt": "winner\n", "b.txt": "winner\n", "new/c.txt": "winner\n" });
  const uncommitted = new Map(["a.txt", "b.txt"].map((name) => [name, Buffer.from("mine\n")]));
  const commit = gitIn(repo, "rev-parse", "HEAD").trim();
  const files = ["a.txt", "b.txt", "new/c.txt"];
  const get = uncommitted.get.bind(uncommitted);
  uncommitted.get = (name) => {
    // "a.txt" has been compared by now.
    if (name === "b.txt") writeFileSync(join(repo, "a.txt"), "MINE\n");
    return get(name);
  };
  await assert.rejects(applyWorktreeChanges(repo, worktree, files, { commit, uncommitted }), {
    message:
      "The winner could not be written into your folder, and nothing there was changed " +
      "(these files there are not what the candidates started from: a.txt).",
  });
  assert.deepEqual(await all(repo), { "a.txt": "MINE\n", "b.txt": "mine\n" });
});

/** A folder with committed files and a winner for it. `apply` gives the error, or undefined when the winner was written. */
async function readyToApply(names: readonly string[]) {
  const repo = await makeRepo(Object.fromEntries(names.map((name) => [name, "mine\n"])));
  const worktree = await tempDir("conflict-tournament-winner-");
  await put(worktree, Object.fromEntries(names.map((name) => [name, "winner\n"])));
  const start = { commit: gitIn(repo, "rev-parse", "HEAD").trim(), uncommitted: new Map<string, Buffer>() };
  const apply = (files = names) =>
    applyWorktreeChanges(repo, worktree, files, start).then(
      (applied) => assert.equal(applied, true),
      (error: Error) => error.message,
    );
  return { repo, worktree, apply };
}
/** Runs `before` and `after` around every step that puts something at a path. `before` can make the step fail. */
function watchMoves(
  t: TestContext,
  { before, after }: { before?: (to: string, from: string) => unknown; after?: (to: string, from: string) => unknown },
) {
  const real = { link: fsp.link, rename: fsp.rename };
  for (const name of ["link", "rename"] as const)
    fsp[name] = async (from, to) => {
      before?.(String(to), String(from));
      await real[name](from, to);
      after?.(String(to), String(from));
    };
  syncBuiltinESMExports();
  const stop = () => {
    Object.assign(fsp, real);
    syncBuiltinESMExports();
  };
  t.after(stop);
  return stop;
}
const without = (files: Files, name: string): Files =>
  Object.fromEntries(Object.entries(files).filter(([other]) => other !== name));
const failed = (code: string) => Object.assign(new Error(`${code}: storage unavailable`), { code });

test("a disk that fails while the winner is written costs no file of the person", async (t) => {
  // Breaks when: the person's file is deleted to make place, and then the winner's cannot be put there. Their file was
  // gone, and the message said that nothing was changed.
  const mine = { "a.txt": "mine\n", "b.txt": "mine\n" };
  for (const broken of ["a.txt", "b.txt"]) {
    const { repo, apply } = await readyToApply(["a.txt", "b.txt"]);
    // No winner can be put there, and everything else works.
    let stop = watchMoves(t, {
      before: (to, from) => {
        if (to === join(repo, broken) && from.includes("-winner-")) throw failed("EIO");
      },
    });
    assert.match((await apply())!, /, and nothing there was changed \(EIO: storage unavailable\)\.$/);
    stop();
    assert.deepEqual(await all(repo), mine, `no winner at ${broken}`);
    // Nothing at all can be put there any more, not even what was there.
    stop = watchMoves(t, {
      before: (to) => {
        if (to === join(repo, broken)) throw failed("EIO");
      },
    });
    const message = (await apply())!;
    stop();
    const kept = /these files there are not as they were: (\S+) \(another version of it is in (.+?)\) \(EIO/.exec(
      message,
    )!;
    assert.equal(kept[1], broken, message);
    assert.equal(await readFile(kept[2]!, "utf8"), "mine\n");
    await rm(kept[2]!);
    assert.deepEqual(await all(repo), without(mine, broken));
  }
});

test("what the person does between two files that are written stays, and the files before it are put back", async (t) => {
  // Breaks when: all files are looked at once before the first is replaced. A new edit of the second file, made while
  // the first was written, was replaced, and the result said "applied".
  const done: Array<[what: string, act: (file: string) => void, left: string | undefined]> = [
    ["edited", (file) => writeFileSync(file, "edit\n"), "edit\n"],
    ["deleted", (file) => rmSync(file), undefined],
    ["made again", (file) => (rmSync(file), writeFileSync(file, "mine\n")), "mine\n"],
  ];
  for (const [what, act, left] of done) {
    const { repo, worktree, apply } = await readyToApply(["a.txt", "b.txt", "c.txt"]);
    await rm(join(worktree, "c.txt")); // the winner deletes this one
    for (const [first, next] of [
      ["a.txt", "b.txt"],
      ["b.txt", "c.txt"],
    ] as const) {
      let once = true;
      const stop = watchMoves(t, {
        after: (to, from) => {
          if (once && to === join(repo, first) && from.includes("-winner-")) act(join(repo, next));
          if (to === join(repo, first)) once = false;
        },
      });
      const message = await apply();
      stop();
      assert.match(message!, new RegExp(`nothing there was changed \\(${next} was changed at this moment\\)`), what);
      const now = { "a.txt": "mine\n", "b.txt": "mine\n", "c.txt": "mine\n", [next]: left };
      assert.deepEqual(await all(repo), left === undefined ? without(now, next) : now, `${what}: ${next}`);
      await put(repo, { [next]: "mine\n" });
    }
  }
});

test("an edit in the very moment of the exchange is kept, whichever file it reaches", async (t) => {
  // Breaks when: a file is looked at and then replaced in two steps without a look at what was really moved away.
  const moment = async (when: "aside" | "empty" | "placed", file: string, act: (path: string) => void) => {
    const { repo, apply } = await readyToApply(["a.txt", "b.txt"]);
    const path = join(repo, file);
    let once = true;
    const now = () => {
      if (once) act(path);
      once = false;
    };
    const stop = watchMoves(t, {
      before: (to, from) => {
        if (when === "aside" && from === path) now();
        if (when === "empty" && to === path) now();
      },
      after: (to) => {
        if (when === "placed" && to === path) now();
      },
    });
    const message = await apply();
    stop();
    return { message: message!, files: await all(repo) };
  };
  const edit = (path: string) => writeFileSync(path, "edit\n");
  // Between the look and the move.
  const aside = await moment("aside", "b.txt", edit);
  assert.match(aside.message, /nothing there was changed \(b\.txt was changed at this moment\)/);
  assert.deepEqual(aside.files, { "a.txt": "mine\n", "b.txt": "edit\n" });
  // While the place is empty, and after the winner's file came there: the older text is kept beside, and named.
  for (const [when, file] of [
    ["empty", "b.txt"],
    ["placed", "a.txt"],
    ["placed", "b.txt"],
  ] as const) {
    const { message, files } = await moment(when, file, edit);
    const kept = /are not as they were: (\S+) \(another version of it is in .*?(\.pi-daddy-before-[\w-]+)\)/.exec(
      message,
    );
    assert.ok(kept, message);
    assert.equal(kept[1], file);
    assert.deepEqual(files, { "a.txt": "mine\n", "b.txt": "mine\n", [file]: "edit\n", [kept[2]!]: "mine\n" }, when);
  }
});

test("what a program goes on writing into a file that it has open is not lost", async (t) => {
  // Breaks when: the person's file is deleted without a last look at it.
  const { repo, apply } = await readyToApply(["a.txt", "b.txt"]);
  const open = openSync(join(repo, "a.txt"), "a");
  const stop = watchMoves(t, {
    after: (to, from) => {
      if (to === join(repo, "b.txt") && from.includes("-winner-")) writeSync(open, "more\n");
    },
  });
  const message = await apply();
  stop();
  closeSync(open);
  assert.match(message!, /nothing there was changed \(a\.txt was changed at this moment\)/);
  assert.deepEqual(await all(repo), { "a.txt": "mine\nmore\n", "b.txt": "mine\n" });
});

test("on a disk without hard links the winner is written too, and replaces nothing that has just come", async (t) => {
  const { repo, apply } = await readyToApply(["a.txt"]);
  const real = fsp.link;
  t.after(() => {
    fsp.link = real;
    syncBuiltinESMExports();
  });
  let meanwhile = () => writeFileSync(join(repo, "a.txt"), "edit\n");
  fsp.link = async () => {
    meanwhile();
    throw failed("EPERM");
  };
  syncBuiltinESMExports();
  assert.match((await apply())!, /something is in the place of .*a\.txt now/);
  assert.equal(readFileSync(join(repo, "a.txt"), "utf8"), "edit\n");
  meanwhile = () => {};
  await rm(repo, { recursive: true });
  const again = await readyToApply(["a.txt"]);
  assert.equal(await again.apply(), undefined);
  assert.deepEqual(await all(again.repo), { "a.txt": "winner\n" });
});

/** Replaces functions of `node:fs/promises` until the test ends, or until the function that comes back is called. */
function instead(t: TestContext, functions: Partial<typeof fsp>) {
  const real = Object.fromEntries(Object.keys(functions).map((name) => [name, fsp[name as keyof typeof fsp]]));
  Object.assign(fsp, functions);
  syncBuiltinESMExports();
  const stop = () => {
    Object.assign(fsp, real);
    syncBuiltinESMExports();
  };
  t.after(stop);
  return stop;
}

test("a repository inside the person's that the winner deletes stays, with what only it knows", async () => {
  // Breaks when: a folder is moved aside like a file. It could not be deleted afterwards and lay there under a hidden
  // name, and the result said "applied".
  const repo = await makeRepo({ "a.txt": "mine\n" });
  const sub = join(repo, "sub");
  await put(sub, { "code.txt": "code\n", ".gitignore": "notes.txt\n" });
  gitIn(sub, "init", "-q");
  commitIn(sub);
  commitIn(repo);
  await put(sub, { "notes.txt": "only here\n" });
  const change = async (worktree: string) => {
    await put(worktree, { "a.txt": "winner\n" });
    await rm(join(worktree, "sub"), { recursive: true });
  };
  const outcome = await tournament(repo, change, () => {});
  assert.equal(outcome.applied, false);
  assert.match(outcome.rationale, /nothing there was changed \(there is a folder in the place of sub\)/);
  assert.equal(readFileSync(join(sub, "notes.txt"), "utf8"), "only here\n");
  assert.equal(readFileSync(join(repo, "a.txt"), "utf8"), "mine\n");
  await rm(outcome.preservedPatchesDir!, { recursive: true });
});

test("a file that cannot be looked at after it was moved aside goes back to its place", async (t) => {
  // Breaks when: it is looked at before it is moved back. In WSL, on a Windows disk, a file that a program has open is
  // not found under its new name until that program closes it.
  const { repo, apply } = await readyToApply(["a.txt", "b.txt"]);
  const real = fsp.lstat;
  const stop = instead(t, {
    lstat: (async (path: string, options: object) => {
      if (String(path).includes("-before-")) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return real(path, options);
    }) as unknown as typeof fsp.lstat,
  });
  const message = await apply();
  stop();
  assert.match(message!, /nothing there was changed \(a\.txt was changed at this moment\)/);
  assert.deepEqual(await all(repo), { "a.txt": "mine\n", "b.txt": "mine\n" });
});

test("a file saved into the place of a link is kept", { skip: windows }, async (t) => {
  // Breaks when: links are renamed into their place, which replaces what has just come there.
  const { repo, worktree, apply } = await readyToApply(["a.txt"]);
  await symlink("old", join(repo, "l"));
  commitIn(repo);
  await symlink("new", join(worktree, "l"));
  const start = { commit: gitIn(repo, "rev-parse", "HEAD").trim(), uncommitted: new Map<string, Buffer>() };
  const stop = watchMoves(t, {
    before: (to, from) => {
      if (to === join(repo, "l") && from.includes("-winner-")) writeFileSync(to, "edit\n");
    },
  });
  await assert.rejects(applyWorktreeChanges(repo, worktree, ["l"], start), /not as they were: l \(another version/);
  stop();
  assert.equal(readFileSync(join(repo, "l"), "utf8"), "edit\n");
  assert.equal(await apply(), undefined);
});

test("a change that neither the size nor the time of a file tells is not lost", async (t) => {
  // Breaks when: only these are compared. A program that writes through mapped memory changes none of them at once.
  const { repo, apply } = await readyToApply(["a.txt", "b.txt"]);
  const path = join(repo, "a.txt");
  utimesSync(path, 1000, 1000);
  const stop = watchMoves(t, {
    after: (to, from) => {
      if (from !== path) return;
      writeFileSync(to, "mind\n");
      utimesSync(to, 1000, 1000);
    },
  });
  const message = await apply();
  stop();
  assert.match(message!, /nothing there was changed \(a\.txt was changed at this moment\)/);
  assert.deepEqual(await all(repo), { "a.txt": "mind\n", "b.txt": "mine\n" });
});

test("a move that was done and is reported as failed is no failure", async (t) => {
  // Breaks when: the error is believed without a look. Network disks do this, and the person's file lay beside its place
  // while the message said that nothing was changed.
  for (const which of ["-before-", "-winner-"]) {
    const { repo, apply } = await readyToApply(["a.txt", "b.txt"]);
    let once = true;
    const stop = watchMoves(t, {
      after: (to, from) => {
        if (!once || !`${to} ${from}`.includes(which)) return;
        once = false;
        throw failed("EIO");
      },
    });
    assert.equal(await apply(), undefined, which);
    stop();
    assert.equal(once, false);
    assert.deepEqual(await all(repo), { "a.txt": "winner\n", "b.txt": "winner\n" });
  }
});

test("a file whose name changes only in the case gets its old name back, and a folder can change so too", async (t) => {
  const { repo, worktree } = await readyToApply(["page.txt", "z.txt"]);
  await rm(join(worktree, "page.txt"));
  await put(worktree, { "Page.txt": "winner\n" });
  const start = { commit: gitIn(repo, "rev-parse", "HEAD").trim(), uncommitted: new Map<string, Buffer>() };
  let fails = true;
  const real = fsp.rm;
  const stop = watchMoves(t, {
    before: (to, from) => {
      if (to === join(repo, "z.txt") && from.includes("-winner-")) throw failed("EIO");
    },
  });
  // Another program has the winner's copy open for a moment: it does not stay there either.
  const free = instead(t, {
    rm: async (path, options) => {
      if (fails && String(path).includes(".pi-daddy-winner-") && dirname(String(path)) === repo) {
        fails = false;
        throw failed("EBUSY");
      }
      return real(path, options);
    },
  });
  const names = ["Page.txt", "page.txt", "z.txt"];
  await assert.rejects(applyWorktreeChanges(repo, worktree, names, start), /nothing there was changed \(EIO/);
  free();
  stop();
  assert.deepEqual(await all(repo), { "page.txt": "mine\n", "z.txt": "mine\n" });
  const folders = await makeRepo({ "src/x.txt": "one\ntwo\nthree\n" });
  const outcome = await tournament(
    folders,
    async (tree) => {
      gitIn(tree, "mv", "src", "between");
      gitIn(tree, "mv", "between", "Src");
      await put(tree, { "Src/x.txt": "one\ntwo\nwinner\n" });
    },
    () => {},
  );
  assert.equal(outcome.applied, true, outcome.rationale);
  assert.equal(readFileSync(join(folders, "Src", "x.txt"), "utf8"), "one\ntwo\nwinner\n");
});

test("a candidate that runs again starts from the same commit, and its patch is among those kept", async () => {
  // Breaks when: it starts from the newest commit, so that what the person committed since counts as its work. Or when
  // only the patches from before it ran again are kept.
  const repo = await makeRepo({ "page.txt": "plain\n", "other.txt": "plain\n" });
  let runs = 0;
  const outcome = await runWorktreeTournament({
    repoRoot: repo,
    task: "x",
    approaches: ["a"],
    runCandidate: async ({ worktree }) => {
      if (runs++ === 0) {
        await put(repo, { "other.txt": "the person commits\n" });
        commitIn(repo);
        return { ok: false, summary: "", error: "timed out" };
      }
      await put(worktree, { "page.txt": "winner\n" });
      await put(repo, { "page.txt": "mine\n" });
      return { ok: true, summary: "" };
    },
  });
  assert.deepEqual(outcome.candidates[0]!.changedFiles, ["page.txt"]);
  assert.equal(outcome.applied, false);
  assert.deepEqual(await all(repo), { "other.txt": "the person commits\n", "page.txt": "mine\n" });
  assert.match(await readFile(outcome.preservedPatches![0]!.patchPath, "utf8"), /^\+winner$/m);
  await rm(outcome.preservedPatchesDir!, { recursive: true });
});

test("files with unusual names reach the candidates and come back as the winner has them", async () => {
  // Breaks when: git's list is split at line ends, or names come in quotes. No file has such a name, so the winner's was
  // taken for deleted: "applied: true", and the person's file had its old text.
  const names = windows
    ? [" first.txt", "ключ ß.txt", "it's {one}.txt"]
    : ["tab\there.txt", 'say "hi".txt', "two\nlines.txt", "back\\slash.txt", " first.txt", "last ", "ключ ß.txt"];
  const files = (text: string, prefix = "") => Object.fromEntries(names.map((name) => [prefix + name, text]));
  const repo = await makeRepo({
    ...files("original\n"),
    ...files("original\n", "changed/"),
    ...files("go\n", "gone/"),
  });
  await put(repo, { ...files("mine\n", "changed/"), ...files("mine\n", "untracked/") });
  const winner = {
    ...files("winner\n"),
    ...files("winner\n", "changed/"),
    ...files("winner\n", "untracked/"),
    ...files("winner\n", "new/"),
  };
  const change = async (worktree: string) => {
    for (const name of names)
      for (const folder of ["changed", "untracked"])
        assert.equal(await readFile(join(worktree, folder, name), "utf8"), "mine\n", `${folder}/${name}`);
    await put(worktree, { ...winner, ...Object.fromEntries(names.map((name) => [`gone/${name}`, undefined])) });
  };
  const outcome = await tournament(repo, change, () => {});
  assert.equal(outcome.applied, true, outcome.candidates[0]!.error ?? outcome.rationale);
  const now = Object.entries(await all(repo)).filter(([name]) => !name.endsWith("/"));
  assert.deepEqual(Object.fromEntries(now), winner);
  // And they are protected like any other.
  commitIn(repo);
  const again = await tournament(repo, files("winner 2\n"), () => put(repo, files("mine\n")));
  assert.equal(again.applied, false);
  for (const name of names) {
    assert.equal(await readFile(join(repo, name), "utf8"), "mine\n");
    assert.ok(again.rationale.includes(name), name);
  }
  await rm(again.preservedPatchesDir!, { recursive: true });
});

test("nothing is called applied that is not there afterwards", { skip: windows }, async () => {
  // Breaks when: what cannot be taken over is passed over in silence: a repository inside the winner's, a name that is
  // not UTF-8. Or when a link of the winner is copied as one into its worktree, which is deleted a moment later.
  const repo = await makeRepo({ "page.txt": "plain\n", "target.txt": "plain\n" });
  const latin = Buffer.concat([Buffer.from(`${repo}/caf`), Buffer.from([0xe9]), Buffer.from(".txt")]);
  await writeFile(latin, "plain\n");
  commitIn(repo);
  const before = gitIn(repo, "status", "--porcelain");
  for (const [change, reason] of [
    [
      async (worktree: string) => {
        const name = Buffer.concat([Buffer.from(`${worktree}/caf`), Buffer.from([0xe9]), Buffer.from(".txt")]);
        await writeFile(name, "winner\n");
        await put(worktree, { "page.txt": "winner\n" });
      },
      /nothing there was changed \(the name of caf\ufffd\.txt is not UTF-8\)\. Its patch is kept: /,
    ],
    [
      async (worktree: string) => {
        await put(worktree, { "inner/a.txt": "winner\n", "page.txt": "winner\n" });
        gitIn(join(worktree, "inner"), "init", "-q");
        commitIn(join(worktree, "inner"));
      },
      /nothing there was changed \(the winner has a folder in place of a file: inner\/\)\. Its patch is kept: /,
    ],
  ] as const) {
    const outcome = await tournament(repo, change, () => {});
    assert.equal(outcome.applied, false);
    assert.match(outcome.rationale, reason);
    assert.equal(gitIn(repo, "status", "--porcelain"), before);
    await rm(outcome.preservedPatchesDir!, { recursive: true });
  }
  const linked = await tournament(
    repo,
    async (worktree) => {
      await rm(join(worktree, "page.txt"));
      await symlink("target.txt", join(worktree, "page.txt"));
      await symlink("nowhere", join(worktree, "open.txt"));
    },
    () => {},
  );
  assert.equal(linked.applied, true, linked.rationale);
  assert.equal(await readFile(join(repo, "page.txt"), "utf8"), "plain\n");
  assert.equal(gitIn(repo, "diff", "--stat", "--", "page.txt").includes("page.txt"), true);
  assert.equal(
    execFileSync("readlink", [join(repo, "page.txt"), join(repo, "open.txt")]).toString(),
    "target.txt\nnowhere\n",
  );
});

test("a renamed file is refused when the person changed it under its old name, also if only the case differs", async () => {
  // Breaks when: on Windows the old name is passed over as the same file, without a look at it. The rename then replaces
  // the person's newer text.
  for (const name of ["start.txt", "Page.txt"]) {
    const repo = await makeRepo({ "page.txt": "one\ntwo\nthree\n" });
    const outcome = await tournament(
      repo,
      (worktree) => gitIn(worktree, "mv", "page.txt", name),
      () => put(repo, { "page.txt": "mine\n" }),
    );
    assert.deepEqual(await all(repo), { "page.txt": "mine\n" });
    await refused(outcome, "page.txt", /^rename to (?:start|Page)\.txt$/m);
  }
  // A new file of the person whose name differs from the winner's only in the case is theirs on Windows too.
  const repo = await makeRepo({ "page.txt": "plain\n" });
  const outcome = await tournament(repo, { "Notes.txt": "winner\n" }, () => put(repo, { "notes.txt": "mine\n" }));
  assert.equal(await readFile(join(repo, "notes.txt"), "utf8"), "mine\n");
  const same = existsSync(join(repo, "NOTES.TXT"));
  assert.equal(outcome.applied, !same, outcome.rationale);
  if (same) await refused(outcome, "Notes.txt", /winner/);
  else assert.equal(await readFile(join(repo, "Notes.txt"), "utf8"), "winner\n");
});
