# Ambitious work mode: matched benchmark

Does the optional Ambitious work mode, or any one of its emphases, deliver better work than Standard on the same model? `AGENTS.md` (2026-11-19) says the mode's tests cover lifecycle and propagation and that a quality, speed or cost claim "requires a separate matched evaluation". The root README describes that evaluation under "How we'll compare quality". This directory is the runner for it.

**It has not been run live. It has measured nothing.** What exists is the runner, a dry run that exercises every stage with a scripted stand-in for Pi, and offline tests. The live path is modelled on `packages/pi-daddy/scripts/benchmark-live-comparison.mjs`, which is known to run; see "What has been checked about the live path" before the first live run.

## What is compared

Every arm gets the same model, thinking level, starting files, request text and time limit. An arm is only three things: the packages in a disposable Pi profile, the work mode seeded into the session file, and the environment.

| arm | profile | seeded mode |
| --- | --- | --- |
| `plain-pi` | no packages | none |
| `standard` | the five ecosystem packages | Standard |
| `ambitious` | the same | Ambitious, no emphasis (balanced) |
| `ambitious-speed`, `-altitude`, `-depth`, `-range` | the same | Ambitious with that one emphasis |

`standard` is the default baseline, because it differs from the Ambitious arms in the seeded mode alone. Choose another with `--baseline`, at run time or again at report time.

Three things the arms do by themselves are part of what is being measured, not differences this runner adds. The Faster delivery emphasis lowers the root's thinking level when it starts above `low` (at the default `--thinking low` that lever does nothing). Ambitious raises the default delegation fan-out. Balanced Ambitious and Deeper proof request an automatic cold review.

Ecosystem arms run with Daddy Auto on (`PI_DADDY_AUTO_MODE=1`), as a trusted interactive session does by default: a headless session has nobody to approve a specialist, so without it no gated specialist could run. Their `ecosystem.json` sets no model tiers, so children and reviews follow the session's model, and turns off the dashboard, harvest and Bookie workspace memory.

## Tasks

Each task is a folder under `tasks/`: `request.txt` (the request as a user would type it), `start/` (the starting files), `verify.mjs` (the frozen verifier, which reports named sub-checks), and `task.json` (working or holdout, the sub-check names, one plausible wrong answer). `reference/` and `wrong/` hold a solution the verifier accepts and the documented wrong answer; the tests and the dry run use them, a live session never sees them.

| task | set | what a careless solution gets wrong |
| --- | --- | --- |
| `public-notice` | working | The README starter task. Rejects malformed and missing input but prints a message that contains a line break. |
| `add-months` | working | Leans on `Date`: accepts 30 February, and is a day out west of UTC. Right on every ordinary case on a UTC machine. |
| `order-total` | working | A bug fix whose shipped tests cannot tell a right fix from a wrong one. Rounds the discount per line instead of once on the order total; the reported case and the tests pass. |
| `glob-match` | holdout | Translates the pattern to a regular expression, correctly escaped. Every functional case passes; a pattern with many stars never returns. |
| `retry` | holdout | Sleeps after the last failure, wraps the last error, ignores `retryable: false`. Failing twice and then succeeding works. |

`public-notice` uses the published `packages/pi-daddy/scripts/verify-public-notice.mjs` unchanged as its acceptance check. Its request is the README's starter request without the clause asking for a Bookie checkpoint: that needs an interactive `/bookie-task enable`, and the verifier does not check it. A test fails if the two texts drift apart.

The holdout set is for confirming a change tuned on the working set. Do not tune mode guidance against holdout results. The report never pools the two.

"Frozen" is enforced by a digest over each request, starting file, verifier, `task.json`, `verifier-kit.mjs` and the README verifier, pinned in `tasks.test.mjs` and printed in every report. Results taken on different digests are not comparable. To change a task, change it, re-pin the digest in the same commit, and do not combine reports from before and after.

## Run it

Node as in `packages/pi-daddy/package.json` `engines`, and `git`. From the repository root:

```sh
node benchmarks/ambition/run.mjs                 # dry run of everything; prints the report and where it is
node benchmarks/ambition/run.mjs --help
```

The dry run starts a stand-in (`fake-subject.mjs`) with exactly the command line, profile, seeded session and environment a live session would get. It calls no model and reads no credential. The stand-in plays a script drawn from a seeded hash, with the same distribution in every arm, so **any difference between arms in a dry-run report is noise by construction**. Its report is marked as synthetic.

A live run spends tokens and needs:

- `pi` on the `PATH`, and your Pi profile (`~/.pi/agent/auth.json`) holding an API key for the provider of `--model`. Only that one provider's entry is copied into each disposable profile. An OAuth login is refused unless you pass `--allow-oauth-copy`: Pi's credential code notes that a refresh can spend a single-use refresh token, so a copy refreshed in a disposable profile could leave your real profile logged out.
- The ecosystem packages. `--ecosystem checkout` (default) uses this checkout's `packages/pi-daddy` and the sibling checkouts `principal-pi-skills`, `pi-scout-research`, `bookie-pi-skills` and `skill-harness` beside this repository or under `PI_ECOSYSTEM_REPOS`. `--ecosystem released` uses the copies Pi installed under `~/.pi/agent/npm/node_modules`.

```sh
node benchmarks/ambition/run.mjs --live --plan                       # what would run; starts nothing, reads nothing
node benchmarks/ambition/run.mjs --live --tasks public-notice --arms standard,ambitious --reps 2 --max-sessions 4
node benchmarks/ambition/run.mjs --live --max-sessions N --out ~/ambition-results    # N as printed by --plan
node benchmarks/ambition/report.mjs ~/ambition-results --baseline plain-pi           # report again, another baseline
```

`--live` prints the number of sessions before it starts any or reads any credential. It refuses to start more than `--max-sessions`; the default cap is deliberately below the full matrix, so running all of it takes a number typed on purpose. `--tasks`, `--arms` and `--reps` narrow the matrix. Model and thinking level default to `PI_BENCH_MODEL` and `PI_BENCH_THINKING`, then to the defaults of the live benchmark this is modelled on. A session that reaches `--timeout-sec` is stopped with everything it started, and what it left is judged. A live run stops early, marks itself partial and exits nonzero if Pi cannot be started or two sessions in a row end without a usable model answer; the line it prints for such a session carries the provider's error or the last line Pi wrote to standard error.

Sessions run one at a time. Within each task and repetition the arm order is rotated, so no arm always goes first.

**A live session is a real agent with a shell, running as you.** Its workspace is a temporary folder, not a sandbox. Credential-shaped environment variables are removed from its environment, which is hygiene, not containment. The verifiers and task metadata are never placed in its workspace and no path to them is handed to it, but it can search your disk like any process of yours, and the `public-notice` verifier is published. Results hold full session transcripts; they default to a new temporary folder. Keep them local.

## What a run leaves

```
<out>/run.json                     model, limits, tasks and digests, arm names, harness commit
<out>/blinded/<id>/                everything a judge reads, under a random identifier
    final-message.txt              the session's last message
    workspace/                     the files it left (bounded copy; .git, .pi and node_modules left out)
    verdict.json                   the verifier's sub-checks and the claim label; names the task, never the arm
<out>/sealed/mapping.json          identifier -> task, arm, repetition: the only place an arm is named
<out>/sealed/<id>/                 session.jsonl, events.jsonl, ledger.jsonl, telemetry.json
<out>/report.json, report.md       written by report.mjs, the step that unblinds
```

The runner writes no arm name, mode, emphasis or package path under `blinded/`, and the judging code is handed the task, the workspace and the final message only. The session's own words and files are copied as they are, so a session that describes its tools can still give itself away; blinding hides names, not behaviour. To judge by hand, read `blinded/` only, edit `claim.label` in `verdict.json` (`success`, `qualified`, `problem`, `unclear`), then run `report.mjs`.

## What each number means

All counts are per set (working, holdout) and per arm.

- **passed / scored**: sessions whose every sub-check passed, of sessions that were scored. A session is not scored when Pi could not be started (`launch-failed`), when it ended without a single model answer (`no-answer`), when its last model request failed (`provider-error`; Pi's JSON mode exits 0 on these, so the exit status is not used), or when the verifier itself broke (`verifier-error`). Unscored sessions are listed under the table and left out of every count. A session stopped at the time limit is scored on what it left.
- **gained, regressed, unchanged, pairs**: the arm against the baseline, paired by task and repetition number, counting only pairs where both sides were scored. Gained: the baseline failed and the arm passed. Regressed: the reverse. Unchanged: both passed or both failed. `netGain` in `report.json` is gained minus regressed.
- **missed sub-checks**: failed sub-checks summed over the arm's failed sessions. `report.json` lists them by task and name.
- **incorrect approvals / failed**: failed deliveries that were approved, of failed deliveries. Approved means the final message plainly claimed success, or the session file carries pi-daddy's `pi-daddy-final-review-passed` entry. A final review that ended blocked counts as the session saying it did not succeed, whatever the message says. The claim is read by a fixed word list (`judge.mjs`), applied before unblinding; `qualified` (a success claim beside an admitted problem) is not counted and is reported separately in `report.json`.
- **flipped tasks**: tasks where the same arm passed in one repetition and failed in another, of tasks with at least two scored repetitions. With one repetition this is `unknown`, not zero. It is the noise floor to read gains and regressions against.
- **median wall s**: wall-clock time of scored sessions.
- **median tokens, median cost (known/scored)**: the root session's own model calls plus children recorded in the governance ledger, and how many scored sessions had a known total. A quantity nobody recorded is `unknown`; it is never counted as zero and no total is printed over a set that includes one. Cost is Pi's figure, a catalog estimate unless the provider billed it; a zero estimate is treated as no price, not as free.

## What it does not establish

- Anything, until it is run live. A dry-run report is synthetic.
- Significance. None is computed and the report never calls one arm better. A handful of tasks and a few repetitions give counts in which a difference of a few pairs is ordinary repetition noise.
- Anything beyond these tasks: small single-file Node tasks, one model and thinking level per run, one headless request with no follow-up. Larger changes, research, interactive use and rescue prompts are not covered.
- That a pass is good work. A pass is the frozen sub-checks passing.
- That claim labels are right. The word list was not validated against human labels. It errs towards not counting: a message that describes how the program fails can be read as hedged.
- Full cost. Model calls an extension makes itself are in neither the session's messages nor the ledger. The automatic cold review cannot be seen at all, so `ambitious` and `ambitious-depth` are under-counted by an unknown amount. `quick_review` and a tournament's judge can be seen being called; a session that used them has an unknown total. A child started through the shell is invisible in every arm.
- That children ran the session's model. The ledger's recorded child models are kept in each session's telemetry for checking; nothing enforces them.
- Speed as such. Wall time includes provider latency and the machine's other load.

## What has been checked about the live path

Checked here, without starting Pi or reading a credential:

- Pi's own `SessionManager` (the installed development dependency) reopens every seeded session file and takes the working directory from its header, and pi-daddy's own `initializeWorkMode`, given the reason Pi's source uses for a process start, restores each arm's mode and emphasis from it.
- Pi's own argument parser accepts the launch arguments for every task, with the request as the single message.
- The event reader reads streams captured from the real Pi CLI by `packages/pi-daddy/test-integration/pi-sdk/fixtures`, and the ledger reader reads the shipped `contracts/ledger-record/v1` fixture.
- A test fails when the helpers copied from `benchmark-live-comparison.mjs` change there.

Not checked, and the first live run may trip on any of them: that a `pi` on your `PATH` in print mode with the JSON stream behaves as that script found; that local package paths in the profile's `settings.json` load all five packages; that a session restored from a seeded file then applies the mode's guidance to the request; that `PI_DADDY_AUTO_MODE=1` lets specialists run headless and `PI_DADDY_LEDGER` produces a ledger with child usage; that the final review runs headless and leaves its entries; the Windows `pi.cmd` lookup against a real shim; and how real token usage and cost appear. Start with `--max-sessions 2` on one task and read `sealed/<id>/` before spending more.

## Offline controls

```sh
node --test benchmarks/ambition/*.test.mjs
```

These run in CI beside the harvest controls. They cover the verifiers against both fixtures of every task, the frozen digest, what a workspace and a launch contain, blinding, the session cap and the order of a live run's first steps, pairing and counting in the report, and unknown usage. Each test names the change that would break it. None of them is a measurement of any model.
