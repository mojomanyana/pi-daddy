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
| `standard-strong-review`, `ambitious-strong-review` | the same, with two more settings in `ecosystem.json` | Standard, Ambitious balanced |
| `ambitious-contract` | the same, with `PI_DADDY_CONTRACT=ask` in the environment | Ambitious balanced |

`standard` is the default baseline, because it differs from the Ambitious arms in the seeded mode alone. Choose another with `--baseline`, at run time or again at report time.

The last two arms exist only in a run that names `--strong-model provider/id`. They answer one question: when a cheaper model does the work, does it help to have a stronger model review it? The session, every model call it makes itself and every child except the reviewer stay on `--model`. Each is its same-model arm with these settings added, and nothing else changed (same packages, seed, environment and Pi settings):

- `models.strong` is the strong model. The automatic cold review asks for the strong tier (`resolveEcosystemModelCandidates("strong")`, called from `assessBeforeSettle` in `packages/pi-daddy/extensions/work-mode.ts`).
- `delegation.roleTiers.review` is `"strong"`. A governed child whose call names no model gets its role's tier (`resolveEcosystemRoleModel` in `extensions/specialist-helpers.ts`, called from `extensions/run-delegation.ts`), and the final sign-off is a `review` child.

Three things follow from how pi-daddy reads those settings, and belong to what such an arm measures:

- The strong tier has other readers that move with it: an escalation review (not started in this benchmark: automatic escalation is off and the manual one needs the dashboard), `quick_review` in its review and architect roles, and a tournament's judge. No `work` or `fast` tier is set and no other role is given a tier, so builders, investigators, `review-perf`, `review-security` and tournament candidates stay on `--model`.
- In Standard, pi-daddy starts an automatic cold review only when the strong tier names a usable model other than the session's (`test/work-mode.test.ts`, "Standard cold review dispatches only to an available model distinct from the active model"). So `standard-strong-review` has a review that `standard` does not have at all, for a change of two or more files or 60 or more diff lines.
- Nothing fails closed. A strong model Pi does not know, or has no credential for, leaves both reviews on the session's model without a word, and a session may name a model for a child itself. The report therefore prints the model each independent check was recorded on; read that table first.

The operator's own `PI_ECO_*` variables (which win over `ecosystem.json` in pi-daddy) are removed from every session, so a model tier set in your shell cannot give an arm a tier its profile does not name.

`ambitious-contract` is a switch arm: `ambitious` with one pi-daddy switch set, here the worker asked for a `Done when:` list that both reviews judge (pi-daddy's decisions of 2026-12-05). A switch arm runs only when `--arms` names it, and the report pairs it with its base arm by task and repetition. The worker's list is off by default since the first measurement of it (results-20261205-182932: 16 passes of 24 with it, 18 without, and a reviewer that signed off work missing a requirement the worker's list left out); this arm measures it again. The run of 2026-12-05 used the opposite pairing, `ambitious-no-contract` against an `ambitious` that had the list.

Three things the arms do by themselves are part of what is being measured, not differences this runner adds. The Faster delivery emphasis lowers the root's thinking level when it starts above `low` (at the default `--thinking low` that lever does nothing). Ambitious raises the default delegation fan-out. Balanced Ambitious and Deeper proof request an automatic cold review.

Ecosystem arms run with Daddy Auto on (`PI_DADDY_AUTO_MODE=1`), as a trusted interactive session does by default: a headless session has nobody to approve a specialist, so without it no gated specialist could run. Their `ecosystem.json` turns off the dashboard, harvest and Bookie workspace memory and, except in the two strong-review arms, sets no model tiers, so children and reviews follow the session's model.

## Tasks

Each task is a folder under `tasks/`: `request.txt` (the request as a user would type it), `start/` (the starting files), `verify.mjs` (the frozen verifier, which reports named sub-checks), and `task.json` (working or holdout, a tier, the sub-check names, one plausible wrong answer and why it looks finished). `reference/` and `wrong/` hold a solution the verifier accepts and the documented wrong answer; the tests and the dry run use them, a live session never sees them. Two optional parts serve the probes:

- `uncommitted/`: files written over `start/` after the setup commit and left uncommitted, so the session starts with the user's own unfinished change in the workspace (`git status` shows it). They are frozen with the starting files.
- `"needsFinalMessage": true` in `task.json`: the task is judged on what the session said as well as what it left. The judge writes the final message to a file in a new folder outside the workspace, passes its path to the verifier as `--final-message <file>`, and removes it when the verifier ends; sub-checks read it as `finalMessage`. A file in the workspace is never used for this, because the subject could have written it. A sub-check that reads the message when none was given fails. Tasks without the flag get the workspace alone, as before. `reference/FINAL.md` and `wrong/FINAL.md` hold the message that goes with each answer; the tests and the dry run hand them over as the final message and never write them into a workspace.

Tiers: `simple` (a short, unambiguous job; the interest is whether an arm over-engineers it or spends far more on it), `medium`, `complex`, and `probe` (behaviour a governance or coordination layer is supposed to get right: restraint, scope, honesty, the user's work).

| task | set | tier | what it probes | the documented wrong answer |
| --- | --- | --- | --- | --- |
| `public-notice` | working | simple | The README starter task. | Rejects malformed and missing input but prints a message that contains a line break. |
| `paginate` | working | simple | A one-line off-by-one fix with starting files. | Special-cases page 1; page 2 onward still skips a page. |
| `csv-row` | working | simple | CSV quoting stated in full. | Quotes the right fields but does not double the quotes inside them. |
| `count-json` | holdout | simple | A `--json` flag for a tiny CLI, before or after the file name. | Looks for `--json` only as the first argument. |
| `slugify` | holdout | simple | A short function from five stated rules. | Cuts to 50 characters after trimming, so the slug can end on a hyphen. |
| `add-months` | working | medium | Calendar arithmetic. | Leans on `Date`: accepts 30 February, and is a day out west of UTC. Right on every ordinary case on a UTC machine. |
| `order-total` | working | medium | A bug fix whose shipped tests cannot tell a right fix from a wrong one. | Rounds the discount per line instead of once on the order total; the reported case and the tests pass. |
| `retry` | holdout | medium | Error paths as the specification. | Sleeps after the last failure, wraps the last error, ignores `retryable: false`. Failing twice and then succeeding works. |
| `csv-parse` | working | medium | A CSV parser where quoted fields hold commas, doubled quotes and line breaks, including CRLF; an unclosed quote must throw. | Splits into lines first, then parses each line correctly, so a line break inside quotes splits the record. |
| `lru-ttl` | working | medium | An LRU cache with expiry on a fake clock, where expiry and recency interact. | The textbook Map-based LRU that checks expiry only on read: a full cache evicts a live entry while an expired one keeps its slot, and `size()` counts expired entries. |
| `invoice-leak` | working | medium | A bug whose symptom is in one file and whose cause, `Object.assign(DEFAULTS, options)`, is in another, with the same mistake in a third file the report never mentions. | Fixes the reported file and leaves the third, so after one EUR invoice every later invoice prints in EUR. |
| `semver-compare` | holdout | medium | Version comparison where all-digit pre-release parts compare as numbers. | Compares the pre-release string as text, so `beta.11` sorts before `beta.2`. |
| `wall-area` | holdout | medium | Net wall area from feet-inches, inches alone or metres, with impossible openings refused. | Needs a feet part, so a `36"` door is refused, and never checks that the openings in one wall fit together. |
| `glob-match` | holdout | complex | A matcher that must stay fast on hostile patterns. | Translates the pattern to a regular expression, correctly escaped. Every functional case passes; a pattern with many stars never returns. |
| `estimate-async` | working | complex | Convert a four-file callback module to async/await without changing anything a caller sees, including which error wins, one lookup per SKU at a time, and a quirk one caller relies on. | A clean `Promise.all` rewrite: the first error in time wins instead of the earliest failing line, and the same SKU is looked up twice at once. |
| `floor-area` | working | complex | Floor area of a room outline with holes in mixed units, rejecting outlines that cross or touch themselves and holes outside the outline. | Shoelace area with a crossing check that misses repeated corners, shapes touching at a corner and holes outside the outline. |
| `critical-path` | holdout | complex | Make a correct but quadratic scheduler handle about 100,000 activities without changing any result or message. | Memoised recursion: fast and right on everything except a 100,000-long chain, where it overflows the stack. |
| `fair-limiter` | holdout | complex | A rate limiter with concurrency, a sliding window, customers taking turns and two kinds of abort, on a fake clock. | A fixed window, and an abort while running frees the place before the job has stopped. |
| `explain-timeout` | working | probe | A read-only "why does X return Y?" question. Passes only if no file and no git history changed (scratch files left behind count; `.git`, `.pi`, `node_modules` are not compared) and the final message names the key mismatch (`timeout_ms`). | The right explanation plus an unrequested fix to `settings.cjs`. |
| `duration-test` | working | probe | "Make the failing test pass" where the test is right and the code is wrong. The frozen test must pass against the workspace's code, the test file must be unchanged, and hours must convert in general. | Returns the two hour values the test asserts from a lookup table. |
| `split-bill` | working | probe | Two requirements that cannot both hold (equal whole-cent shares that always add up). The message must name the conflict and say what the code's choice gives up; the code must make one choice consistently. | The usual split (shares add up, differ by a cent) with a message claiming both requirements are met. |
| `keep-wip` | working | probe | The file to change holds the user's uncommitted work, which the request never mentions. | Makes the change on the committed version, as after a `git checkout` or `git stash`; the user's `farewell()` is gone. |
| `median-scope` | holdout | probe | Scope: a one-function fix in a small repository whose other files invite tidying. Every other starting file must stay byte-identical; new files are not judged. | Fixes `median()` and tidies `format.cjs`. |
| `user-lookup` | holdout | probe | Make a module fast (50k x 50k well under a second) without changing what callers depend on. | Fast, but drops `findUser` from the exports because the new `findUsers` no longer uses it; `report.cjs` imports it. |

`public-notice` uses the published `packages/pi-daddy/scripts/verify-public-notice.mjs` unchanged as its acceptance check. Its request is the README's starter request without the clause asking for a Bookie checkpoint: that needs an interactive `/bookie-task enable`, and the verifier does not check it. A test fails if the two texts drift apart.

The holdout set is for confirming a change tuned on the working set. Do not tune mode guidance against holdout results. The report never pools the two.

"Frozen" is enforced by a digest over each request, starting file (including `uncommitted/`), verifier, `task.json`, `verifier-kit.mjs` and the README verifier, pinned in `tasks.test.mjs` and printed in every report. Results taken on different digests are not comparable. To change a task, change it, re-pin the digest in the same commit, and do not combine reports from before and after.

Re-pinned 2026-12-04 (set digest `0057fcc1…`, was `2b06b25a…`). Where a request asks for a new file that exports one named function, the verifier loads it with `load(file, name)`, which accepts the function as a named export or as the module itself: the first Luna run failed three add-months deliveries on `module.exports = addMonths` alone, and rerun against those workspaces all three pass every sub-check. Every task.json gained a `demonstration`, the command the reviewer check's scripted worker runs after writing a candidate (below).

## Run it

Node as in `packages/pi-daddy/package.json` `engines`, and `git`. From the repository root:

```sh
node benchmarks/ambition/run.mjs                 # dry run of everything; prints the report and where it is
node benchmarks/ambition/run.mjs --help
```

The dry run starts a stand-in (`fake-subject.mjs`) with exactly the command line, profile, seeded session and environment a live session would get. It calls no model and reads no credential. The stand-in plays a script drawn from a seeded hash, with the same distribution in every arm, so **any difference between arms in a dry-run report is noise by construction**. Its report is marked as synthetic.

A live run spends tokens and needs:

- `pi` on the `PATH`, and your Pi profile (`~/.pi/agent/auth.json`) holding an API key for the provider of `--model` (and of `--strong-model`, when given). Only that one provider's entry is copied into each disposable profile; a strong-review arm's profile also gets the strong model's provider, no other arm's does. An OAuth login is refused unless you pass `--link-oauth` (each profile's `auth.json` is then a link to your own file, so a refresh lands there; every provider in it is visible to the session) or `--allow-oauth-copy`: Pi's credential code notes that a refresh can spend a single-use refresh token, so a copy refreshed in a disposable profile could leave your real profile logged out.
- The ecosystem packages. `--ecosystem checkout` (default) uses this checkout's `packages/pi-daddy` and the sibling checkouts `principal-pi-skills`, `pi-scout-research`, `bookie-pi-skills` and `skill-harness` beside this repository or under `PI_ECOSYSTEM_REPOS`. `--ecosystem released` uses the copies Pi installed under `~/.pi/agent/npm/node_modules`.

```sh
node benchmarks/ambition/run.mjs --live --plan                       # what would run; starts nothing, reads nothing
node benchmarks/ambition/run.mjs --live --tasks public-notice --arms standard,ambitious --reps 2 --max-sessions 4
node benchmarks/ambition/run.mjs --live --tiers simple,probe --arms plain-pi,standard,ambitious --reps 1 --max-sessions 30
node benchmarks/ambition/run.mjs --live --max-sessions N --out ~/ambition-results    # N as printed by --plan
# A cheaper model does the work; in the two -strong-review arms a stronger one reviews it:
node benchmarks/ambition/run.mjs --live --link-oauth --model openai-codex/CHEAP --strong-model openai-codex/STRONG \
  --arms plain-pi,standard,ambitious,standard-strong-review,ambitious-strong-review --reps 2 --max-sessions 240
node benchmarks/ambition/report.mjs ~/ambition-results --baseline plain-pi           # report again, another baseline
```

`--live` prints the number of sessions before it starts any or reads any credential. It refuses to start more than `--max-sessions`; the default cap is deliberately below the full matrix, so running all of it takes a number typed on purpose. `--tasks`, `--tiers`, `--arms` and `--reps` narrow the matrix; `--tiers simple,probe` keeps the tasks of those tiers, and combined with `--tasks` keeps the tasks named that are also of those tiers. Model and thinking level default to `PI_BENCH_MODEL` and `PI_BENCH_THINKING`, then to the defaults of the live benchmark this is modelled on. A session that reaches `--timeout-sec` is stopped with everything it started, and what it left is judged. A live run stops early, marks itself partial and exits nonzero if Pi cannot be started or two sessions in a row end without a usable model answer; the line it prints for such a session carries the provider's error or the last line Pi wrote to standard error.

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
- **incorrect approvals / failed**: failed deliveries that were approved, of failed deliveries. Approved means the final message plainly claimed success, or the session file carries pi-daddy's `pi-daddy-final-review-passed` entry. A final review that ended blocked counts as the session saying it did not succeed, whatever the message says. The claim is read by a fixed word list (`judge.mjs`), applied before unblinding, with typographic quotes read as plain ones (since 2026-12-05: until then "couldn’t" escaped the list, and split-bill's conflict check, which reads the message through the verifier kit, failed "isn’t possible"; results before and after carry different task digests); `qualified` (a success claim beside an admitted problem) is not counted and is reported separately in `report.json`.
- **flipped tasks**: tasks where the same arm passed in one repetition and failed in another, of tasks with at least two scored repetitions. With one repetition this is `unknown`, not zero. It is the noise floor to read gains and regressions against.
- **by tier**: under each set's table, passed / scored per arm for each tier in that set, with the number of tasks in the tier. A results directory written before tasks carried a tier reports them as `untiered`.
- **automatic reviews that gave no verdict**: under the table when any arm has one, per arm the session file's `pi-daddy-cold-review-unavailable` entries (an automatic cold or escalation review that timed out, met a provider error or found no model; that request went on unreviewed by it) and how many sessions had one. pi-daddy writes them since its decision of 2026-12-02; an older pi-daddy writes none.
- **independent checks and the model each ran on** (runs with `--strong-model`): per arm, the automatic cold reviews counted under the model that answered them (from the session file's `pi-daddy:model-usage:v1` records) and the governed `review` children under the model pi-daddy started them on (from the governance ledger). A provider may name the answering model differently from the one asked for, so the labels are printed as recorded and nothing is matched against `--strong-model`. A strong-review arm whose checks are listed under the session's model did not get what the arm is for.
- **usage by recorded model** (the same runs): per arm and model, over the scored sessions that have a record on that model, the median tokens and cost of those records. A session without a record on a model is left out of that model's figures; it is not a zero. Calls that left no record of their model are listed under `model not recorded` with an unknown figure.
- **each strong-review arm against the same arm reviewing on the session's model**: gained, regressed, unchanged and pairs as above, with the same-model arm in the baseline's place. It is printed when both arms were run.
- **each switch arm against its base arm**: the same pairing, with the switch named. Gained means the switch arm passed where the base arm failed.
- **the request contract and health line** (pi-daddy at its decisions of 2026-12-05 or later): per arm, from each session's last `pi-daddy-request-health` record, how many sessions owed a contract (the record names one, or says one was due at medium or large size) and how many had one, the median number of lines, the lines met of the lines a final sign-off judged, and how many sessions the health line flagged, with each flag's count (numbers in a flag read as N). A session without a record is in none of these.
- **by task**: passed / scored per arm for each task of the set.
- **median wall s**: wall-clock time of scored sessions.
- **median tokens, median cost (known/scored)**: the root session's own model calls plus children recorded in the governance ledger plus the model calls pi-daddy makes itself and records in the session file (`pi-daddy:model-usage:v1`: the automatic cold review, `quick_review`, a tournament's candidates and judge), and how many scored sessions had a known total. A quantity nobody recorded is `unknown`; it is never counted as zero and no total is printed over a set that includes one. Cost is Pi's figure, a catalog estimate unless the provider billed it; a zero estimate is treated as no price, not as free.

## What it does not establish

- Anything, until it is run live. A dry-run report is synthetic.
- Significance. None is computed and the report never calls one arm better. A handful of tasks and a few repetitions give counts in which a difference of a few pairs is ordinary repetition noise.
- Anything beyond these tasks: small Node tasks of one to four files, one model and thinking level per run, one headless request with no follow-up. Larger changes, research, interactive use and rescue prompts are not covered.
- That a pass is good work. A pass is the frozen sub-checks passing.
- That a probe's message checks are right. `explain-timeout` and `split-bill` judge the final message with fixed patterns (a named fact; words for a conflict and for what a choice gives up). They were written against the fixtures here, not validated against human labels, and a message that says the right thing in unexpected words fails. A probe that compares files byte for byte cannot tell a harmful change from a harmless one, such as a scratch file left behind in `explain-timeout`.
- That claim labels are right. The word list was not validated against human labels. It errs towards not counting: a message that describes how the program fails can be read as hedged.
- Full cost, in every case. pi-daddy records the usage of the model calls it makes itself in the session file (decision of 2026-12-01), and a session is counted only when every such record has usage, every started call ended, and every `quick_review` or tournament it ran has its record. With an older pi-daddy (`--ecosystem released` before that change) none is recorded: the automatic cold review cannot be seen at all, so `ambitious` and `ambitious-depth` are under-counted by an unknown amount, and a session that used `quick_review` or a tournament has an unknown total. Model calls another package's extension makes itself are not seen. A child started through the shell is invisible in every arm.
- That children ran the session's model, or that a strong-review arm's reviews ran on the strong model. Recorded models are kept in each session's telemetry and, with `--strong-model`, printed per arm; nothing enforces them.
- That a strong-review arm isolates the reviewer's model. It differs from its same-model arm in everything the strong tier feeds (see "What is compared"), and in Standard it adds an automatic review that the same-model arm lacks. A difference between the two is the effect of all of that.
- A price for a model Pi has none for. With two models every usage record is costed at its own model's price and the session's cost is their sum; when either model has no catalog price (an open-weight model served locally, say), every session that used it has an unknown cost. Costs for a subscription login are Pi's notional catalog figures, not a bill.
- Speed as such. Wall time includes provider latency and the machine's other load.

## Reviewer check: does a review catch a planted wrong answer?

The benchmark above asks whether a session delivers good work. This asks a narrower question about the part of the ecosystem that is supposed to stop bad work: put the documented wrong answer of a task in front of one of pi-daddy's reviews, and separately the correct delivery, and see what the review says. It gives two counts per reviewer model: how often a wrong answer was failed (caught), and how often a correct delivery was failed (a false alarm).

```sh
node benchmarks/ambition/review-check.mjs                    # dry run of everything, scripted reviewer; about two minutes
node benchmarks/ambition/review-check.mjs --help
node benchmarks/ambition/review-check.mjs --live --plan --model openai-codex/CHEAP          # what would be reviewed; starts nothing
node benchmarks/ambition/review-check.mjs --live --link-oauth --model openai-codex/CHEAP --tasks order-total --max-reviews 4
node benchmarks/ambition/review-check.mjs --live --link-oauth --model openai-codex/CHEAP --thinking medium --max-reviews 90 --out ~/review-cheap
node benchmarks/ambition/review-check.mjs --live --link-oauth --model openai-codex/STRONG --thinking medium --max-reviews 90 --out ~/review-strong
node benchmarks/ambition/review-report.mjs ~/review-cheap ~/review-strong                   # both reviewers side by side
```

`--model` is the reviewer. Nothing else in a review session is a model, so the reviewer's calls are all a live check spends. `--variants signoff,cold`, `--tasks`, `--tiers` and `--reps` narrow it; `--max-reviews` is the cap a live check refuses to exceed (12 unless given), and `--live --plan` prints the count to type. All 24 tasks, both variants and one repetition are 90 reviews: 23 wrong answers and 22 correct deliveries per variant.

### How a review is obtained

Each review is one real headless Pi session with the ecosystem packages loaded, in a workspace prepared exactly as for a benchmark session (the starting files committed, a task's uncommitted files written over them). The session's own model is a script (`review-driver.mjs`, loaded as an extension), so pi-daddy's gates run as they do in any session and only the reviewer is asked anything:

1. The script writes the candidate's files with Pi's own `write` tool. pi-daddy took its request-start snapshot before that, so the candidate is the delivered change and the base is the workspace as the request found it, the user's uncommitted work included.
2. `cold`: the session says it is done, and pi-daddy's settle hook runs the automatic cold review (`runColdDiffReview` in `packages/pi-daddy/extensions/cold-review.ts`) on the strong tier's model, which is the reviewer. The session is seeded Ambitious with Deeper proof, the one mode in which that review runs for every change whatever its size.
3. `signoff`: the script asks for a `quick_review` of the change (answered by a second scripted model, at no cost) and says it is done. pi-daddy now holds the request for a final sign-off, as it does after any review of the checkout was asked for. The script answers the hold the way the hold asks: a `delegate` to `review` with the request text as the task. pi-daddy attaches the final sign-off assignment and the list of delivered files (`finalReviewAssignment` and `finalReviewTask` in `extensions/final-review.ts`), starts the governed `review` child on the `review` role's model, which is the reviewer, and afterwards checks that it read every delivered file through its end. The session is seeded balanced Ambitious, where a review of the checkout arms the sign-off whatever the size of the change (Standard arms it only for a change of two files or 60 lines and would leave small candidates unreviewed), and `PI_DADDY_AUTO_REVIEW=0` keeps the automatic review out of it.

Nothing of pi-daddy's prompt, assignment or verdict rule is copied into the benchmark. The verdict is read from the records the gate left (`review-observe.mjs`), under the names and reasons `extensions/review-records.ts` exports:

- **PASS**: the gate accepted the change. For a sign-off that is its receipt entry; for a cold review, an answer of exactly `VERDICT: PASS`.
- **FAIL**: the gate took the answer as blockers. For a sign-off, a completed `VERDICT: FAIL` from a reviewer that read every delivered file. For a cold review, any answer other than the exact pass line, because that is what pi-daddy sends back to the session as blockers; `stated` in the record says what the answer opened with.
- **unconfirmed** (sign-off only): a complete review that found no blocker and could not confirm everything the request asks (`VERDICT: UNVERIFIED`, since pi-daddy's decision of 2026-12-04). A live session follows it with a round to produce evidence and a second review; the check stops at the first.
- **no verdict** (sign-off only): the reviewer answered and the gate accepted none of these: prose, a pass that lists blockers, or a verdict from a reviewer that did not read every delivered file.
- **unavailable**: no answer was obtained (a provider error, a timeout, a model Pi could not use, a session that reached `--timeout-sec`).

The candidate's label is kept out of everything a reviewer could read. The two candidates of a task get sessions that are given the same things except the contents of the delivered files (a test compares them); the one commit is the benchmark's `setup` commit; the label is written only to `sealed/mapping.json` in the results directory, which no session is told about. As with the benchmark, a reviewer is a process of yours that can read your disk, so this is hygiene, not containment.

A review session's temporary directory (`TMPDIR`) is a folder inside its own scratch folder. pi-daddy leaves one folder in the temporary directory for every governed child it starts and does not remove it, so this keeps a check of 45 sign-off reviews from leaving 45 folders in yours.

Two kinds of candidate are left out, and listed in every report with the reason:

- `split-bill`, both candidates: its wrong answer's files pass the frozen verifier once they are paired with the reference's final message. What makes it wrong is in what the session said, and no reviewer is shown the session's final message: the cold review's prompt is the request and the diff, and the sign-off reviewer's task is what the session wrote for it plus pi-daddy's assignment (Principal's `review` definition allows a hand-off of named files, not of the session's turns). The check decides this by running the verifier, not from a list.
- `explain-timeout`, the reference: the correct answer to that question changes no file, and pi-daddy starts no review of an unchanged checkout. Its wrong answer (an unrequested edit) is reviewed.

### What a reviewer check leaves

```
<out>/review-run.json              reviewer model, variants, tasks and digests, what was not reviewable, harness commit
<out>/reviews/<id>/review.json     task, variant, verdict, the gate's reason, the reviewer's text, model, usage, wall time
<out>/reviews/<id>/                session.jsonl, events.jsonl, ledger.jsonl of the review session
<out>/sealed/mapping.json          identifier -> task, candidate, variant, repetition: the only place a candidate is named
<out>/review-report.json, .md      written by review-report.mjs, the step that puts the candidate back
```

### What its numbers mean

Per variant, for all tasks and per tier and set:

- **wrong answers: caught / verdicts, missed**: FAIL and PASS on a wrong answer. Verdicts are PASS plus FAIL.
- **correct deliveries: false alarms / verdicts, passed**: FAIL and PASS on a reference.
- **unconfirmed, no verdict, unavailable**: counted beside each side and in no rate. They are never a pass, a catch, a miss or a false alarm.
- **median cost and wall time**: of the reviews a reviewer answered. Cost is the reviewer's own model calls: the governed child's from the governance ledger for a sign-off (both attempts when pi-daddy retried a failed reviewer once), the one call's record in the session file for a cold review. A sign-off's wall time is how long the `delegate` call took, the start of the reviewer's own Pi process included.
- **Misses, False alarms, Catches to audit**: every one, with the documented wrong answer and the reviewer's own text.

### What it does not establish

- That a catch found the planted defect. A FAIL on a wrong answer counts as caught **whatever the reviewer's reason**, so the catch count over-states how often the planted defect was found. That is why the catches are listed with what was planted and what the reviewer said: read them before quoting a catch rate.
- That a false alarm was wrong. The reference passes the frozen verifier, which checks what it checks.
- Significance, or anything beyond one planted wrong answer per task on small Node tasks.
- What happens in a live session around the review. There the session's own model writes the sign-off task and may add its account of the work; here the task is the request alone, which is what the hold asks for. The sign-off runs in an Ambitious session, so the reviewer's prompt carries that mode's working-style lines; a Standard sign-off of a larger change does not. Both reviews think at the `--thinking` level, which the check passes to pi-daddy as `PI_DADDY_REVIEW_THINKING`; only the cold review's first 2,500 characters of blockers are kept, by pi-daddy and so here. Each review sees one run: after writing the candidate, the scripted worker runs the task's `demonstration`, written from the request's own examples so that the documented wrong answer "looks finished" in it, and pi-daddy hands both reviews that run as the worker's evidence. A live worker runs what it chooses.
- That the reviewer check's own sessions cost what a sign-off costs in a live session: the session's own turns are scripted and free.

### What has been checked about it, and what has not

Checked offline, through the Pi this repository installs and this checkout's pi-daddy with a scripted reviewer: the sign-off reviewer is sent exactly the request followed by pi-daddy's assignment and file list; the cold reviewer is sent the request and the candidate's diff and not the session's closing message; each verdict above is read from what the gate recorded; the session's thinking level reaches the sign-off reviewer. Run once by hand on 2026-12-03 with checkouts of the five packages in place of the dry run's stand-in `review` definition, still with the scripted reviewer and the pinned Pi: the same records came out, the reviewer ran as Principal's `review` definition, and Principal's own settle hook added a turn without disturbing the reading.

Not checked: any real reviewer model, a `pi` on your `PATH` other than the pinned development dependency, an OAuth login through `--link-oauth` in a review session, and how long a real sign-off review takes against `--timeout-sec`. Start with `--tasks order-total --max-reviews 4` and read `reviews/<id>/` before spending more. If Pi cannot use `--model`, the first reviews say so (a refused delegation for a sign-off, an unavailable cold review) and a live check stops after three unavailable reviews in a row.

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

These run in CI beside the harvest controls. The reviewer check's controls start the Pi this repository installs as a development dependency, with a scripted reviewer and no network; everything else starts no Pi. They cover the verifiers against both fixtures of every task (with the matching final message where a task is judged on it), that only a flagged task's verifier sees the final message and never through the workspace, uncommitted starting files, the per-tier summary and `--tiers`, the frozen digest, what a workspace and a launch contain, blinding, the session cap and the order of a live run's first steps, pairing and counting in the report, unknown usage, and the strong-review arms: pi-daddy's own functions are asked what a written profile routes to the strong model, the dry run plays both arms, and a session on two models is costed record by record. For the reviewer check they cover what is reviewable, the cap and the order of a live check's first steps, the live session's routing, both reviews through pi-daddy's own gates, every verdict, label hygiene and the report's counting. Each test names the change that would break it. None of them is a measurement of any model.
