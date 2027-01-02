/**
 * What the verify review sees of a large delivery. Until 2026-12-29 a change over 24,000 characters was cut, a long
 * list of files or one deleted picture made every review impossible, and the check of a fix saw only the first 2,000
 * characters of the blockers. No model runs. Each test names the change that breaks it.
 */
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { mkdir, rm, truncate, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AgentBeforeSettleEvent } from "@earendil-works/pi-coding-agent";
import { deliveryDiff, finalReviewFiles } from "../extensions/final-review-files.ts";
import {
  beginReviewedRequest,
  claimSignoffReview,
  finalReviewAssignment,
  finalReviewTask,
  noteReviewRequest,
  releaseSignoffClaim,
  settleReviewedRequest,
  startIndependentReview,
} from "../extensions/final-review.ts";
import {
  beginRequestSnapshot,
  captureRequestSnapshot,
  diffSinceSnapshot,
  preexistingWorkNotice,
  removedPreexistingWork,
  snapshotFailedInRepository,
} from "../extensions/request-snapshot.ts";
import { requestHealth, SNAPSHOT_FAILED_FLAG } from "../extensions/request-health.ts";
import { reviewCandidateBase, reviewCandidateIdentity } from "../extensions/review-candidate.ts";
import {
  beginReviewEvidence,
  noteReviewFinding,
  noteToolEnd,
  noteToolStart,
  reviewEvidence,
  reviewHistory,
} from "../extensions/review-evidence.ts";
import type { GrantsSession } from "../extensions/session.ts";
import { nativeOutcome } from "./final-review-harness.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

after(cleanupTempDirs);

const boundary = { outcome: "completed", entries: [], continue: false } as unknown as AgentBeforeSettleEvent;
const owner = () => ({ depth: 0 }) as GrantsSession;
interface Material {
  readInFull: string[];
  deletedPreimages: { path: string; before: string }[];
  notShown?: { path: string; why: string }[];
}
const last = (result: ReturnType<typeof settleReviewedRequest>) =>
  result?.entries?.at(-1) as { customType?: string; content?: string } | undefined;
/** Lines that differ, so nothing can make them small. */
const lines = (name: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${name} line ${i} says "привет" and more\n`).join("");

async function repository(files: Record<string, string | Buffer>) {
  const cwd = await tempDir("review-long-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  git("init", "-q");
  git("config", "core.autocrlf", "false");
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(cwd, name, ".."), { recursive: true });
    await writeFile(join(cwd, name), text);
  }
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", "start");
  return { cwd, git };
}
/** A request whose delivery waits for its verify review, and the call that brings one. */
async function delivered(cwd: string, deliver: () => Promise<unknown>) {
  const session = owner();
  beginReviewedRequest(session, cwd);
  noteReviewRequest(session, "review", cwd);
  await deliver();
  const review = async (id: string, paths: string[], verdict: string, contextWindow?: number) => {
    assert.equal(claimSignoffReview(session, cwd, id), "open");
    const assignment = finalReviewAssignment(session, "review", cwd, id, () => ({ contextWindow }))!;
    const attempt = startIndependentReview(session, "review", cwd, ["tool:read"], id, assignment)!;
    attempt.launched();
    attempt.finish(await nativeOutcome(cwd, paths, verdict));
    releaseSignoffClaim(session, id, verdict, false);
    return finalReviewTask(assignment);
  };
  return { session, review };
}

// Breaks if a long list of files or a deleted file that is long or not text makes the whole delivery impossible to
// review again (finalReviewFiles in extensions/final-review-files.ts): both reviews were paid for and ended BLOCKED.
test("a delivery with 700 files, a deleted long text and a deleted picture can be reviewed and accepted", async () => {
  const many = Object.fromEntries(
    Array.from({ length: 700 }, (_, i) => [`old/a-folder-with-a-long-name/file-number-${i}.txt`, `old ${i}\n`]),
  );
  const long = lines("kept for years", 2_500);
  assert.ok(long.length > 100_000);
  const picture = Buffer.from([137, 80, 78, 71, 0, 1, 2, 3]);
  const { cwd } = await repository({ ...many, "long.txt": long, "logo.png": picture, app: "before" });
  const { session, review } = await delivered(cwd, async () => {
    await rm(join(cwd, "old"), { recursive: true });
    await rm(join(cwd, "long.txt"));
    await rm(join(cwd, "logo.png"));
    await writeFile(join(cwd, "app"), "after");
  });
  assert.equal(last(settleReviewedRequest(session, boundary))?.customType, "pi-daddy-final-review");
  const task = await review("c1", ["app"], "VERDICT: PASS");
  assert.doesNotMatch(task, /File coverage could not be verified/);
  const material = JSON.parse(finalReviewFiles(cwd, reviewCandidateBase(cwd))!.material) as Material;
  assert.deepEqual(material.readInFull, ["app"]);
  assert.equal(material.deletedPreimages.length, 701);
  assert.equal(material.deletedPreimages.find(({ path }) => path === "long.txt")?.before, long);
  assert.deepEqual(material.notShown, [{ path: "logo.png", why: "deleted, 8 bytes, not text" }]);
  // The reviewer and the person are told what the review did not see.
  assert.match(
    task,
    /"notShown":\[\{"path":"logo\.png"[\s\S]*Name them in your NOTES, and answer VERDICT: UNVERIFIED if/,
  );
  const passed = settleReviewedRequest(session, boundary);
  assert.equal(last(passed)?.customType, "pi-daddy-final-review-passed");
  assert.deepEqual(requestHealth(passed!.entries!, 1, 1).flags, [
    "the verify review could not see logo.png (deleted, 8 bytes, not text)",
  ]);
});

// Breaks if a deleted text beyond the shared room takes the review away, or is left out without a word.
test("a deleted text that does not fit is named with its size, and the others are still shown", async () => {
  const huge = lines("huge", 9_000);
  assert.ok(huge.length > 300_000);
  const { cwd } = await repository({ "huge.txt": huge, "later.txt": "short and later\n" });
  await rm(join(cwd, "huge.txt"));
  await rm(join(cwd, "later.txt"));
  const material = JSON.parse(finalReviewFiles(cwd, reviewCandidateBase(cwd))!.material) as Material;
  assert.deepEqual(material.deletedPreimages, [{ path: "later.txt", before: "short and later\n" }]);
  assert.deepEqual(material.notShown, [
    { path: "huge.txt", why: `deleted, ${Buffer.byteLength(huge)} bytes, too long to show here` },
  ]);
});
test("a new picture and a file over 8 MiB are named, not demanded from a tool that cannot show them", async () => {
  const { cwd } = await repository({ app: "before" });
  await writeFile(join(cwd, "logo.png"), Buffer.from([137, 80, 78, 71, 0, 1, 2, 3]));
  await writeFile(join(cwd, "old-windows.txt"), Buffer.from("caf\xe9", "latin1"));
  await writeFile(join(cwd, "table.csv"), "1,2,3\n".repeat(1_500_000));
  const { readInFull, notShown } = JSON.parse(finalReviewFiles(cwd, reviewCandidateBase(cwd))!.material) as Material;
  assert.deepEqual(readInFull, []);
  assert.deepEqual(notShown, [
    { path: "logo.png", why: "8 bytes, not UTF-8 text" },
    { path: "old-windows.txt", why: "4 bytes, not UTF-8 text" },
    { path: "table.csv", why: "9000000 bytes, too large to be read in a review" },
  ]);
});

// Breaks if the picture of the change is cut at 24,000 characters again, or a longer one does not say what is missing.
test("the reviewer sees a change of 200,000 characters whole; a longer one says how much is missing", async () => {
  const { cwd } = await repository({ app: "before\n", "z-last": "before\n" });
  const base = reviewCandidateBase(cwd)!;
  await writeFile(join(cwd, "app"), lines("app", 5_500));
  await writeFile(join(cwd, "z-last"), "the last file of the change\n");
  const whole = deliveryDiff(cwd, base)!;
  assert.ok(whole.length > 180_000 && whole.length < 240_000, String(whole.length));
  assert.match(whole, /\+app line 5499 /);
  assert.match(whole, /\+the last file of the change/);
  await writeFile(join(cwd, "app"), lines("app", 9_000));
  assert.match(
    deliveryDiff(cwd, base)!,
    /\[Only the first 2\d{5} of \d{6} characters of this file's diff are above\. Read the listed files for the rest\.\]\ndiff --git/,
  );
});

// Breaks if one long file hides what changed in the files after it: package-lock.json comes before src/.
test("one or two very long files leave the changes of every other file visible", async () => {
  const { cwd } = await repository({ "app.ts": "before\n", "src/last.ts": "before\n" });
  const base = reviewCandidateBase(cwd)!;
  await writeFile(join(cwd, "app.ts"), "after 1\n");
  await writeFile(join(cwd, "package-lock.json"), lines("lock", 12_000));
  await writeFile(join(cwd, "pnpm-lock.yaml"), lines("other", 15_000));
  await writeFile(join(cwd, "src/last.ts"), "after 2\n");
  await writeFile(join(cwd, "src/new.ts"), lines("new", 1_000));
  const diff = deliveryDiff(cwd, base)!;
  assert.ok(diff.length < 241_000, String(diff.length));
  assert.match(diff, /^\+after 1$/m);
  assert.match(diff, /^\+after 2$/m);
  assert.match(diff, /^\+new line 999 /m);
  assert.equal(diff.match(/\[Only the first \d+ of \d{6} characters of this file's diff are above\./g)?.length, 2);
  assert.match(diff, /^\+lock line 2000 /m);
  assert.match(diff, /^\+other line 2000 /m);
});
test("a change of very many files is cut at its end, and says so", async () => {
  const { cwd } = await repository({ app: "before\n" });
  const base = reviewCandidateBase(cwd)!;
  for (let i = 0; i < 400; i++) await writeFile(join(cwd, `f${1000 + i}`), lines(`f${i}`, 40));
  assert.match(
    deliveryDiff(cwd, base)!,
    /\[Only the first 240000 of \d{6} characters of this diff are above\. Read the listed files for the rest\.\]$/,
  );
});

// Breaks if a deleted text fills the diff again: it came before the change of a later file, which was then cut off,
// and it stood in the review's task twice.
test("a long deleted file leaves the diff to the lines that changed, and is given once", async () => {
  const old = lines("retired", 5_000);
  assert.ok(old.length > 170_000);
  const { cwd } = await repository({ "a-old.txt": old, "b-old.txt": lines("older", 5_000), "z-last": "before\n" });
  const base = reviewCandidateBase(cwd)!;
  await rm(join(cwd, "a-old.txt"));
  await rm(join(cwd, "b-old.txt"));
  await writeFile(join(cwd, "z-last"), "the last file of the change\n");
  const diff = deliveryDiff(cwd, base)!;
  assert.match(diff, /^diff --git a\/a-old\.txt b\/a-old\.txt\ndeleted file mode/);
  assert.match(diff, /\+the last file of the change$/);
  assert.doesNotMatch(diff, /retired line/);
  assert.ok(finalReviewFiles(cwd, base)!.material.includes(JSON.stringify(old)));
});

// Breaks if one very large text file takes the diff of the whole delivery away: Git's answer was then over 64 MiB.
test("a text file of 70 MiB does not hide what changed in the other files", async () => {
  const { cwd } = await repository({ app: "before\n" });
  const base = reviewCandidateBase(cwd)!;
  await writeFile(join(cwd, "data.csv"), Buffer.alloc(70 * 1024 * 1024, "0123456789\n"));
  await writeFile(join(cwd, "app"), "after\n");
  const diff = deliveryDiff(cwd, base)!;
  assert.match(diff, /^-before\n\+after$/m);
  assert.match(diff, /^Binary files \/dev\/null and b\/data\.csv differ$/m);
});

// Breaks if the reviewer's model does not count: until 2026-12-29 every model had room for a review's request, and with
// ten times as much a model of 64,000 tokens refused it, so that every review of a large delivery ended BLOCKED.
test("a reviewer with a small model gets less of a long change and of long deleted texts, and is told", async () => {
  const { cwd } = await repository({ "a-old.txt": lines("retired", 3_000), "b-old.txt": "short\n", app: "before\n" });
  const { session } = await delivered(cwd, async () => {
    await rm(join(cwd, "a-old.txt"));
    await rm(join(cwd, "b-old.txt"));
    await writeFile(join(cwd, "app"), lines("app", 5_500));
    await writeFile(join(cwd, "z-last"), "the last file of the change\n");
  });
  settleReviewedRequest(session, boundary);
  beginReviewEvidence(session);
  for (const id of ["r1", "r2", "r3", "r4"]) {
    noteToolStart(session, id, "bash", { command: `npm test ${id}` });
    noteToolEnd(session, id, { content: [{ type: "text", text: "x".repeat(12_000) }] }, false);
  }
  const task = (contextWindow?: number) =>
    finalReviewTask(finalReviewAssignment(session, "review", cwd, "c1", () => ({ contextWindow }))!);
  const small = task(64_000);
  assert.ok(small.length > 80_000 && small.length < 100_000, String(small.length));
  assert.match(small, /\(3 earlier runs not shown\)\n--- run 4 of 4 /);
  assert.match(small, /"path":"a-old\.txt","why":"deleted, \d{6} bytes, too long to show here"/);
  assert.match(small, /"path":"b-old\.txt","before":"short/);
  assert.match(
    small,
    /\[Only the first 6\d{4} of \d{6} characters of this file's diff are above\. Read the listed files/,
  );
  assert.match(small, /\+the last file of the change$/m);
  for (const window of [undefined, 1_000_000]) {
    const whole = task(window);
    assert.match(whole, /retired line 2999 /);
    assert.match(whole, /\+app line 5499 /);
    assert.doesNotMatch(whole, /Only the first|too long to show|not shown\)/);
  }
});

// Breaks if the list a review is checked against has another room than the list the reviewer got (`room` in
// extensions/final-review.ts): both paid reviews then passed, and the delivery still ended BLOCKED.
test("a reviewer with a small model can accept a delivery that deletes a long text", async () => {
  const { cwd } = await repository({ "old.txt": lines("retired", 3_000), app: "before\n" });
  const { session, review } = await delivered(cwd, async () => {
    await rm(join(cwd, "old.txt"));
    await writeFile(join(cwd, "app"), "after\n");
  });
  settleReviewedRequest(session, boundary);
  assert.match(await review("c1", ["app"], "VERDICT: PASS", 128_000), /"path":"old\.txt","why":"deleted, \d{6} bytes/);
  assert.equal(last(settleReviewedRequest(session, boundary))?.customType, "pi-daddy-final-review-passed");
});

// Breaks if a review in an ordinary Windows clone must read the whole project: a reviewer that read the one changed
// file was not believed, twice, and the delivery ended BLOCKED.
test("with core.autocrlf the review of one changed file reads that file only", async () => {
  const { cwd, git } = await repository({});
  git("config", "core.autocrlf", "true");
  for (let i = 0; i < 40; i++) await writeFile(join(cwd, `f${i}.txt`), `${i}\r\nsecond\r\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "files");
  const { session, review } = await delivered(cwd, () => writeFile(join(cwd, "f0.txt"), "changed\r\nsecond\r\n"));
  settleReviewedRequest(session, boundary);
  assert.match(await review("c1", ["f0.txt"], "VERDICT: PASS"), /"readInFull":\["f0\.txt"\]/);
  assert.equal(last(settleReviewedRequest(session, boundary))?.customType, "pi-daddy-final-review-passed");
});

// Breaks if a review whose diff could not be made is not told so: it then judged a delivery without knowing which
// lines changed, and nobody knew.
test("a review without a diff is told that it is missing, and why", async () => {
  const { cwd } = await repository({ app: "before\n" });
  const { session, review } = await delivered(cwd, async () => {
    await writeFile(join(cwd, "app"), "after\n");
    await writeFile(join(cwd, "video.mp4"), "");
    await truncate(join(cwd, "video.mp4"), 300 * 1024 * 1024);
  });
  settleReviewedRequest(session, boundary);
  const task = await review("c1", ["app"], "VERDICT: PASS");
  assert.match(
    task,
    /=== WHAT CHANGED \(git diff .*\n.*could not make this diff: 1 file and 300 MiB that Git neither tracks nor ignores.*say in your NOTES that you could not see which lines changed/,
  );
});

// Breaks if a delivery ends BLOCKED because of the checkout and nobody is told what is in the way.
test("a checkout that cannot be looked through names what is in the way", async () => {
  const { cwd } = await repository({ app: "before\n" });
  const { session } = await delivered(cwd, async () => {
    await writeFile(join(cwd, "app"), "after\n");
    await mkdir(join(cwd, "vendored"));
    execFileSync("git", ["init", "-q"], { cwd: join(cwd, "vendored") });
  });
  const blocked = last(settleReviewedRequest(session, boundary));
  assert.equal(blocked?.customType, "pi-daddy-final-review-blocked");
  assert.match(
    blocked!.content!,
    /the checkout could not be identified completely: vendored\/ is a repository of its own or no ordinary file\. The/,
  );
  const assignment = finalReviewAssignment(session, "review", cwd);
  assert.equal(assignment, undefined, "and no review is paid for");
});

// Breaks if Git writes such a name in its own way again ("\321\201…"): the reviewer could not tell which file it reads.
test("the change names a file with other than English letters as it is called", async () => {
  const { cwd } = await repository({ app: "before\n" });
  const start = (await captureRequestSnapshot(cwd))!;
  await writeFile(join(cwd, "страница.txt"), "new\n");
  for (const diff of [deliveryDiff(cwd, start.tree), diffSinceSnapshot(start, cwd, true)])
    assert.match(diff!, /^\+\+\+ b\/страница\.txt$/m);
});

// Breaks if a file with one very long line (a notebook, a built file) can never count as seen: the reviewer's read
// tool shows no line over 50 KB, so the delivery ended BLOCKED after two paid reviews.
test("a file with a line that is too long for the read tool is given whole, and the delivery can be accepted", async () => {
  const { cwd } = await repository({ app: "before" });
  const notebook = `{"cells":["${"A1b2".repeat(20_000)}"]}\nsecond line`;
  const { session, review } = await delivered(cwd, async () => {
    await writeFile(join(cwd, "app"), "after");
    await writeFile(join(cwd, "notes.ipynb"), notebook);
  });
  settleReviewedRequest(session, boundary);
  const task = await review("c1", ["app"], "VERDICT: PASS");
  assert.ok(task.includes(JSON.stringify(notebook)));
  assert.match(task, /"readInFull":\["app"\]/);
  assert.equal(last(settleReviewedRequest(session, boundary))?.customType, "pi-daddy-final-review-passed");
});

// Breaks if the check of a fix, or the worker who has to fix them, sees only the first blockers of a long review.
test("every blocker of a long review reaches the worker and the check of the fix", async () => {
  const { cwd } = await repository({ app: "before" });
  const { session, review } = await delivered(cwd, () => writeFile(join(cwd, "app"), "after"));
  settleReviewedRequest(session, boundary);
  const blockers = Array.from({ length: 60 }, (_, i) => `- [app:${i}] blocker ${i}: ${"it returns 1 ".repeat(12)}end`);
  const verdict = `VERDICT: FAIL\nBLOCKERS:\n${blockers.join("\n")}`;
  assert.ok(verdict.length > 9_000);
  await review("c1", ["app"], verdict);
  const hold = last(settleReviewedRequest(session, boundary));
  assert.equal(hold?.customType, "pi-daddy-final-review");
  assert.ok(hold!.content!.includes(blockers.at(-1)!), "the worker is shown the last blocker");
  await writeFile(join(cwd, "app"), "fixed");
  const check = finalReviewTask(finalReviewAssignment(session, "review", cwd)!);
  const [reported] = check.split("=== WHAT CHANGED");
  assert.ok(reported.includes(blockers.at(-1)!), "so is the check of the fix");
  noteReviewFinding(session, "sign-off review", "FAIL", verdict);
});

// Breaks if a reviewer again judges a run by its first 300 characters, or sees only the last five runs or the last
// 1,200 characters of an output without being told: a run it does not see is "unconfirmed" and costs one more round.
test("the worker's runs reach the review whole while they fit, and what is missing is counted", () => {
  const session = owner();
  beginReviewEvidence(session);
  const run = (id: string, command: string, output: string) => {
    noteToolStart(session, id, "bash", { command });
    noteToolEnd(session, id, { content: [{ type: "text", text: output }] }, false);
  };
  const script = `node - <<'EOF'\n${lines("script", 40)}EOF`;
  run("first", script, `first run\n${lines("output", 100)}`);
  for (let i = 0; i < 9; i++) run(`r${i}`, `echo ${i}`, `result ${i}`);
  const shown = reviewEvidence(session)!;
  assert.ok(shown.includes(script), "a command of 1,600 characters is whole");
  assert.ok(shown.includes("first run\noutput line 0 "), "and so is an output of 100 lines");
  assert.doesNotMatch(shown, /not shown/);
  run("flood", "npm test", lines("flood", 2_000));
  assert.match(reviewEvidence(session)!, /\[Only the last \d+ of \d+ characters of this output are below\.\]\n/);
  for (let i = 0; i < 40; i++) run(`l${i}`, `echo long ${i}`, "x".repeat(5_000));
  const many = reviewEvidence(session)!;
  assert.match(many, /\(\d+ earlier runs not shown\)/);
  assert.match(many, /--- run 51 of 51 /);
  assert.ok(many.length < 80_000, String(many.length));
  // A probe of the last review: command and output, as the section says.
  const probe = `node -e "${"const x = 1; ".repeat(400)}console.log('probe')"`;
  run("probe", probe, `probe\n${lines("probe", 100)}`);
  const probed = reviewEvidence(session, [probe, `node -e "${"never ".repeat(700)}"`])!;
  assert.ok(probed.includes(`$ ${probe}\nprobe\nprobe line 0 `));
  assert.ok(probed.includes(`$ node -e "${"never ".repeat(700)}"`));
  // What earlier reviews found.
  noteReviewFinding(session, "sign-off review", "FAIL", `VERDICT: FAIL\n${lines("blocker", 100)}the last blocker`);
  assert.match(reviewHistory(session)!, /the last blocker/);
});

// Breaks if only the first 40 files with uncommitted work are compared, or a file over 1 MiB counts as emptied and
// is reported as removed work, which blocks a delivery that did nothing wrong.
test("the person's uncommitted work is compared in every file, however many and however large", async () => {
  const { cwd } = await repository({ "tracked.txt": "one\n", "large.csv": "id\n" });
  const large = lines("row", 30_000);
  assert.ok(large.length > 1024 * 1024);
  await writeFile(join(cwd, "large.csv"), large);
  await writeFile(join(cwd, "tracked.txt"), "one\nmine\n");
  await mkdir(join(cwd, "wörk"));
  for (let i = 0; i < 120; i++) await writeFile(join(cwd, "wörk", `note ${i}.txt`), `first ${i}\nsecond ${i}\n`);
  await writeFile(join(cwd, "blob.bin"), Buffer.from([1, 0, 2, 10, 3]));
  const snapshot = (await captureRequestSnapshot(cwd))!;
  assert.deepEqual(removedPreexistingWork(snapshot), [], "nothing was removed yet");
  await writeFile(join(cwd, "wörk", "note 99.txt"), "first 99\n");
  await writeFile(join(cwd, "blob.bin"), "text now");
  assert.deepEqual(removedPreexistingWork(snapshot), [{ path: "wörk/note 99.txt", missing: ["second 99"] }]);
  const notice = preexistingWorkNotice(snapshot);
  assert.match(notice, /wörk\/note 119\.txt/);
  assert.match(notice, /- wörk\/note 99\.txt: "second 99"/);
  assert.doesNotMatch(notice, /large\.csv: /);
});
test("much removed work names where the whole of it still is", async () => {
  const { cwd, git } = await repository({ "tracked.txt": "one\n" });
  const mine = lines("mine", 300);
  await writeFile(join(cwd, "tracked.txt"), mine);
  const snapshot = (await captureRequestSnapshot(cwd))!;
  await writeFile(join(cwd, "tracked.txt"), "one\n");
  const notice = preexistingWorkNotice(snapshot);
  assert.match(notice, /and \d+ more lines/);
  assert.equal(git("show", /as it was: git show "(\S+)"\)/.exec(notice)![1]), mine);
});
test("uncommitted work of a repository without a commit is compared too", async () => {
  const cwd = await tempDir("review-long-unborn-");
  execFileSync("git", ["init", "-q"], { cwd });
  await writeFile(join(cwd, "a.txt"), "one\ntwo\n");
  const snapshot = (await captureRequestSnapshot(cwd))!;
  assert.equal(snapshot.head, "unborn");
  await writeFile(join(cwd, "a.txt"), "one\n");
  assert.deepEqual(removedPreexistingWork(snapshot), [{ path: "a.txt", missing: ["two"] }]);
});

// Breaks if a folder with more than 64 MiB of new files, or a checkout over 256 MiB, again has no picture, so that
// reviews compare with the last commit or every delivery ends BLOCKED; and if a refusal does not say what is too big.
test("large files in the working copy do not take the review away, and what is too much is said with its size", async () => {
  const { cwd } = await repository({ app: "before" });
  await writeFile(join(cwd, "video.mp4"), "");
  await truncate(join(cwd, "video.mp4"), 100 * 1024 * 1024);
  const session = owner();
  assert.ok(await beginRequestSnapshot(session, cwd));
  assert.equal(snapshotFailedInRepository(session), false);
  await truncate(join(cwd, "video.mp4"), 300 * 1024 * 1024);
  assert.match(reviewCandidateIdentity(cwd) ?? "", /^[a-f0-9]{64}$/);
  assert.equal(await beginRequestSnapshot(session, cwd), undefined);
  const failed = snapshotFailedInRepository(session);
  assert.match(String(failed), /^1 file and 300 MiB that Git neither tracks nor ignores, and at most .* 256 MiB fit/);
  const { flags } = requestHealth([], 1, 0, undefined, failed);
  assert.equal(flags.length, 1);
  assert.ok(flags[0].startsWith(SNAPSHOT_FAILED_FLAG) && flags[0].includes("300 MiB"), flags[0]);
});

// Breaks if a large file that Git does not know and that changes with every request, such as a database, is copied into
// .git each time and for good. Until 2026-12-29 no file over 64 MiB was copied at all.
test("a large file that keeps changing is copied into .git a few times, and then the reason names it", async () => {
  const { cwd } = await repository({ app: "before" });
  await writeFile(join(cwd, "small.txt"), "stays");
  const session = owner();
  const change = async (extra: number) => {
    await writeFile(join(cwd, "data.db"), String(extra));
    await truncate(join(cwd, "data.db"), 250 * 1024 * 1024);
    return beginRequestSnapshot(session, cwd);
  };
  for (let i = 0; i < 5; i++) assert.ok(await change(i), `the first copy and four more: ${i}`);
  assert.equal(await change(5), undefined);
  assert.equal(
    snapshotFailedInRepository(session),
    "files that Git neither tracks nor ignores had to be copied again and again, 1000 MiB in this window, and the " +
      "largest is data.db; name what does not belong to the project in .gitignore",
  );
  await writeFile(join(cwd, ".gitignore"), "data.db\n");
  assert.ok(await change(6), "the person followed the advice");
});

// Breaks if a picture that ran out of its ten seconds gives no reason: on Windows that is what thousands of new files
// do, at the start of every request.
test("a picture that ran out of time says how much there was to look at", async (t) => {
  const { cwd } = await repository({ app: "before" });
  await writeFile(join(cwd, "one.txt"), "x".repeat(1024));
  await writeFile(join(cwd, "two.txt"), "x");
  const session = owner();
  const real = childProcess.execFile;
  // What Node reports when a program is stopped at its time limit.
  const late = t.mock.method(childProcess, "execFile", ((...args: Parameters<typeof real>) => {
    const [, given, , done] = args as unknown as [string, string[], object, (error: Error, out: string) => void];
    if (!given.includes("--pathspec-file-nul")) return Reflect.apply(real, childProcess, args);
    const child = Reflect.apply(real, childProcess, [args[0], ["--version"], () => {}]);
    child.once("close", () => done(Object.assign(Error("stopped"), { killed: true, signal: "SIGTERM" }), ""));
    return child;
  }) as typeof real);
  syncBuiltinESMExports();
  try {
    assert.equal(await beginRequestSnapshot(session, cwd), undefined);
  } finally {
    late.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(
    snapshotFailedInRepository(session),
    "Git needed more than 10 seconds for 2 files and 1 MiB that it neither tracks nor ignores; " +
      "name what does not belong to the project in .gitignore",
  );
});
