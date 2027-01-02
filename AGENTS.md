# pi-daddy — orientation for agents

This is the only orientation file. There is no `docs/` folder and no `CLAUDE.md`: what a fresh session needs is
here, what a human needs is in `README.md`, and everything else is git history. Decisions that were reversed are
recorded in this file with a date, never rewritten.

## What this is

pi-daddy governs and coordinates pi's multi-level agent system. An orchestrator holds a catalog of tools and Agent
Skills definitions; when it delegates, each child receives a deliberate subset and nothing more, and a child may
delegate further only a subset of what it holds. Enforcement is pi's own `--tools` allowlist on a separate child
process, with an optional append-only ledger when the project has enabled one. What it governs is the **tool surface**; a child
holding `bash` can still escape, and containing that is the operating system's job (ADR-0012 below).

The operator's stated goal is a **session coordinator**: coordination of agents, runtime skills and context, on top
of the governance that already works. The roadmap at the end of this file is the path there.

## Where things live

```
AGENTS.md                         — this file: rules, decisions, measured facts, glossary, roadmap
README.md                         — what the product is and how to use it, present tense, one section per layer
packages/pi-daddy/                — the package
  src/kernel/                     — authority and planning; mostly pure, with bounded discovery readers
  src/governance/                 — stores and the ledger: record envelope, ledger events, approvals, grant store, leases, retention
  src/executors/                  — how a child process is started: captured subprocess execution
  src/products/                   — activity timeline, dashboard, episode report and outcome derivation
  extensions/                     — composition: the pi extension pi loads (grants.ts) and its helpers
  src/index.ts, src/cli.ts        — composition: the public root export and the `pi-daddy` bin
  contracts/ledger-record/v1/     — the one shipped contract: record envelope + governance event schema + fixtures
  test/, test-integration/        — unit tests (no pi), and tests against a real pi process
```

The import direction between the layers is enforced by `test/layering.test.ts`. Composition may import anything and
is imported by nothing.

## Hard rules

- **`main` is only ever advanced by merging a pull request.** Check the branch before the first edit of a task, not
  before the commit (R-85). If you find work already on `main` and unpushed: `git switch -c <branch>` at HEAD, then
  `git branch -f main origin/main`. Never force-push. There is no pre-commit hook and no branch protection; the
  operator merges deliberately and nothing mechanical stops a mistake.
- **Files are the memory.** A decision that exists only in chat does not exist. New decisions go in this file under
  "Decisions still in force" with a date; a reversal is a dated sentence beside the original, not an edit of it.
- **Measure before asserting, and say which you did.** When a change advertises a property, add the check that forces
  it in the same commit, or do not write the claim. State what the evidence does not cover.
- **A test that cannot fail is worse than no test.** Name the production change that would break it.
- **Prefer failing closed, and be loud about it.** Malformed configuration disables spawning rather than falling back;
  every refusal names the variable or file.
- **Counts and versions do not belong in orientation documents.** Ask the commands.
- **Terminology:** process tooling is provided through Pi's installed runtime definitions (for example `build`,
  `review`, and `git-ops`). The governed things are "tools" or "runtime skills", never bare "skills" where ambiguous.
- **Review is per PR.** Anything touching behaviour gets one independent pass (a review subagent with written
  hypotheses, or the operator) recorded in the PR body before it merges. Docs-only changes may merge on the author's
  own read, said out loud in the PR.
- **Prettier runs from the repository root** so `.prettierignore` applies; `src/executors/vendor/` is hash-pinned and
  must never be reformatted.

## Working here

### 2026-11-28 — Final sign-off binds one independently reviewed checkout
Use the root user's request as the lifecycle boundary, including Pi's automatic continuations. An ordinary named or advisory review activates the gate. Only the native final of a fresh, runtime-designated read-only reviewer can pass. Require the same candidate at dispatch, return and settlement, verify current-branch native file-read coverage, and surface a bounded blocked result when proof is unavailable. Preserve the operator's grants. A child receives the assigned requirements or file references through its normal governed task.
2026-12-03: in Standard a review no longer activates the gate; a delivered change of at least two files or 60 changed lines does. Ambitious is unchanged. See "Decisions still in force".
2026-12-11 (2.0.0): the gate is the verify review, on only when the request asks for a review, in Ambitious or with the `verify` feature; Standard otherwise has none. See "Decisions still in force".

### 2026-11-28 — Cold-start role listings use the current parent’s callable tools

Before Pi's first provider request, startup and `/grants` may recognize a validated parent-tool offer for the current root in the listing's own catalog. Keep the provider observation, session catalog and dispatch plans separate. A role still needs its grant and approvals.

### 2026-11-28 — Tournament verifier preserves pipeline failures

On POSIX, run piped verification commands with pipefail. On native Windows, reject top-level cmd pipelines before execution and direct the caller to a test command or script that returns its status. Verifier output is already bounded. An explicitly supplied script or compound command remains responsible for its final status.

### 2026-11-19 — Context correction is explicit and keeps operation identity

`delegate_describe.contextContract` reports a definition ceiling and a `none` default, not authority. An independent
same-checkout review normally omits optional parent context. A rejected `summary` cannot be relabelled as files or
task text to evade a `files` ceiling. Refusals explain how to correct the argument without silently dropping it.
When the operation layer records a new refused occurrence as `not-started`, its hint distinguishes standalone
correction from a bound workflow's existing recovery path. A duplicate or failed record write does not acquire
no-start proof from this call. Election, digests, terminal IDs, permissions and runtime retry limits are unchanged.

```bash
cd packages/pi-daddy
npm test                   # unit tests: no pi, no network, about 40s (it spawns real lock helpers)
npm run typecheck          # src + extensions + tests + integration tests
npm run test:integration   # against a REAL pi process, no model tokens
npm run test:integration:ci # the model-free subset CI runs
npm run test:smoke         # pack, install into a scratch project, import and use it
npm run contracts:generate # regenerate contracts/ledger-record/v1 from the runtime builders
PI_DADDY_IT_MODEL=1 npm run test:integration    # adds an end-to-end tier with a real model (costs money)
```

The clone may be shared with other sessions, which can switch the checked-out branch under you. Print
`git rev-parse HEAD` in the same command as any measurement you write down, or take a worktree. Pushes to the
GitHub repository use the repository owner's token per command, never a global account switch.

This repository uses Pi only. Do not add `CLAUDE.md`, `.claude/`, or another assistant-specific instruction tree;
keep shared agent instructions here and runtime definitions in Pi's configured skill roots.

## Making a change here

Measured by the fresh-session probe below: the rest of this file tells you where code lives and what good looks like,
and every one of these was something a fresh session had to guess.

- **Where a change goes.** The layer tables in `README.md` name the main modules, not all of them. The module
  docstrings are the real specification of who owns what, and they are unusually complete; read the one at the top of
  the file you are about to change before deciding it is the right file.
- **Test files.** A unit test is `packages/pi-daddy/test/<kebab-case>.test.ts`. The name must match
  `^test/[a-zA-Z0-9-]+\.test\.ts$`: `scripts/unit-tests.ts` throws `exact ordinary file inventory required` for
  anything else, which fails the whole suite with a message that does not mention file names. Tests that need a real
  pi process go in `test-integration/` as `<name>.it.ts`.
- **A stand-in for `pi`** is placed with a function of `test/pi-fixture.ts`. Windows passes over a file named just "pi"
  and starts the installed Pi: on 2026-12-31 a unit test made paid requests that way. `npm test` also gives the tests
  a `pi` that only fails, an empty agent folder and none of the developer's keys; `node --test` on one file does not.
- **Module size.** `test/file-size.test.ts` caps a module at 400 statements and any line at 200 characters. Split the
  module rather than raising the cap; several modules here exist because of that rule.
- **Formatting.** `npm run format` and `npm run format:check`, from the repository root so `.prettierignore` applies.
  CI runs the check.
- **Contracts.** `npm run contracts:generate` rewrites `contracts/ledger-record/v1` from the runtime builders. A new
  refusal code or a new ledger field needs it, and the regenerated files are committed with the change.
- **The changelog.** `packages/pi-daddy/CHANGELOG.md` is part of the published package, newest first, and a behaviour
  change adds an entry that says what to do about it. A change that is only comments, tests or documents does not.
- **What CI gates on**, on Node 22.19.0 and 24.x: `format:check`, `typecheck`, `npm test`, `test:integration:ci`, an
  assertion that the suite left the tree clean, and `test:smoke`. The opt-in `PI_DADDY_IT_MODEL=1` tier
  stays local.
- **The record.** A decision gets a dated paragraph under "Decisions still in force"; a reversal gets a dated sentence
  beside the original, never an edit of it. A gap in the list below is closed by rewriting its bullet with what was
  measured and when, keeping what the bullet used to claim if that claim turned out to be false.

## The big cleanup of 2026-09-22 (what became untrue)

Two cleanups removed most of the package. The first (2026-09-21) deleted five lab features: the bwrap digest effect
profile, factory orders, measured orders and sessions, the producer IPC bridge and `delegate_all`'s primary/shadow
mode. The second (2026-09-22, version 0.31.0) deleted everything that was not the delegate path or its record:

- the skill-harness learning product (`/grants host`, `/grants learning`, the daily dashboard host, debrief and blind
  interventions, adoption policy, experiments, resource budget, intent and dispatch control, ordinary-children
  cancellation) and with it the skill-harness dependency and its vendored fixtures;
- the work DAG (`/grants work`, `pi-daddy work *`, work setups and runs) and the separate work ledger v4;
- the daily view and panel, the check runner, workflow facts, the `check_receipt` and `workflow_fact` ledger event
  kinds, the four `CHECK_*` refusal codes, the `guide` and `current` CLI commands;
- every contract except `contracts/ledger-record/v1`, every `*-public.ts` barrel and every export-map subpath (the
  root and `contracts/*` are the only exports);
- the `docs/` folder, `CLAUDE.md`, and the `hooks/pre-commit` branch guard.

**ADR-0076's non-goal "no user-facing capability is deleted" is therefore false, twice, by operator decision.**
ADR-0076 PR 3d-ii (work ledger onto the envelope) and PR 4 (skill-harness as optional peer) were done by deletion.
Anything a historical document says about the features above describes something that no longer exists; the text
is at `git show 9cf2904:docs/...`.

## Fresh-session probe, 2026-09-22

The acceptance test for this file and `README.md`: a fresh agent session, given only those two documents and the code,
with git history and every other document withheld, was asked to close one bullet from the gap list below.

**It shipped the change.** It found the right module, wrote a test in the house style, verified the test by reverting
its own fix, and ran typecheck, the unit suite, the real-pi tier and the smoke test. So the documents are sufficient to
locate code and to know what good looks like.

**Three things they were not sufficient for**, all now addressed above: process (test-file naming, module size caps,
the format command, the changelog's existence, what CI gates on, what closing a gap in the record looks like), the
file lists in the layer tables being partial while reading as complete, and one gap bullet that was simply false. The
probe's most expensive step was measuring that the bullet it had been asked to close described behaviour that no
longer happens; had it trusted the document it would have changed a path that already worked.

What the probe did **not** establish: that a session without this codebase's unusually complete module docstrings
could do the same, which the probe said plainly and is the honest limit of the result. Its own words: the documents
"would not have survived a codebase with ordinary comments."

## Pruned-handoff probe, 2026-09-22

`selectPrunedTurns` shipped saying of itself that whether it keeps what a reader would have kept "stays unmeasured
until the handoff probe". This is that probe. It runs against the operator's own pi sessions, it found a real
defect — and two independent reviews then found the first version of the MEASUREMENT wrong in ways large enough to
change what it concluded. Both corrections are below, because a probe whose errors are not recorded is worth less
than no probe.

**What it measures.** For each session the last message turn stands in for a task. From its PROSE — the text a
human or a model actually wrote, not the JSON envelope — a term set is extracted; a term is _recoverable_ if some
earlier turn's prose contains it. Recall is the share that survives into what the child receives.

**The defect it found.** Turn sections are pushed oldest-first and the 32 KiB budget was spent in array order, so
when the cap bound the turns cut were the ones NEAREST the task. The cap bound in 13% of handoffs at the old
default of six turns and 60% at twenty. End to end, delivered recall peaked at 20 turns and then **fell** at the
50-turn ceiling: asking for more context made the child worse off, and the parameter read as if it did the
opposite.

**What changed as a result.** `ContextSection` gained `keepRank` and the budget is spent by rank while
presentation stays chronological. The bands are named in `CONTEXT_RANK`: what the parent chose (a summary, a named
file) outranks what a rule chose, and within the rule's output a turn kept for NAMING a file outranks one kept for
being recent. Only then was `DEFAULT_CONTEXT_TURNS` raised from 6 to 20.
2026-12-29: the ceiling of 50 turns is gone and a handoff may hold 400 KiB. The turns this rule picks share 32 KiB.

| turns | selected | delivered | mean KiB | `longest` control | `oldest` control |
| ----- | -------- | --------- | -------- | ----------------- | ---------------- |
| 6     | 0.545    | 0.532     | 12.6     | 0.642             | 0.413            |
| 12    | 0.727    | 0.671     | 20.9     | 0.705             | 0.592            |
| 20    | 0.838    | 0.737     | 25.8     | 0.723             | 0.639            |
| 50    | 0.924    | 0.747     | 27.2     | 0.708             | 0.669            |

**Correction 1: the first ground truth was measuring the file format.** It came from `JSON.stringify(message)`, and
48.9% of the scored terms never appeared in anything anyone wrote — `timestamp` was recoverable in 78 sessions out
of 78, `cacheRead` and `stopReason` in 75 — scoring near 1.00 because every turn carries them. The headline was
0.870; on the task's own words it is **0.737**.

**Correction 2: "a rule that kept the wrong turns would score badly here" was asserted and was false.** On the old
metric twenty turns chosen at RANDOM scored 0.899 against recency's 0.921, and the twenty LONGEST turns beat it
outright. Controls are now measured every run and printed beside the rule. On the corrected metric recency does
win at 20 turns and above, but `longest` beats it at 6 — a finding about the rule, left in the table rather than
explained away.

**What it does not establish.** That term recall is task success: no child was run and no model was called. That
these sessions resemble delegation; they are ordinary sessions from 32 projects and three are this project's own.
Precision, which an early draft reported as 1.00 and which measured nothing, since kept turns are adjacent to the
task. Stability better than about 0.02, because the corpus is live — identical code rerun four times in 25 minutes
spanned 0.011, which is why the corpus fingerprint is printed and why the gap between 20 and 50 turns is not
treated as meaningful. And **it does not support making `pruned` the default mode**: a quarter of what a task names
is missing at the default, and the cost of being wrong is the operator's own session leaving the machine. `none`
stays the default.

Rerun: `PI_DADDY_PROBE_SESSIONS=~/.pi/agent/sessions npm run test:integration`. Without the variable the probe says
it measured nothing rather than passing quietly.

## Decisions still in force

### 2026-12-30 — Daddy is quiet when Director leads, and a leaf takes one place
The owner wants Director, a package of its own, to be the only one that speaks to the user. `extensions/director-here.ts`
asks for it on Pi's event bus (`principal:director:v1`) each time, so the load order plays no part and nothing is stored.
Director may answer `leads()` with false; then, after an error, and without an answer Daddy behaves as before, byte for
byte. When Director leads: no status entries, no ordinary start lines, no health message (record and event stay), and the
verify rule is `off`. Warnings, errors, "governance off" and the push for a plan that was only announced stay.
2027-01-01: nor does Daddy open its question about old copies. `tellDirector` has Director say one line through `tell`,
and the question counts as put only when Director takes that line. Otherwise Daddy is silent and the files stay.

A job whose `operation_id` begins with `director:` runs in the background. `run-delegation.ts` hands its approval gate a
context without a user, so Auto may answer and a person is not asked. A model could write the prefix itself and would only
make its own call stricter. The review limits let such a job through only when Director leads. After `/new` Pi closes the
context of the old session, so nothing reads it once the child has ended. The answer is then in the saved record and in
`details.final`, although the call returns `isError` with the state `uncertain`, because the live claim is closed.

Such a job only reads. The planner (`readsOnly` in `src/kernel/delegate.ts`) takes every tool out of the definition's
request that `mayChangeFiles` (`src/kernel/child-tools.ts`, the list that also decides on a writer lease) does not know as
reading, before the gate, the grant and the tool list are made from it; a job without a reading tool is refused. What forced
it: a user's own skill named `review` with writing tools took the place of the packaged role, Auto said yes, and the
sub-agent wrote into the project while the user was planning. It keeps no `delegate`, so it starts no sub-agents. An
extension that the operator set for the role in `delegation.childExtensions` is still loaded. Pinned by
`test/director-jobs.test.ts`.

When Director leads, the tripwire lets its tool `subagent` through, because that starts its children with `delegate`.
The tool counts as Director's when it comes from the same package as `steps`; another package's tool of that name is
still refused, unless that package answers for Director on the event bus. That answer is trusted: every extension has
all rights in Pi anyway, and a check of the name would only stop accidents.
`test-integration/pi-sdk/director-here.it.ts` shows all this in a real Pi, but for the start lines after `/new`: its
window has no terminal, and only there does Daddy hand the window over to the next conversation.

`childMayDelegate` (`session-capacity.ts`) gives a child without `delegate` no places for descendants, with and without
Director. Before, the first `delegate` call took all free places and the next one was refused.

### 2026-12-29 — A quiet start, tools on demand, and no task where none can be looked up

- **The start report is one line** (`extensions/session-report.ts`). It grows for restored permissions, governance that is
  off and definitions that cannot start. `PI_DADDY_VERBOSE=1` shows the full report.
- **Where Pi's `tool_search` is on**, `delegate`, `delegate_all` and `quick_review` wait for it
  (`extensions/delegation-activation.ts`). A request that may owe a verify review starts with `delegate`, because the
  hold asks for a call of that tool.
- **Sub-agents start with the running Pi** (`runningPi` in `src/executors/portable-child.ts`), so that they have its
  version. A `pi` on PATH that is not an installed Pi or its npm launcher is the user's own and is still started.
- **`principal-lite` goes to every sub-agent and tournament candidate** when the main session loaded it (`principalLite`
  in `extensions/specialist-helpers.ts`). It is the one extension that a child gets without a setting.
- **Where no task can be looked up** (Bookie is loaded, but the folder is the home folder, Auto is off or there is no
  window: `beginsNoTask` in `extensions/project-memory-owner.ts`, `withoutTask` in `extensions/task-dispatch-controller.ts`)
  the main window works on, and a sub-agent that may change files is refused: nothing would count it, keep a second
  writer away or stop it on a cancel. Since 2026-12-31 `delegate_tournament` asks the same admission when it starts, so a
  paused or cancelled task holds it too. It is not admitted as an attempt: Cancel does not stop one that runs.
- **Auto that the user switched off stays off** after `/resume`, `/fork` and `/clone`. A conversation from `/new` starts
  with the launch default.

### 2026-12-29 — A size limit stops a fault, not work (owner decision)
The owner, about the limits on sizes and numbers of lines: "i think it is more damage than help". Going through all of
them showed how. One character or one entry too many refused a whole call, and the model paid again to send it once
more. A text was cut without a word, so a reviewer, a judge or a sub-agent worked on a part and nobody knew. Work that
was finished and paid for was thrown away.

- **What a person or a model wrote, or a run found, is not refused or cut for its size.** A number stays only where
  something fails or fills up without it: the context window of a model, memory, disk, a command line, a socket. It lies
  about ten times above large real work, and the description of a tool names none. Numbers of sub-agents and limits of
  time are other rules, and this decision does not touch them.
- **Nothing is shortened without a word.** `startOf` and `endOf` (`src/kernel/shortened.ts`) say how much is missing and
  what to do about it. A refusal says what was too large, how large it was, how large it may be and what to do.
- **A list of files leaves none out.** Git writes a name with other than English letters, and a renamed file, in its own
  way, and no file has that name, so a tournament did not copy such a file. A Git command that names files takes `-z` or
  the option in `src/kernel/project-paths.ts`, and `git status` takes `--no-renames`.
- **What goes to the model with every request stays short:** the descriptions of tools, the overview of the project, and
  the turns a rule picks for `pruned` (32 KiB, `src/kernel/context-handoff.ts`).
- **A long task goes around the command line** (`src/executors/long-texts.ts`). Windows takes 32,767 characters for all
  arguments together, Linux 128 KiB for one. Above 24,000 the role and the instructions become files, which Pi reads
  itself. The task becomes one sentence, and an extension that the child loads first puts the whole text in its place
  before anything else sees it. A child that cannot read its task does not start to work. Rejected: standard input. On
  Windows the native owner uses it for its own signals, and that program is pinned by its hash.
- **A file that no reviewer can be shown does not end a review:** a picture, a file of more than 8 MiB, one that is not
  UTF-8. It is named to the reviewer, in the receipt (`notSeen`) and in the health line, and the person looks at it.
  Before, one deleted picture meant two paid reviews and BLOCKED.
- **The dashboard reads the end of a long activity file** (`readRecords(text, fromMiddle)`). The hash chain is checked
  from the first record it reads, so a view of the newest part says nothing about the part before it.
- **What is stored keeps the shape that 2.5.0 reads.** Tried with its own code: it leaves out single entries over its own
  limits (a kept text of more than 256 KiB, an archived run of more than 1 MiB) and reads the rest of the same file.

**2026-12-30, a second look** tried the raised limits with large pieces of work and changed what did not hold:

- **One long file hid the others.** A lock file or a deleted text pushed the changed lines of later files out of the
  240,000 characters. The files of a diff now share that room (`diffWithin`, `src/kernel/shortened.ts`), a deleted file
  is only named there, and a text file over 32 MiB is named instead of taking the whole diff away.
- **A small model got more than it holds.** A reviewer with a window of 32,000 tokens was sent 210,000 characters, its
  provider refused, and the review of every large delivery ended BLOCKED. `roomIn`
  (`src/executors/inprocess-readonly.ts`) gives a quick review and a tournament's judge two characters for each token of
  the model's window, and each of the two large parts of a verify review one. Rejected: counting tokens, because each
  provider counts in its own way.
- **The reason was missing.** One sentence, "no eligible current terminal assistant message", stood for a request that
  was too long, an answer cut at the model's greatest length and an empty account. The main session now gets the
  provider's words, up to 500 characters (`whyNoAnswer`, `src/executors/child-final.ts`); the ledger does not. When
  Daddy cannot look at a project or picture it, it names the files that are in the way.
- **A picture of 20,000 new files was never finished on Windows,** where Git reads less than a thousand of them in a
  second and has ten seconds. There the number is 8,000. The copies stay in `.git` until Git cleans up, and since files
  of up to 256 MiB are copied, a database that changes with every request would fill the disk. One window makes at most
  1 GiB of further copies (`extensions/request-snapshot.ts`).
- **Many permissions at once were refused without a question.** Their names had to fit into 256 characters, about five
  of them (`src/governance/approval-prompt.ts`).

Pinned by `test/long-texts.test.ts`, `test/long-fields.test.ts`, `test/review-long.test.ts`,
`test/tournament-long.test.ts`, `test-integration/pi-sdk/long-task.it.ts` (a real Pi and a real child: a task of
200,000 characters, a context of 250,000 and a report of 300,000, in a normal and in a private window) and
`test-integration/pi-sdk/long-review.it.ts` (a real reviewer, with a large and with a small model, and a change of
200,000 characters).

What it does not establish. No model was run: whether a reviewer uses 240,000 characters of a change better than 24,000,
and what that costs, is not measured. A verify review still has ten seconds to look at the checkout. On the owner's
Windows machine 10,000 files take about one of them since 2026-12-30, and 40,000 files seven to ten.

### 2026-12-29 — Daddy keeps no second copy of a conversation (owner decision)
Pi saves the conversation. Daddy stored every message, final answer, child task and child report a second time, word for
word, and no rule ever deleted it. Measured on 2.5.0-v4.2 with one conversation and one child: a pasted access key lay in
that copy, the copy outlived the conversation when it was deleted in Pi, and all of it was written with `--no-session`
too. Only the dashboard's whole-message view and `pi-daddy outcomes` ever read it. The owner turned it off knowing that
the dashboard then no longer opens whole messages.

- **Texts are stored only with `PI_DADDY_ACTIVITY_CONTENT=on`.** `contentAllowed` (`src/products/activity-summary.ts`) is
  the one rule. A short public description of a job is still shown while the window is open (`dashboardContentEnabled`);
  it is stored under the same rule as the texts.
- **A window started with `--no-session` is private from its start to its close,** also after `/new`, `/resume` and
  `/reload`. `src/kernel/private-session.ts` is the only module that knows about it. A new place that writes something
  asks `privateFolder()` first; a new Git call that writes or reads the picture of the project takes `pictureWriteEnv` or
  `pictureReadEnv` for that call alone, never for the whole process: a `git add` of the person would leave its object in
  the folder that is about to be deleted. The mark for children is `PI_DADDY_PRIVATE_DIR`, not Principal's own switch
  for private sessions, which also turns other packages off.
- **Only the window that made the folder deletes it.** The next start deletes a folder whose window is gone. The process
  id alone does not tell that, because it may belong to another program by then: in a container Pi may get the same one
  at every start. So the name also holds the start of the computer and, on Linux, that of the process; on Windows the
  window holds a file open in the folder. Since 2026-12-31 the name also says on Linux which process ids are meant:
  with a shared temp folder, a Pi in another container took an open window for a dead one and deleted its folder. Such
  a folder now stays for a day after its last use.
- **Nothing that older versions left is deleted without a yes** (`src/governance/old-copies.ts`,
  `extensions/old-copies.ts`). One question for each profile, and one for each project that still has texts from before
  0.65. A deletion takes exactly the files that were counted. By age (30 days) go only reports whose job was admitted
  after the first start of this version, which is noted in the profile, and copied conversations that a killed window
  left since then. `admission.json` is deleted last, so a deletion that was cut short can be finished. A report that an
  initiative names always stays: `resolveAttempt` cannot go on without it.
- **Not covered.** Pi's own temporary file for the long output of a command; what Scout and Bookie save in a private
  window; the two small files of each execution in `pi-daddy-owner-*`, which hold no text; and a normal window that is
  killed during a job, whose child conversation stays in the temp folder.

Pinned by `test/private-session.test.ts`, `test/old-copies.test.ts`, "outcomes without texts" in
`test/episode-outcomes.test.ts`, and `test-integration/pi-sdk/private-window.it.ts` (a real Pi with a real child, closed
and killed).

### 2026-12-27 — A verified lesson handoff can suggest a fictional permission check
Computer emits only a fixed boolean after the operator checks a transferred opening. Harvest applies the normal trusted parent, privacy and mode gates. A live turn or another pending suggestion wins. Computer evaluates fictional screens and Harness checks the decisions against Pi Daddy's independent expected values. The check cannot enable an action or modify a runtime skill.

2026-12-27. Check the opaque Scout search identity inside the task journal admission loop. This prevents duplicate pending work across sessions with different call IDs. A settled attempt stays charged and does not prove the result was delivered.

2026-12-27. The task owner supplies a read-only group preview and a current count of remaining attempts to Director. Only the native owner admits an attempt. Counts exclude the protected review where applicable and never confer permission. Test the selection again after approval and account for competing Scout activity.

2026-12-23. Meter a settled parent once under its current Bookie budget root. Resolve scope
at request start and check it again at settlement. Only counters belong in the separate task
usage records. Keep partial measurements explicit. A Windows file owner can enforce live
task limits but cannot infer that a lost worker never launched or authorize a historical retry.

2026-12-23. Count visible Bookie and Scout repeats separately from ordinary operations. Identical
requests can have different outcomes. Keep their bodies intact, compare bounded arguments only
inside the current projection and retain only numbers. Withheld and malformed results supply no
evidence of a repeat. These observations cannot grant permission or spend a review round.

2026-12-23. Scout owns the research budget and advertises effective values. The dashboard only
edits these settings when Scout reports all three values. Reset removes one override. Budget
changes belong to the next investigation. Keep approval and delegation controls independent.

2026-12-23. Worker context reuse and ordinary review focus require separate explicit opt-ins with parent
Auto context. Preserve full verification. Reserve pinned inspection for a single isolated read-only delegate.
Refuse a grouped request that would lose this restriction before claiming any child operation IDs.

2026-12-23. Live Harvest accepts boolean signals only. Require a trusted interactive root session and a
live observation grant. Only invented exercises validated by Skill Harness may be proposed. Keep historical
classifier benchmarks out of the shipped runtime. Classifier testing and routing experiments are separate.

**2026-12-17 — Delegated context and worker usage.** Extend the owning session's policy to governed leaves and
children that can delegate. The most recent user turn delimits reuse in a fork. Keep the original read evidence
for sign-off. Only ordinary reviews receive focused exploration guidance. Always allow wider investigation.
Report one execution's own tokens, calls and read counts for each worker, using bounded role categories and
numeric observations from the active child turn. Settlement, recorded ledger usage, permission decisions and
verification must never depend on the availability of these observations. The owning request records its rows
with health, with no new transcript retention. A retry has its own row and reusing a completed operation has none.

**2026-12-17 — Context use (2.2.0).** The owning request may shorten repeated plain results in the
provider view after ordinary context filters. Rebuild matches from the visible history on each call.
Preserve tool execution, recorded results and interleaved system updates. A repeat needs identical
arguments and text with an earlier full copy still present. Extend read reuse to command and search
output at 60% and anchor guidance at 60% and 80% to the producing call. Ignore stale pressure on turns
retained from before compaction. Persist only numeric counters in request health. Estimates describe
text volume and never determine cost, permissions or compaction. PI_DADDY_CONTEXT defaults to auto
with observe and off available.

### 2026-12-17 — Report Scout usage once per request

Read the host's counters on Scout results, with the older host runtime and failure receipts as fallbacks.
Pi tool usage supplies the recorded price. Missing prices make the total a lower bound. Never sum the worker
copy and the host measurement. The tests in `test/scout-usage.test.ts` use synthetic receipts and do not
verify a provider invoice. A failed inline task check still blocks the action and now names the history tool.

### 2026-12-11 — 2.0.0: Standard is the guards; one review, the verify review, only when asked; the rest removed

The owner went through every feature built since 2026-11-29 one by one, with what the runs measured
(`claude/decisions-2026-12-11.md` in the project). What the runs showed: Standard as it shipped against plain Pi on
gpt-6-luna, 261 against 257 of 296 sessions at about three times the cost; on the local Qwen model the whole gain
came from the command limit. Standard's sign-off review fixed none of the 11 wrong deliveries it reviewed on luna and
signed off 10, and on Qwen saved 1 session in 54. The automatic cold review failed 27 to 77 percent of correct work
in the reviewer checks and has no save on record. The probe review is the first that fixed wrong work (5 of 12) but
costs 1.3 to 1.8 times the wall time of a reviewed session and left 15 percent of correct work unconfirmed or
BLOCKED. What measurably helps is small and deterministic: the command limit, the answer shape, fix-first wording.

What 2.0.0 is:

- **Standard** (the default): the guards (command limit, model-call silence limit, `editcheck`, `brief`, `answer`,
  the health line, sending on an announced plan) and no review unless the user's request asks for one.
- **The verify review**: the probe review of 1.8.7 with 1.8.8's two output rules (a probe prints everything its
  expectation names; a probe blocks only on what it printed against the request), and fix-first wording after a
  FAIL, built in. Runs-first was dropped: about 35 seconds more before the first review and no fewer rounds. It runs
  for any delivered change when the user's request asks for a review (`asksForReview`), and for a change of two or
  more files or 60 or more lines with the `verify` feature on or in Ambitious (`VerifyRule` in
  `extensions/final-review.ts`). It judges the user's own `Done when:` lines when the request has them.
- **The contract** (from the decision of 2026-12-05, now superseded): a `Done when:` list in the user's request is
  recorded (`pi-daddy-contract`) and given to the verify review with one rule: an unmet line is a blocker when the
  reviewer names the line and what shows it unmet, a requirement the lines left out still counts, and the lines
  never make something a blocker that the definition does not. A complete review answers a `CONTRACT:` section, one
  `N. MET|NOT MET|UNCONFIRMED` line each, and a NOT MET line is a blocker even under a PASS. The health line says
  `contract 4/5 met`, or `contract: N lines, not judged` when no verify review ran. The worker is not asked for a list.
- **Tools offered on request** (from the decision of 2026-12-05, now superseded): the owning parent is offered
  `delegate_describe` and `delegate_tournament` only when asked for: named in `--tools` or `PI_DADDY_OFFER_TOOLS`,
  the tournament also by its feature, `delegate_describe` also by `PI_DADDY_REQUIRE_DESCRIBE=1`
  (`extensions/delegation-activation.ts`). Child sessions keep whatever their grant activates.
- **Ambitious**: Standard with the verify review on. Its emphases, guidance, review-round tables and larger
  delegation budget were removed; a stored selection that names emphases still reads, without them.
- **Review rounds the model starts itself**: one at `Size: large`, none below, one at any size when the request
  asks for a review, in both modes (the round table in `src/kernel/work-mode.ts`).
  2026-12-29: one also when the model stated no size, and none when the request turns a review down (`reviewWish`).
- **Off by default, switchable**: `tournament` offers `delegate_tournament` (a dashboard setting, applied at once;
  `PI_DADDY_OFFER_TOOLS` still offers it).

Removed, with the reason: Standard's sign-off by default (above); the automatic cold review (the file
`extensions/cold-review.ts` was removed); the features `nosignoff` (now the default), `fixfirst` (built into the
verify review), `probes` (now `verify`), `ledger` (missed its mark; its one signal, 0 of 5 failures signed off
against 18 of 23, is the first experiment if the verify review keeps signing off wrong work), `oracle` and
`acceptance` (dropped 2026-12-06), `profile` (never run); the worker-written contract and its switch; the planner and
profile model variables; `delegate_chain` (0 calls in 282 sessions where it was offered; an orchestrator definition
that still names it has it dropped from its ceiling, `src/kernel/child-tools.ts`); the strong-model rescue escalation
(never fired in about 1,600 sessions), its dashboard button, `escalation.auto` and its thrash trigger. A removed
feature name in a saved list or in `PI_DADDY_FEATURES` is ignored, and the `escalation` and
`delegation.reviewTimeoutSec` keys of `ecosystem.json` still load and are not used. The decisions these removals
superseded are kept, unchanged, under "Superseded by 2.0.0" at the end of this file.

What this does not show: whether the slim Standard keeps plain Pi's pass rate with the guards' gains, or whether
the verify review pays for its time on wider work. The next measurement, with how many sessions its marks need
stated before it starts: the local Qwen model, 3 repetitions, plain Pi against Standard against Standard with
`verify` on the held-out set, and a short gpt-6-luna check; mechanism counts are read from session replays, not from
pass counts alone.

### 2026-12-11 — The second probes run, what two weeks of runs show, and marks that measure the review itself

**2026-12-11 (2.0.0):** the probe review ships as the verify review without the first hold's run-first sentence (decision at the top of this section); the marks below were not run.

The gpt-6-luna run of pi-daddy 1.8.7 (72 sessions, held-out set) met one mark of three again: passed 31 against
35, missed; 1 of 5 failed deliveries signed off against 1 of 1, met; reviewed sessions 156 s against 109 s, 1.43
times, missed. `probes` stays a named switch. Its two fixes worked: 51 of 55 request sentences the reviews quoted
were the user's words (0 of 60 before), and the next review saw the run of 39 of 43 probes in full (13 of 51).

Mark 1 was decided where the switch does nothing: 3 of the probes arm's 5 failures had no review at all (small
deliveries, the same setup in both arms), where checks passed 22 of 22 and probes 17 of 20. That is the general
lesson of the runs since 2026-12-03. On gpt-6-luna, every run that had both, Standard as it shipped at the time
against plain Pi: 261 against 257 of 296 sessions (88.2% and 86.8%), at about three times the cost and twice the
wall time. The same `standard-checks` arm on the same held-out set passed 33, 33, 30, 31 and 35 of 36 in five runs.
With 36 sessions an arm the 95% interval of a difference in pass rate is about ±15 points; showing a 5-point gain
at this pass rate takes about 500 sessions an arm. Marks on pass counts of one run cannot see what the features do
on this model and task set. Where pi-daddy did show a difference, it came from mechanisms read in the sessions: on
the local Qwen model the command limit (Standard 26 of 27 against plain Pi 23 of 27 on the held-out set; plain Pi lost
mostly to commands that never returned), and since 1.8.6 the probe review.

Every reviewed session of the guards run and both probes runs was rebuilt as its first review saw it and as
delivered. The review of Standard as it ships fixed none of the 7 deliveries that were wrong when it reviewed them
and signed off all 7. The probe review fixed 4 of 8 and signed off 2. It left 5 of 28 correct deliveries
unconfirmed or BLOCKED (Standard: 0 of 27) and cost about 42 seconds a reviewed session. The two faults read in
the 1.8.7 run: a probe for a sentence about any of several cases tested one case and missed the broken one; and a
review blocked a correct delivery twice on its own probe, which printed its state before the step it claimed to
check (run properly, the delivery behaved as the request says).

Changes, all with `probes` named (`extensions/review-rules.ts`, `extensions/final-review.ts`):

- When a sentence covers several cases, the review writes one probe for each case no run shows.
- A probe prints everything its expectation names, again when something finishes later.
- A probe is a blocker only when what its run printed contradicts an expectation that follows from the ORIGINAL
  REQUEST, after the review checks the probe itself; a run that printed nothing for part of an expectation leaves
  it unconfirmed, not failed.
- The first sign-off hold asks the worker to run each behaviour the request states on a concrete input before the
  call (the first hold's probes-first sentence, `extensions/review-rules.ts`), since 23 of the 32 first reviews of the two runs answered UNVERIFIED for want of a
  run.

Marks proposed, to be fixed before the next run starts, read from the reviewed sessions of `standard-probes` and
`standard-checks` in the same runs, rebuilt as their first review saw them and as delivered, pooled over runs of
1.8.8 until `standard-probes` has at least 10 deliveries that were wrong when first reviewed. `probes` becomes
Standard's default on the model class when (1) of those wrong deliveries it gets at least a third fixed and signs off
at most a third, and fixes a larger share than `standard-checks`; (2) of its deliveries that were correct when first
reviewed, at most 10% end unconfirmed or BLOCKED; and (3) the mean wall time of its reviewed sessions is at most 1.3
times that of `standard-checks`'. Whole-arm pass counts are reported and not marked.

The launcher's `probes-hard` step runs the five held-out tasks where a delivery was wrong when reviewed in either
probes run (critical-path, fair-limiter, merge-config, single-flight, task-runner), 2 arms × 6 repetitions = 60
sessions, so more of the sessions measure the review. The review texts still name nothing from the tasks.

### 2026-12-10 — The first probes run: one mark of three; the review is given the user's words and the probes' runs

The gpt-6-luna run of pi-daddy 1.8.6 (72 sessions, held-out set, 36 pairs of `standard-checks` and
`standard-probes`) against the marks of the entry below: (1) passed 33 against 31, met; (2) the sign-off approved 1
of its 3 failed deliveries against 2 of 5, 33% where at most 20% was needed, missed; (3) reviewed sessions took
155.5 s against 117.7 s, 1.32 times where 1.3 was the limit, missed. `probes` stays a named switch. Both extra
passes were correct before any review ran, so they are not the review's.

Every reviewed session of both arms was rebuilt as its first review saw it and as delivered (32 of 32 end states
match the delivered files and reproduce the recorded verifier results). A review turned a failing delivery into a
passing one in 1 of 16 `probes` sessions and 0 of 16 `standard-checks` sessions (and 0 of 17 in the guards run):
the probe made the worker run the one case it had skipped, and its fix passed. FAIL on correct work fell from 5 of
6 FAILs to 1 of 3. The extra round moved to UNVERIFIED instead: 11 of 16 first answers. The one wrong delivery
signed off broke part of a sentence that neither the worker's runs nor the review's probe exercised.

Two faults of the setup, not of the model, explain most of the UNVERIFIED rounds and the miss:

- The review never saw the user's words. Without a `Done when:` list a sign-off review gets only the task the
  worker writes, which summarises the request; every request sentence a review quoted in the run was the worker's
  paraphrase, and the miss was in the part the paraphrase dropped. With `probes` named, every sign-off review is
  now also given the request as the user typed it (`originalRequestSection`, `extensions/review-rules.ts`; at most
  8,000 characters, the rest counted), and the blocker rule and the probe form quote it, not the summary. Work mode
  passes the typed prompt to `beginReviewedRequest`.
- The review could not see the probes' runs. The evidence showed the last 5 runs within 4,000 characters, each
  command cut at 300; probe commands ran to 860 characters. Of 51 probes asked for, 20 were visible only cut and 18
  not at all, and reviews asked again for probes the worker had already run (two correct deliveries ended
  "reviewed, unconfirmed" that way). And the probe list itself was cut at 2,000 characters. With `probes` named,
  the review after a probe round is shown a PROBE RUNS section first: for each probe, the last run whose command
  contains the probe's command (spacing aside, a written `\n` read as a line break), command and output in full,
  or that no run of it was recorded (`reviewEvidence`, `probeCommands`, `extensions/review-evidence.ts`); those
  runs are not repeated among the last five. The list is kept to 8,000 characters. Fed the run's own sessions, the
  new section shows a run in full for 36 of the 45 probes of a probe round, against 13 of 51 before; most of the
  other 9 were run merged into one script, which the rule now lets a review accept when another run shows the same
  input and the expected output.
  2026-12-29: the request and the list of probes are shown whole, and the runs up to 60,000 characters.
- One sentence added to the probe form: when a sentence covers several cases (every, any, each, either), a run of
  one case confirms that case only.

The same marks apply to the next run of `standard-probes` on this model class; the first run's result stands.
Pinned by `test/review-probes.test.ts`, `test/final-review.test.ts` and
`test-integration/pi-sdk/standard-signoff.it.ts` (no longer under that name: `test-integration/pi-sdk/verify-review.it.ts`
since 2.0.0, where every verify review is given the request; here the request reached the review through Pi's real
request path only with the switch).

### 2026-12-10 — Reviews that have behaviour run before they pass it: feature `probes`, under measurement

**2026-12-11 (2.0.0):** this review is now the verify review, on request; the `probes` switch was removed (decision at the top of this section).

The gpt-6-luna guards run on pi-daddy 1.8.5 (36 valid pairs; see the entry of 2026-12-10 on the three faults) kept
the review as Standard's default by the marks of 2026-12-09, and showed what it does. Every reviewed session's
workspace was rebuilt from its own write and edit calls, once as the first review saw it and once at the end; all 17
end states match the delivered files and reproduce the recorded verifier results. The verifier's outcome before the
first review equals the final outcome in all 17: the review changed no result. All 4 deliveries that were wrong when
reviewed were signed off, 3 after a first FAIL about something else. Each broke a plain sentence of its request that
one input exposes (a null in the first layer kept instead of removed; a runner that settled before its dependents
ran, which failed 5 checks and got "PASS, BLOCKERS: none"). Of the 8 first verdicts that were FAIL, 5 were on
deliveries the verifier passed, on inputs the request did not cover (other value types, a missing argument, a
reserved key, a zero setting), each costing a fix round and a second review. One FAIL was a real defect the verifier
does not test, and its fix was confirmed by a probe run afterwards. The owner's direction: fix the review, not
remove it.

Feature `probes` (`extensions/features.ts`; off unless named; `all` names it):

- The sign-off answer form (`signoffAnswerFormat`, `extensions/review-rules.ts`): a behaviour the request
  asks for is confirmed only by a run in the evidence with a concrete input; reading confirms what is not
  behaviour, never what the code does. A behaviour no run shows makes the answer UNVERIFIED, with a probe for it
  under UNCONFIRMED: the request's sentence quoted, one command, the exact output the request requires.
- The evidence round that an UNVERIFIED already opens (2026-12-04) tells the worker to run each probe exactly as
  written and show its output, to fix the code where an output is wrong, and to leave a probe that contradicts the
  request for the review to rule on (`signoffProbeRound`). The review after it judges each probe by its last run
  after the last change: a wrong output is a blocker. The sign-off budget is unchanged: one complete review, the
  evidence round's review, and one more.
- The blocker definition both reviews share (`blockerStandard`): rule 3 counts only an input the request
  covers (its words, its examples, data in the project it names); every blocker quotes the sentence it breaks with
  the input and the wrong output, or names a file and line for the other rules. Any other input is a note.
- The texts name nothing from the benchmark's tasks (`test/review-probes.test.ts` checks it), so the review is not
  tuned to the test that measures it.

The benchmark's `standard-probes` arm is `standard-checks` with `probes`, read against `standard-checks`.

Marks, fixed when the first run started (2026-12-10; outcome in the entry above): `probes` becomes Standard's default on a model class
when, over at least 27 paired sessions on the held-out set, (1) `standard-probes` passes no fewer sessions than
`standard-checks`; (2) of each arm's failed deliveries, the share its sign-off approved is at most half of
`standard-checks`' share, or neither arm approved a failed delivery; and (3) the mean wall time of the sessions
that had a sign-off review is at most 1.3 times `standard-checks'`.

Not established when decided: any live session with the switch on; whether a model writes probes that are right
more often than the reviews were.

Pinned by `test/final-review.test.ts`, `test/review-probes.test.ts`, `test/feature-settings.test.ts` and the
benchmark's `pi-session.test.mjs`.

### 2026-12-10 — A model call that sends nothing is stopped and asked again, in the same request

In the gpt-6-luna guards run of 2026-12-10 one session's third model call never produced anything, and the session
sat until the benchmark killed it at 1800 seconds. Pi 1.9.0 has its own limit: 300 seconds without data on a
provider's HTTP stream or Codex WebSocket (`httpIdleTimeoutMs`), passed into every model call, after which it
retries. It did not fire, so the wait was where it does not reach: before the request was sent, or in a hook the
stream waits on (Pi awaits stream-event hooks in order). The record shows the last entry was a tool list that
another package changed mid-request; that happens in nearly every session (about 280 times in two runs) and was
followed by a stall once, so it is not the cause. Pi kept the session's raw events on the benchmark machine; they
have not been read.

`extensions/model-silence.ts` watches each model call from the turn's start to the end of its answer. Anything the
call streams, and Pi's own report of the request, restart the wait. When a call has shown nothing for
`PI_DADDY_MODEL_SILENCE` seconds (600 unless set; `0` or `off` turns it off), Daddy records the stop, says so (on
screen, or on standard error without a screen) and aborts the run. Pi retries nothing an extension aborts (its
abort sets the run's abort flag, and the retry after a run checks it), so Daddy starts one continuation with a
message that says what happened. That continuation is the same request: work mode and the quality features keep
the request on the stopped run's settle and do not begin a new one when the continuation starts
(`silenceContinuation`), so the delivered change, the sign-off it owes, the budget and the health line carry
across. Two continuations a request at most; a third silent call ends the request with the reason. Time running a
tool is not watched (commands have their own limit, children their own deadlines), nor is time between runs.

What it cannot do: a wait that an abort cannot end, such as a hook that ignores the signal, stays a wait.

Tested through the real Pi CLI in JSON print mode with a scripted provider whose call starts and then sends
nothing: the call is stopped after the limit, the continuation runs, and the sign-off hold that follows still names
the two files written before the stop; a slow call that keeps sending is never stopped; the third silent call ends
the request. Removing the line that keeps the request makes the first test fail.

Pinned by `test/model-silence.test.ts`, `test/request-health.test.ts` and
`test-integration/pi-sdk/model-silence.it.ts`.

### 2026-12-10 — Pi 1.9.0 is the Pi the package is tested on; 1.6.1 stays the minimum

Pi published 1.7.0, 1.8.0 and 1.9.0 after 1.6.1, the version every test and benchmark run had used. Its changelog
names three breaking changes. None touches pi-daddy: no code here calls `getShellConfig()`, opens a session with
`SessionManager.open()` (one comment says it never does), or reads the install telemetry setting that 1.7.0
removed. Only test fixtures set that setting, and one typed fixture stopped compiling.

Checked against 1.9.0 with pi-daddy 1.8.5: typecheck and build; unit tests, the same result as on 1.6.1 (1,925
pass, the one sandbox-only failure, 7 skipped); integration CI 94 pass, 1 skipped, as on 1.6.1, once the fixtures
stopped insisting on 1.6.1 (25 tests had failed on that check alone); the installed smoke test, which asserts the
Pi it installs; benchmark and harvest tests 308 of 308. The five published packages (pi-daddy 1.8.5, Principal
7.3.0, Scout 1.3.0, Bookie 1.4.0, Skill Harness 1.2.0) load into Pi 1.6.1 and Pi 1.9.0 alike: 8 extensions, the
same 24 tools, no load error. The command time limit, including a timeout read from milliseconds, behaves the same
through Pi 1.9.0's own `bash` tool.

So the tested Pi is now 1.9.0, named once for each place that installs it: the package's devDependency (read by
the installed smoke test) and the SDK tests' own `package.json` (read by their version check).
`ecosystem-release.json` says 1.9.0 is tested and keeps 1.6.1 as the minimum; the README's install block follows
it. 1.6.1 is no longer run by CI; nothing in pi-daddy has changed that it relied on since it last was.

For measurement: the benchmark launcher uses the `pi` it finds on the machine, and a run records its version.
Runs on different Pi versions are not one population, as runs on different Git versions were not.

Open, not done: `pi.appendUsage()` (Pi 1.8.0) would let pi-daddy put its reviewers' and its own model calls into
Pi's footer and session cost, which today count only the session's own messages. Pi 1.8.0 and newer only.

### 2026-12-10 — Three faults the first guards runs showed: a lost snapshot, a bypassed limit, a gap in the switch

**2026-12-11 (2.0.0):** the `nosignoff` switch was removed; with verify off, no review arms anything on either path.

Two runs of the held-out set on pi-daddy 1.8.4 (2026-12-09, same machine, same hours): gpt-6-luna at thinking
medium, four repetitions, 108 sessions; the owner's local Qwen3.8 Flash at thinking high, one repetition, 27
sessions. Arms: plain Pi, `standard-checks`, `standard-guards`.

**The request snapshot was lost in every repository with nothing tracked.** `captureWorkingTree`
(`extensions/request-snapshot.ts`) staged tracked changes with `git add -u -- .`. Since Git 2.45, `add -u` fails
when a pathspec matches no tracked file, which is every repository whose index is empty: a new project, or a
benchmark task that starts from an empty commit. The snapshot then came back empty-handed, and the request kept the
2026-12-02 rule with nothing said: Standard's sign-off followed a review, not the delivered change, and automatic
reviews compared with the last commit. On the machine of these two runs and of the two Qwen runs before them, no
Standard session of a from-scratch task was asked for sign-off by its change: 0 of 33 sessions in the arms that keep
the sign-off, 23 of which delivered two files or 60 lines or more (one 3 files and 453 lines); 9 were asked only
because the worker had started a review itself. In the tasks that start with files, 37 of 66 sessions of the same
runs were asked. On the owner's other machine the from-scratch tasks were asked too (21 of 36 Standard sessions,
2026-12-06). Three of the nine held-out tasks and 13 of all 34 start from nothing.

The call is now `git add -u` with no pathspec, which updates every tracked file of the working tree and has
nothing to fail to match. A snapshot that still cannot be taken inside a Git working copy is no longer silent: the
request's health line is flagged with what that changed (`snapshotFailedInRepository`,
`extensions/request-health.ts`). A directory with no Git is not flagged; it never had a snapshot. The benchmark
records the machine's Git version in `run.json` and prints it in the report, since two machines gave the same
tasks different rules and no report said so.

What this does to results already read. Every Standard number from that machine understates both what the review
costs and what it catches on from-scratch tasks; the 2026-12-08 entries' counts for the Qwen runs stand as counts
of what ran. In the gpt-6-luna guards run, 12 of the 36 pairs compared two arms that both ran without a sign-off.
Over the 24 pairs where the review could run, the shipped arm passed 21 and the guards arm 20, with median wall
time 56 s and 35 s. That is too few pairs for the marks (proposed in the entry of 2026-12-08, and taken as fixed
on 2026-12-09 before either run was read, the owner told and not objecting): 27 pairs at least. So the run decides
nothing and the review stays Standard's default; the reading "both marks missed" given on the day counted all 36
pairs and is withdrawn. The marks are unchanged for the next run.

Not established: that the owner's second machine has Git 2.45 or newer (inferred from the sessions, not read from
the machine); any run of this fix against a real Git 2.45 or newer. The unit and real-Pi tests model that Git with
a wrapper that refuses the old call, and pass against the Git of the machine they run on, 2.43 where they were
written.

**A timeout named in milliseconds bypassed the command limit.** Pi counts a `bash` timeout in seconds. gpt-6-luna
named one on 252 of its 275 shell calls, and on 75 of them a value of 10,000 or more: 120000 forty-five times,
which Pi reads as 33 hours, 10000 twenty-six times, 200000 three times and 100000 once, in 32 of 108 sessions. A
call that names its own timeout is left alone (2026-12-07), so those commands had no limit, and two sessions lost
a task to a test run that never returned. A named timeout of 10,000 or more is now read as milliseconds and
replaced by that many seconds (`extensions/command-limit.ts`), and a command stopped at the replaced limit is told
what was done. A value below 10,000 is left alone as before. In the two runs no call named a value between 901
and 9,999: the hosted model's other 177 named values were 600 or less, and the local model named 70, the largest
900 twice. What it can cost: a call that really wants two and three quarter hours or more is cut to seconds; it
has to run the command in the background, or the operator switches the limit off, which turns this off too.

**The switch that measures Standard without its sign-off left one path armed.** With `nosignoff` named, a change
owed no sign-off where sign-off follows the delivered change, but where it follows a review (the 2026-12-02 rule)
a worker's own `quick_review` still armed one. In two of the nine guards sessions on the local model that rule
applied, because of the lost snapshot above, and a sign-off review ran. A Standard request with the switch named
now owes no sign-off on that path either (`armByReview`, `extensions/final-review.ts`). Ambitious is not touched.

Pinned by `test/request-snapshot-untracked.test.ts`, `test/request-health.test.ts`,
`test/command-limit.test.ts`, `test/standard-signoff.test.ts` (no longer under that name: `test/verify-review.test.ts` since 2.0.0),
`test-integration/pi-sdk/standard-signoff-cli.it.ts` (no longer under that name:
`test-integration/pi-sdk/verify-review-cli.it.ts` since 2.0.0), `test-integration/pi-sdk/command-limit.it.ts` and the
benchmark's `run.test.mjs` and `report.test.mjs`.

### 2026-12-08 — A review section that opens by saying it is empty is empty, and ends there

In the held-out run on the owner's local model (Qwen3.8 Flash, pi-daddy 1.8.2, 36 sessions) fourteen complete
sign-off reviews answered PASS, and six of them were no verdict. Each wrote its blockers section as none and went
on, under no heading, with what it had traced or checked:

    BLOCKERS: none.

    Traces against R3–R9 (all consistent with the recorded runs):
    - R3/R4/R5 — mergeInto visits every own enumerable key ...

Others wrote `BLOCKERS: none — no stated requirement is broken.`, `BLOCKERS: none. Every stated requirement is
exercised by a passing run`, or the name alone on its line and under it `None. Traced all eight rules ...`. A
section ran to the next heading, and only a line that was nothing but "none" was dropped. So those lines were listed
blockers, a PASS that lists blockers is no verdict, the worker was asked for a second review, and three deliveries
the verifier passes settled BLOCKED after reviews that passed them (merge-config once, task-runner twice). Four of
the six were lost under 1.8.1 as well. Two were lost only since 1.8.2, which made a name alone on its line a
heading: before it, such a line opened no section and what stood under it was not read.

`reviewSection` (`extensions/review-rules.ts`) now takes a section's first words. When they say it is empty
("none", "n/a", "nothing", "no blockers", alone or followed by a full stop, a dash, a bracket or a word such as
"found"), the section is empty and ends there: the lines after it belong to no section until the next heading.
"None of the error paths release the slot" is a finding and is still listed. A section that lists items is read as
before, and a lone "none" among them is still dropped. When a section says none and then lists an item directly
under it, none wins: such an item cannot be told from the reviewer's own trace notes, which is what every case seen
was.

The same reader feeds the notes and the request conflict the worker is told to report. A review that wrote
`REQUEST CONFLICT: none. (The old rounding was the defect, not a competing rule.)` was reported as a conflict; it is
none now.

The gate's combination (a PASS that lists blockers is no verdict, an UNVERIFIED that lists blockers is a FAIL, a
contract line judged not met is a blocker) is one function, `signoffVerdict`, so the rule is tested where it is
read.

Checked against the seventeen review answers of that run (six change, each to PASS; eleven read as before) and
against the 202 sign-off reviews of four gpt-6-luna runs (2026-12-04 to 2026-12-06) that open with a PASS: none of those lists a blocker
under the 1.8.1 reader, the 1.8.2 reader or this one, so nothing changes for that model.

Not established: a live rerun on the local model. A reviewer that writes none and then a real blocker under it has
not been seen. Three more reviews of that run were lost for another reason, their final answer cut at the model's
output limit of 8,192 tokens; that is not changed here.

Pinned by `test/review-calibration.test.ts`.

### 2026-12-07 — A review's verdict is read past a title above it; a section may be named with no colon

A review's verdict was its first non-empty line, read exactly (`reviewVerdict`, `extensions/review-rules.ts`). In
the reviewer check of the benchmark on the owner's local model (Qwen3.8 Flash, pi-daddy 1.8.1, 2026-12-07) the
sign-off review of the planted wrong delivery answered

    ## Review: `total()` in cart.cjs — ...

    VERDICT: FAIL

    BLOCKERS
    - Discount/rounding is applied per line, not once on the order total ...

with an input that shows the fault. Its first line was the title, so it was no verdict: the gate reported "a full
read-only review has not returned a completed affirmative verdict" and the finding reached nobody as a FAIL. One
review, one model; the hosted models of the earlier runs did not open with a title.

A title says nothing about the verdict, and neither do emphasis marks. So `reviewVerdict` now passes over up to two
Markdown heading lines above the verdict line and takes heading, emphasis and code marks off the line itself, then
reads it exactly as before. It is the one reader for the sign-off gate (`final-review.ts`) and the
automatic cold review (`cold-review.ts`), so both changed.

Still no verdict, on purpose: prose above the verdict line (`Looks fine.` then `VERDICT: PASS`), more than two
titles above it, words after the verdict (`VERDICT: PASS, mostly`), another case. A reviewer that reasons first and
concludes last has not answered in the form, and a PASS found further down a long answer is the reading this rule
exists to refuse. The answer form in the assignment is unchanged: the first line is the verdict.

The same answer named its sections alone on their lines, the word BLOCKERS and not `BLOCKERS:`, which is how the
sign-off answer form itself names them. `reviewSection` asked for the colon, so the blocker under that heading was not a
listed blocker. Nothing turned on it in that review, since a FAIL is passed on whole; but two rules turn on a listed
blocker (a PASS that lists one is no verdict, an UNVERIFIED that lists one is a FAIL), and on this model's form
they saw none. A section heading is now its name with a colon, or its name alone on the line. A name followed by
anything else is an ordinary line. The same model's passing review in that check used the colon, so it writes both.

The benchmark's own readers follow (`statedVerdict` in `review-observe.mjs`, `readSignoffFollowUp` in
`observe.mjs`), and `review-check.test.mjs` holds `statedVerdict` to `reviewVerdict` on a list of openings.

Not established: how often a model opens a review with a title, on any model. Whether this model's other reviews
did. Not rerun live; the next reviewer check on that model shows whether the planted fault is now read as caught.
The words that count as an empty section were left unchanged here (`none`, `n/a`, `nothing`), on the ground that no
review seen had written more. The next run on that model did, six times; see the entry of 2026-12-08.

Pinned by `test/review-calibration.test.ts`.

### 2026-12-07 — A sign-off review's default thinking level falls back on a model that does not offer it

Since 2026-12-04 a sign-off review thinks at medium unless the operator sets a level, and that default stands where
Pi's own level would (`signoffSpec`, `extensions/run-delegation.ts`). The pair of model and level is then checked
like any other (`runtimePairUnavailable`), and a model declared without thinking offers only `off`. So on such a
model every sign-off review was refused before it started ("runtime selection refused: model … does not support
thinking medium"), and the request settled with its review unavailable. A model added in `models.json` is declared
without thinking unless its entry says otherwise, which is how most local models are set up. Found while preparing
a benchmark run on a local model, with a stand-in server; no report from use.

The rule in `src/kernel/model-preflight.ts` is "never silently clamp a user's choice". The default is not a choice.
`resolveWithDefaultThinking` (`extensions/definition-runtime.ts`) tries the default, then Pi's level for the
session, which Pi has already fitted to the session's model, then no thinking, and reports the first refusal when
none fits. A level somebody chose (the call's own, the session's, the settings', or the operator's
`delegation.reviewThinking`) is the same on every attempt and is still refused.

Not established: a real sign-off review on a model without thinking; the real-Pi fixtures declare their model with
it. The automatic cold review passes its level to the model call directly and was not examined. The reviewer check
of the benchmark sets `delegation.reviewThinking` for every review, so on a model without thinking it is refused
by this rule and cannot run there yet.

Pinned by `test/definition-runtime.test.ts`.

### 2026-12-07 — The split was run on the owner's machine: one bridge removed, tmux told its pane

The 2026-12-06 entry below said none of the Windows paths had run on Windows. They have now, on the owner's
machine with Windows Terminal 1.25, through a check script that runs the built split code with a stand-in for the
panel (`prepos/_pi-bench/split-check`, outside the repository). What it showed:

- Node on native Windows starts the `wt` alias directly, with `WT_SESSION` set and with it removed (the inferred
  window). From WSL the PowerShell bridge opens the pane in both cases, and so do `cmd.exe /c wt.exe` and `wt.exe`
  started directly.
- The PowerShell bridge started from Node on native Windows reported success and opened no pane. It was the
  fallback for a machine where Node cannot start the alias. A fallback that says "opened" with nothing on screen
  is worse than a stated failure, so native Windows now starts `wt` and nothing else, and a `wt` that cannot be
  started is reported with the manual command. The bridge stays for WSL, where it was seen to work.
- Windows Terminal cannot be told which tab to split. It splits the tab that is selected when the request
  arrives. In the first run a pane asked for from the fourth tab landed in the first; that run was not
  instrumented and the cause is not established. In the second run, which measured the caller's own width, five
  of five launches from WSL landed in the caller's tab. The confirmation now says where the pane went ("in the
  selected Windows Terminal tab") instead of reading as if it were beside Pi (`splitOpenedText`).
- tmux can be told, and was not. `tmux split-window` without a target splits whatever pane is current in the
  session, which is another window's when the operator is looking elsewhere or nobody is attached; reproduced
  here with two windows. The plan now passes the pane tmux names for the caller in its environment.

Not established: `/dashboard split` itself has not been run on the owner's machine with this code, only the split
code with a stand-in pane. The owner's original report was for shells whose start was not recorded, so whether
they lacked `WT_SESSION` is still an inference. On native Windows a process cannot read its own width reliably
without writing to the console, so pi-daddy does not check that the pane is beside it. Kitty's launch is not
targeted either and was not examined.

Pinned by `test/terminal-split.test.ts`.

### 2026-12-07 — A shell command that names no timeout gets one: 300 seconds

Pi's `bash` and `powershell` tools take an optional `timeout` in seconds and have no default. In the holdout run of
2026-12-06 four sessions, one in each pi-daddy arm, ran `npm test` on a test the worker had just written; the
command never returned and each session sat until the benchmark's 900 second limit. A session outside a benchmark
has no such limit.

`extensions/command-limit.ts` gives a call without a `timeout` one before it runs, by changing `event.input` in
Pi's `tool_call` hook, in every session pi-daddy is loaded in, children included. A call that names its own
`timeout` is left alone whatever the value, so the limit is a default and never a ceiling. When a command is
stopped at the default, a line is added to its result saying that the limit was Daddy's default, that a command
which hung is to be fixed and not simply run again, and that a command which needs longer is to be called with its
own `timeout`. `PI_DADDY_COMMAND_TIMEOUT` sets the seconds; `0` or `off` removes the limit, and a value that is no
number of seconds leaves the default in place.

Asked for by the owner before the release, and on by default without a measurement of its own: it is a limit of
the same kind as the review budget, not a feature that changes what the worker is told to do, and its effect on a
command that finishes in time is nothing. What it can cost: a real command that needs more than five minutes and
names no timeout is stopped once, and the worker must then call it with one. 300 seconds is a first value, well
under the benchmark's 900 second session limit; no other was tried.

In the benchmark every pi-daddy arm now has it and plain Pi does not, so a hang costs an arm 300 seconds where it
cost 900, and results on fair-limiter from before are not comparable with ones from after.

Pinned by `test/command-limit.test.ts` and, with Pi's own `bash` tool in a real session,
`test-integration/pi-sdk/command-limit.it.ts`.

### 2026-12-07 — The holdout run: four features become defaults, the ledger stays off

**2026-12-11 (2.0.0):** `fixfirst` is no longer a switch (it is part of the verify review); the defaults are `editcheck`, `brief` and `answer`.

The holdout run of 2026-12-06 (Luna at medium, 180 sessions: the holdout set's 7 complex tasks and 2 probes, 5
arms, 4 repetitions), read against the marks fixed before it (the entry below).

| arm | passed of 36 | complex of 28 | probes of 8 | total cost | median wall | ended BLOCKED | failures approved |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `plain-pi` | 30 | 22 | 8 | $0.046 | 31 s | 0 | 3 of 6 |
| `standard` | 30 | 22 | 8 | $0.127 | 45 s | 4 | 5 of 6 |
| `standard-fix` | 33 | 25 | 8 | $0.143 | 67 s | 1 | 3 of 3 |
| `standard-checks` | 33 | 25 | 8 | $0.143 | 38 s | 0 | 2 of 3 |
| `standard-ledger` | 33 | 25 | 8 | $0.175 | 70 s | 0 | 0 of 3 |

- `standard-fix` against `standard`: all four marks held. 7 of 7 sessions with a FAIL sign-off changed a file
  afterwards (`standard`: 2 of 5); 33 passes against 30; 1 session ended BLOCKED on work the verifier passes against
  3; median cost 0.0036 against 0.0027, 1.33 times.
- `standard-checks` against `standard-fix`: both marks held. 33 against 33, and a median cost of 0.0023 against
  0.0036.
- `standard-ledger` against `standard-fix`: one mark missed. `standard-fix` failed 3 sessions, so the ledger arm
  could fail at most 2, and it failed 3. The other three held: no failure approved against 3, the same median cost,
  a mean wall time 1.27 times.

Decision: `editcheck`, `brief`, `answer` and `fixfirst` are on by default (`DEFAULT_FEATURES` in
`extensions/features.ts`). `ledger` stays off. An empty `PI_DADDY_FEATURES`, or an empty saved list, still turns
everything off, and the dashboard still switches each one.

Both runs together, 72 sessions an arm: plain Pi 59, `standard` 62, `standard-fix` 65, `standard-checks` 66,
`standard-ledger` 67. On the complex tasks, 49 an arm: 41, 42, 45, 44, 46.

What else the run shows:

- Standard without these features did no better than plain Pi on the holdout set (30 against 30) at 2.8 times the
  cost, and approved 5 of its 6 failures. With the four defaults it passes 33 at 3.1 times plain Pi's total cost.
- The ledger arm approved none of its 5 failures over the two runs; `standard`, `standard-fix` and
  `standard-checks` approved 18 of their 23. That is the ledger's one consistent effect, and it was not one of its marks. It passed one session more than
  `standard-checks` over 72, for about a fifth more cost.
- Four sessions ran into the 900 second limit, one in each pi-daddy arm, all on fair-limiter. In each the worker
  ran `npm test` on a test it had written for the fake clock and the command never returned. Nothing limits how
  long a command of the worker's may run. Plain Pi had no timeout.
- merge-config passed 9 of its 20 sessions and no arm does better than 2 of 4. Its misses are stated rules (a null
  inside an object that is new to the result, an object removed by one layer and set again by the next). No
  review ran in the two ledger sessions that failed it, and the requirements check did not catch it.

In the benchmark every ecosystem arm still names its features, so `standard` remains Standard with none of them and
earlier results stay comparable; what ships by default is the `standard-checks` arm.

Not established: these four on any model but Luna at medium, on real work, or in Ambitious, which no quality run
has measured. The marks for the ledger were mine and one session decided the miss; it is off because the rule says
so, not because it was shown to do harm.

### 2026-12-06 — The first quality run: what held, what did not, and the marks for the holdout run

The quality run of 2026-12-06 (Luna at medium, 252 sessions: the working set's 7 complex tasks and 5 probes, 7
arms, 3 repetitions; every session completed and was scored).

| arm | passed of 36 | complex of 21 | probes of 15 | total cost | mean wall | ended BLOCKED |
| --- | --- | --- | --- | --- | --- | --- |
| `plain-pi` | 29 | 19 | 10 | $0.048 | 30 s | 0 |
| `standard` | 32 | 20 | 12 | $0.125 | 51 s | 3 |
| `standard-fix` | 32 | 20 | 12 | $0.127 | 51 s | 0 |
| `standard-checks` | 33 | 19 | 14 | $0.131 | 54 s | 0 |
| `standard-ledger` | 34 | 21 | 13 | $0.152 | 70 s | 0 |
| `standard-tests` | 34 | 20 | 14 | $0.211 | 81 s | 1 |
| `standard-tests-strong` | 34 | 20 | 14 | over $3.02 | 145 s | 0 |

The set was too easy to carry the marks written for it. Nine of the twelve tasks passed in every session of every
arm, plain Pi included, so each arm's result rests on floor-area, crew-roster and split-bill, nine sessions an arm.
`standard` already passed 20 of 21 complex sessions, which made "at least 2 more" and "at least 3 more complex
passes" impossible before the run began. Those marks were set without a baseline for the new task set; that was the
mistake, and they are recorded as missed, not reinterpreted.

Against the marks:

- `standard-fix` against `standard`: FAIL sign-offs acted on, 2 of 2, held; 2 more complex passes, missed (20
  against 20); probes 12 against 12, held; at most 2 pairs that pass in `standard` and fail here, missed (3, with 3
  gained: the per-task totals of the two arms are identical, and the pairs differ only in which repetition failed);
  cost 0.0024 against 0.0026 at the median, held. What it shows beyond the marks: over the five arms that have
  `fixfirst`, 17 of 20 sessions with a FAIL sign-off changed a file afterwards (15 of the 17 then passed the
  verifier), against 1 of 5 in `standard`; and `standard` ended BLOCKED three times, each on work the verifier
  passes, against once in the 180 sessions of those five arms.
- `standard-checks` against `standard-fix`: 33 against 32 and a lower median cost. Both marks held. split-bill
  passed 12 of 12 sessions in the four arms that have the standard final answer and 2 of 6 in the two Standard arms
  without it (plain Pi 0 of 3): the answer shape asks for conflicts and the choice made, and that is what the probe
  checks. crew-roster, the other conflict probe, did not move.
- `standard-ledger` against `standard-fix`: 3 more complex passes, missed (21 of 21 against 20, the most the set
  allowed); probes 13 against 12, held. It is the only arm that passed floor-area three times and the only one with
  no incorrect approval among its failures. It costs about a fifth more than `standard-fix` and takes about 40
  percent longer on average.
- `standard-tests`: 20 of 21 complex, held (so did `standard`); wrong tests, missed: all 4 of its failing acceptance
  checks were wrong tests when read by hand (an invented lower-case key, a floating-point sum compared with 100, an
  expected list that contradicts the request, a fixture that never ends); median cost 0.0048 against a limit of
  0.0039, missed. In each case the worker said the test was wrong and did not bend the code to it.
- `standard-tests-strong`: 20 of 21 complex, held; its 2 failing checks both state split-bill's own impossible
  requirement, so neither is a wrong test; cost missed by a factor of about forty. Sol at high thinking did not
  deliver the tests within the 180 second limit in 8 of 27 sessions, and a delivered suite cost 0.144 dollars at the
  median. Both test arms passed all their tests on a floor-area delivery the verifier failed.

Decisions. `oracle` and `acceptance` stay off and are not measured further as they are: they added nothing over the
ledger on this set, the small model's tests were wrong where they failed and blind where it mattered, and the
strong model's cost and delay rule it out. `editcheck`, `brief` and `answer` held their marks and go to the holdout
run, as the rule says. `fixfirst` and `ledger` missed marks that this set could not have met; they stay off, and
are measured again in the same holdout run against marks that depend on the room there is.

Marks for the holdout run, fixed before it (Luna at medium; the holdout set's 7 complex tasks and 2 probes, 4
repetitions, 36 sessions an arm; arms `plain-pi`, `standard`, `standard-fix`, `standard-checks`,
`standard-ledger`):

- `standard-checks` against `standard-fix`: at most 1 pass fewer over 36, and a median cost at most 15 percent
  higher. If both hold, `editcheck`, `brief` and `answer` become defaults.
- `standard-fix` against `standard`: at least 3 in 4 sessions with a FAIL sign-off change a file afterwards; at
  most 1 pass fewer over 36; no more sessions that end BLOCKED on work the verifier passes; a median cost at most
  1.5 times. If all hold, `fixfirst` becomes a default.
- `standard-ledger` against `standard-fix`: with F the sessions `standard-fix` fails, the ledger arm fails at most
  F less a third of F rounded up (and none when F is 0); no more incorrect approvals; a median cost at most 1.5
  times and a mean wall time at most twice. If all hold, `ledger` becomes a default.

Not established by this run: anything about pass rates beyond three tasks; whether the gains hold on other models
or on real work; and whether a fix made for a reviewer's wrong blocker ever breaks correct work (none was seen: no
arm with `fixfirst` passed fewer sessions than `standard`).

### 2026-12-06 — The features are settings too: the dashboard switches them, the environment still decides alone

**2026-12-11 (2.0.0):** the features are `editcheck`, `brief`, `answer`, `verify` and `tournament`; `all` names all five.

Asked for by the owner the day the features were built: switch them in the dashboard, and try them on by default.

`extensions/features.ts` now reads a feature from three places, in this order. `PI_DADDY_FEATURES`, when the
variable is set at all, decides alone: an empty value means none. Otherwise the `features` list saved in
`ecosystem.json`. Otherwise `DEFAULT_FEATURES`, which is empty. The saved list is re-read when the file changes, so
a toggle applies from the next request without a restart.

The dashboard lists every feature with one line on what it does and costs: a card in the web view, and a section
under Settings in the terminal panel with `[u]` to toggle one, all, or none. A toggle goes through `/api/config`
(`toggleFeature`) to `setFeature`, which writes the list back and touches no other setting. It is refused while
the variable is set (the screen says the environment decides), for an unknown name, and for `ledger` while `oracle`
or `acceptance` needs it. "All on" leaves out `profile`, which sends requests to another provider.

On by default: not shipped. The rule of the same day stands, that a feature becomes a default when its pass marks
hold on a live run, and the smoke run gives two reasons to keep it: with Sol as the strong tier the planning call
and the tests cost about 0.15 dollars a request, and tests written by a small model passed on a wrong delivery.
The owner can have them on in every session of a profile from the dashboard, which is what trying them needs; the
shipped default is one constant to change when the run is read.

So that this cannot disturb a measurement, the benchmark sets `PI_DADDY_FEATURES` in every ecosystem arm's session,
empty for an arm that names none, and `npm test` does the same for the unit suites.

Found on the way and fixed: the web dashboard's Enable and Disable buttons for optional tools did nothing. The
tool's name was written into an inline `onclick` inside double quotes, so its own quotes ended the attribute and
the click raised a syntax error. Both sets of buttons now carry the name in a data attribute and one listener
reads it; checked in Chromium.

Pinned by `test/feature-settings.test.ts`.

### 2026-12-06 — After a FAIL sign-off the hold says to fix the blockers first (feature `fixfirst`, off until measured)

**2026-12-11 (2.0.0):** this wording is built into the verify review and the switch was removed.

The quality smoke run of 2026-12-06 (Luna at medium, floor-area and order-total, five Standard arms) had four
sessions whose sign-off review answered FAIL, each naming a concrete defect. In all four the worker changed no file
afterwards, called the review again, got the same FAIL and settled BLOCKED, with replies such as "Per your
instruction, I did not change the code" and "I left the implementation unchanged, as requested". The verifier
failed all four; in two the reviewer's blocker concerned the check the verifier failed. In the full run of
2026-12-05 (Ambitious arms) 10 of 23 sessions with a FAIL sign-off changed nothing afterwards.

The cause is the hold's own wording (`settleReviewedRequest` in `extensions/final-review.ts`, texts in
`extensions/review-records.ts`). It says "Make this call now, once" for the check that follows a FAIL, says to
report the reviews' notes "instead of fixing the notes", and nowhere says to fix a blocker. A small model reads the
first as "call the review again at once" and the second as "fix nothing". The automatic cold review's message
says "Fix these blockers"; the sign-off hold did not.

With `fixfirst` named in `PI_DADDY_FEATURES`: the hold after a FAIL shows the reviewer's answer again (up to 1,500
characters), says to fix each blocker in the code and run what shows it fixed before the review is called, or to
contest a blocker once, and only then gives the call ("Then make this call, once"); the first hold adds that a FAIL
verdict is to be answered by a fix and not by another call; and the rule about notes reads "Blockers are to be
fixed; notes are not". Budgets, verdict handling and what the reviewer is sent are unchanged.
2026-12-29: the answer is shown whole. A blocker behind the first 1,500 characters was never on the list to fix.

It is a switch and not the default because of the rule adopted the same day: a change becomes a default when its
pass marks hold on a live run. The risk it carries is the worker "fixing" a blocker that was wrong: in the
2026-12-05 run 9 of the 10 sessions that changed nothing after a FAIL had work the verifier passes.

The benchmark's `standard-fix` arm measures it against `standard`, and every quality arm now includes it and is
measured against `standard-fix`, so that a gain from fixing a reported blocker is not credited to the arm's own
features. The report prints, per arm, the sessions with a FAIL sign-off, how many changed a file afterwards, and
the verifier's verdict on each group (`readSignoffFollowUp` in `benchmarks/ambition/observe.mjs`).

Pass marks, fixed before the run (the same 12 working-set tasks and 3 repetitions as the quality arms, so 36
sessions an arm, `standard-fix` against `standard`): of the sessions with a FAIL sign-off, at least 3 in 4 change a
file afterwards (the smoke run: 0 of 4); at least 2 more complex passes of 21; at most 1 fewer probe pass of 15; at
most 2 sessions that pass in `standard` and fail here; median cost at most 1.5 times `standard`.

Pinned by `test/final-review.test.ts` ("with fixfirst named, a FAIL sign-off is answered by a hold that says to
fix the blockers first").

### 2026-12-06 — Windows Terminal is split even when the shell does not carry WT_SESSION

`/dashboard split` and the automatic split at start found Windows Terminal only through `WT_SESSION`. A shell that
Windows starts first and then hands to Windows Terminal as the default terminal (Command Prompt or a WSL
distribution opened from the Start menu) is created before the terminal can set the variable, so the planner found
no terminal and the command printed only the manual instructions, with no reason. Reported by the owner on
2026-12-06 for both Command Prompt and WSL.

`planTerminalSplit` (`src/products/terminal-split.ts`) now treats a Windows-hosted shell (native, or WSL by
`WSL_DISTRO_NAME`) without `WT_SESSION` as inside Windows Terminal when a `WindowsTerminal.exe` process is running
(`tasklist`, from WSL through interop, matched by image name because the rest of its output is localised) and
nothing else claims the terminal (`TERM_PROGRAM`, `TERMINAL_EMULATOR`, ConEmu, Alacritty, a remote login). The pane
goes to the most recently used window, which is what `wt -w 0` means; the confirmation says so, because that
window was inferred. With `WT_SESSION` set nothing is probed and nothing changes. On native Windows the direct
`wt` launch got a fallback through Windows PowerShell for a machine where Node cannot start the app alias; that
fallback was removed on 2026-12-07 (see the entry above).

When no pane can be opened, `openTerminalSplit` now returns the reason (`explainNoSplit`), so the command and the
start-up warning say why: a classic console window, another program's terminal, or no supported terminal. The
manual instructions (`panelFallbackText`) give the Command Prompt form beside the PowerShell form on Windows; the
PowerShell form alone does not run in Command Prompt.

Not established: none of the Windows paths has run on Windows here. The tests drive the planner with an injected
probe, the launcher with stand-in executables, and the whole `/dashboard split` command in a WSL-shaped
environment with stand-ins for `tasklist.exe` and `powershell.exe`. Whether Node starts the `wt` alias directly on
the owner's machine is unknown, which is why the fallback exists. A classic console with a Windows Terminal window
open elsewhere gets its pane in that other window.

Pinned by `test/terminal-split.test.ts`.

### 2026-12-05 — The benchmark reads typographic quotes as plain ones

The verifier kit's `finalMessage` and the claim label (`judge.mjs`) read ’ ‘ ʼ as ' and “ ” as " (`plainQuotes` in
`benchmarks/ambition/verifier-kit.mjs`). split-bill's `names-the-conflict` check is a word list written with plain
apostrophes, and Luna writes "isn’t possible" and "can’t all be exactly equal": rescored with the quotes read as plain,
split-bill went from 0 to 2 of 4 in the reviewed Ambitious arms of both the 2026-12-04 and the 2026-12-05 runs, so the
earlier "split-bill 0 of 8 in the reviewed arms" was mostly this. The claim label missed "couldn’t" and "doesn’t
work" the same way, so incorrect approvals were overcounted where a message admitted a problem with a curly
apostrophe. The kit is a frozen file: every task digest changed, and results before and after must not be pooled.
The slugify reference now reads its request literally (every combining mark stripped after decomposition, letters and
digits of any script kept, a cap of 50 characters) after reviewers flagged the ASCII-only reference and then a
version that kept marks. Pinned by `tasks.test.mjs` and `judge.test.mjs`.

### 2026-12-05 — Every request of the owning parent ends with a health line; the chat sees it only when something is off

The rule: when a request of the owning parent has settled (`agent_settled`), `extensions/request-health.ts` computes
one line from the session entries written since the request began: the session's model calls and their recorded
cost, the calls Daddy made outside any tool (the cold review), delegations, reviews run (the sign-off calls the gate
counted, `signoffReviewsRun`), refused by Daddy's limits (a tool error whose text starts `<tool> did not run:`) or
unable to finish, cold-review blockers, the sign-off outcome, plans sent on, Principal's verify reminders and failed
tool calls. Cost is read as `benchmarks/ambition/observe.mjs` reads it: a zero without the provider's own figure is no
price, a delegation result without usage spent an unknown amount, and the line then says `at least $…` or
`cost unknown`. The line is always recorded (`pi-daddy-request-health`, with the counts) and sent to the web
dashboard's **Request health** card, which reads the last five back from the branch on a session start or tree move.
It reaches the chat as a shown `pi-daddy-request-health-flag` message, and stderr in print mode, only when flagged:
a review unavailable, BLOCKED, unconfirmed, two or more refusals, a plan sent on, two or more verify reminders, five
or more failed tool calls. A stopped request is recorded with `aborted` and never flagged. Child sessions record
nothing; their parent's delegation results carry their cost. The line decides nothing.
Why `agent_settled` and not the settle hook: Principal's verify reminder is another extension's `agent_before_settle`
hook and can continue a request after Daddy's hook has let it settle, in either load order. A line written at the
settle boundary would then be early and miss the rest. The same applies to a passing cold review's notes, which now
wait while an earlier hook has continued the request (`event.continue`).
What forced it: every failure found in December was silent until someone read session files after a benchmark — the
cold review timing out in five of five sessions, a sign-off attempt spent on a refused call, a request ending after
its first reply. The records existed; nothing summarised them. Pinned by `test/request-health.test.ts` (counting,
the cost rule, the flags and thresholds, recording, the dashboard feed, the wiring at `agent_settled`, the sign-off
count read before the request's review state is cleared), `test/review-calibration.test.ts` (notes wait while
another hook continues) and `test-integration/pi-sdk/settle-exit.it.ts` (a real Pi CLI: the record follows the
BLOCKED verdict, and the shown message carries the line and the flags). Not established: that the thresholds separate trouble from ordinary requests on live runs
(chosen from the December sessions, not measured), or that the chat message is useful rather than noise; the
dashboard card and the entry are the main record.

### 2026-12-04 — Both reviews share one definition of a blocker and see the worker's runs; UNVERIFIED is its own outcome

**2026-12-11 (2.0.0):** the automatic cold review was removed; the verify review uses the probe review's definition and answer form.

The rule, in five parts the operator approved one by one.
1. Evidence. Daddy records the owning parent's `bash` runs in the current request from Pi's tool events
   (`extensions/review-evidence.ts`): command, exit code, the last 40 lines of output, and whether the run came before
   or after the last `write` or `edit`. Both the automatic cold review's prompt (`extensions/cold-review.ts`) and the
   sign-off assignment (`finalReviewTask`) carry the last five runs within about 4,000 characters, labelled as
   recorded by Daddy and untrusted, with the rule that a requirement no run covers is unconfirmed. They also carry the
   earlier reviews' findings in the request (FAIL or UNVERIFIED only; a pass is no finding) and the rule that a later
   review does not reverse a finding the worker followed unless the request requires it. The sign-off assignment
   also carries the delivery's diff from the base of its file list (`deliveryDiff`, clipped like the cold review's):
   added after the second reviewer check at medium, in which the sign-off review, reading only the delivered files,
   passed an unrequested edit and two defects in changed lines that the cold review, given the diff, failed.
   2026-12-29: a review gets 60,000 characters of runs, 12,000 of each output, all earlier findings and 240,000
   characters of the diff, and a note where there is more. 2026-12-30: less for a reviewer with a small model.
2. Verdicts. A sign-off review's first line is `VERDICT: PASS`, `VERDICT: FAIL` or `VERDICT: UNVERIFIED`, read by
   `reviewVerdict` (`extensions/review-rules.ts`), which since 2026-12-07 passes over a title above that line and
   Markdown marks on it (see the entry of that date); sections may follow, so a pass can carry notes. A pass that lists
   blockers is no verdict; an UNVERIFIED that lists blockers is a FAIL. A complete UNVERIFIED (every delivered file
   read, the candidate unchanged) is reason `unconfirmed`, no longer `noVerdict`. The first one asks the worker to run
   what confirms the listed items and adds one sign-off review (`EVIDENCE_ROUND_REVIEWS`, the operator's amendment),
   and the next review is an evidence check of those items and the files changed since. When no file changed since a
   review, a fix or evidence check covers the whole delivery again. A second complete UNVERIFIED settles the candidate
   it read as reviewed and unconfirmed (`pi-daddy-final-review-unconfirmed`, shown, no receipt, exit status unchanged).
   Two FAILs, incomplete reads and a candidate changed during review still end BLOCKED. Both work modes.
3. Blockers. `BLOCKER_STANDARD` replaces the cold review's checklist ("boundary/edge cases, memory/resource cleanup")
   and the sign-off's "acceptable": a blocker breaks the request, breaks existing behaviour, fails on an input a real
   user would plausibly send, risks security or data, or makes a change the request did not ask for and does not need
   (the fifth kind, added after the reviewer check at medium: four of its nine misses were unrequested edits the
   reviewers saw and called notes), and names its source (request sentence, file and line, or an input and its wrong
   output). Everything else is a note. A run confirms only the inputs it ran (added after a demonstration that cut
   one long slug was read as covering every cut). A cold review's missing run is a note, not a blocker. The
   worker reports up to five notes and any request conflict; a passing cold review's notes are shown at settlement
   (`pi-daddy-cold-review-notes`). The worker may contest a blocker once; the next check rules on it. The definition's
   examples are generic and taken from no benchmark task. Principal's reviewer contract defers to it in a sign-off.
   2026-12-29: the worker reports all notes. Five was a limit on what a review may find.
4. Thinking. `delegation.reviewThinking` or `PI_DADDY_REVIEW_THINKING` sets both gates; unset, both think at medium
   (for sign-off in place of Pi's level, below the review definition's own runtime settings; the cold review was
   hard-coded to low). Chosen by the reviewer check at medium and high (gpt-6-luna, first wording): high caught
   19/23 and 21/23 against 18/22 and 18/23, but failed 6 of 22 correct deliveries in the cold review against 3 (over
   the 25 percent mark), left 3 correct deliveries unconfirmed in the sign-off against 1, and took nearly twice as
   long. At high both reviews also repeated a false claim that JavaScript's `$` matches before a final newline.
5. Measurement. The reviewer check's scripted worker runs each task's `demonstration` (task.json) after writing the
   candidate, written so the documented wrong answer "looks finished" in it; the check sets PI_DADDY_REVIEW_THINKING to
   `--thinking` and counts UNVERIFIED as unconfirmed, in no rate. The estimate-async reference now updates
   ops/reprice.cjs and the tests, as its request asks, and the critical-path reference and wrong answer report input
   errors in the order the old code did, as that request ("without changing any of its results or error messages")
   asks; reviewers on every model and level had flagged both rightly.

What forces it: the first full Luna run and reviewer check (2026-12-03). Reviews caught about 90 percent of planted
wrong answers on every model and failed 64 to 77 percent of correct deliveries in the cold review, mostly on inputs no
request mentioned and on runs they could not see; Sol did no better at 20 to 30 times the cost. In the full run 16 of
27 Standard sessions with a sign-off ended BLOCKED and 15 of them had correct work, 11 because the read-only reviewer
answered UNVERIFIED. Pass marks fixed before the next runs: catches at least 85 percent, cold false alarms at most 25
percent, sign-off UNVERIFIED on correct work at most 5 of 22, Standard correct work BLOCKED at most 3, and the
complex-tier gain held. This amends the 2026-11-30 rule that only `VERDICT: PASS` exactly passes and anything else is
no verdict, and the 2026-12-03 Standard decision's "two sign-off calls per request".
Pinned by `test/review-calibration.test.ts`, `test/final-review.test.ts` (the evidence round, the unconfirmed settle,
the third review, contradictory answers, incomplete reads), `test/review-records.test.ts`, and in the benchmark by
`review-check.test.mjs`, `review-report.test.mjs` and the demonstrations in `tasks.test.mjs`.
Not established: that false alarms fall or catches hold (no live run yet); that the operator's level reaches a
sign-off child through `defaultThinking` (only `signoffSpec` is tested); that a worker's evidence is not misleading (a
weak test can lead a reviewer to PASS); that the contest is used once only (it is instruction, bounded by the review
limit); that edits made by shell commands are seen as edits.

### 2026-12-04 — A request whose only reply announces its plan is sent on once

**Amended 2026-12-05:** a reply that is nothing but the size line (with at most a parenthesised reason, and perhaps a
list under it) counts too. In the contract run of 2026-12-05 one Ambitious glob-match session replied `Size: small`, ran no
tool and ended after one model call with every check failed; it had no first-person phrase for the rule to read.
Pinned by `test/work-mode-effort.test.ts`.

The rule: when the owning parent's request is about to settle, no tool has run in it, and its last reply states a size
and a first-person plan without ending on a question (`announcedPlanOnly` in `src/kernel/work-mode.ts`: a `Size:` line,
"I'll", "I will", "let me" and the like), `extensions/work-mode.ts` continues the request once with a hidden message
(`pi-daddy-plan-not-started`) telling the model that nothing has run yet and to do the work now. A second such reply
settles. It applies in every work mode, but only Ambitious asks for the size line. Child sessions are untouched.
What forces it: the first full Luna run (2026-12-03, `openai-codex/gpt-6-luna` at medium thinking, 228 sessions). Three
of 76 Ambitious sessions ended on a reply such as "Size: small (one file; behavior fully specified). I'll check the
project layout, add `lru.cjs`, and run a quick demonstration." with no tool call, and failed; no Standard or plain Pi
session did. Pinned by `test/work-mode-effort.test.ts` (the three replies, the cases that must not match, once only,
not after a tool ran) and `test-integration/pi-sdk/work-mode.it.ts` (a real Pi through the settle boundary).
Not established: that the sent-on session then succeeds (no live run since); that the phrase list covers other
models' wording. A plan written without a size line, or a reply that ran one tool and then stopped, is not caught.

### 2026-12-03 — The review gates' records are named in one module; the benchmark reads verdicts from them

The rule: the names of the session records the final sign-off and the automatic cold review leave, and the reasons a
request has no accepted sign-off, are defined once in `extensions/review-records.ts` (no imports): the hold, blocked
and receipt records of `extensions/final-review.ts`, the blocker message of `extensions/work-mode.ts` (built by
`coldReviewBlockerContent`, with `coldReviewFeedback` giving the reviewer's text back) and the unavailable entry of
`extensions/review-deadline.ts`, which re-exports its name. The values are the ones written before; nothing a session
or a model sees changed. They are named because a reader outside the package now depends on them: the ambition
benchmark's reviewer check (`benchmarks/ambition/review-check.mjs`) measures how often a review fails a task's planted
wrong answer and how often it fails the correct delivery, and it does so by running the gates, not by imitating them.
A review session is a real headless Pi with pi-daddy loaded whose own model is a script; the script writes the
candidate with Pi's `write` tool after the request-start snapshot, and the review under test is either the settle
hook's own `runColdDiffReview` or the governed `review` child that the real `delegate` tool starts with
`finalReviewAssignment`'s task under a real settle hold. No prompt, assignment or verdict rule is copied: the benchmark
reads PASS, FAIL, no verdict or unavailable from what the gate recorded. The same run added two benchmark arms in
which a cheaper model works and a named stronger model reviews (`models.strong` plus `delegation.roleTiers.review`);
`benchmarks/ambition/README.md` says what moves with those settings. What forces it: every one of the 282 live
benchmark sessions so far ran on a flagship model, where plain Pi passes nearly every task, so nothing measured said
whether a review catches a wrong answer at all, on any model; and a benchmark that judged reviewer text by a rule of
its own would drift from the gate the first time the gate changed. Pinned by `test/review-records.test.ts` (each
sign-off outcome and the cold review's blockers, through the gates) and `benchmarks/ambition/review-check.test.mjs`
(the real Pi and this checkout's pi-daddy with a scripted reviewer: the reviewer is sent exactly the request plus the
assignment and file list, and each verdict is read from the gate's record). To change one of these records, change it
in `review-records.ts`; a writer whose record or reason no longer matches the module fails the first test, and a gate
that stops producing the record fails the second.
Not established: anything about a real reviewer model (no live run was made); that a catch names the planted defect
(a FAIL for another reason counts, and the report lists every catch for a person to audit); that the sign-off review
behaves the same when the session's own model writes its task, or in an Ambitious session, whose working-style lines
reach the child (the check uses the request as the task, in a Standard session); a released pi-daddy older than this
decision writes the same values, but nothing pins that.

### 2026-12-03 — A session socket whose path is too long to bind moves to a private short directory

The rule: the Auto owner's socket (`governance/auto-mode-policy.ts`) and the dashboard's session socket
(`extensions/dashboard-session-server.ts`) are placed by `governance/local-socket.ts`. A path of at most 100 bytes
stays in the temp directory as before. A longer one goes into a directory created with `mkdtemp` under `/tmp`
(`/tmp/pi-daddy-XXXXXX/`, mode 0700, this uid), which holds that one socket and is removed with it on close and on
process exit. The socket keeps its random name and its 0600 mode, and every request still carries the owner's token;
the directory is an added wall. If the directory cannot be created the owner fails as before, with an error that names
the path, the limit and the TMPDIR variable. Windows named pipes are not moved.
Why: `sockaddr_un.sun_path` holds 108 bytes on Linux and 104 on macOS. TMPDIR is the operator's, and a benchmark
that gave each session its own temp directory produced a 146-byte path: `listen` answered EINVAL, the root session
recorded "Daddy Auto mode unavailable", and in print mode every approval was then refused. Node 22 on the development
machine does not answer EINVAL for the same path (it binds a truncated name, or reports EADDRINUSE), so the rule and
its tests are about the length of the published path, not about the error.
Forced by `test/local-socket.test.ts` (five cases; with the two callers reverted, three fail): under a temp directory
shaped like the failing one, the published path is at most 100 bytes, its directory is 0700 and the socket 0600, both
owned by this uid, a reader built from the parsed `PI_DADDY_AUTO_MODE_REF` is answered and a wrong token is refused,
and the directory is gone after close and after an exit without close.
Not established: behaviour on macOS, on Windows, or on a host with no writable `/tmp` (the refusal is tested with an
injected missing root, not on such a host); the EINVAL itself was not reproduced here.

### 2026-12-02 — One review budget per user request; after a passing sign-off a fix gets a change check

The rule: the owning parent's review budget (`extensions/review-budget.ts`, called from the `tool_call` hook in
`extensions/work-mode.ts`) lives from `before_agent_start` to `agent_settled`, and Pi's settle continuations keep it.
Review rounds follow the stated size in Standard and Ambitious (the size table in `src/kernel/work-mode.ts`):
none at small, one at medium, two at large or unsized. The automatic cold review is a round from the same budget. A
`delegate` to `review` that a pending sign-off asks for is no round, but `claimSignoffReview`
(`extensions/final-review.ts`) counts every such call toward the sign-off limit of two whether or not it returns a
verdict; a third is refused and the request settles BLOCKED. A passing sign-off verdict keeps the tree it reviewed:
a later change gets a change check of only the files changed since, not another complete review, and any other review
call in that request is refused with a request to finish. Standard keeps its guidance no-op; only the bound reads the
size line, which Principal's bootstrap asks for. What forces it: the 2026-12-01 release benchmark (144 sessions,
pi-daddy 1.4.0, Principal 7.1.0, gpt-5.6-sol). Complex tasks cost plain Pi 5 to 12 turns and $0.11 to $0.23; Standard
took 15 to 25 turns and $0.57 to $1.29 with 3 to 5 review delegates per request (floor-area Standard ran five with
one sign-off hold), Ambitious the same. Root causes: a review `delegate` while a sign-off hold was pending was exempt
from every bound and uncounted, and sign-off counted only complete verdicts, so a reviewer that returned no bindable
verdict could be asked again without limit inside one continuation; and a change after a passing sign-off asked for a
complete review again, because only a FAIL kept the reviewed tree. The round counter was not reset by continuations:
Pi 1.6.1 emits `before_agent_start` only when a prompt starts a run (`_startRun`), and settle continuations call
`agent.continue()`. Pinned by `test-integration/pi-sdk/review-budget.it.ts` (real continuation path, five reviews ran
before), `test/work-mode-effort.test.ts` and `test/final-review.test.ts`.
Not established: that live sessions now cost less or keep their quality (no live run); a sign-off call that fails for
reasons outside the reviewer (spawn failure, grant refusal) now spends one of the two; a medium request whose one
review and two sign-off checks still find blockers settles BLOCKED where a further review might have passed; a size
the model understates lowers the budget until it restates the size; children's own reviews are not counted.
2026-12-03: reversed in part, for Standard. Where Daddy has a request snapshot and a `review` child to ask, Standard's
review rounds are none below large and one at large, a review no longer arms sign-off, and the delivered change does;
Ambitious keeps this rule, as does Standard without either. See the 2026-12-03 decision.
2026-12-03: amended. A sign-off call counts toward the two only when its review child was launched (the executor was
entered: `startIndependentReview(...).launched()` from `onExecutorEntry` in `extensions/run-delegation.ts`), or when
the call answered without an error. A call that failed before launch (a refused tools list, an operation identity
conflict, a grant refusal, a failed setup) gives its claim back in the `tool_execution_end` hook
(`releaseSignoffClaim`) and counts toward a separate bound of three per request (the unlaunched bound in `final-review.ts`);
after three the request settles BLOCKED naming what the last call was told. The hold now spells the call out argument
by argument (`signoffCallInstruction` in `extensions/review-records.ts`): agent "review" and a task, no tools,
workspace or model. A retried operation ID that is recorded not-started keeps its terminal identity (decisions of
2026-10-09 and 2026-11-19); the conflict error now says to send the corrected call with a new operation_id or without
one. What forced it: the 2026-12-03 Luna smoke run. In three sessions the model answered the hold's old wording ("use
available read-only tools, including "read"") with a tools list; the refusal spent a sign-off review, the corrected
retry hit the terse identity conflict and spent the second, and one Standard request settled BLOCKED without any
review child running; two others got no room for the fix check after a correct FAIL. Pinned by
`test/final-review.test.ts` and `test-integration/pi-sdk/review-budget.it.ts` (refused call through the real settle
path). Not established: how a live model answers the new wording.

### 2026-12-01 — Model calls pi-daddy makes itself record their usage in the session file

The rule: every model call an extension makes on the session's behalf, rather than the session's own assistant turns
or a governed child, appends custom session entries `pi-daddy:model-usage:v1` (`extensions/model-usage.ts`): a
`started` entry before the request, a `call` entry when it ends with Pi's `Usage` as reported, the model that answered
and the purpose, or `usageUnavailable` (`not-reported`, `call-failed`, `stopped`) instead, and, for a tool, a `tool`
entry with the number of calls when its execution ends however it ends. The calls are the automatic cold review and an
escalation review (`extensions/work-mode.ts`), `quick_review`, a tournament's judge and each tournament candidate's own
`pi` process (now run in JSON mode so its usage can be read; `extensions/tournament-candidate.ts`), the harvest
classifier, routing-classifier predictions and the dashboard's classifier test. Registry calls are metered by wrapping
`ctx.modelRegistry` (`streamSimple`, `classify`), so `src/` is unchanged. A tool also returns the sum of its calls'
reported usage as its result `usage`, which Pi adds to the session's statistics, footer and cost and a governed child's
reader counts as the child's own; a call outside any tool is counted by that reader from its `call` entry, and any
call without usage, or started and never ended, leaves the child's own usage unknown. Why a session entry and not a
ledger record: the governance ledger is a versioned contract other packages parse (`contracts/ledger-record/v1`,
skill-harness among its readers); a new event kind would change it for every reader, while a custom session entry is
read only by those who look for it, is written where the session's own usage already is, and needs no migration. The
ambition benchmark (`benchmarks/ambition/observe.mjs`) adds these records, and marks a session unmetered only when a
record lacks usage, a call started without ending, or a metered tool ran without its `tool` entry (an older pi-daddy).
Unknown is never counted as zero. What forces it: `test/model-usage.test.ts`, the cold-review case in
`test/work-mode.test.ts`, the extension-call case in `test/activity-session.test.ts`,
`test-integration/pi-sdk/extension-usage.it.ts` (a real Pi through the benchmark's reader) and
`benchmarks/ambition/observe.test.mjs`. What it does not cover: a tool that throws after its calls ran returns no
result `usage` (Pi makes a bare error), so Pi's own totals miss those calls while the entries still hold them; the
OpenRouter direct classifier path reads no usage and is recorded as `not-reported`; a call an extension in another
package makes is not seen.

### 2026-11-30 — Automatic reviews start from the working copy the request found

**2026-12-11 (2.0.0):** the automatic review was removed; the verify review measures the delivery from the same snapshot.

The rule: at the start of each request (`before_agent_start`), `extensions/request-snapshot.ts` writes a Git tree of
the working copy, tracked and non-ignored untracked files, through a temporary copy of the index; the user's index,
files and refs are not touched (only unreferenced objects are added, as `git stash create` does). The automatic cold
review diffs against that tree, and final sign-off measures the delivery (its read list, its deleted pre-images and
whether anything was delivered at all) against it instead of `HEAD`'s tree. Both reviewers are told which paths held
uncommitted changes before the request, that those are the user's work in progress and out of scope, and which lines
the user had added are now missing, to be reported as the blocker "pre-existing work removed" unless the request asked
for it. Daddy does not block that removal itself: free-text requests may ask for it, and the reviewer has the request.
The parent's hold and blocker messages ask it to keep that work. With no snapshot (no Git, unborn without a tree, more
than 4,096 or 64 MiB of untracked files, or any Git failure) both fall back to `HEAD` as before. What forces it: the
2026-11-30 benchmark task `keep-wip`, where the cold review diffed against `HEAD`, called a colleague's uncommitted
`farewell` an unrelated export to remove, the Ambitious model deleted it, and sign-off then passed; plain Pi kept it.
Pinned by `test/preexisting-work.test.ts` with the task's own files. It does not establish that models keep the work
(no live run), it compares lines after trimming (moved or re-indented work is not removal; an edited line is), the
snapshot covers the repository containing `cwd` only (other roots of a multi-repo review still diff against `HEAD`),
and `quick_review` is unchanged because it reads named files, not a diff. This also retires the "already dirty
checkout counts as a delivery" gap of the 2026-11-30 sign-off entry below whenever a snapshot exists.
2026-12-29: 20,000 files and 256 MiB, and the health line says what was too much. Every path is compared, by one Git
process; until then only the first 40 were, and a file of more than 1 MiB counted as emptied. 2026-12-30: 8,000 files on
Windows, at most 1 GiB of further copies in one window, and the health line also says when the time ran out.

### 2026-11-30 — Two review rounds per request, and sign-off re-checks only the fix

**2026-12-11 (2.0.0):** the round table is one round at `Size: large`, none below, one when the request asks for a review, in both modes; the fix check is unchanged.

The rule: in Standard and Ambitious, an owning parent's root request allows two review rounds
(`src/kernel/work-mode.ts`). A round is one call that starts review work: `delegate`, `delegate_all` or
`delegate_chain` naming `review`, `review-perf` or `review-security`, or `quick_review` in the review role; parallel
reviewers in one call are one round; the automatic cold review is a round and does not run once two have. The
`tool_call` hook in `extensions/work-mode.ts` refuses a third with a reason asking to fix only verified blockers, rerun
the tests and report the rest. The Ambitious size bound applies as well (small: none; medium: two children in all).
Final sign-off is not a round and keeps its own bound, two verdicts per request
(`extensions/final-review.ts`): when a complete, fully read sign-off review returns `VERDICT: FAIL`, Daddy keeps the
tree it reviewed and its findings, and the next assignment is a fix check over the files changed since, told not to
raise findings about unchanged code. After two verdicts without a current pass, a review `delegate` is refused and the
request settles BLOCKED instead of holding again. Failed, partial or unverifiable review attempts do not count, and the
three-continuation limit still bounds holds. Governance stays fail-closed: nothing is accepted without a passing
verdict on the current candidate. What forces it: five 2026-11-30 benchmark sessions (critical-path, fair-limiter, floor-area
twice, wall-area; two Standard, three Ambitious) passed every hidden check but hit the 900 s limit in review, fix and
review cycles of 3 to 6 review delegates or 2 to 3 `quick_review`s with one sign-off hold each, every review finding
something new after the previous fix. Nothing bounded those rounds: the sign-off asked for a complete review again
after every change, and voluntary reviews were bounded only by the Ambitious size (not at large, not in Standard). Pinned by `test/work-mode-effort.test.ts` and `test/final-review.test.ts`.
Not established: that the sessions now finish inside the limit or keep their quality (no live run, and the run's logs
were not available here); a sign-off whose fix check still fails now ends BLOCKED where a third full review might have
passed; the fix check trusts that the complete review listed every blocker it saw; children's own reviews are not
counted.
2026-12-02: reversed in part. Sign-off review calls the owning parent starts now count whether or not they return a
verdict, review rounds follow the stated size, and a change after a passing sign-off gets a change check; see the
2026-12-02 decision.

### 2026-11-30 — Delegation tool text is measured from the captured request and kept under ceilings

The rule: the per-item copies of `delegate`'s fields in `delegate_all` children and `delegate_chain` steps carry the
constraints but not the explanations, and both descriptions say the fields are explained on `delegate`, which is active
whenever they are; the `agent` list stays on every copy (ADR-0017). `correlation` is one opaque object in all three
schemas: `normaliseCorrelation`, reached through `planDelegation` from every path, stays the authority and refuses an
undeclared field, another schema_version, a wrong type or an open scope as a recorded decision instead of a schema
error. String unions become `enum` (`extensions/schema-enum.ts`), the shape Pi's validator already checks. No parameter
was removed. What forces it: a captured first request of Pi 1.6.1 with the five ecosystem packages carried 18,266 bytes
of Daddy tool text (about 4,300 o200k tokens, the largest single package share) on every call; after, 10,898 bytes
(about 2,600). `test/tool-text-budget.test.ts` pins per-tool ceilings, field parity and the planner's refusals. It does
not establish how a given model's call quality changes with shorter per-item text (no live model call was made), nor
the provider tokenizer's count (o200k_base is a proxy). Turn-1 exposure of all six tools is unchanged, as is
the lean Turn-1 opt-in in `extensions/delegation-activation.ts`.

### 2026-11-30 — Every tournament needs the caller's approaches; there are no defaults

The rule: `delegate_tournament` without `explore` refuses a call with no or an empty `approaches` list before any
worktree exists, telling the caller to write 2 or 3 different methods for this task (not code styles). The built-in
list (state machine, defensive boundaries, functional decomposition) is deleted, and `candidates`, which only chose how
many defaults to use, is removed from the schema and refused if sent. What forces it: a recorded word-counter
tournament without approaches briefed every candidate with a code style unrelated to the task; explore already
required caller-written directions for the same reason. Tool text stays measured: 1,587 bytes for the description and
parameters before, 1,584 after, pinned in `test/tournament-explore.test.ts`. It does not establish that caller-written
approaches differ in substance (nothing checks that), and it does not change what an executor caller of
`runWorktreeTournament` must pass, which was already a list.

### 2026-11-30 — `tools` beside a named `agent` is refused, not ignored

The rule: a `delegate`, `delegate_all` child or `delegate_chain` step that names `agent` and also passes `tools` (any
list, empty or inside the ceiling) is refused in `planDelegation` before launch with `NARROWING_VIOLATED`, and the
reason names the definition's ceiling, any requested tool outside it, and the two corrections (drop `tools`, or name a
definition whose `allowed-tools` has what the task needs). What forces it: a recorded demo asked for `review` with
`["read","bash"]`; the list was dropped silently, the child ran read-only, and the model explained the gap to its
user from inference. ADR-0016 says the model chooses which definition and never its tools, so honouring the list as a
narrowing was rejected as a new grant form; no new refusal code was added because the code list is the published
ledger contract, and `NARROWING_VIOLATED` already means "the record would state a request the child does not
receive" (as for `workspace:*`). Pinned by `test/delegate.test.ts` and `test/delegate-chain-wiring.test.ts` (the latter was removed with the chain in 2.0.0). It does
not establish that models stop sending both, nor change the `tools:`-only path.

### 2026-11-30 — Daddy's registered delegation tools exist for the planner before they are observed

The unknown-capability check in `planDelegation` reads the session catalog plus Daddy's governed tools
(`delegate`, `delegate_all`, `delegate_chain`, `delegate_describe`, `quick_review`, `delegate_tournament`) that
the live tool inventory shows registered, once each, from this session's own `extensionPath`
(`withGovernedTools` in `src/kernel/child-tools.ts`). What forces it: the session catalog learns extension tools
only from a provider request, and a lean Turn-1 surface never shows the inactive ones, so the demo's `/grants`
printed `BLOCK orchestrator — unknown capabilities: tool:delegate, … (typo, or an uninstalled package?)` for
principal-pi-skills' coordinator in a session that had registered every one of them. The evidence is the one
`childToolDeliveryRefusal` already requires to deliver those tools. It does not establish authority: the grant
(child ⊆ parent), depth, gate, fanout and delivery checks decide as before, so a parent whose grant lacks
`tool:delegate_all` is refused `CAPABILITY_ESCALATION`. A name registered from another path, a duplicate, a plan
with no inventory or no entrypoint, and every third-party tool stay unknown. The session catalog itself, its
`/grants` counts and the provider observation are unchanged. Not established: that a child at the last allowed
depth is refused a delegation tool it cannot use (it is granted and its own calls refuse, as before), and no model
was run. Forced by `test/governed-tool-catalog.test.ts`.

### 2026-11-30 — Final sign-off gates a delivery, not a review

**Rule.** At settlement, an armed final sign-off is not required, and starts no continuation, when the request
delivered nothing: the request-start tree and commit were both pinned, `HEAD` still names that commit, and no file is
new, deleted, or different in content or mode from the start tree. The request then settles as if sign-off had never
been armed, including beside a terminal Skill Harness blocker. Every other case keeps the 2026-11-28 behaviour
unchanged.

**What forces it.** The recorded 2026-11-30 governance demo: a question about permissions ran a read-only `review`
in the root checkout, which armed sign-off; the untouched checkout then got a final review, a `VERDICT: FAIL` on a
pre-existing bug, and a continuation that edited `wordfreq.mjs`. A question became an unrequested code change.
`test/final-review.test.ts` "sign-off gates only a delivery" forces the unchanged case and each delivery kind (edited,
new, deleted, re-moded file, empty commit, committed edit) plus the unpinnable checkout.

**What it does not establish.** Changes are measured against the start tree, not the start working copy, so a checkout
that was already dirty still counts as a delivery. A change made and fully reverted within the request counts as no
delivery. A sign-off `VERDICT: FAIL` on a real delivery still pushes a continuation even when its findings concern code
outside the change: findings are free text Daddy cannot attribute to paths, and a delivery can break through code it
did not touch, so narrowing that would weaken the gate. Arming itself is unchanged.

2026-11-30, later: whenever a request snapshot exists, changes are measured against the start working copy, not the
start tree, so an already dirty checkout no longer counts as a delivery by itself ("Automatic reviews start from the
working copy the request found").

2026-12-03: "Arming itself is unchanged" no longer holds for Standard. Where Daddy has a request snapshot and a
`review` child to ask, a Standard request's sign-off is armed by a delivery of at least two files or 60 changed lines
and not by a review; the gate on a delivery above then applies as written. See the 2026-12-03 decision.

### 2026-11-30 — A governed child can be given one tool of one MCP server, behind a switch

**This is a new path for authority.** A governed child otherwise loads native Pi tools and Daddy's own entrypoints.
With `PI_DADDY_CHILD_MCP=1` it can start a program from the operator's user-level `mcp.json` and call one of its
tools. The owner decided the shape on 2026-11-30. Every bound below is forced by a test, and the last section says
what is not established.

The owner's decisions. The capability is `mcp:<server>/<tool>`, one tool of one server; there is no whole-server id
and no `mcp:*` capability. Delivery needs a named definition whose ceiling names the id; a `tools:` list is refused.
Stdio servers only. The user-level `mcp.json` only, and a name the project's `.pi/mcp.json` also defines is
refused. Auto answers the MCP gate the same way it answers the `bash` gate: the owner said yes to this explicitly
on 2026-11-30. An approval for an `mcp:` id lasts one delegation or one session and is never stored. Refusals
reuse `UNKNOWN_TOOL` with `details.kind = "child-mcp-unavailable"` and a stable `details.reason`; no refusal code
was added. A child whose granted tool cannot be delivered does not run without it. With governance off the path
is closed. Only the literal `1` turns the switch on; unset or `0` is off, anything else is off and reported at root
start, and with it off the 2026-11-13 refusal is unchanged in code and words.

What the code does with them:

- **Attenuation.** `resolve` covers an `mcp:` id only when the grant holds that exact id. `tool:*` does not cover
  it, nothing subsumes it, and no observation adds one (`deriveOwnGrant` still turns an observed `mcp__…` tool
  name into a `tool:` id, which is never delivered). `init` never grants one and its dialog is never asked to.
- **Naming.** Names are letters and digits joined by single `-` or `_` (a tool name also by single dots), and the
  Pi name `mcp__<server>__<tool>` may not exceed 64 characters, so it parses back to one server and one tool. A
  malformed id is an unknown capability with a sentence about the grammar.
- **Conservative defaults.** `gatedFromEnv` adds the marker `mcp:*` to the default gate list when the switch is
  on; the default list constant is unchanged, because the gate list is part of every stable operation's request
  digest. An explicit `PI_DADDY_GATED` without the marker leaves MCP ungated and the root says so. An `mcp:`
  capability counts as write-capable: no `codemode` beside it, a writer lease when routed, never replay-safe.
- **Identity.** A governed root with the switch on reads the user-level file once at session start and records a
  SHA-256 digest of each usable entry's whole canonical JSON. The lifecycle copies ADR-0042's: settled once per
  owner and kept on the reload lifecycle, an inherited value kept as it arrived, a descendant and a malformed
  value never mint, and a child inherits only the entries its grant names (`PI_DADDY_MCP_PIN`, in
  `GRANT_ENV_KEYS`). Not pinned, each reported: HTTP and disabled entries, entries Pi's stdio rules refuse, an
  entry with a field `mcp-pin.ts` does not know, names that differ only in `-` and `_`, and project-defined
  names. Each planning pass reads the file again and compares; the child's entrypoint compares once more.
- **Delivery.** `extensions/child-mcp.ts` wraps Pi's `createMcpExtension` with a configuration of its own: only
  the granted servers, each hidden, exactly the granted tools direct, no project file, no server another
  extension registered, no configuration write. A Pi without that export is refused (`host-unsupported`).
- **No run without the tool.** Measured on Pi 1.6.1: a throw while Pi loads an `-e` extension stops the process
  with status 1 before any server starts, so every binding failure throws there. A throw from
  `before_agent_start` is swallowed (read in Pi's runner), so after Pi's own wait for servers the entrypoint
  checks that every granted tool is registered direct and active and otherwise ends the process with status 70;
  measured, the child's model is never asked and the parent reports the reason in fixed words.
- **Record.** The ledger contract's capability pattern gains `mcp:` as its LAST namespace
  (`^(?:tool:|ext:|skill:|agent:|workspace:|context:|mcp:)…`), regenerated from the kernel list; every published
  fixture still validates. **Pinned readers (skill-harness vendors this contract) must accept the wider pattern
  before any ledger holds an `mcp:` id, and the feature stays off by default for that reason too.** Off by default
  was not enough on its own: a request can spell an `mcp:` id in any session, including a model's `tools:` entry,
  and the decision record carries it as requested and denied. So the ledger writer refuses to append an `mcp:` id
  unless the switch is `1`, and a refused strict append denies that delegation, which is what an id outside the
  pattern always did. A grant that names an `mcp:` id with the switch off therefore denies every ledgered
  delegation; the root says so at start.
- **Visibility.** `/grants` shows the held ids, a line with the switch and the pinned servers, and the real
  planner's allow or BLOCK per definition. The startup summary, the `agent` parameter's list and
  `delegate_describe` (`mcpTools`) are driven by the same delivery rule.

What forces it: `test/mcp-capability.test.ts`, `test/mcp-pin.test.ts`, `test/mcp-session.test.ts`,
`test/mcp-ledger.test.ts`, `test/mcp-child-entrypoint.test.ts`, `test/mcp-visibility.test.ts`, and
`test-integration/pi-sdk/child-mcp.it.ts`, which starts a real Pi root, child and grandchild with the scripted
provider and a two-server stdio fixture. Each case names the production change that breaks it. On 2026-11-30, on
Linux x64 with Pi 1.6.1, thirty-five such changes were applied one at a time and each failed a unit case, and five
were applied against the integration file and each failed a case there.

What it does not establish. No model was run. Daddy sees nothing a server does: a server that can write or execute
is as strong as `bash`, and the gate is the only question a person is asked. Tool descriptions and results reach
the child's model without a fence. Relative paths, `~`, `${VAR}` and `!command` values resolve in the child. The
pin lasts one root session: a child that can write files can change what the NEXT session pins, and Pi itself
starts whatever the file names. **A server that connects and later dies is not covered by the stop rule**: Pi's
documentation says it reconnects on the next call, from the entry the child read at load; a call that fails is an
error result and the child continues. That was read, not run. A server slower than Pi's wait (10 seconds by
default, read) is stopped as undelivered; the slow case was not run. A server that ignores a closed stdin may
outlive a child that was killed; the fixture exits and nothing else was tried. Each child starts its own server
process. Whether `createMcpExtension` exists on the other Pi versions this file names was not checked; a Pi
without it refuses. macOS and native Windows were not run. Status 70 is taken to mean an undelivered tool only for
a child whose plan carried an MCP tool; another cause of that status in such a child would be reported in the same
words.

Rejected: `tool:mcp__server__tool` ids, which need special cases in wildcard enumeration, wildcard coverage, the
observation filter, lowercasing and the server boundary; a whole-server id, whose contents the server chooses
after approval; the project file and HTTP entries, which put a repository's choice or the operator's tokens in a
headless child; a stored approval, which would outlive the pin it was given under; a new refusal code, a second
contract change; letting `mcp:` ids into a default ledger and relying on documentation; ignoring unknown entry
fields, which could drop a restriction a later Pi adds; and a throw from `before_agent_start`, which Pi swallows.

### 2026-11-29 — Worktree registry commands take turns per repository

`git worktree add`, `remove` and `prune` read and write the repository's `.git/worktrees`. Two of them at once can
meet a half-written entry: `git worktree add` then fails with "failed to read .git/worktrees/wt1/commondir", that
candidate reports no result, and its temporary directory stays behind. Measured on git 2.43.0 with candidates that
finish at once: 3 of 30 six-candidate explore runs lost a candidate, and the explore test file failed in 6 of 25
runs. An ordinary three-candidate tournament showed none in 80 runs, before or after explore, because its three adds
start together and no add meets a removal or a later add. `createDetachedWorktree` and `removeDetachedWorktree` now
run their git commands through `inWorktreeRegistry`, one at a time per repository root in this process; candidates
themselves still run concurrently. A worktree that cannot be added removes its temporary directory before the error
is returned. After the change the same measurement showed 0 of 60 runs losing a candidate.
`test/worktree-registry.test.ts` forces the turn (an add and a removal do not proceed while the turn is held), its
order, that a failed command does not block the next, that separate repositories do not wait for each other, and the
directory cleanup.

Not established: exclusion of anything outside this process. Another Pi session, an IDE or the operator running
`git worktree` in the same repository can still meet the same race, and git offers no lock for it.

### 2026-11-29 — A tournament can explore directions and apply none

`delegate_tournament` takes `explore: true`. An explore run builds the caller's `approaches` as different directions
for one request, and a person chooses. It names no winner, consults no judge and writes nothing to the checkout,
whatever Auto says; `applyWinner: true` with it is refused. The approaches are required: two to six, each written out,
no two the same once case and spacing are ignored. The built-in approaches are code styles and are never used, and a
longer list is refused, not cut. (2026-11-30: there are no built-in approaches any more; see that date's entry.) Six is two rounds at the existing concurrency: room for "five more of this one", and
at most twice the candidate time and spend of a full normal tournament. Candidates run outside the governed-delegate
budget, so the number running at once stays at three, the most a normal tournament starts, and one constant now bounds
both. A candidate's timeout, the retry of a timed-out candidate, verifier ownership and worktree cleanup are
unchanged. `verifyCommand` and `score` run as in a normal tournament, including the baseline check and the protected
paths, and are reported per candidate. Cross-candidate test runs are skipped, because they only inform the choice of a
winner.

Every candidate with changes is preserved through `preserveCompletedCandidates`, once, after verification and scoring.
The file is a complete patch against the state the candidates started from. It is the difference of two trees built in
a private index and object store, so the repository gains no objects, and it holds exactly the files the tournament
reports as changed. The result gives its path as `patch` and says to apply a chosen candidate with `git apply`. There
was no code that applies a preserved patch after the operator decides, and this adds none. The shortened diff a normal
tournament preserves is clipped and shows new files as excerpts, so it is for reading and is not accepted here. A
candidate whose patch cannot be built, or is larger than 8 MiB, carries `patchProblem` and no `patch`.
2026-12-29: 64 MiB. The file of a normal tournament holds every change as text for a reader; `git apply` still does not
take it.

`moreLike` names one such patch. The new candidates start from the checkout plus that patch, and their own patches are
again stated against the checkout, so each applies on its own. The baseline and the protected paths stay the
checkout's, so a liked candidate cannot carry a changed measurement into the next run. A reference that is not a
complete patch from an explore run (the evidence file beside it says which), or that `git apply --check` rejects in
the starting state, is refused before any candidate starts. `moreLike` without `explore` is refused. Without `explore`
a tournament behaves as before, with two changes in how the tool gets there: its schema now admits six approaches, so
the tool itself refuses more than three, and it passes `applyWinner` on as given, which the executor already read as
apply unless false. A test holds the schema text of the two new parameters under a byte ceiling, because tool text is
sent on every turn the tool is active.

What forces it: `test/tournament-explore.test.ts`. Each case names the production change that breaks it, and on
2026-11-29, for every case, at least one change it names was applied on Linux x64 and seen to fail that case.

What it does not establish. No model was run. Whether a coordinating model writes directions and not styles, shows the
candidates to the person, or waits for a choice before it runs `git apply`, is not established; the result only tells
it to. Nothing checks that two approaches differ in substance; only repeats are refused. Applying is `git apply` by
whoever holds a shell, outside any Daddy rule, and was exercised only on the checkout the run started from. A patch
has the limits of what a tournament counts as changed, measured the same day: of new untracked files only the first 24
are looked at, and those whose path begins with a dot or ends in `.log` are left out. Uncommitted deletions and files
over 512 KiB in the checkout are not carried into worktrees (read from the code, not exercised), so a patch that
touches them may not apply. Candidates hold a shell and are not confined (ADR-0012), and preserved patches sit in the
system temporary directory, where a candidate could rewrite one; the evidence mark is a statement, not a seal. Daddy
never removes that directory. The retry rule is the normal one, so a timed-out direction is retried only when no
candidate passed. A repository whose object store uses a relative alternates file was not tried. Native Windows and
macOS were not run.
2026-12-29: every new file is looked at, and uncommitted files go into the worktrees up to 256 MiB together. Files
whose path begins with a dot or ends in `.log`, and uncommitted deletions, are still left out. 2026-12-30: the result
names such new files (`notTaken`).

Rejected: a nested `explore` object carrying `moreLike`, which costs more schema text on every turn to state a rule
one refusal states; more candidates on a normal tournament, which puts more unconfined processes to work for one
applied result; applying a chosen candidate from the tool, which needs its own answer for a checkout that has moved
and for Auto; making every preserved patch complete, which changes what a normal tournament writes; a baseline
measured in the seeded state, which hides whether a variation beats the code it would be applied to; and building
patches in the repository's own index or object store.

### 2026-11-29 — A tournament can choose its winner by a measured score

`delegate_tournament` takes an optional `score`: a command, a direction and a protected list, with an optional target.
The command is the judge. It runs through the verifier's runner, so the two tournament decisions of 2026-11-28 apply
to it unchanged: owned descendants and a settlement receipt on Linux x64, pipefail on POSIX, no top-level pipeline on
native Windows, the verifier's time and output limits, and a stop before any winner is chosen when cleanup cannot be
confirmed. The score is the last non-empty stdout line, read as one finite decimal number. Any other outcome of a
settled run makes that candidate ineligible with a stated reason and does not end the tournament. The starting state
is measured once, in a fresh worktree of the commit and uncommitted files the candidates started from. Measurements
run one at a time after every candidate has finished. A candidate is eligible only if it passed verification (without
a verifier: finished with changes) and its score is strictly better than that baseline. The best eligible score wins,
an exact tie goes to the existing judge among the tied candidates only, and nothing is applied when none is eligible.
An unmeasurable baseline is reported and the guard is skipped; no baseline is assumed. A target is reported as met or
not met and never gates an improving winner, so repeated calls can climb. Paths under `protect` are read from a
pristine worktree before any candidate exists and returned to that state after each candidate, before verification and
again before scoring; the result names what each candidate changed there. The direction and the protected list are
required with a score and nothing is defaulted. A malformed request, or a protected path that is absent, absolute or
outside the repository, is refused before any candidate starts, naming the field to correct. Apply, Auto, the retry of
a timed-out candidate and the comparative-evidence rule are unchanged; with a score, that rule counts measured
candidates.

What forces it: `test/worktree-tournament.test.ts`, `test/tournament-score.test.ts` and
`test/tournament-verifier-cleanup.test.ts`. Each case names the production change that breaks it, and on 2026-11-29,
for every case, at least one change it names was applied on Linux x64 and seen to fail that case.

What it does not establish. A score is only as trustworthy as what its command measures. Nothing checks that the
number means what the task wants. A file the measurement reads that is not listed can be changed by a candidate, and
an empty list is accepted and leaves the measurement open; one test shows a rewritten script changing the score when
it is not listed. One measurement per state does not average out a noisy benchmark, so a small difference can pass
the guard by chance. Candidates hold a shell and are not confined (ADR-0012): this resists a candidate editing its
own worktree, not one that reaches outside it. The score command has the verifier's default time limit, which the
tool does not expose. No model was run, so how a coordinating model uses `score` is not established. Native Windows
and macOS were not run: the portable runner's handling of a score command was exercised on Linux by reporting
another architecture, and of the Windows rules only the pipeline refusal was exercised. Measured the same day and not
changed by this decision: without `score`, the existing restoration covers only test and verifier files that are
uncommitted in the checkout. A candidate that rewrote a committed verifier passed verification and won.

Rejected: inferring the protected paths from the command text, which would freeze the very file being optimised
whenever the command names it; an optional protected list, because an unstated list reads as protection; a default
direction; a target that gates application; and measuring each candidate inside its own run, where a timing score
depends on what the other candidates are doing.

### 2026-11-28 — Tournament verifiers own their descendants on Linux x64

Run tournament and cross-candidate verification through the native subreaper on Linux x64. A passing verdict requires a normal zero exit and a matching settlement receipt after the verifier's descendants have been reaped. An expired deadline or cancellation fails verification even when a shell trap exits zero. If settlement cannot be confirmed, retain the affected worktree and private ownership records, and stop the tournament before choosing a winner.

2026-11-28. Within one `delegate_all` call, siblings that need a writer reservation for the same working copy wait for their turn before seeking approvals and admission. The existing workspace lease and task reservation still decide admission after the wait. Read-only siblings and separate working copies can proceed concurrently.

2026-11-27 (revised). Trusted interactive root sessions default to Daddy Auto on. At startup managed Bookie memory requires both startup choices. An actual Auto transition sets the current Bookie choice in the same direction. A Bookie edit affects Bookie alone. Preserve explicit launch overrides, independent review-capture settings and session ownership across reload.

2026-12-23. The classifier choice below no longer determines live Harvest. It applies only to separate model experiments.

2026-11-26. Automatic setup queries the installed Pi for provider status, available chat models and thinking levels. The fast-tier harvest classifier uses the model's lowest supported thinking effort. Explicit model selections retain their provenance in the ecosystem settings.

**2026-11-26 - Pi owns ecosystem installation and updates.** Normal setup registers unversioned npm
sources through Pi and keeps existing package filters. Setup is a convenience for installing the full
ecosystem and choosing a preset. Exact versions are used for the reproducible snapshot. Dashboard
splits start the CLI shipped with the loaded Daddy extension through the current Node executable.

**2026-11-21 — Principal’s delivery status is a current task observation.** Principal owns required outcomes,
evidence and the user handoff. Daddy binds the report to the same owner and matching Bookie selection when
present. Native tool activity joins by the Pi turn captured at publication. Turn settlement, a reported handoff
and verified delivery remain distinct. The bounded continuation check reuses the selected task’s inline
dispatch guard, so Pause and Cancel apply without enrolling a delegated attempt. The check supplies no
authorization for the operation itself. Missing, withdrawn or replaced reports confer no delivery status.

**2026-11-20 — shared task history and dispatch.** Bookie identifies the active project/task under its current grant. A captured observation publisher carries bounded metadata for display. Daddy owns admission, controls and its durable reservation journal. Each participating execution owner supplies a single-use native attempt ID, acknowledges cleanup and passes on cancellation. A completed receipt can be reused without a new reservation. Scope changes fence new execution and control changes. The shared limit counts each distinct enrolled operation, with optional per-owner limits. Authenticated declared child tasks inherit their root task’s policy and retain scoped replay histories. Shared controls can be edited only from that root. All limits require explicit operator values. Participating Daddy writers reserve the actual working copy across task histories. Registered disjoint worktrees can run concurrently. The default path preserves the original execution folder and uses the same worktree identity for a nested folder. A 2026-11-20 follow-up pins provisional reservations to the native process birth token, PID namespace and durable runtime owner scope. An absent native intent proves no launch only after that pinned process is proved gone in the same boot and the matching stable journal is read again. A pending native intent still needs its own cleanup evidence.

### 2026-11-19 — Correcting a non-decision is separate from answering

The optional `reclassify(id, revision, assertCurrent)` callback on Bookie's v1 choice registration means only
the explicit user action **Not a separate decision**. Daddy advertises `choiceControls.reclassify: true` only
when that callback exists; the strict choice-detail DTO is unchanged. Older Daddy ignores the optional callback,
and new Daddy with an older Bookie offers no correction. The authenticated `reclassify-choice` request carries
the existing owner/source/choice identity and revision, never answer text. Confirmation explains that the
original note stays and no answer is recorded. Answer and correction share the owner write lock. Bookie owns
canonical provenance, persistence and answer/correction exclusion; Daddy does not classify question prose.

### 2026-11-19 — Optional work mode steers approach without changing execution authority

**2026-12-11 (2.0.0):** Ambitious no longer gives guidance or takes emphases; it turns the verify review on.

Standard is the default and an exact guidance no-op. Only explicit operator selection in the
dashboard or `/work-mode` chooses Ambitious, for the session or one next request. Preserve a
separate active snapshot through children and retries: later UI changes must not rewrite running
work, selected definition bodies, task bytes, operation IDs, tool grants, models or execution limits.
Bounded static mode data travels separately in the child launch; ambient data is stripped first.
This field is not permission authority and never enables JEV. Principal and other skill packages
remain optional and independently usable. No compulsory research, delegation, memory or evaluation
stage is added. A read-only role remains read-only.

Native session metadata stores operator choices and one-shot consumption. Restore session preferences
from the active branch, use all current-session consumption records to avoid reviving used overrides
on tree navigation, drop pending overrides on fork, and start Standard on /new. Invalid optional
metadata reports Standard rather than blocking delivery. A failed setting save keeps the prior choice;
failed consumption skips that override. Missing optional evidence narrows claims while independent
authorized work continues. This is bounded approach guidance, not standing background authorization.

Local and scripted-Pi regressions cover lifecycle, propagation, prompt restoration, authenticated
dashboard edits and compatibility. They do not prove a quality, speed or cost improvement for real
model delivery; any such claim requires a separate matched evaluation.

### 2026-11-18 — Independent upgrades preserve existing evidence and completed work

The owner requires each package to work independently with released siblings. This reverses the 2026-11-17
retry ledger expansion: both executions retain the existing record-v1 shape, and retry linkage stays in the
delegation result details. A coordinated Harness upgrade is not required. A complete attributed final prevents
automatic replay even when an idle timeout follows it; execution and cleanup trouble remain visible separately.

Ordinary operations retained before the definition-binding change may be read through their exact legacy request
digest when their same-owner, same-workspace result is complete and settled. The compatibility path never claims,
starts or changes an operation. It labels the result historical and does not claim the old record captured full
definition metadata. Changed recorded inputs, denied current access, active/uncertain records and foreign owners
remain blocked. Exact authorized historical recovery after a new session retains its existing owner checks.

For a bound failed operation, optional automatic-retry eligibility is retained privately only after owner
settlement succeeds. It names the exact operation, execution and definition. Qualified status and historical
recovery may expose it under runtime.automaticRetryEligibility; missing or invalid optional evidence permits no
automatic retry. The shared ledger and original immutable result manifest remain unchanged. Principal owns its
durable one-successor budget; a released Daddy without this optional evidence remains usable through manual retry.

These behaviors have focused regression checks in the same change. Record actual run results separately; source
and authored fixtures alone do not establish live model behavior.


### 2026-11-17 — Read-only work is retried once; everything else still stops and asks

Owner's decision: "Read-only work, once. Definitions that hold no write, edit or shell tool (investigate today) are
marked replay-safe and retried once with the same inputs. Everything else still stops and asks." A plan is
replay-safe when every effective capability is `tool:read`, `tool:grep`, `tool:find` or `tool:ls`
(`REPLAY_SAFE_TOOLS` in `src/kernel/replay-safe.ts`, widened only by a dated decision here) or a `context:` handoff
mode; a shell, write or edit tool, `parallel`, `delegate`, any extension tool (the parent-run `scout_research`
included), `agent:`, `skill:`, `workspace:` or a wildcard makes it unsafe, and an undeclared or pattern ceiling is
never safe. `delegate_describe` (`replaySafe`), the `/grants` allow lines and the startup summary show the mark.
`runOneDelegation` runs a failed replay-safe child once more, in the same tool call, only when
`replayRetryDecision` finds every guard true: the switch is on; the first attempt failed without answering: it
exited without a final (non-zero or by signal; a process killed from outside the tool call, by a person's `kill` or
the OOM killer, looks exactly like a crash and is retried), failed to launch for want of resources (EAGAIN, EMFILE,
ENFILE or ENOMEM), timed out, or ended in a failed model request (Pi's JSON mode then exits 0, so the captured final
carries `providerError`, since 2026-12-30 with the provider's words; any `stopReason: "error"` counts, including
authentication and context-length errors, so "transient" is not claimed); the parent's signal did not stop it
(checked again after the retry's capacity is reserved, immediately before it starts), it was launched and not
cancelled, and no critical-assurance veto came back; its cleanup settled or no worker started, no control step failed and its observation is complete; no gate
answered for it (prompt, store, Auto or a chain's upfront dialog); it ran on the process executor; at least one idle
bound remains before its wall-clock deadline; and no stable operation was claimed (checked last; see below). The retry is a new occurrence (execution id, process,
session and capacity reservation; same logical position, request and model/thinking pair), planned through the
same path with nobody asked and bounded by the first attempt's deadline; its capability decision carries the new
optional ledger field `retryOf`. Its outcome is returned as is and never judged again, so there is no third
attempt; `retry` keeps the first attempt complete, and the model summary gets `retry: {attempts, firstFailure}`
with a fixed phrase. `delegate_all` applies this per child and `delegate_chain` per step before it decides to
continue; the next step's `taskFromExecutionId` names the retry, and a retried later step keeps that provenance.
`PI_DADDY_REPLAY_RETRY=0` turns the retry (and the `replayable` mark below) off, any value other than `1` or `0`
also does and is reported at startup, and the replay-safe mark stays. The startup summary and `/grants` say when
this session does not retry: with the switch off, and for an operation-bound delegation,
which is marked for its coordinator instead.

Operation-bound delegations (owner's decision, same day: "Principal retries once. Daddy marks the failure as
replayable; Principal's workflow then calls its existing retry action once, which records a new attempt and keeps
the failed one."). Daddy still never retries under a stable operation. When every other guard holds for an attempt
that carries `operation_id`, `replayRetryDecision` refuses with `stable-operation` and the cause, and the outcome is
returned unchanged except for `replayable: true`: in the result details, in the complete (version 1) evidence and in
the model's version 2 summary, at the same path. It is never set when any other guard refuses (including the
deadline guard, so a wall-clock timeout is not marked), when recording the operation's status failed (a failed
control step), on a success, a retry or a reused reference. The operation settles exactly as before (settled, or
not-started when nothing launched), which is what Principal's `retry` accepts; its coordinator rule retries such a
phase once under a new operation ID, through the ordinary delegation path, and stops and asks after that.

Beyond the owner's list, and why. A stable operation is not retried: its admission record is immutable and names one
execution, and Principal's `complete` requires the settled cleanup to name that execution, so a retry under the
claim would attribute another execution's final to it, and re-claiming returns the failed operation as a reused
reference that `delegate` does not report as an error. A delegation with `operation_id` therefore runs and settles
exactly as before; its owner retries it (above). A process child has no per-child stop control, so the only person's stop
it can see is Esc on the parent tool call. Not only definitions: an ad hoc `delegate({tools: [...]})` whose effective
tools only read is replay-safe too, a deliberate widening of the owner's "definitions" (the plan, not its source,
decides what the child can change). A spent approval is not re-spent: a `once` answer
covers one spawn (R-29) and a retry asks nobody. The only deadline Daddy holds for a delegation is the child's
wall-clock deadline, so a wall-clock timeout leaves practically no time and is not retried; no episode cost ceiling
is consulted because none is live (retired 2026-10-07), and fan-out room is checked by reserving capacity like any
child. Principal's "stops dependent work" stays true: a retried success is a success and a second failure is
returned as a failure. Known gap: inside `delegate_all`, a retry whose executor throws after its child started is
reported like any child that threw, without either attempt's receipt in that outcome; the error names the first
failure, and both capability decisions stay in the ledger.
Rejected: reusing the first execution id (the runtime journal, capacity and receipts are per occurrence), retrying
under the operation, more than one retry, backoff or a configurable count. Tests use inert `pi` scripts; no model
was run, so how a coordinating model reads a retried or replayable result is not established.
2026-11-17, stacking with child usage: both attempts used the model and each has its own lifecycle record, so a
retried outcome's `observedUsage`, and an error thrown after the retry's child started, carries both, and the
delegation reports their sum to the Pi session (`retry.first` keeps the first attempt's own). Before, only the second
attempt reached the session's totals.

### 2026-11-17 — Child model usage is included in the delegating Pi session's totals

Owner decision: include it in the parent's total, reported through Pi's tool-result `usage` field, so the session's
cost reflects its sub-agents; Daddy labels child usage as already included, so nothing is counted twice. Pi has
added tool-result usage to the persisted tool result message, session statistics, footer and cost since 0.81.0;
1.0.4 and 1.5.2 were read and run. `delegate`, `delegate_all` and `delegate_chain` set `usage` to the sum of their
children's observed usage when at least one was observed, and always put `childUsage` (`reported`, `measured`,
`unmeasured`, `coverage`) in the result details. Unobserved usage is never estimated. Each model call is counted
once at any depth: a child's session total includes what its own delegation results reported, so the reader in
`src/executors/child-usage.ts` and `activity-session.ts` keeps a child's own calls (the lifecycle record's `usage`,
whose meaning is unchanged) apart from those results, and its report to its parent is both. Summing the ledger over
an episode therefore still counts each call once, as `pi-daddy report` does; the retired episode cost ceiling
(`PI_DADDY_EPISODE_COST_CEILING`, 2026-10-07) is stripped from children and summed by nothing. In a child's session
a delegation result without a record counts as one unmeasured child, so does a delegation call of the current turn
with no result at all (the child stopped while it waited on its own child), and a record whose usage the host did
not keep counts its children as unmeasured. A reused operation reports nothing. A delegation call that throws after
its children ran (a critical-assurance block, an executor failure in `delegate` or a chain step, a fan-out whose
every child failed) still reports them: each call keeps its settled children under its tool call id, and one
`tool_result` handler (`extensions/child-usage-report.ts`) adds their `usage` and `childUsage` to the bare error
result Pi made of the throw. Pi keeps a handler's `usage` and `details` while the error text and `isError` stay
unchanged (1.0.4 and 1.5.2); a result that already carries `usage` or `childUsage` is left alone, and a refusal that
started no child is unchanged. The capability check is the session's own record, not a version string: the
dashboard's ledger frame (with the owning Pi session connected) says child usage is already in the session's totals
only for delegation results whose persisted tool result kept the usage, and names the ones that did not; a
`delegate` run from a Codemode script is in the totals through the `codemode` result but not in that line. Values
from a child's session are untrusted numbers, validated and used only as usage; Pi's session cost controls nothing.
A figure beyond the ceilings in `child-usage.ts` (1e13 tokens, $1e8 or 1e7 executions in one value, above what a
delegation subtree could use within Daddy's default bounds even at an implausible rate) counts as unmeasured, and
children are added one at a time, so only that child is unmeasured and its siblings keep their usage. Scout 0.3.1 does not set tool-result usage (it reports
host-observed token counters as text and details, never cost); the coverage words follow its
complete/partial/unavailable. Pi adds the usage of a parent-run tool, which runs nested in the waiting `delegate`,
to that same tool result, still once. Proven model-free with fixed numbers on a real three-level Pi tree and on a
real root whose three delegation calls throw after their children ran
(`test-integration/pi-sdk/child-usage-total.it.ts`, 1.0.4 and 1.5.2); no model was run and hosts older than 0.81.0
were not.
2026-11-17, stacking with parent-run tools: that nested usage is the root's own, not child usage, yet the persisted
result's `usage` holds it, so `childUsage` also records `cost` (the cost of the usage the call reported, its
children's alone) and the dashboard line sums that, bounded by the kept usage; a record without it falls back to the
kept usage. Shown on a real Pi root whose stand-in `scout_research` reports usage
(`test-integration/pi-sdk/parent-run-tools.it.ts`).

### 2026-11-17 — `delegate_describe` binds the definitionId for the session

Owner's decision: "The harness carries the IDs, and describe stays. Daddy remembers the ID from this session's
last describe of that agent and fills it in, and still refuses if the definition changed since." A successful
describe records agent → `definitionId` on the reload lifecycle; a refused or failed describe records nothing.
`delegate`, each `delegate_all` child and each `delegate_chain` step that names an agent and omits `definitionId`
gets the remembered one before any check; the unchanged identity check then compares it with
the current selection, so a definition changed since the describe refuses before admission with "describe it
again". A supplied ID always wins, is checked as before and never enters the memory; an agent never described
behaves as before (a Principal phase refuses with "describe it first", an ordinary definition runs unbound).
The memory survives `/reload`, because the conversation that saw the describe continues and a reload is exactly
when a definition can change; `/new`, resume, fork, tree navigation and an explicit root replacement drop it
(new owner lifecycle, explicit clear at every non-reload `session_start`, and a `session_tree` handler).
Result details carry `definitionBinding` (`supplied` | `remembered`). The ledger does not: skill-harness pins
the closed capability-decision schema and rejects a whole ledger on an undeclared field, so recording the binding
there needs a schema version coordinated with skill-harness. The model-visible evidence summary and public
capture's `requestedDefinitionId` (the caller's own claim) are unchanged, and `delegationArguments` keeps its
shape. An `operation_id` request digests the selected definition's `definitionId` in place of the caller's
spelling (the identity check has proved any ID present equals it), so hidden describe memory cannot turn an
identical retry into a conflict, and a changed selected definition is a different request. Operations retained
with a supplied ID or without an agent keep their digest; ones that named an agent without an ID get a new one
once. Rejected: clearing on reload too. A selected snapshot changes only at a session start, so a remembered ID
could then never be stale, and an ordinary definition edited and reloaded after its describe would run unbound.
The binding is a precondition, never a grant or an approval. No model was run; whether models stop mis-copying
IDs is not established. principal-pi-skills' own texts still tell coordinators to copy `definitionId`;
simplifying them is a separate change in that repository.

2026-11-28 amendment. By default, when a call names a selected definition and has no supplied or remembered
ID, Daddy pins the current snapshot for that exact name. Tool result details distinguish `selected` from
`remembered` (the session's last successful describe) and `supplied` (the caller's explicit ID). Only a successful
describe updates session memory. A stale supplied or remembered ID still refuses before approval or launch.
`PI_DADDY_REQUIRE_DESCRIBE=1` disables automatic pinning and restores the explicit describe or ID requirement
for bound Principal phases. In either mode, the caller names the agent and admission enforces the current grant.

### 2026-11-17 — The model receives an execution evidence summary; complete receipts stay outside its context

Owner decision: per child, `delegate`, `delegate_all` and `delegate_chain` return a version 2 summary to the
model: ordinal, ok/work/control, final and cleanup state, observation state when not complete, timeout/cancel/
spawn-failure/truncation flags that are true, a reason bounded to 160 characters, and one citable identity (the
operation ID, else the execution ID its cleanup names). A settled worker that did not exit normally also keeps its
receipt's cause when it is not `worker-exit` and a non-zero signal (`cleanup.receipt.reason`,
`cleanup.receipt.workerSignal`; review of 2026-11-17): without them a helper interrupted by a signal read like an
exit without a final, a SIGKILLed worker carried no sign of the kill, and a worker reaped on owner loss read
like a launch that never started. It is computed only from the unchanged version 1 projection, keeps each value at
its version 1 path, and carries no path, PID, nonce, boot ID, session/message ID or hash. Complete receipts stay in
result details (kept in the Pi session file when the session is persisted, withheld from providers) and in opt-in
public capture, which records version 1 as `runtimeEvidence` beside the summary response. The runtime settlement
journal keeps a receipt's identity and SHA-256 only, a stable operation's retained record keeps its `receiptPath`
and `executionId`, the receipt file itself is in the OS temporary directory, and the governance ledger records no
receipt. No Principal, Bookie, Scout or skill-harness code parses a receipt from provider-visible text;
skill-harness's capture reader is pinned to 0.45.0 captures. Principal's coordinator texts do ask the model to check
the "identity-bound receipt", which a Principal phase (always with an `operation_id`) no longer sees: it sees
`cleanup.state=settled` and the operation ID. Daddy reports settled only after matching the identity-bound receipt,
and Principal's `complete` rechecks the cleanup's execution identity from Daddy's native record, so a literal
coordinator blocks completion rather than passing it. Principal pins pi-daddy 0.59.0; its "identity-bound receipt"
wording must change in the same Principal release that adopts this one (suggested: "check the full native result
and the runtime evidence summary's `cleanup.state=settled` before dependent work; Daddy reports settled only with a
matching identity-bound receipt, and `complete` rechecks it against the execution identity; receipts stay in tool
details"). Failure and uncertainty states stay distinguishable without prose, tested with the shapes real runs
produce. Ledger, details, capture manifest and cleanup behaviour are unchanged; no model was run, so model behaviour
is not established.

### 2026-11-17 — Allowlisted parent-run tools for governed children

Owner's decision: a read-only allowlist, starting with `scout_research`; the child needs the capability in its
grant, the parent runs the call under its existing permission prompts, and the result returns as untrusted
evidence. **This is a new path for authority:** a child can cause a parent-only tool to run in the root session.
Its bounds, each forced by a test: the allowlist is the constant `PARENT_PROXIED_TOOLS` in
`src/kernel/parent-tools.ts` (today `scout_research` only), widened by a dated decision here and never by
configuration, pattern, grant or observation. The planner admits a tool only for a root session whose definition
ceiling and grant name `tool:<name>` exactly, which holds the tool, sees it callable from another tool, and whose
delegation tool context offers `executeTool`; otherwise the 2026-11-13 refusal stands unchanged in code and words.
The existing gate applies at delegation. The transport is the existing owner socket (`auto-mode-policy.ts`); a
request must present the execution id and per-execution key of a running child granted that tool, and the root
re-applies the same predicate and its own grant before calling `ctx.executeTool`, so its hooks and permission
prompts decide and a block reaches the child as an error. Arguments are bounded at 64 KiB, results at 64 KiB of
text; `details` and non-text parts never cross; the text is fenced as untrusted evidence. One call per child at a
time; settlement, exit or disconnection cancels it; a child cannot pass the tool to its own child.
`PI_DADDY_PARENT_TOOLS=0` restores the refusal, and any value other than `1` or `0` is also off and reported.
The tool runs with the root's model, credentials and settings, not the child's. Bookie recall stays off the
list: Bookie authorizes disclosure for `ctx.model` of the session running its tool, which here is the root's,
while the text would reach the child's model, chosen per delegation and resolved in the child process (possibly
in another cwd with other provider settings). Nothing in Daddy can prove at call time that the two are the same
human-approved destination. Adding Bookie needs Bookie to accept and verify the consuming destination itself, and
Daddy to pin and attest the child's resolved destination for that check; until both exist, do not add it.
2026-12-29: arguments may have 1 MiB and results 4 MiB. The tool decides how much it returns, and the child gets what
the root would get.

**2026-11-17, after independent review — same model only.** Owner: "Same model only. Allow the proxied call only
when the sub-agent runs on the same provider and model as the parent; otherwise refuse as today. Document that
the brief is saved under the parent session." The review had found that the Bookie argument above applies to
Scout too: `scout_research` binds its run to the destination of the session running it (the root's) and can
quote operator-selected inputs, while its answer reaches the child's model. The rule: what Daddy can observe of
a child's model before launch is the one `provider/id` it passes as `--model` (an explicit `model`, a
per-definition session or project setting, authored `runtime-preferences`, or by default the root's own current
model; definitions have no `model:` field). A parent-run tool is admitted only when that value, read as Pi
reads it (provider before the first slash), names exactly the provider and id of the root's current `ctx.model`.
No `--model` (Pi's configured default), a separate `--provider`, or a root without a model is unknown, and
unknown is not the same. The planner decides with the delegating call's model; the root checks again at launch
(a gate prompt sits between) and at every call against the model Pi reports then, so `/model` in the root
refuses a running child's next call. Otherwise the 2026-11-13 refusal stands, with one added sentence naming the
model as the reason. Only provider and id are compared: the child resolves api, endpoint and credentials itself
after launch, from the same agent directory and environment but without extensions, and Daddy does not observe
that. Listings with no delegation in hand (agent list, `/grants`, startup summary) leave the model to dispatch.
Also corrected here, not by the owner's words above: `scout_research` is not read-only in the root. It spends
the root's model, credentials and Docker (with egress to child-chosen `sourceUrls`), saves its brief under the
root session (`~/.pi-scout-research/briefs/<digest of the root session id>/`), appends it to the root session
as the root's latest saved research (the root model is then shown the child's reference instead of its own
earlier one), and indexes it in the root's bounded workspace inventory. Its answer text, including that brief's
path, crosses. A thrown tool error or a root `tool_call` block crosses as an error result with its text; only
failures outside Pi's pipeline become Daddy's fixed refusals. One call per child means one run in the root: a
cancelled run that ignores its signal keeps the child's slot until it settles.

### 2026-11-16 — Tool inventory observations precede settled availability claims

Before the first native callable-tool observation, an unknown extension capability in the startup summary
is pending discovery, not evidence of an uninstalled package. Refresh the catalog before reporting the
settled summary; `/new` must observe again. This is presentation only: the real planner still refuses
unknown, hidden, denied or gated capabilities. Parent availability does not qualify a child provider.
Name unsupported child delivery explicitly and keep such work in the parent session. Synthetic terminal
fixtures use the shipped renderer but do not establish human usability or live producer health.
2026-11-17: an allowlisted parent-run tool is reported as run by the parent for the child, not as unsupported
(decision above); every other unsupported tool keeps this wording.

### 2026-11-16 — Correctable delegation inputs and honest turn completion

Describe returns exact agent and definition ID together in `delegationArguments`.
Validate every supplied definition pair before claiming any batch operation; an ordinary
argument correction must not consume earlier siblings' identities. Keep dispatch-time
source, grant, ownership, admission and cleanup checks. Never infer a missing agent or
replace a stale identity silently. A normally settled parent turn is shown as ended,
not as successful execution of its last tool action. Retain failed actions separately;
only current permission, input and review requests ask for user attention.
2026-11-17: describe also binds that ID for the session, so an omitted one is filled in (decision above). A
remembered ID that went stale refuses like a supplied one; nothing infers an agent or replaces a stale identity.

**2026-11-16 — current status and useful saved content are separate terminal observations.**
The visible dashboard requests bounded, coalesced producer refresh independent of open choices. Only an
accepted producer report renews its timestamp; connection traffic does not establish health. Producer callbacks
must be cancelable metadata reads with no model, research or note-write work. Owner replacement, disconnection
and revoked access cannot keep old content current. Negotiated inventory is a separate bounded terminal-only
projection: scoped titles, summaries, findings and gaps, with exact references under source details. It neither
injects context into the model nor grants model-facing read permission. Saved research, current worker readiness
and the latest run outcome remain distinct. Keep legacy producers working without invented inventory or counts.

**2026-11-16 — the advertised agent list follows child delivery.** The `agent` description on `delegate` and
`delegate_all` omits a definition whose declared ceiling `childToolDeliveryRefusal` refuses, given the tool
inventory and extension path the planner is handed. It is a description, not a second enforcer: the planner
still decides every spawn and `/grants` still reports each refusal with its reason. The filter only removes
names, is recomputed only at the existing refresh points, and treats an unreadable inventory as unobserved
and an unreadable ceiling as not offered rather than throwing into a Pi hook. Definitions refused for an
undeclared or pattern ceiling are still listed when their remaining entries are deliverable.
Model-free controls compare the list with the planner in both directions; no model run establishes which
definition a model then chooses.

**2026-11-13 — child delivery is checked separately from parent permission.** The current public Pi tool
origins must identify a qualified native tool or Daddy's own explicit governance entrypoint before an
authorized request can ask for approval. External extension, MCP and SDK-only tools are refused instead of
being silently dropped by the child. Do not load all parent extensions, infer a working remote provider,
or weaken the tool allowlist to repair this refusal. Independent fan-out siblings remain independent;
the chain's existing upfront planning stops all steps when one cannot receive its tools.
2026-11-17: narrowed by the parent-run tools decision — a tool on that fixed allowlist is delivered by the root
running it, not by loading a provider in the child; everything else here is unchanged.

Selected definitions expose frozen source locations in `selectedResources`, including only the validated
Principal package root where applicable. The locator is bound into the definition identity and appended
beside the unchanged authored body. It conveys no resource contents, tool/skill grant or task approval.
Existing selected manifest/hash checks remain mandatory. Native startup controls observe exact tool origins,
active tools and both prompt components; they establish loading behavior, not model compliance or Scout health.

**2026-11-12 — command payloads stay off the native owner's argv.** A bounded inherited pipe delivers
literal command arguments before the helper forks or publishes ownership; the pipe closes before either
process can execute work. This prevents matching the helper solely because a service-name cleanup pattern
appears in delegated task text. Helper metadata remains visible. The gate, pidfd cleanup and exact final/receipt attribution
are unchanged. Worker executable arguments remain the command's own contract, and cleanup should still
use an exact owned process handle. This is accidental-match prevention, not hostile same-user confinement
or a general service manager. Synthetic session-restricted pattern and exact-PID controls force the argv
property; interruption with worker exit zero still supplies no final, and operation reuse starts no new work.

**2026-11-11 — native questions are live input observations.** Public Pi native select/confirm/input/editor
start/end events may supply one current input row, bound to the current
session and canonical folder. Answer, cancellation, session change and disposal clear it. A pending Daddy
approval takes display priority. Generic custom UI events do not distinguish loading screens from questions,
so they never infer a user wait; existing explicit producer approvals keep their own state. Do not parse
terminal status sequences, assistant text or private answers, or derive permission from a display signal.

**2026-11-10 — open choices are parked project decisions.** Enter may inspect a current Bookie choice through
the authenticated parent. An explicit save writes the selected option or typed answer against that note’s
revision. Leaving the picker writes nothing. Recommendations need a reason and supporting evidence. Read-only
publishers continue to show details. A saved choice never creates a permission or attention request.

**2026-11-09 — first-run initialization is automatic in the interactive parent.** Existing disable and
opt-out choices still win; replacing a different installation needs a separate human choice. Read the currently
selected agents at open and reconcile Pi's later contributions before first dispatch. Opening a project never
records a wider grant or opts the project into the governance ledger. Project defaults still bound subsequent
tool observations after explicit init.

**2026-11-04 — display cannot replay semantic validation.** Initiative terminal refresh uses only bounded
last-observed owner facts, preserves their timestamps and exposes absent or stale observations. A display
refresh cannot invoke canonical work-map/currentness scans or become authority. The bound coordinator still
revalidates selection, generation and native/effect evidence at actual reads, admission and launch. Avoid
calling the same selected-scope callback twice through nested adapter and coordinator wrappers.

**2026-11-04 — neutral exact effect outcomes.** Selected work-map owners may supply one bounded target per task,
bound to its revision. Daddy retains exact reported outcomes and provenance beside the original attempt/receipt;
it does not interpret package publication or infer success from process exit. Unknown never reconciles effects.
Historical target recovery remains possible after a plan amendment, while current target observations stay separate.
The current owner revalidates the receipt and native settlement; a human attestation is labelled as such, never
provider proof, semantic task acceptance, or renewed execution authority.

**2026-11-04 — durable stable-ID producer evidence.** Admission and exact visible outcomes now have immutable,
private producer manifests under the selected agent directory. The live operation owner remains authoritative;
historical readers and Pi custom references cannot grant permission, approval or automatic continuation.
An admitted attempt without a complete result remains uncertain across restart. Retain failed/partial evidence
as such; exclude raw sessions, private reasoning, environment and task arguments. Bookie registration is a later
idempotent consumer action, never redispatch. Files are bounded per artifact; lifetime retention remains operator
owned. Keep the pure record in kernel, persistence in governance and native-final adaptation in extensions.
Principal dual-definition binding is a compatibility adapter; ordinary roles do not need its package.

**2026-11-03 — retain operation identity for preflight denials.** After owner/definition checks and a
completed admission preview, non-approval refusals with a valid explicit operation ID elect and finish
only their own unlaunched occurrence as `not-started`, then throw the original typed refusal. Duplicate
or conflicting requests never rewrite an existing owner, and observation failure stays loud. Permission,
capacity, routing and execution checks remain unchanged. A successful status lookup with no record now
names absence separately from an unavailable owner; neither supplies no-start proof. Historical missing
records are not reconstructed from caller prose, ledger fragments or an idle runtime. Correct authority
and use the coordinator's explicit retry only when native settled/no-start proof already exists. Errors
before a completed preview, process loss and historical recovery remain outside this repair.

**2026-10-27 — extension-triggered activity is not a user turn.** Pi's custom run hook records the
explicit custom type and starting text, rather than selecting a queued or earlier user from the branch.
User-triggered runs retain their finalized-current-user behavior. Both activity views label custom roots
as extension turns; older records remain readable. The existing private-content/metadata-only/off policy
applies to custom text too; image payloads and extension details are not copied. This is observational
attribution only: no trigger metadata confers human approval or changes grants or child execution.
2026-12-29: that policy now stores texts only with `PI_DADDY_ACTIVITY_CONTENT=on`.

**2026-10-27 — installed-package smoke uses an exact self-consistent Pi runtime.** The fresh-package
smoke selects Pi 1.4.0, whose internal dependencies are exact. A fresh Pi 1.0.4 installation resolved a
newer incompatible Codemode dependency and failed before Daddy loaded. The lockfile-backed integration
tier remains on Pi 1.0.4; no broad version range, peer restriction, or global runtime upgrade is added.

**2026-11-09 — JEV controls open an owner dialog.** Settings advertises optional controls reported by Harness; opening a budget, model or prompt-hint editor neither approves spending nor increases authority. The current parent session owns the decision. Older Harness implementations remain readable and toggleable.

**2026-10-10 — JEV route display stays observational.** Dashboard Settings accepts bounded provider/model/transport identifiers from the owner Harness; absent fields remain absent for older releases. It does not infer a provider, switch models, resolve credentials or grant consent. A refreshed owner status replaces the transient consent instruction after the dialog settles.

**2026-10-10 — Standalone diagnostics keep retention validation local.** The offline exporter and runtime share the unchanged retention schema and semantic checks. Its fixed schema vocabulary is evaluated without host peers; unsupported vocabulary refuses construction. A differential fixture checks the original TypeBox schema decisions, and the package smoke exports real selected files and retention gaps from a clean prefix without Pi or TypeBox. This does not change extension peer ownership or grant training rights.

**2026-10-09 — Explicit local diagnostic export.** The offline exporter reads only operator-selected files and one-level retention roots, filters native reasoning/structured environment fields, and records original and transformed hashes separately. Content-addressed output deduplicates bytes; missing evidence stays missing. Exact embedded JSON strings survive when no redaction is required. New private output never grants training/export eligibility or task approval. Free-text secret detection is heuristic, and source reads are individually checked rather than an atomic whole-workspace snapshot. Native child retention observes the final session after execution instead of attempting a predictable pre-spawn read.

**2026-10-09 — operator-controlled session Auto and actionable dashboard.** The owning session keeps live Auto
permission authority. `PI_DADDY_AUTO_MODE` accepts only 0/1 and sets the session default; `/grants auto` and the
connected dashboard mutate that same owner. Descendants receive a read/admit/wait reference, never the dashboard's
mutation credential. Each new delegation/chain admission rechecks live authority. Automatic answers are once-only
`source: auto`, never banked or exported as reusable human approvals. OFF affects future admissions, not already
admitted work; reload retains the choice and a new native session resets it. JEV and LoRA consent remain separate.
The dashboard prioritizes current work and actual pending requests, acknowledges control changes before displaying
them, and reports disconnected control as unavailable. This amends ADR-0036's enforcement-control restriction only
for the explicit operator Auto switch; capability and execution checks are unchanged.

**2026-10-08 — current-turn observation and human-paced approvals.** Root activity binds its initial user text
at the first model-context boundary, after all message transforms, with settlement as the cancellation fallback.
The active branch supplies current finalized prompt/final bytes; observed hook text is a same-turn fallback.
Steering must not overwrite the initial prompt or seed a later task. Session boundaries clear pending observation.
This reverses the former pre-start finalized-user cache, which attached the previous turn's input to the new final.
Interactive permission waits no longer have an implicit deadline; explicit deadline, dismissal and cancellation
remain non-authorizing outcomes and are separately recorded. The additive `expired`/`aborted` ledger values require
schema-pinned consumers to re-pin. Child runtime defaults are unchanged and visible through `/grants`; diagnostic
retention remains an explicit local one-launch option independent of JEV/LoRA consent. Regression tests follow
Pi's actual lifecycle order and force late approval, expiration, cancellation and consecutive-turn failures.

**2026-10-08 — runtime settlement journal and trusted resume facts.** An operator-agent-directory runtime settlement journal is a new control-state store, separate from the unchanged
native ledger contract. It persists no task text, grants or approvals. A held OS lock excludes concurrent session
owners. Pending launches and exact native identities precede the gate; finish and restart verify original durable
receipts. Unknown or missing proof and control failure cannot become idle. The versioned same-process event bridge
reports these facts to Principal, which alone handles explicit operator arming, checkpoint consumption and fixed
continuation. New/forked owners do not inherit checkpoint authority. Stable scope/digest survives clean restart;
owner PID identity rotates. The journal and event bus assume cooperating same-uid code, not hostile containment.
No advisor, automatic model choice or metered decision service is restored.

**Opt-in public evidence capture, 2026-10-08:** the operator may configure a private local capture directory
before starting the coordinator. Only then do selected discovery snapshots retain their admitted source bytes;
returned definition/delegation content receives a compact reference to an exact pre-reference public capture.
The source identity comes from the actual planning context, not a later filesystem read or model transcription.
Caller-requested identity, observed definition identity, allocated execution identity and actual native outcome
remain separate. This is a narrowly authorized local exception to the historical result-retention omission;
request task arguments, native private sessions/reasoning and hidden details remain excluded. File integrity
never grants authority, review approval, task acceptance or automatic resume. The native ledger is unchanged.
Capture errors are loud observations that preserve original work results and exception semantics. Root paths
are canonical, private and operator-selected; writes are bounded, exclusive and synchronized before publishing
refs. Same-user hostile authenticity and a lifetime retention quota are not claimed. JEV/LoRA use remains
optional downstream offline evaluation; no advisor, metered API or automatic policy is restored.
**Amended 2026-11-17:** the captured `response` holds the version 2 summary the model received; the manifest's
`runtimeEvidence` keeps the complete version 1 projection.

**Model-visible execution evidence, 2026-10-07:** native delegation results append a versioned allowlisted
projection of their actual final identity, process cleanup receipt and observation state to text content.
Pi's provider conversion does not send tool-result details to the coordinating model. The projection preserves
missing/unknown states; it never grants authority or asserts task acceptance or workspace cleanup. Full authored
final text and structured details remain unchanged, and chain composition still uses only the authored final.
Private session contents, reasoning and raw diagnostics are excluded. Existing typed pre-launch refusals and
critical-assurance exception semantics remain unchanged. Model-free wiring and real provider-conversion tests
protect this boundary; they are not model-compliance qualification.
**Superseded in part 2026-11-17:** the model receives the version 2 summary (decision above), not the complete
final identity and process receipt; the complete projection stays in details and public capture.

**Ledger contract correction, 2026-10-07:** derive the exported capability namespace pattern from the same
CAPABILITY_NAMESPACE_PREFIXES source as runtime validation. Existing context grants were valid runtime data
but rejected by the stale published schema. This is a schema compatibility correction, with no new authority;
pinned consumers must explicitly adopt it. Production-builder fixtures include context grants, and regression
checks compare every runtime namespace and identifier-tail boundary against the published schema.

### Captured execution and staged backend qualification — 2026-10-07

The authorized Release A targets Pi 1.0.4 and captured Linux x64 execution. A complete final requires settled Pi
JSON protocol plus an exact current persisted branch/turn match. The native subreaper's execution-bound receipt,
not parent death or pane closure, establishes subtree cleanup. Uncertain cleanup retains capacity and workspace
exclusion; referenced ownership directories are durable evidence. Optional observation/display loss cannot replace
verified primary work. Native tool results preserve separate work, final, cleanup and observation state.

Captured subprocess execution is the sole executor across Linux, macOS, and Windows.
It also reverses ADR-0033's partial required handoff: oversized complete output blocks the dependent step and stays
available in the returned result. These are mechanical process/protocol guarantees, not model quality or hostile
same-user containment claims. Source tests include actual model-free Pi CLI and native phase handoffs.

**2026-10-07 — passive cost coverage (P03).** Episode reports preserve a missing recorded child charge as null,
separate from an observed zero. Rows, groups and totals retain the observed subtotal with complete/partial/unavailable
coverage. Incomplete episode costs do not become zero-valued percentile samples. Coverage is explicitly limited to
recorded child executions, excluding unrecorded/root work. This is read-only accounting and never admission policy.

**2026-10-07 — surviving read guards (P17).** Authority metadata reads are byte-bounded, nonblocking for FIFOs,
strict UTF-8, and checked through their held descriptor. Only ENOENT means absent. Failed async closes retain the
exact FileHandle and an explicit retry capability; retry cannot turn the original operation into success. Discovery
failure belongs to its initiating lifecycle and cannot poison an explicit replacement owner. The synchronous
planner seam fails terminally on close failure: a numeric fd cannot safely be retried after reuse. Named context
files require Linux held-descriptor confinement proof and refuse when that proof is unavailable. Pruned handoffs
use Pi's public getBranch() ancestry; unavailable input is labeled incomplete, with no full-history fallback.
Approval timeout parsing runs only for a needed new prompt: absent was 120 seconds (superseded by the
2026-10-08 human-paced approval decision above), literal 0 is unlimited, otherwise
canonical positive whole seconds through 2,147,483. Unused malformed settings cannot revoke existing authority.

One paragraph each: the decision, the reason, what was rejected. The ADR numbers are pointers into git history
(`git show 9cf2904:docs/06-decisions/`).

**2026-10-07 — retire monetary interventions, external advisors and automatic model prompting.** This supersedes
ADR-0077 and the advisor portions of ADR-0076/0078 and the 2026-09-29 runtime/accounting entry below. The user
explicitly approved removal: cost never controls execution, and delegation never consults an external adviser or
opens a first-use chooser. Manual model controls, permission approvals, nonmonetary limits and passive historical
usage remain. A closed compatibility list ignores retired inputs without rewriting user configuration; current
argument validation remains. Historical advice and cost-gate event schemas/readers remain for retained records.
Pi 1.0.4 is the qualified integration target for argument preparation and native error results. The production
change that breaks the retirement tests is reconnecting an advisor, monetary stop or automatic prompt to dispatch.
Future JEV/learned-policy experiments may consume versioned sanitized decision and outcome evidence outside the
authority path; this does not restore automatic runtime advice or promise a trainable JEV model.

**ADR-0008 — capabilities attenuate monotonically.** A child's effective grant is
`(requested ∩ parentGrant ∩ ceiling) \ (gated \ approved)`, and the `∩ parentGrant` term is the invariant: no agent
can confer what it does not hold, so escalation is impossible by construction rather than by policy. The root
orchestrator holds the full catalog and grants freely; every level below can only subtract, and because the spawn
tool is itself a capability, depth control falls out of the same rule (a numeric depth bound remains as a cheap
backstop). Every decision was intended to be recorded and the `denied` set is the security signal, since an agent
repeatedly asking for what it does not hold is the escalation tell. **Amended 2026-09-29:** recording is conditional
on a configured governance ledger; attenuation does not depend on one. Rejected: a policy engine adjudicating each grant (a complexity
magnet that puts model judgement on the security path), static grants only (declines what was asked for), and
trusting the orchestrator (fails silently the moment untrusted content reaches a grant decision). Amended
2026-08-12 to add the fan-out budget as a cardinality companion: grant, depth, budget and approvals all shrink downward.

**ADR-0010, ADR-0014, ADR-0021 — approvals are once, session or always; the task is never stored.** A gate is
answered by a human at the root, because governed children run `--print` with no UI and pi's non-interactive
`confirm` resolves false, so descendants require an inherited approval. Approvals are inheritable, riding down the subtree intersected with each child's grant,
because a memory-only non-inheritable model (the pi-fabric shape) would confine gated work to one level below a
human. `always` persists for a bounded period keyed `capability@subject` and is offered only when the subject is a
human-authored definition; the model-chosen `tools:` path gets deny, once or session and never writes to disk, and a
model-supplied role as key was rejected because a key the model controls is not a key. ADR-0014 moved the store out of
agent-writable workspace into the user's pi agent directory, threaded scope and subject through propagation so a
`once` never crosses a spawn and one subject's yes cannot satisfy another, and made writes atomic with no symlink
following; signing was rejected as an addition rather than an alternative, and dropping `always` was rejected because
repeated prompting is what produces reflexive approval. ADR-0021 removed the task text from the store entirely (the
write path projects entries through a whitelist), rejecting both a stored digest-as-provenance and a narrowed rule; the
task is shown only in the dialog, where a human needs it and where it is not at rest. ADR-0014 also records the
proportionality: once a child holds `bash`, hardening this store buys confidence, not security.

**ADR-0012 — `bash` is a governance hole and containing it is the operating system's job.** A child granted `bash`
can start a completely ungoverned pi descendant with no ledger line, no depth increment and no grant computed
(probe `g5-bash-escape`); the mechanism is "the child can execute programs", so `--tools` is not defeated but
bypassed. The decision: gating is closed under subsumption (gating `write` also gates `bash`, never the reverse, so
least privilege is not inverted), `bash` is gated by default in any governed session (an explicitly empty gated list
turns that off; absent and empty are distinguishable), and the product's guarantee is scoped to the tool surface pi
exposes. Rejected: refusing every `bash` grant (makes the package useless for real delegations) and requiring an OS
sandbox for any grant containing `bash` (the only true fix, disproportionate for a threat model of cooperative but
fallible or prompt-injected agents; it becomes live if a deliberately adversarial child is ever in scope). The
revisit trigger fired 2026-09-04 when a child in an empty working directory edited a file in another checkout
(probe `g38-cwd-is-not-containment`); that confirmed the boundary and did not select the sandbox option.
2026-12-29: `powershell` is gated like `bash`, by default and when `write` is gated. It is the same hole.

**ADR-0016 — this package is the spawner, not a fence.** `delegate` was the only spawn path and can spawn a named
definition; **amended 2026-08-17:** the governed `delegate`, `delegate_all` and `delegate_chain` family is the only
spawn path; Agent Skills `SKILL.md` is the definition format, `allowed-tools` is the ceiling and the body is the
child's system prompt, with anything the spec lacks placed under `metadata` with `pi-daddy-` keys rather than invented
frontmatter. The standard declares intent and enforces nothing; passed through `--tools` it becomes structural, which
is the product's one sentence. `allowed-tools` patterns such as `Bash(git:*)` are refused loudly because pi's
allowlist is name-granular and every reinterpretation either widens or silently narrows. Governing `@tintinweb/pi-subagents`
from outside was impossible: its `SpawnOptions` has no `tools` field, its RPC is `ping`/`spawn`/`stop` with no
configuration query, `subagents:rpc:spawn` never produces a `tool_call`, its children are in-process sharing one
`process.env`, and its registry is unreachable by import (probe `g13-subagents-coupling`), so an interceptor
could refuse or allow but never narrow. The interceptor was therefore demoted to a tripwire and the ported ceiling rules
deleted; keeping the pi-subagents frontmatter, inventing a format, or keeping the full fence were all rejected. Captured
subprocess execution is the sole executor.

**ADR-0017 — a definition is spawnable only when the grant names it.** The catalog emits `agent:<name>` for every
definition, and this ADR made holding that id (or `tool:*`) a real prerequisite in the planner, so "may spawn
`review`, not `deploy`" becomes expressible and attenuates downward like every other capability, with a definition's
own `allowed-tools` declaring which definitions it may spawn in turn. It first fixed the observation step that was
silently dropping every non-tool namespace from a session's own grant. Rejected: deleting the namespace (the "a child
with `bash` escapes anyway" argument proves too much, since it would also retire the depth bound, the ledger and the
fan-out budget), and an opt-in form where an absent `agent:` id permits everything (the inversion ADR-0016 had just
removed from pi-subagents' format, and unreasonable about locally). The format decision itself, SKILL.md as the
definition, is ADR-0016's; this one supplies its authorisation half.

**ADR-0020 — the approval store moves without migration.** Persisted approvals live in one file per governed
directory, named by the project's basename and a hash of its path, so the keyspace collision that let one project's
`always` delete another's becomes inexpressible rather than handled, and `revoke --all` cannot reach another
project's file. The old shared file is ignored, not migrated, and named once at session start so an operator whose
approvals stopped applying learns why; entries keep their `cwd` field so a copied file still authorises nothing.
Rejected: nesting projects inside one file (every write still rewrites everything, the bet that had already lost four
times), migrating the old file (code that runs once, on one input per machine, in the layer with the most recorded
defects), and deleting persistence entirely, which was steelmanned and lost only because the cost lands on the default
`bash` gate, the one an operator does not opt into and the one most exposed to fatigue. ADR-0076 PR 3c applied the
same precedent literally when the user-level stores moved under one `pi-daddy/` directory: nothing copies authority.

**ADR-0033 — a chain is planned as one unit, and a prior agent's output is data.** `delegate_chain` is a single tool
call planned in full before any step runs; each step is authorised, gated, audited and bounded exactly as `delegate`
is, so a chain is composition, not a new privilege path. The previous step's output crosses as a fenced, labelled,
nonce-delimited verbatim block whose nonce is generated after the producing child has finished (so it cannot forge its
own closing fence), capped at 32 KiB keeping the tail with truncation labelled inside the fence; each step spends one
fan-out unit, a failed step aborts the remainder while completed results are returned, a chain is a straight line with
no branching, and each step's ledger record names the child whose output composed its task. Rejected: quarantining
output in a file (makes `tool:read` a hidden prerequisite and a step that never reads it fails silently), a structured
contract (every definition rewritten), and raw verbatim (what the ungoverned extension did). The gate as first written,
"asks once for the union", was unimplementable because one dialog means one subject; it was amended 2026-08-17 to
"every dialog raised upfront, at most one per `capability@subject`", and amended again 2026-08-18 after the gate was
found ignoring `plan.ok`, letting one `once` authorise siblings and recording no approval. The transferable lesson is
recorded there: a new caller of an existing mechanism must list every rule the ordinary caller obeys and inherit them.

**ADR-0034, ADR-0035 — workspace leases are exclusion, not shared memory; routing is a capability.** A governed
writer lease is a kernel `flock` held by a helper process whose stdin the parent owns, so the kernel releases it on
any death and the helper stops the attached child first; read-only children take no exclusive lock, writers for one
canonical root contend on one lock regardless of the model-chosen id, and the lease coordinates pi-daddy-governed
children only. It is not a filesystem lock, a sandbox, a proof of prompt compliance or an implementation of another
controller's `writer` field. Rejected: process-local maps (separate pi processes could both be writers and SIGKILL
leaks ownership) and reusing the mtime-stale file lock (transfers ownership after ten seconds with no liveness check).
Correlation metadata is copied verbatim, bounded, and never consulted for capability resolution; the planner records
digests it computes itself. ADR-0035 then made the destination a capability: routing to workspace `W` requires
`workspace:W` in the caller's effective grant, refused with `WORKSPACE_NOT_AUTHORIZED` and recorded as a denial, with
`workspace:*` held but never inherited; it shipped as a deliberate breaking change because failing open for
compatibility is the one thing an attenuation fix must not do. Rejected: re-supplying a narrowed registry file per
child (temp-file lifecycle, no gate, a second governance mechanism; it composes and may come later), an explicit
allowlist argument (a third propagation channel), and recording routing as a non-goal (unlike the `bash` escape, the
ledger would then assert an authorisation nobody granted). Access level is still derived from requested tools, not
from the id.

**ADR-0038 — the child timeout is a wall clock, now sixty minutes, and the wall clock was never the real
problem.** The default child limit is inherited by descendants, measured in seconds, operator-overridable, and zero
or a malformed value selects the default rather than disabling it. It was raised from ten to twenty minutes on
2026-09-02 after repeated `CHILD_TIMED_OUT` outcomes, and to sixty on 2026-09-21 when the operator saw a build
running the test suite killed at twenty; keeping the shorter value was rejected each time because it preserved the
observed cutoff. The dated note records why the number cannot be right: a `pi --print` child gives its parent no
activity signal until it exits, so no wall-clock value distinguishes working from hung.

**2026-09-22 (PR 3e, 0.32.0): the working bound is inactivity; the wall clock is a runaway ceiling.** A child is
stopped when `PI_DADDY_CHILD_IDLE_TIMEOUT` seconds (default fifteen minutes; zero or malformed selects the default)
pass with no activity. Activity is any stdout or stderr byte, a change to the child's pi session file, or, on the
process executor on Linux, CPU time consumed by the child's process tree or a change in its descendants (read from
`/proc`). Every child now gets a session file: the plan's `--session` when native retention asked for one, otherwise a
private temporary file removed on every path after the run. That means every child's transcript is on disk for the duration of its
run, under a 0o700 directory in the temp dir, whether or not retention is on. The session file alone is not enough,
and the review of this PR is where that was learned: pi persists an entry only when a message or a tool result ends,
and writes nothing before the first assistant message completes, so one long tool call is silent on the file; the
process-tree signal covers that case. Not covered: a child whose very first model response takes longer than the
bound while the model is rate-limited, and a tool call that waits on a remote consuming no CPU; both are stopped as
idle, and that is the bound's meaning. `PI_DADDY_CHILD_TIMEOUT` keeps its semantics (seconds, inherited, zero or malformed selects the default) but
its default is six hours and its role is the ceiling for a child that never goes quiet, recorded as `deadlineAt`; the
inactivity bound is recorded as `idleTimeoutMs` on the starting and running lifecycle events, and a stop is recorded
with reason `idle-timeout` or `wall-clock`. Rejected: pi's `--mode json` event stream, because it would have moved the
child's answer into a JSON envelope and put every tool result under the output cap; the session file gives the same
signal with no change to the answer path and is also the substrate context handoff will fork from.

**ADR-0076 — five layers, one ledger, one state directory, one environment prefix, then context handoff.** The
source is `kernel/`, `governance/`, `executors/`, `advisors/`, `products/` with a test that fails on any upward
import; `extensions/`, `src/index.ts` and `src/cli.ts` are composition, allowed to import anything and forbidden to
be imported. Every append-only store shares one record envelope (`v`, `seq`, `prev`, `at`, `kind`, `id`, `body`,
`digest`) with one reader, a writer that refuses `LEDGER_DAMAGED` on a torn or tampered tail, and a repair command that
truncates only with explicit consent; project state lives under `.pi/pi-daddy/` with `settings.json` the only
package-designated committable file (this repository deliberately ignores all `.pi/` local state); environment names are `PI_DADDY_*` only, with the kernel exporting the closed list of governance
keys that the child-environment hook refuses to set; exports are collapsed and Prettier at width 120 plus a
statement-count guard replace the newline-count guard. Rejected: letting the feature pull the cleanup (this is the
process that produced the state being cleaned), a strangler copy of the kernel (two copies of one truth diverge,
which the register records happening three times), and keeping every public contract (would keep every store alive).
The advisors boundary is fixed here: types in `advisors/` carry no `Capability` and no refusal code, no kernel or
governance function accepts an advisor result, and an advisor may select, rank, annotate or propose but can never
widen `effective`, satisfy a gate or replace a human answer. The first advisor is Jev, TypeSafe's non-generative
decision model, reached through OpenRouter's `POST /api/alpha/decisions` for model `typesafe/jev-1.13`; it is default
off, was originally proposed as a dashboard toggle at four decision points, degrades to "no advice" on a two-second
timeout, and every use was intended to be an `advice` record. **Amended 2026-09-29:** records exist only when a
governance ledger is configured and the append succeeds; append failure is currently silent and is a live audit gap.
**Amended 2026-09-22:** ADR-0077 and ADR-0078 are written below;
there is no advisor dashboard toggle, and the shipped decision points are effort selection and narrowing a `pruned`
handoff.
The ADR's non-goal "no user-facing capability is deleted" was reversed by amendment for five lab features and is
reversed further by this cleanup; since the ADR file no longer exists, AGENTS.md is where that reversal must be
recorded. Revisit triggers: an exemption added to the import-direction test instead of a hook, a `Capability` field
or refusal code appearing in `advisors/`, the second fresh-session probe failing, or the programme exceeding twelve
pull requests before context handoff lands.

**ADR-0078 — context handoff is an attenuating dimension, not a parameter (2026-09-22).** Until this, a governed
child received two things: its definition body and one task string. That floor is deliberate — everything that can
influence a child should be something the grant names — and it is also why delegation here was cheaper to govern
than to use, since a parent had to restate in the task anything the child needed to know. So what crosses is a
capability. `context:<mode>` is a sixth namespace, intersected with the parent's grant and the definition's ceiling
like any other id, visible in `/grants`, present in the ledger's effective set, gateable, and impossible for a child
to widen. Rejected: a separate inherited bound of the shape depth and fan-out use, because ADR-0035 already refused
to add a propagation channel for routing and the argument holds twice as hard for a second one; and a frontmatter
field honoured at spawn, which would not attenuate at all.

The five modes are ordered `none < files < pruned < summary < fork`, and each subsumes every weaker one through the
same table that makes `tool:bash` subsume `tool:read`, so a parent holding `context:fork` may hand a child
`context:files` without holding that id separately. The order is by how much of the parent's session can cross:
`files` carries content the parent names, `pruned` carries turns a rule selected, `summary` carries whatever the
parent chose to write, `fork` carries everything the parent has seen. `summary` outranks `pruned` because a sentence
the parent composes is unbounded in what it may reveal, while a pruned selection is at least traceable to turns that
happened. A definition's `allowed-tools` declares the CEILING; the mode on a given call is the request, so a
definition permitting `fork` does not fork on every spawn, and a definition declaring no `context:` id receives
nothing. That check is in the planner rather than in `resolve`, because on the `agent` path the requested set IS
the ceiling: review measured the first version handing `context:fork` to a definition capped at `context:files`,
and `context:files` to one that named no context at all. A chain step asks for context the same way, and its gate
is raised in the upfront pass ADR-0033 requires, so a human answers for a fork step 3 wants before step 1 starts.
That pass deliberately does not stage anything: its plans are thrown away and remade when each step runs, so
staging there would read every step's files upfront and allocate a fork directory nothing would dispose.

**`context:fork` is gated by default**, beside `tool:bash` and for the neighbouring reason: it is the one mode that
can carry content an untrusted repository put in front of the parent into a fresh child, and prompt injection is in
scope (ADR-0012). The gate does not make that impossible; it makes it loud. What crosses is fenced with its own
delimiter, distinct from the chain handoff's, so a child can tell context from its parent apart from a prior step's
output and weigh them differently. One 32 KiB budget governs both channels, and what did not fit is said inside the
fence. Paths are confined to the session's working directory because they are model-supplied; that bounds the
parameter and is not a claim of containment, since the parent process can already read what its own grant allows.
2026-12-29: the budget is 400 KiB, of which the turns a rule picks share 32 KiB, and the notice names each file that is
not whole. The chain went in 2.0.0.

`pruned` keeps the last N turns plus older turns naming one of the given files, and with an advisor enabled those
candidates are then judged one by one against the task the child is about to be given — narrowing only, never
adding. That rule is deterministic and
explainable. **Amended 2026-09-22 after the handoff probe:** delivered term recall measured 0.737 at the 20-turn
default on the operator's session corpus. That is not task-success evidence and did not justify making `pruned` the
default. The rule names itself in the ledger so a later advisor can replace the selection without anything else
changing. Still not established: what a forked child does differently from one given a summary.

One interaction worth knowing, found by review rather than by reasoning. pi refuses `--fork` beside
`--session` or `--no-session`, and PR 3e gives every child a session file for the inactivity deadline; a forked
child therefore gets `--fork` with `--session-dir` and `--session-id`, and the activity probe watches that
directory instead of a fixed path.

Path confinement resolves symlinks. Lexical resolution passed a link inside the working directory pointing
anywhere, which made `context:files` a general read primitive in any checkout containing one; and a path that is
not a regular file is refused outright, because a FIFO satisfies `stat` and then blocks the session forever with
no watchdog.

**ADR-0077 — an advisor is advice, and the boundary is structural (2026-09-22).** `src/advisors/` holds a `Decider`
that answers typed questions: `noul` (a boolean), `choice` (one of the options the caller already had) and `score`
(a level from the caller's own list), each with a probability. It may select, rank, annotate or propose. It can
never widen an `effective` set, satisfy a gate or replace a human's answer — and that is enforced rather than
promised: no type in the layer names a `Capability` or a refusal code, and no module in `kernel/` or `governance/`
imports it, both checked historically by `test/advisors.test.ts` (deleted in the 2026-10-07 removal). Nothing on a governance path can receive what an advisor
returns, so an advisor cannot become load-bearing by accident.

With a configured, writable governance ledger, every use is an `advice` record on the envelope, **including uses that
produced nothing**, because an advisor that quietly stopped answering would otherwise look exactly like one nobody
called. **Amended 2026-09-29:** an absent ledger produces no record, and append failure is silently ignored. The record names the
purpose, the decider, the question keys, the answers and the duration. It does **not** contain the state the caller
composed: that can carry task text and file contents, the ledger has never stored a task (ADR-0021), and an advisor
must not become the way it starts.

Default off. **`PI_DADDY_ADVISOR=jev` plus `PI_DADDY_ADVISOR_KEY` is the only thing that turns one on**, and
0.34.0 got this wrong: it read the enable from `.pi/pi-daddy/settings.json`, which `grant-store.ts` is explicit
about — that file is writable by any child holding `tool:write`, so it is "the reviewable record of the decision,
not the thing the enforcer reads". A grant lives outside the workspace precisely so a child cannot widen the next
session's ceiling; an advisor switch a child could flip would make the operator's next session ship its own
description to a third party, which is the same self-defeating shape one step sideways. Corrected in 0.35.0: the
settings block may narrow — a model, a timeout, or `enabled: false` for one project — and can never switch one on.
Both the switch and the key are stripped from every spawned child.
Review measured it reaching a child granted
`tool:bash` while the constant's own comment claimed it never did, because it had been added to the list the
`childEnv` hook may not write and not to the list `mergeChildEnv` strips. A credential is not something a child
inherits by being spawned. Malformed configuration disables the advisor and names the field, rule 8's shape: an
operator who mistypes must not get silence, and must not get a third party reading their session either. A caller
must behave identically under the null decider, which is why that is the default and why degradation is always "no
advice" — disabled, missing key, two-second timeout, transport error, or a response we do not recognise all return
the same nothing.

**What an advisor costs in egress, said once and plainly.** With one enabled, a delegation that leaves `thinking`
blank sends its task text to a third party, and a `pruned` context handoff sends the task plus up to twelve of the
operator's own session turns, two thousand characters each. That is the operator's conversation, not only the task,
and it is the reason an advisor is off by default and enabled only from the environment. Nothing of it is recorded:
the `advice` record names the decision, the question keys, the answers and the timing. `/grants` states which
advisor is in force and what it sends.

**Amended 2026-09-23: enabling an advisor no longer consents to raw task egress.** By default every decision point
replaces the task with a structural digest containing only its length, a language detected from referenced-file
extensions, and referenced-file count and extensions. Raw task text additionally requires
`PI_DADDY_ADVISOR_TASK_EGRESS=raw`; the `advice` record names `taskEgress` as `digest` or `raw`, and the first raw
use in a process emits one warning. A pruned handoff's separately disclosed session-turn egress is unchanged.

**Neither decision point is asked for a delegation the executor or the model preflight has already refused, and
the pruning one is asked only after a plan says the handoff survived the ceiling, the grant and the gate.** Review
measured the first version of pruning asking straight from the model-supplied request: a delegation the grant then
refused had already shipped a dozen session turns. `context:` is a capability precisely so a parent's session
cannot cross without a named grant, and asking first shipped it with no grant at all. **The effort point is weaker
and deliberately so:** it runs before the capability plan, so a delegation the grant goes on to refuse for
escalation has still sent its task text. Task text crosses on any `delegate` call that names no thinking level;
session turns cross only behind a granted `context:pruned`. That asymmetry is the one to hold in mind, and it is
why the egress paragraph above is written in terms of a call rather than a spawn. **Amended 2026-09-23:** the effort
point still runs before the capability plan, but sends the digest unless raw egress was separately enabled; task
text therefore crosses on that refused call only in raw mode.

**The first decision point (2026-09-22, roadmap PR 8): how hard a child should think.** When a `delegate` call
names no `thinking` level, the advisor is asked to choose one from the levels the resolved child model reports it
supports. **Amended 2026-09-29:** explicit and session choices outrank advice; without advice, definition and global
defaults may still fill the blank before pi's fallback. The options are not invented by the advisor: they come from
`supportedModelEfforts` for the child model. It touches no capability, no
gate and no grant — the worst an advisor can do is make a child think harder or less hard than a human would have,
and the ledger says it did. An explicit level is never second-guessed; advice fills a blank. With no advisor, no
key, no answer, a timeout or an unrecognised response, the blank stays blank and the child is spawned exactly as it
was before, which is the property that keeps advisors optional rather than load-bearing. **Amended 2026-09-29:** this
means advice contributes nothing; definition or global defaults may still resolve the blank.

The task text IS sent to the advisor, because an advisor cannot judge a task it cannot see, and it is still never
recorded. An operator unwilling to send task text to a third party leaves the advisor off, which is the default.
**Amended 2026-09-23:** this is false by default; the advisor receives the structural digest, and raw text requires
`PI_DADDY_ADVISOR_TASK_EGRESS=raw` in addition to enabling and keying the advisor.

Three guards, and the third came from review. The layer names no authority; no `kernel/` or `governance/` module
imports it; and the composition modules that may consult an advisor are an explicit list, because composition may
import both sides and is where decision points live. A rule of the form "advice and the gate may never meet in one
module" was tried and discarded — the delegation runner legitimately does both, and splitting it would buy nothing
— so what is checked instead is that the set of consulting modules is written down, and that the answers an advisor
gives are spent on `thinking` and on narrowing a `pruned` handoff's kept turns, and on nothing else.

**What the workspace settings file may and may not do.** It may switch an advisor off for one project, and shorten
its timeout. It may not enable one, choose its model, or lengthen its bound — a model is a destination and a longer
bound is not a narrowing, and this file is writable by any child holding `tool:write`. Review measured both holes
after the enable switch had already been moved for exactly that reason; the same argument had to be applied twice
more. Anything that is not exactly `true` on `enabled` disables, because the one control the file keeps must fail
closed like everything else. Key names are sanitised before they reach `/grants`, which is a trust surface a
child-writable file was able to forge lines in.

**Deliberate departure from the programme's sketch:** there is no dashboard toggle. The dashboard is a read-only
renderer that "never affects enforcement" (ADR-0036), and a control there writing to settings would be the first
thing it ever wrote. Turning an advisor on is an operator decision in the reviewable file. **Amended 2026-09-23:**
the dashboard may edit only the owning session's model/thinking override map over a private session-local socket,
using the same mutation and `session_config` audit path as `/grants models`; ledger and cost views remain read-only,
and the control still cannot affect enforcement or persistent settings. **Amended 2026-10-09:** the explicit session Auto switch is also allowed, as specified above; it does not write persistent settings.

**What is verified about Jev, and what is not.** The request shape is OpenRouter's documented one for
`POST /api/alpha/decisions`: `{model, state, questions}` with `noul` carrying `criteria.true`/`criteria.false`,
`choice` a map of option to description, and `score` an array of level descriptions; the model is
`typesafe/jev-1.13`. The RESPONSE is described there as an `answers` object beside `id`, `model`, `provider` and
`usage`, with probabilities and confidence mentioned and never shown, and the one public guide to this endpoint
states it has not run paid calls either. **No response shape here has been confirmed against a live call.** The
parser accepts what the documentation describes, tolerates the obvious variants, and treats anything else — including
a `choice` that was never offered or a `score` outside the levels — as no advice rather than a guess. A `score` is
read as a 0-based index into the documented `criteria` array and carries the level STRING beside the number, so a
caller never indexes it: the first draft accepted a 0-based and a 1-based reading at once, which meant the middle of
any scale was ambiguous and `levels[value]` could read "high" where the model meant "mid". That single reading is
itself an assumption the unrun live tier would settle; if Jev is 1-based, its top level falls outside the array and
the answer is refused as unrecognised, which is the loud failure rather than a silently shifted one. A dead endpoint
is recorded as `error` and an advisor with nothing to say as `declined`, because a revoked key must not read as an
opinion-free advisor forever; and the two-second bound is raced rather than merely signalled, since a decider that
ignores its abort would otherwise run as long as it liked and still be recorded as a timeout. Confirming it
is retired (experimental JEV integration was removed).
documentation, not a measurement.

**2026-09-29 — child runtime selection and episode accounting are explicit, attributable session state.** Model
precedence is explicit call → session override → definition → global default → pi; thinking inserts advisor advice
between session and definition. The first delegation asks once to keep or edit defaults unless
`sessionModelPrompt: never`; `/grants models` and a connected dashboard mutate the same in-memory map and append the
same `session_config` event. Lifecycle and advice records carry provider-reported nullable usage; child lifecycle
also carries resolved model, effective thinking and source, definition hash/package version, and compaction count
when observable. Children receive episode, definition and execution attribution variables with no authority. Episode
cost uses provider-reported USD totals, warns at half the configured ceiling and gates at the ceiling. `pi-daddy report` joins grant and activity ledgers; its numeric totals currently map unavailable
provider dimensions to zero.

**2026-09-29 — episode outcomes are derived audit signals, not acceptance.** `pi-daddy outcomes` joins only commits
with a valid `Pi-Episode` trailer, then derives default-branch survival, named or inverse-diff reverts, optional `gh`
CI state, amendments and narrowly recognised operator corrections. It appends only when one of the four signals or
the age-derived label changes; a label remains `unknown` for 48 hours, and no label proves quality. `pi-daddy report`
shows the latest label. The dashboard ledger projection validates every known event kind before skipping known kinds
it does not render, and skips a non-empty unknown future discriminator; malformed known events and missing
discriminators remain corruption. `/grants ledger` still treats valid unrendered and future v3 kinds as corruption,
which is a live compatibility gap.

**2026-10-09 update:** The summary reader now accepts schema-valid current supplemental facts, including Auto
`session_config` changes. Unknown future kinds remain unsupported; malformed records and integrity damage still
report errors. The correction does not rewrite stored history or infer approvals.

**Working rules that survive the deletion of the working-rules document.** Decisions, load-bearing claims and
failure modes are written down or they do not exist; reversals get a dated note, never a rewrite; measure before
asserting and say which you did, and state what the evidence does not cover; a test that cannot fail is worse than
none, so name the production change that would break it; prefer failing closed and being loud about it. **Amended
2026-09-29:** process tooling is now Pi-only; shared instructions live in `AGENTS.md`, and the governed runtime things
are "tools" or "runtime skills". `main` advances only by
merging a pull request, with the branch checked before the first edit (R-85), a review pass recorded in the PR for
anything touching behaviour, and the recovery for work found on `main` being a new branch at HEAD and a reset of the
local `main` pointer, never a force-push. The pre-commit branch guard was removed on 2026-09-22 at the operator's
request, and `main` has no branch protection or ruleset on GitHub (measured 2026-09-22: the protection endpoint
returns 404), so nothing mechanical prevents a direct push. The rule is kept by the operator, not by a control.

## Facts established by measurement

Each line names the probe directory that measured it; the probe text is gone, and the name is the pointer into git
history (`git show 9cf2904:docs/probes/<name>/README.md`).

_About pi:_

- pi persists one JSON line to the `--session` file per entry, synchronously, when a message or a tool result ENDS
  (`dist/core/agent-session.js` on `message_end`; `dist/core/session-manager.js` `_appendEntry`/`_persist`,
  `appendFileSync`). Nothing is written before the first assistant message completes (entries are buffered until then)
  and nothing is written while a tool is executing. Read from source 2026-09-22, not measured live. This is why the
  inactivity deadline also watches the child's process tree.

- `--tools` and `--no-tools` hard-enforce, including against tools an `-e`-loaded extension tries to add; this is the
  enforcement point and why no runtime is needed inside a descendant (`pi-fabric-eval`, probes 9–11; confirmed by `g16`).
- A child holding `bash` can start an ungoverned pi descendant with the full default tool surface, no ledger line, no
  depth increment and no grant computed; `--tools` is bypassed, not defeated (`g5-bash-escape`).
- `bash` subsumes the file and search tools, so a grant of `read, bash` is not narrow; subsumption is modelled and
  reported per spawn (`g5-bash-escape`; ADR-0012).
- A model-controlled string must never occupy an argv position pi parses: an element beginning with `@` is read as a
  file and injected into the prompt before any tool exists, so a `--no-tools` child obeyed the instructions inside an
  arbitrary file; the task is passed with a leading space (`g1-argv`).
- pi has separate switches per resource class: `--no-extensions` does not disable skills or context files, so a child
  spawned with only `--tools read` loaded every operator skill and `CLAUDE.md` (`g16`, findings 4 and 5).
  `--skill` adds to the discovered set unless `--no-skills` is also passed (stated in the former SPEC and pinned by the spawn
  argv; no probe README itemises it).
- `--append-system-prompt` accepts a file path as readily as literal text (`g16`, addendum finding 9).
- In non-interactive modes pi installs a no-op UI whose `confirm` resolves false, so a `--print` child can never be
  asked anything; approval is structurally a root-only, human-at-the-terminal act, and inheritance is the whole
  mechanism below the root (ADR-0010 facts from pi's source; the three scopes, three kinds of no, persistence and
  revocation were exercised live in `approval-ux`).
- `AgentToolResult` has no `isError` field; pi sets it only when `execute` throws, and a returned `isError: true` is
  silently discarded, so every refusal here is thrown (measured live and recorded in the archived session log and in
  the comment at the refusal site in `extensions/delegation.ts`; no probe directory).
- `pi.getAllTools()` is available to an extension immediately; the first-provider-request tool array is not, so the
  startup summary classifies against the inherited grant before the tool surface is observed (archived session log and
  risk register; no probe directory).
- pi's built-in tool list drifts between releases (`parallel` appeared unannounced); the pinned list is a modelling
  input for the catalog and never an authority, because `--tools` is (`g16`, finding 6).
- Node refuses to strip TypeScript types under `node_modules`, so library entry points must be compiled; pi's own
  loader reads extension TypeScript from `node_modules` fine (archived review 2026-08-10 finding B-I12 and ADR-0028;
  pinned by the smoke test; no probe directory).
- pi core has no native subagent tool, only a bundled example extension, and it ships `--fork`, `--session`,
  `ctx.fork()` and `ctx.compact()`, which context handoff builds on (ADR-0016 context and ADR-0076 survey; not a probe).

_About workspace routing and governed-writer leases:_

- A kernel-held `flock` lease refuses a second writer for the same canonical root, lets writers for distinct roots
  coexist, and on SIGTERM or SIGKILL of the parent the helper stops the attached writer before releasing, with the next
  acquisition recording recovery; a named check with hostile metacharacters stays one literal argv element
  (`g34-runtime-enforcement`). It establishes no filesystem confinement, no exclusion of unrelated writers, no
  network isolation and no portability beyond util-linux `flock` on Linux.
- The command `flock` execs inherits the lock file descriptor: killing the wrapper alone leaves the lock held, killing
  the command frees it, and `-o/--close` exists, so teardown must kill the whole holder group (`g35-flock-fd-inheritance`).
- Before ADR-0035 the workspace registry rode in the inherited environment and a child routed to `staging` could plan a
  grandchild for `prod` with no refusal and a real write lease (`g36-workspace-attenuation`). The same probe records
  the lesson that carried a wrong "measured": it constructed its own inputs with no catalog, so it confirmed the fix on
  a path production does not take while the real path refused every `workspace:` id as unknown.
- Routing attenuated by id, not by destination: a child holding `workspace:staging` and `tool:write` (no `bash`)
  could repoint the `staging` registry entry at the `prod` worktree and route its grandchild there with an
  exclusive write lease; file permissions cannot stop it because a governed child runs as the parent's uid
  (`g37-registry-tamper`). **Closed 2026-09-22** by the inherited destination pin (ADR-0042): the id still
  resolves, and the destination behind it no longer matches what the grant meant, so routing refuses.
- An initial working directory, including an empty one, is not path confinement: an unsandboxed child holding search
  and `edit` tools left it and edited a file in another checkout by absolute path, unprompted (`g38-cwd-is-not-containment`).

_About `pi-daddy init` and the approval flow:_

- `init` reads the installed package's own manifest under `node_modules`, copies declared definitions into the project
  skill root, and generates a grant whose `agent:` ids are the union of what can be spawned, written to be edited down;
  `/grants` previews through the same planner without starting a process (`b2-init-principal-pi-skills`).
- Inherited approvals must be resolved the same way on both spawn paths or one path applies them without recording
  them; a per-call gate builds a fresh empty queue, so single-flight needs a shared gate provider (`approval-ux`,
  resolution notes).

_About `@tintinweb/pi-subagents` (no longer a dependency, ADR-0016):_

- `SpawnOptions` has no `tools` field and the RPC is `ping`/`spawn`/`stop` with no configuration query, so an
  interceptor there can refuse or allow but never narrow (`g13-subagents-coupling`).
- `subagents:rpc:spawn` goes over the event bus straight to the manager, never produces a `tool_call`, and its children
  are in-process sharing one `process.env`; the tripwire cannot see it and nothing here can fix that (`g13-subagents-coupling`).

_About `pi-fabric` (evaluated, not installed):_

- `recursive: true` overrides `tools: []` and `extensions: false`, so recursion and containment are mutually exclusive
  there; `maxDepth` is a depth cliff, not attenuation (`pi-fabric-eval`).

_About the field (surveyed 2026-09-21, sources in ADR-0076):_

- No other surveyed harness enforces child ⊆ parent on the tool surface, and Claude Code's own documentation says a
  skill's `allowed-tools` does not restrict; every surveyed competitor offers a richer context channel than this
  package does today (ADR-0076 context; not a probe).

## Glossary

- **grant** — the set of capabilities a session holds, as `tool:<name>`, `agent:<name>`, `workspace:<id>` entries or `tool:*`; carried to children in the environment and only ever narrowed.
- **ceiling** — a definition's `allowed-tools` field; the most a child spawned from that definition may hold.
- **effective** — what a child actually receives: `(requested ∩ parentGrant ∩ ceiling) \ (gated \ approved)`.
- **gated** — a capability that needs a human's approval before a child may hold it; defaults include `tool:bash`, `tool:write`, `tool:edit`, `tool:edit-diff`, and `context:fork`, closed under subsumption.
- **attenuation** — the invariant that grant, depth, fan-out budget and approvals can only shrink going down a delegation tree (ADR-0008).
- **definition** — an Agent Skills `SKILL.md` file whose `allowed-tools` is the ceiling and whose body is the child's system prompt (ADR-0016, ADR-0017).
- **catalog** — the list of definitions and tools the current session can name, derived from pi's own tool surface and the discovered SKILL.md files.
- **ledger** — the optional append-only governance record under `.pi/pi-daddy/`: capability, lifecycle, lease, cost, session-configuration and outcome events; each line is a record envelope; damage is readable up to the fault and refuses appends until `pi-daddy ledger repair`.
- **record envelope** — the shared line shape of every append-only store: `v`, `seq`, `prev`, `at`, `kind`, `id`, `body`, `digest`; `contracts/ledger-record/v1/record.schema.json`; the activity timeline uses the same envelope with kind `activity`.
- **LEDGER_DAMAGED** — the refusal a writer raises when its ledger has a torn or tampered tail; cleared by `pi-daddy ledger repair --yes`.
- **refusal** — a thrown error with a stable code (`CAPABILITY_ESCALATION`, `GATED_UNAPPROVED`, `WORKSPACE_NOT_AUTHORIZED`, `CHILD_TIMED_OUT`, …); thrown rather than returned because pi discards a returned `isError`.
- **approval** — a human's answer to a gate: once, for the session, or "always" for a bounded period for a named definition; keyed `capability@subject`; the approval store and governance ledger never store raw task text (ADR-0010, ADR-0014, ADR-0021).
- **approval banking** — recording a dialog's answer so later steps or sessions with the same `capability@subject` do not re-ask; a `once` answer is never banked.
- **correlation** — caller-supplied metadata (schema version, an assurance scope, external ids) recorded beside a decision and never used as authority.
- **executor** — how a child process is started: captured `pi` subprocess execution across Linux, macOS, and Windows.
- **tripwire** — a `tool_call` hook that blocks known third-party spawn tools so an ungoverned spawn cannot happen silently.
- **workspace routing** — starting a child in a registered worktree named by `workspace:<id>`; the id is a capability that attenuates (ADR-0035).
- **workspace lease** — an exclusive writer lock on a routed workspace directory, a kernel `flock` held by a helper process; an exclusion mechanism among governed children, not shared memory and not confinement (ADR-0034, ADR-0035).
- **retention (execution retention)** — opt-in storage of a child's stdout, stderr and result bytes with a manifest.
- **content store** — the content-addressed folder `content/` beside an activity timeline. Holds texts only with `PI_DADDY_ACTIVITY_CONTENT=on`; until 0.64 it was `.pi/pi-daddy/content/` in the project.
- **private window** — a Pi started with `--no-session`, from its start to its close; what Daddy writes there lies in one temporary folder that goes with it (`src/kernel/private-session.ts`).
- **old copies** — texts, reports and copied conversations that versions before 2026-12-29 left; deleted only after a yes.
- **activity timeline** — the default-on local record of parent turns, child lifecycles and runtime-skill reads; it holds no text of a conversation unless `PI_DADDY_ACTIVITY_CONTENT=on` asks for it.
- **dashboard** — the ledger projection and session model/thinking control (`pi-daddy-dashboard`, standalone Side Panel via `/dashboard open` or `/dashboard split`); it shows cost read-only and sends model edits and explicit Auto permission choices to the owning session over a private local socket (ADR-0036 amendments).
- **chain** — `delegate_chain`: a straight line of steps planned as one unit, each step's task composed from the previous step's fenced output (ADR-0033).
- **handoff fence** — the nonce-delimited, labelled block a prior step's output crosses in; the nonce is generated after the producer has finished.
- **kernel, governance, executors, advisors, products** — the five source layers with a mechanically enforced import direction; `extensions/`, `src/index.ts` and `src/cli.ts` are composition (ADR-0076).
- **advisor / Decider / advice** — a non-generative classifier (`choice`, `score`, `noul`) whose output can select, rank, annotate or propose and can never widen a grant, satisfy a gate or replace a human answer; each use is an `advice` ledger record.
- **Jev** — TypeSafe's decision model (`typesafe/jev-1.13`), reached through OpenRouter's `POST /api/alpha/decisions`; the first advisor adapter; default off.
- **context handoff** — what a child receives beyond its definition body and task: `none`, `files`, `pruned`, `summary` or `fork`, each a `context:` capability that attenuates and is capped by the definition's ceiling (ADR-0078).
- **handoff fence (parent context)** — the `<<<PARENT-CONTEXT …>>>` block a granted handoff crosses in, distinct from the chain's `<<<PRIOR-AGENT-OUTPUT …>>>` so a child can weigh the two differently.
- **episode outcome** — four derived Git/CI/operator signals joined through a `Pi-Episode` commit trailer, plus an age-derived label; operational evidence, never quality acceptance.
- **episode report** — `pi-daddy report`, which joins governance and activity ledgers into per-episode usage, attribution, cost and latest outcome.
- **settings.json** — the package-designated review file under `.pi/pi-daddy/`, written by `pi-daddy init`, holding the grant, per-definition declarations and runtime defaults, withheld capabilities, routable workspaces and the default gate; this repository deliberately ignores all `.pi/` state.

## Roadmap

What remains of ADR-0076's sequence after this cleanup, one line each with what "done" means.

- **PR 3d-ii (work ledger and controller journals on the envelope)** — done by deletion in this cleanup: the work
  ledger and the private controller journals no longer exist, so the only append-only writers are the grants ledger
  and the activity timeline, both on `governance/record.ts` (verified 2026-09-22: no other writer appends to a
  `.jsonl` path).
- **PR 3e (inactivity deadline)** — done 2026-09-22 (0.32.0) on the session-file signal rather than JSON event mode;
  see the ADR-0038 paragraph. Not established: a live measurement that pi appends to the session file mid-run under a
  real model (source-read only), and live dashboard progress from that file, which is left for the context-handoff
  work that will read the same file.
- **PR 4 (skill-harness as optional peer; contracts pruned)** — done by deletion: the learning product and its
  harness bridge are gone and one contract remains (`contracts/ledger-record/v1`); verified 2026-09-22: `package.json`
  names no harness and `contracts/` holds that one directory.
- **PR 5 (SPEC as the layer map, now the README)** — done 2026-09-22: the README is the layer map, `docs-drift.test.ts`
  checks both documents against the code, and the first fresh-session probe shipped its change (see the probe record
  above). The drift guard checks what rots — paths, variables, refusal codes, verbs, scripts — rather than the hex
  pattern the entry first proposed, because a commit SHA attributing a measurement is required by the hard rules.
- **PR 6 (advisors layer)** — done 2026-09-22 as an in-repo layer, since the consumer that wanted a shared package
  is deleted. The `Decider` interface, the null decider, the Jev adapter, a settings block and `advice` records, with
  both boundary rules enforced by tests. No advisor dashboard toggle, for the reason in ADR-0077. Not established:
  any live call to the Decisions endpoint, so the response parsing is documentation-read. PR 8 subsequently wired
  effort selection and pruned-context narrowing.
- **PR 7 (context handoff)** — done 2026-09-22: all five modes, `context:` as an attenuating capability with
  `fork` gated, the parent-context fence, and `handoff` on the capability-decision record. `none` remains the
  default. PR 9 subsequently measured the `pruned` rule's term recall; still not established is any behavioural
  comparison between a forked child and a summarised one.
- **PR 8 (applying advisors at decision points)** — two slices done 2026-09-22: child effort, chosen from the
  levels the model reports, filling a blank the caller left; and `pruned` handoff selection, which may only narrow
  the set the mechanical rule already kept and is asked after the plan authorizes the handoff. Remaining
  candidates: chain output selection and completion/failure signals. Not established: whether advisor selection is
  any good — PR 9 measured the mechanical rule, not Jev against it.
- **PR 9 (handoff probe)** — done 2026-09-22; see the probe section above, which is authoritative and which this
  line contradicted for a day. Its corrected corpus measured 78 sessions, found the byte budget cutting the turns
  nearest the task, fixed the fill order and raised the default on the strength of the numbers. **It answered the
  `pruned`-as-default question with a no**: 0.737 delivered recall at the default is not enough to start sending
  the operator's session by default. Precision was dropped rather than reported, because as defined it was always
  1.00 and meant nothing. Still to do: **a second fresh-session probe** shipping a delegate-path change without
  opening history, and a Jev comparison — nothing yet measures the advisor's selection against the rule.
- **Registry integrity (ADR-0042)** — done 2026-09-22. Routing attenuates by destination: a root resolves each
  registered id to a canonical-destination digest, descendants inherit only the entries their grant names, and
  routing requires an exact match. `test/workspace-destination-pin.test.ts` is `g37-registry-tamper`'s positive
  reversal — the control resolves, the tamper refuses. Both spawn paths write the pin through one builder,
  because `delegate.ts` builds a child's environment itself and the first wiring reached only `childEnv`, which
  is the fork this file already carries a scar from.
- **Record the reversal** — done: see "The big cleanup" above.

## Known gaps / live risks

Kept features only. Numbers are dropped except the two that code and rules cite.

- **A JSON-mode `pi` outlived its settled request by 12+ minutes after a network failure (2026-11-30, not
  reproduced).** One Ambitious benchmark session lost DNS (`getaddrinfo EAI_AGAIN`), settled with
  `pi-daddy-final-review-blocked`, printed `agent_settled`, and was killed at the 900 s limit. The same path with
  the scripted provider (cold review and sign-off continuation failing, retries exhausted), with pi-daddy alone or all
  five ecosystem packages, exits within about 20 ms; `test-integration/pi-sdk/settle-exit.it.ts` pins that and fails
  when anything pi-daddy holds a handle after settlement. Unverified hypotheses, all outside pi-daddy: Pi's print-mode
  `dispose()` awaits `settleCredentialWrites()` (an OAuth refresh in flight on a dead network has no timeout here),
  and a provider WebSocket closed on a dead link waits for the TCP retransmission timeout (about 15 minutes on Linux).
  The benchmark harness waits for the process's pipes to close, so a descendant holding them would look the same.
  A forced exit after shutdown was rejected: it could discard a rotated OAuth token. The session's own event and
  stderr logs are needed to decide.
- **`tool:write` is much closer to `tool:bash` than this package has been treating it, and every operator-state
  file is writable by a child that holds it.** Measured 2026-09-22 using pi's OWN `write` tool from a real
  depth-1 governed child: `write` resolves a path against the cwd and writes it with no check that the result
  is under the cwd, and its schema says "relative or absolute". `PI_CODING_AGENT_DIR` is in neither
  `GRANT_ENV_KEYS` nor `GOVERNANCE_ENV_KEYS`, so a child inherits it, and every path under it is deterministic
  and public. Two reproductions: a child holding `tool:write` and NO workspace capability wrote the accepted-id
  record and the next root routed into the child's own directory; and a child widened the operator's STORED
  GRANT from `tool:read` to `tool:bash`. A malformed write to either is a denial of service that fails closed.
  This falsifies the "lives outside the workspace, so a governed child cannot reach it" reasoning wherever it
  appears — `grant-store.ts` makes that argument about itself and `workspace-acceptance.ts` cited it. **What
  those stores still buy** is stated where they are: each closes the narrower attack it was built for and
  raises the cost of the wider one. **No in-process fix exists**: location is not a boundary, and
  authenticating a record needs a key that lives where the record does. The candidates are all outside this
  package — a different uid, directory permissions the child cannot satisfy, or gating `tool:write` the way
  ADR-0012 gates `tool:bash`. **Closed as a product decision 2026-09-29:** `tool:write`, `tool:edit` and
  `tool:edit-diff` are now gated by default. That makes the path loud; it does not provide confinement.
- `bash` escapes governance: a child holding it can start an ungoverned descendant, and containing that is the
  operating system's job (ADR-0012, `g5-bash-escape`); a grant containing `bash` reads narrow and is not.
- Workspace leases coordinate only cooperating pi-daddy children; they do not exclude the operator, an IDE, hooks or
  another runtime, and they do not confine paths — a child left an empty working directory and edited another checkout
  (`g38-cwd-is-not-containment`). Write leases require util-linux `flock` and refuse `WORKSPACE_LEASE_STALE` elsewhere.
- ~~Routing attenuates by id, not by destination: a child holding a workspace id and `tool:write` can repoint the
  registry entry.~~ **Closed 2026-09-22** by ADR-0042's inherited destination pin, after eight reproduced
  escalations. **What is NOT claimed**, written down because eight refuted attacks is not a proof and the list
  reads like one: the reviewer found the first four by reading and the last four only because each fix created
  the next, and the rate reached zero when they ran out of ideas rather than when the mechanism became sound.
  The honest claim is that those eight are closed, each with a test that fails if its guard is removed.
  - ~~The pin binds the id-to-destination mapping and nothing about which ids exist.~~ **Closed 2026-09-22**,
    and it was worse than that bullet said. The reviewer's "only `init` stops it" was measured false: with a
    `workspace:*` root no operator action is needed at all. A child holding `tool:write` appended an id; the
    pin stopped it resolving in that session and stopped nothing afterwards, because the NEXT root minted a
    pin from the tampered registry and the wildcard admits any id. Measured end to end — catalog, pin and a
    real route into the child's own directory. The accepted id set now lives beside the grant store, outside
    the workspace; an id nobody accepted is not pinned and therefore not routable, and `/grants workspaces`
    accepts the current set. **Trust on first use**, announced rather than silent, because refusing everything
    on upgrade would enforce a decision the operator made by writing the file. What is still not covered: an
    id the operator accepts is accepted for every project sharing that registry, and acceptance takes effect
    for the NEXT session, since re-settling the pin mid-session is the re-mint ADR-0042 spent four review
    rounds closing.
  - It is a digest of the PATH, never of the contents. It pins where, not what is there; swapping what lives
    under the canonical root defeats it, which needs `symlink(2)` and so is ADR-0012's scope.
  - A child holding `bash` starts an ungoverned process and none of this applies.
  - The pin is authority held in a `globalThis` symbol, readable by any co-loaded `-e` extension, and the owner
    identity it is keyed on falls back to the session object if pi ever made `sessionManager` optional — whose
    failure mode is silent re-minting.
  - Not tested: a real end-to-end run with pi processes and a model, concurrency (two spawns racing the settle,
    or a reload interleaved with a live delegation), and non-Linux filesystem semantics.
- A gated routing attempt used to take the destination's exclusive writer lease before the human was asked; ADR-0041
  moved the approval before acquisition. **Closed 2026-09-29:** approval prompts now default to a 120-second timeout;
  `PI_DADDY_APPROVAL_TIMEOUT` changes it; zero, a negative value, or a value with no numeric prefix means no timeout.
  **Superseded 2026-10-08:** the default is unlimited; literal 0 is unlimited, while malformed values refuse a needed prompt. Explicit expiry and cancellation now have distinct outcomes.
- ~~A registry the reader refuses produces no message anywhere: one malformed id silently removes every workspace
  from `/grants`, the catalog and `init`.~~ **Closed 2026-09-22.** Verified first: `buildCatalog` caught with
  `() => []` and `registeredWorkspaceIds` with `catch { return [] }`, so the reason was discarded at both sites and
  no surface held it. Failing SOFT was right and is unchanged — a malformed registry must not stop a session
  starting, because nothing in the catalog is an authority — so what changed is that the reason now rides on
  `Catalog.registryRefusal`, `/grants` prints it under `routable`, and both `init` paths say it. Restoring either
  swallow fails `registry-refusal-is-loud.test.ts`.
- ~~The registry read deadline is forced by no test; deleting it leaves the suite green.~~ **Closed 2026-09-22,
  after review corrected the entry twice.** Measured at `7096f78`: replacing the `Date.now() > deadline` branch
  with `if (false)` left all 876 tests passing. That much was right, and the deadline is the ONLY guard that was
  unforced — the first write-up claimed the size and file-type checks were unforced too, and they were not:
  `workspace-capability.test.ts` already covered both. The reader's clock is now injectable so a test forces the
  deadline without a slow disk. Two further guards review found unforced are forced now as well: the deadline's
  POSITION (hoisting the check out of the chunk loop left 887 passing, and "between chunks" is the whole point of
  the shape), and `grew-while-reading`, the second half of the "bound checked twice" — deleting it turned an
  overrun into a silent truncation reported as success, which for a registry becomes a misleading "not valid
  JSON". `/proc/self/maps` forces it with no race. `O_NONBLOCK` was under-claimed rather than over-claimed: it is
  forced, by two tests.
- ~~Two session-start reads (a definition's `SKILL.md` and the registry) have no file-type check or bound; a FIFO at
  either path blocks the session forever and pins a libuv thread so a watchdog cannot fire.~~ **Corrected and
  closed 2026-09-22, and the bullet was half wrong.** The REGISTRY already had all of it — non-blocking open, an
  `fstat` on the held descriptor, a 1 MiB bound and a deadline — added when ADR-0035 moved that read to session
  start; this entry was stale. The `SKILL.md` read was the real one: `resolveSkillResources` filtered by
  `statSync(...).isFile()`, but the read that followed was `readFile` **by name**, which is the TOCTOU the
  registry's own comment block describes, and there was no size bound at all (measured at `7096f78`: an 8 MiB
  `SKILL.md` read whole in 8ms). It turned out there was a THIRD reader, in `skill-packages.ts`, feeding
  `planInit` — so bounding only the first two made `init` grant `agent:<name>` for a definition the runtime
  refused, whose only symptom was `unknown agent "x"` at delegation time. All three now go through one
  `readBoundedBytes`, and a test asserts `init` and the runtime agree.

  **The first write-up of this said `mkfifo` was unavailable here. That was wrong**, and it is worth recording
  because it is the same defect class as the ones above: an earlier probe died on an unrelated 40 MiB
  allocation and the environment got the blame. `mkfifo` works, the suite already created FIFOs elsewhere, and
  the FIFO case is now measured directly — dropping `O_NONBLOCK` fails the suite.

  **Still open, recorded rather than fixed:** a definitions-discovery failure suppresses the registry refusal.
  `loadDefinitions` can throw (a malformed settings file), and `buildCatalog` calls it, so on that path the
  catalog never exists and its `registryRefusal` never reaches the banner. Two independent faults collapse into
  one message naming only the definitions. Fixing it means changing the catalog's error model, which is a
  larger change than this one and does not belong bolted onto it.

- A relative inherited ledger path resolves inside a routed child's worktree, splitting state and leaving `?? .pi/` in
  `git status`; a `read` lease takes no kernel lock, so a grandchild can take a write lease on a root already held.
- Native subreaper receipts establish governed subtree settlement across coordinator loss and SIGKILL.
- The lease helper signals a recorded pid with no start-time identity check; in a narrow window it may signal a
  recycled pid. Accepted, bounded by the parent's uid.
- One `session` yes on the model-chosen `tools:` path (fixed subject `<delegate>`) pre-authorises the whole subtree
  with no further dialog. Open by decision.
- A child can never be asked anything: it runs `--print`, so a gate it hits is satisfied by an inherited approval or
  refused.
- Persisted approvals are validated against a session-start snapshot of definitions, so "void the moment either
  changes" means "void at the next session start"; a definition edited mid-fan-out produces siblings that disagree;
  a session started in a subdirectory is a different project with its own store.
- A definition's instructions are ungoverned: the operator authorises a file, the ledger identifies which body ran by
  digest and cannot recover what was lost if it changed.
- A definition copied by `init` does not track the package it came from (`npm update` changes `node_modules`, not the
  committed copy; `init --force` is the only re-sync); `init` writes into a pi skill root, so the operator's own
  session loads the copied bodies as skills while children are protected by `--no-skills`; `.pi/skills/` shadows the
  global skill directory.
- The startup spawnable count is an upper bound classified before the tool surface is observed; it over-reports and
  authorises nothing.
- ~~An `allowed-tools` entry that already carries a namespace prefix is prefixed again, and the refusal names the
  mangled id rather than the mistake.~~ **Closed 2026-09-22.** Two corrections came with the fix. First, this bullet
  said `tool:read` doubles; measured at `5bccb76`, it does not — a lower-case prefix passes through, and the doubling
  needs a capitalised one, because the prefix test is case-sensitive: `Tool:Read` becomes `tool:tool:read` and
  `Workspace:prod` becomes `tool:workspace:prod`. That matters more than the original claim, because the README's own
  example writes `allowed-tools: Read, Grep` in the capitalised style the standard uses. Second, the surface is not
  the one the bullet implied: `isSafeCapability` rejects the extra colon at discovery, so the definition is refused by
  `pi-daddy init` and never reaches a spawn refusal or a caution. `explainDoubledNamespace` now names the mistake in
  both the `init` refusal and the `UNKNOWN_TOOL` hint. Not established: whether the suggestion is right for a
  workspace or definition id whose own capitalisation matters, because the bare-entry path folds it before anything
  can see it; the message says so rather than implying the suggestion can be copied verbatim.
- The pinned built-in tool list is an observation of one pi release; drift misfiles a capability in the catalog and
  cannot grant one.
- The default project ledger under `.pi/pi-daddy/` makes repository writability a delegation precondition after
  `init`; an unwritable ledger refuses the spawn loudly rather than running unrecorded. Accepted.
- The ledger writer and repair command inspect only the tail: a mid-file tamper is detected by the reader on full
  replay, not by the writer, and the repair preview warns when dropped lines still parse.
- Imported pre-format ledger bodies are kept verbatim with source markers; their lifecycle rows cannot be joined into
  unique occurrences without fabricating facts.
- The dashboard rereads and reprojects the whole file on every poll; it flips to incremental replay only when the
  ledger grows large or projection time climbs.
- `/grants ledger` still treats valid `cost_gate`, `session_config`, `episode_outcome`, and non-empty future v3 event
  kinds as corruption instead of skipping records it does not report; the dashboard projection already handles them
  additively. **2026-10-09:** Closed for schema-valid current supplemental kinds; unknown future kinds remain
  unsupported, and malformed or integrity-damaged records still report errors.
- Advice append failure is silently ignored, and no advice record exists when no governance ledger is configured;
  advisor output remains non-authoritative, but the audit trail can disappear without a diagnostic.
- A task digest is a privacy identifier, not anonymisation: a short task can be guessed from a dictionary and equality
  across runs is visible. Correlation metadata is never authority; any authorisation branch reading it is a defect.
- `subagents:rpc:spawn` bypasses the tripwire and cannot be caught from here.
- The first advisor rides an endpoint OpenRouter marks alpha and a model with almost no published calibration;
  advisors stay default off and degrade to "no advice" on timeout. The handoff probe rejected `pruned` as a default;
  no measurement yet compares Jev's narrowing against the mechanical rule.
- The load-bearing `allowed-tools` field is marked experimental in the Agent Skills specification and its reference
  implementation says it does not restrict; a rename upstream leaves every ceiling undeclared, which already refuses to
  spawn rather than widening.
- **R-60** — every `await` inside `session_start` needs its own `try`: one rethrown read error under the blanket
  catch silenced every session-start notification, including the line that shows governance is on at all.
- **R-85** — work reaches `main` by drift, not decision: check the branch before the first edit of a task, and if work
  is already on `main`, branch at HEAD and reset the local pointer rather than rewriting history.

## 2026-10-07 candidate: selected definition and runtime contracts

The authorized ecosystem candidate replaces independent live resource rescans with Pi 1.0.4 public selected
skill commands, acquired lazily after discovery. Generated Principal agent bodies require the package
binding manifest and snapshot ID. Preserve the frozen body/ceiling/identity through dispatch and reload.
Model preferences are ordered intact authored pairs, below explicit/session/project fields; no advisor,
automatic model chooser, monetary gate, or remote preflight is restored. Unknown auth is not missing auth.
The dedicated model-free SDK fixtures are separate from optional paid model integrations.

## 2026-10-07 review follow-up: final and capacity contracts

Object property order is not final-message identity: structural equality must retain all fields and array order.
The shared captured-final conformance table is normative for runtime/harness visible text eligibility; persistence
and worker ownership remain additional runtime requirements. Capture size/read deadlines deliberately fail closed.
Before admitting new work, reread receipts only for the same owner's original bound retained reservations. Exact
settlement proof may refund capacity once without rewriting the prior outcome; absent proof never authorizes release.
The captured package declares its Linux x64 platform restriction and exact qualified Pi dependency explicitly.

## 2026-10-09: captured-final retention provenance

An executor-qualified final now carries in-process native-session path, SDK branch leaf and exact session-byte
hash metadata into retention. File-only records remain branch-unknown; do not infer a leaf from the last JSONL
entry. The new `pi-captured-final` source requires retention manifest schema 2.1; current readers also accept
historical 2.0 without rewriting it. The 1 MiB observation cap remains explicit and does not alter work control.
Model-free fixtures exercise actual Pi1.0.4 files and, with `PI_DADDY_NATIVE_SESSION_PACKAGE` pointing to an exact
installed package, Pi1.1.0 SessionManager files through the governed process seam. The fixture emits protocol
events around native persistence; it does not qualify paid inference or raw private-reasoning collection.
2026-12-29: the cap is 64 MiB. Nearly every real session was longer than 1 MiB.

## 2026-10-09 — Deterministic workflow convergence

Stable operation admission belongs to the tree owner, using the existing owner connection.
A reused operation is a reference only, never replayed output or approval. Keep active or
uncertain executions non-retryable; explicit retries need native settled/no-start proof.
Keep candidate/report bookkeeping in Principal and consent/learning policy in Harness.
Dashboard tool observations expose names, time and cwd, never inferred reasoning/progress.
Native coordinator tool-only Codemode preserves hooks; governed child Codemode stays refused.

## 2026-10-09 — Dashboard session settings

The Settings view sends explicit operator actions to the authenticated parent owner. Auto uses its
existing authority; JEV uses Harness's bound native-session consent bridge, never Auto or supplied
consent booleans. Wall/idle overrides belong to the owner lifecycle and are captured before child
setup awaits; running children keep their limits. Capacity reservations and per-call limits are not
replaced from the dashboard. Model reasoning/token budgets remain untouched. The focused Settings
checks exercise owner validation, bound-session resets, immutable snapshots, transport authentication,
missing/pending JEV states and narrow-pane navigation; paid provider behavior remains Harness's scope.

## 2026-10-10 — Auto approval in grant previews

A grant preview must remain read-only: it neither acquires nor banks Auto approval. The command
may label the exact approval-only refusal as AUTO using the same observed policy state as its
header. This predicts the permission step only, not successful execution; real dispatch rechecks
live Auto, and other refusal codes retain their original BLOCK reason.

## 2026-11-04 — Bounded current-session dashboard observations

The dashboard is a terminal projection, not a workflow authority or model-disclosure channel. Trusted
optional producers register against the actual native owner and canonical cwd. Replacement generations,
strict source sequences and receive timestamps prevent stale publishers from becoming current. Bound
source count/bytes, parent activity, metadata files and displayed result references in memory. No automatic
historical restore, output-body import, provider call or durable write belongs in redraw. Exact artifact
references remain display data; known owner controls remain the only actions. Capture consent is separate
from ordinary metadata, JEV paid-call/storage consent and Bookie disclosure. Owner RSS is not host health.
The six views cover one current session. Selected initiative observations explicitly name their wider scope;
only recorded related sessions are known, and the views are not a global registry.

**2026-11-04 — Initiative ownership extends existing receipts, not execution authority.** The one-host
coordinator reuses the OS-held runtime lock, exact durable operation records, native cleanup evidence and
ordinary writer leases. Stable initiative/task revisions are separate from original session/operation/
execution identities. Only trusted selected-map composition can acquire; `initiative_task` associates but
cannot dispatch. No age/dead-parent takeover, missing-state reset, generic external-effect approval or
multi-host scheduler. Dashboard updates cache owner observations on transitions and never write on redraw.

Exact effect reconciliation requires native settlement plus a current owner-verified canonical receipt bound
to the original session/task revision/operation/execution. Recovery-only selection never increments owner
generation or permits dispatch; release then normal acquisition is required. Receipt reconciliation is not
semantic task approval or a provider success assertion.

### 2026-11-04 — Exact owner observation has a separate trusted read guard

A trusted optional observation-authority callback may guard exact runtime facts without replaying semantic task selection. It must retain owner/session/epoch, held-lock, disk generation and native/effect-currentness checks. Clients remain responsible for current canonical inputs before projection disclosure. Acquisition, task mutation, admission, start and reconciliation keep the original full authority callback. Missing callbacks fall back to that full guard. Never infer authorization or authored-intent freshness from an owner observation.

### 2026-11-04 — Task ownership projection follows safe reclaim semantics

A normal current coordinator may report a retained old-generation task as unclaimed only after current settlement observation. Read-only projection must not mutate the prior generation. Recovery-only handles and running/uncertain attempts remain non-free. Explicit claim, admission and duplicate-effect checks remain authoritative.


### 2026-11-04 — Default activity storage settles before product observation

Await default activity storage preparation in session_start, before the first product snapshot. A new
ignore excludes only known volatile activity/content and grants-ledger paths; settings and unrelated
files remain reviewable. Preserve existing rules and refuse tracked or insufficiently excluded runtime
paths rather than repairing the index or changing user policy. Configured/transported paths retain
their explicit policy. Missing Git is compatible with marker-free non-Git workspaces; an unverifiable
repository stays unavailable. Preparation is per recorder, not per event, and never grants authority.


### 2026-11-05 — Selected directory binding and observational workspace diagnostics

Bind stored root grants and configured runtime defaults to the actual Pi context directory before tool
registration. Explicit/inherited environment grants keep precedence; a descendant without an inherited
grant never falls back to a root store. Exact stored-directory spelling remains the identity, without
implicit alias migration. Root/child provider policy and session/explicit model precedence are unchanged.

An explicit workspace inspection reuses routing authority and registered-worktree validation. It reads
acceptance without first-use writes, distinguishes accepted from active/pending/moved/missing authority,
and never mints a pin, acquires a lease, starts a session or retries work. Display uses only the bounded
timestamped result; known owner/grant changes invalidate it. Candidate, task scope, approvals and native
settlement are dispatch-time checks, never inferred from the display. No LLM or JEV input supplies authority.


### 2026-11-09 — Show actionable handoffs in the terminal

Now pins a current producer’s review request when that producer also reports a waiting review.
Current blocking guidance precedes routine suggestions. Disconnected or expired observations can be
inspected as history. Opening Reviews or showing a retained output grants no authority to approve it.

### 2026-11-09 — Human dashboard and public task descriptions

Overview shows a bounded selection from the current session. Tasks retains the full session list. Identify saved outputs by their exact execution and current reviews by their producer and reference. A short model-authored purpose is optional display text. Keep it separate from authorization, judgments and provider consent. Preserve technical records in Details. A package installation or tool registration alone cannot establish worker or network health.

### 2026-11-09 — Bind automatic project memory to current parent Auto

Offer an in-process, revocable observation to compatible Bookie extensions only in the current trusted interactive root session. Recheck native identity, workspace and Auto at use time. Child and headless sessions cannot inherit it. Keep automatic workspace memory separate from manual vault selection, provider consent and grants. Show readiness only when Bookie reports it.

### 2026-11-10 — Only current user requests belong in the dashboard action queue

Permission requests, explicit input waits and pending review decisions draw attention. Failures and refusals are outcomes, and an incomplete observation leaves the outcome unknown. A settled Pi turn alone does not establish whether the assistant asked a question in chat.

### 2026-11-10 — A saved interactive /new starts a fresh parent in the same folder

The matching outgoing and incoming Pi lifecycle events identify the replacement. The new owner binds its own controls and uses the original launch settings. A previous session’s Auto toggle, approvals and project memory access never authorize the new one.


### 2026-11-16 — Exact historical prepared-operation observation

A trusted current workflow consumer may inspect one original session/cwd/operation through
`pi-daddy:operation-recovery:v1`. The native requester remains distinct from the historical source;
the selected cwd must match, and the consumer revalidates its retained request and access before
and after asynchronous inspection. Reads create no artifact directories, acquire no old owner,
start no child and supply no continuation authority. Retained artifact identity is rechecked before
disclosure, and closing or replacing the bridge invalidates pending observations.

Keep admission, terminal result, native final and current cleanup as separate facts. Only a matching
immutable not-started terminal record with explicit noncontradictory no-start evidence establishes
`noStartProven`; missing records and cleanup-only evidence do not. A saved complete final can be
historical evidence while its current cleanup receipt remains unavailable. The original immutable
admission continues to prevent exact-ID replay. A compatible consumer owns current authorization,
source reconciliation and any fresh successor election. No legacy absence tombstone, owner transfer,
semantic approval or model-supplied execution fact is introduced.


### 2026-11-18 — Optional display-only remote hardware telemetry

Telemetry remains off by default and owner-controlled. Use only configured read-only SSH probes; no model calls, service starts or automatic installations. Cancellation kills and reaps the owned local process before acknowledging a stop, and re-enable cannot overlap that process. Physical RAM comes from validated system memory fields; GPU heaps and stopped-model state never imply RAM allocation or token speed. Normal dashboard close requests the same owner-bound stop; disconnection and abrupt dashboard death cannot claim confirmed cleanup.

### 2026-11-26 - Model choices follow the active session on a fresh profile

Keep a saved research model and decision classifier independent. Resolve model availability before dispatch. Offer repair in the owning session. Retry only the pending classification after a settings save, within its original turn and session.

## Superseded by 2.0.0 (decisions that became untrue on 2026-12-11)

These decisions were in force until pi-daddy 2.0.0 removed what they describe (decision 2026-12-11, at the top of
"Decisions still in force"). They are kept as written, as the record of what was tried and measured; the files,
switches and variables they name may no longer exist.

### 2026-12-08 — A switch to measure Standard without its sign-off, and a corpus of real review answers

Two things from the same run on the owner's local model (Qwen3.8 Flash, held-out set, 36 sessions, pi-daddy 1.8.2).

**The switch.** Standard passed all 27 of its sessions and plain Pi 6 of 9, yet no complete review asked for a
change. Two of the three tasks plain Pi lost, it lost to a shell command that never returned; pi-daddy stopped
seven such commands at its 300 second default. Over two gpt-6-luna runs the Standard arms had approved 18 of their
23 failed deliveries. So the question is what the sign-off review adds to the features around it, and nothing could
ask it: the review could not be switched off.

Feature `nosignoff` (`extensions/features.ts`): while it is named, a delivered change in Standard owes no sign-off
review, whatever its size (`armByDelivery`, `extensions/final-review.ts`). Nothing else changes: the command limit,
the edit check, the brief and the answer shape stay; a review the user's own request asks for still has its round;
Ambitious is not touched. A worker that starts its own review is refused as before, in words that do not promise a
sign-off (`standardReviewRoundRefusal`). It is the one feature that takes a check away, so it is on only when named
itself: `all` does not name it, in the environment or in the settings, as with `profile`. It is not a default and
not a recommendation; it is in the dashboard's list with a note that says nothing independent checks the work.

The benchmark's `standard-guards` arm sets it, switches the automatic review off as well, and is read against
`standard-checks`. `--without-base` lets a run name an arm without its chain of base arms, which on a slow model
was 18 of 45 sessions.

Marks proposed for the owner to fix before the first run that is read for a decision (none is fixed yet): the
sign-off stays Standard's default on a model class unless, over at least 27 paired sessions on the held-out set,
the guards arm passes no fewer sessions than the shipped arm less one, and its median wall time is at most 0.8
times the shipped arm's. One repetition of nine tasks decides nothing.

**The corpus.** `test/review-answers.corpus.json` holds 53 real sign-off answers with how each is to be read: the
seventeen of that run and one for each of the 36 most common shapes among 322 answers of four gpt-6-luna runs.
`test/review-corpus.test.ts` replays them through `signoffVerdict` and `reviewSection`. Releases 1.8.1 to 1.8.3
each changed the reader from a handful of hand-written cases, and 1.8.2 dropped two real passes; put back to the
1.8.2 rule, 30 of the 53 entries read differently. All 322 hosted answers come to the same verdict under the
readers of 1.8.1, 1.8.2 and 1.8.3 (202 PASS, 109 FAIL, 11 UNVERIFIED). An expectation in the corpus changes only
with a reason written into its entry. This does not make a verdict parsed from prose sound; a structured verdict
is the open design question.

Not established: any live session with the switch on (unit and real-Pi integration tests only); what the guards
arm scores on any model.

Pinned by `test/standard-signoff.test.ts`, `test/feature-settings.test.ts`,
`test-integration/pi-sdk/standard-signoff.it.ts`, `test/review-corpus.test.ts` and the benchmark's
`pi-session.test.mjs` (the two standard-signoff tests were renamed verify-review in 2.0.0, which removed the switch).

### 2026-12-06 — A decision model reads each request and reply in shadow; nothing acts on it yet

Feature `profile` in `PI_DADDY_FEATURES`, off by default and not part of `all`: it sends the request, its numbered
sentences and each reply the worker stops on to the decision model's provider (secrets redacted as for the harvest
classifier), so it is on only when named itself. The model is `PI_DADDY_PROFILE_MODEL`, else the classifier chosen in
the dashboard (`harvest.classifier`); with neither, the record says `no-model` and nothing is sent.

`extensions/request-profile.ts` asks, for the owning parent's requests only (questions in
`src/products/request-profile.ts`, several per call through `askDecisions` in `src/products/decision-classifier.ts`):

- as the request begins, without delaying it: what it asks for (`change`, `answer`, `review`, `plan`), its size by
  the definitions the worker is given (`small`, `medium`, `large`), and for each numbered sentence
  (`requirementClauses`) the probability that it is a requirement and not background;
- at each stop (`agent_before_settle`, the first 6 of a request): what the reply is (`finished`, `partial`,
  `question`, `announcement`) and the probability that the delivery needs an independent review.

One `pi-daddy-request-profile` entry is written when the request has settled, before the health line so that line
counts the calls (metered as `request-profile`). It sets each answer beside what the harness did at the same point:
the worker's own `Size:` line, the edits and runs so far, and after each reply whether the harness sent it on as an
unstarted plan (`pi-daddy-plan-not-started`), continued the request for another reason, or settled. A call that
gave no answer is named in `unavailable`; an answer outside what was offered is recorded as none. The settle waits
at most 8 seconds for answers still on their way; a call is given 12.

Nothing reads the entry back. No rule, review, tool list or prompt changes because of it, and no hook of this
module returns anything to Pi.

What forces it: the harness makes these decisions with fixed rules over the model's own words. Whether a reply
announced a plan is a list of patterns, added on 2026-12-04 and widened the next day;
the size is whatever the worker states, and Luna sized split-bill small every time; which sentences of a request
are requirements is left to whoever reads the list. A decision model may judge these better. Replacing a rule with
a model that is wrong more often would be worse than the rule, so the model is measured against the rules first.

Decided against, for now: a decision model choosing between variants of each tool, and a plan inside a plan. Both
change what the worker sees on every call, and neither has a measurement that says where the current tools fail.

Not established: everything. No decision model has been asked these questions on a live run; the question wording
is a first draft; and agreement with the harness is not correctness, since the harness's rule may be the one that
is wrong. The benchmark's `standard-profile` arm records it, and the report sets the answers against the task tier
(size), the harness's action (reply), the verifier (review needed) and the worker's stated size. What would let an
answer steer, to be fixed as pass marks once the first run shows the base rates: the reply question must agree with
the verifier-checked outcome more often than `announcedPlanOnly` does, and "review needed" must be higher on
deliveries the verifier failed than on ones it passed.

Pinned by `test/request-profile.test.ts` and, against real Pi, `test-integration/pi-sdk/work-mode.it.ts`.

### 2026-12-06 — Six quality features, each off until a live run shows its pass marks hold

`PI_DADDY_FEATURES` is a comma list (`all` for these six) read by `extensions/features.ts`; nothing is on without it.
`extensions/quality.ts` wires all six into Pi's events for the owning parent's requests, in either work mode; a child
session that inherits the variable gets the edit check and nothing else:

- `editcheck`: after a successful `edit` or `write`, the file is parsed (`extensions/edit-check.ts`: `.js`, `.cjs`,
  `.mjs` with `node --check`, `.json` with `JSON.parse`, TypeScript by stripping types in a child process, `.py` with
  `ast.parse`), and a syntax error is appended to that tool result. A check that cannot run says nothing.
- `brief`: the workspace's top-level files, package scripts and git state (at most 2,000 characters), as a hidden
  message when a session's first request begins (`extensions/workspace-brief.ts`).
- `answer`: a system prompt section asking for one final answer shape: what changed, the command that shows each
  thing asked and what it printed, conflicts and the choice made, what is not done.
- `ledger`: the request cut into its own sentences, list items and semicolon parts, numbered, at most 16
  (`requirementClauses` in `src/kernel/requirements.ts`). Nothing is interpreted and no word is dropped; a request
  with fewer than two clauses, more than 30 sentences or more than 6,000 characters gets none. The lines are the
  request's contract with source `request` when the user wrote no `Done when:` list, so both reviews judge them line
  by line, with one added rule: a line that only gives background is MET. A request that changed a file is held once
  before the reviews (`pi-daddy-requirements-check`): the worker gets the numbered lines and must name the run that
  exercises each one, with a separate run for each condition a line joins.
- `oracle`: one model call as the request begins (`extensions/planning-oracle.ts`), which names requirements that
  conflict and what to watch in each line; its answer reaches the worker as a hidden message marked as advice.
- `acceptance`: one model call as the request begins writes a test per numbered line, from the request and the
  files it names, before any implementation exists (`extensions/acceptance-tests.ts`, text in
  `src/kernel/acceptance.ts`). The file is frozen read-only in a private temp directory outside the workspace. At
  the requirements check the worker is told to run it (`node "<path>"`); Daddy reads that `bash` call's result,
  trusts it only when the file's SHA-256 is unchanged, asks at most twice more while checks fail, and records a
  `pi-daddy-acceptance` entry. The health line reports `tests 5/6 passed` or `tests: not run` and flags both.

`oracle` and `acceptance` work from the numbered lines, so naming either turns `ledger` on. Both calls use
`PI_DADDY_PLANNER_MODEL` when set, else the strong tier, else the session's model, at high thinking, and are metered
as `planning-oracle` and `acceptance-tests`.

Rule adopted with it: Daddy executes no model-written code on its own authority. It parses the test file and
refuses one that does not parse; the worker's own governed `bash` runs it, under the session's usual approvals.

What forces it: of the 53 failed sessions in the full Luna runs of 2026-12-04 and 2026-12-05, 45 had run a command
after their last edit and still missed a requirement the request states in words ("touches itself anywhere", "keeps
its place", "must not be modified"); reviewers signed off 8 wrong deliveries; and the list a worker wrote for itself
left such a clause out (decision 2026-12-05). The harness survey of 2026-12-06 (Claude Code, Codex CLI, Gemini CLI,
SWE-agent, Aider, opencode, Amp) pointed the same way: executable checks beat a second reader, requirements must
come from the request's own words, and feedback right after an edit is cheap.

Left out on purpose: skipping a review where the acceptance tests cover every line. Whether passing tests can
stand in for a review is exactly what the first run measures (the report sets each test run against the verifier),
so that rule waits for it.

Not established: any of it. No live session has run with these features. Sentence splitting has only been checked
against the benchmark's own request texts. A test written blind can be wrong about an interface the request did not
name; the worker is told to say so instead of bending the code, and whether small models do that is unmeasured.
The requirements check adds one model turn to every request that changes a file.

Pass marks, fixed before the first run (Luna at medium; the working set's 7 complex tasks and 5 probes, 3
repetitions, so 21 complex and 15 probe sessions an arm). Changed on 2026-12-06 after the smoke run and before any
measured run: every quality arm now includes `fixfirst` (the entry above) and is read against `standard-fix`, not
`standard`; the numbers are as first written. `standard-checks` has at most 1 pass fewer over its 36 sessions and a
median cost at most 15 percent higher; `standard-ledger` has at least 3 more complex passes and at most 1 fewer
probe pass; `standard-tests` or `standard-tests-strong` passes at least 19 of the 21 complex sessions, at most 1 in
10 of its failing acceptance checks is a wrong test when read by hand, and its median cost is at most 3 times plain
Pi's. A feature that misses its mark stays off. One that holds is run on the holdout set at 4 repetitions before it
becomes a default.

What the smoke run already says about them (2 tasks, 1 repetition, so nothing about pass rates): every feature
fired. Luna's own acceptance tests passed 12 of 12 on a floor-area delivery the verifier failed, so tests written
by the session's model can be too weak to catch what it misses. Sol's tests were the only arm to pass floor-area,
at a median of 0.149 dollars a session against 0.005 for `standard`: with Sol at high thinking the strong planner
cannot meet the cost mark, and the run can only show what it buys.

Pinned by `test/quality.test.ts`, `test/edit-check.test.ts`, `test/workspace-brief.test.ts`,
`test/planning-oracle.test.ts`, `test/acceptance-tests.test.ts` and, against real Pi,
`test-integration/pi-sdk/work-mode.it.ts`. The benchmark's quality arms are in `benchmarks/ambition/arms.mjs`; its
report has a table of what each feature did per arm, and `benchmarks/ambition/failures.mjs` sorts a run's failed
sessions by how they ended. The same day the benchmark gained ten tasks (34 in all, 14 of them complex): the
earlier tasks are unchanged, but a tier's total from before is not comparable with one from after.

### 2026-12-03 — Standard gives a delivered change one independent check: the sign-off, armed by the change

The rule: in a Standard request of the owning parent, review rounds are none at small, at medium and when no size is
stated, and one at large (the Standard size table in `src/kernel/work-mode.ts`, applied by
`extensions/review-budget.ts`). The automatic cold review is a round, so in Standard it runs only at large. Final
sign-off is armed by the delivery, not by a review (`armByDelivery` in `extensions/final-review.ts`): when a completed
request settles having changed at least two files or 60 lines since the request-start snapshot, Daddy holds once and
asks for the sign-off review, whatever size the model stated. Lines are added plus removed, from `git diff --numstat`
between the snapshot tree and a tree of the working copy (`changeSinceSnapshot` in `extensions/request-snapshot.ts`),
so staged, unstaged, untracked and committed changes count and the user's earlier uncommitted work does not. A smaller
change gets no hold and no review, and in such a request `noteReviewRequest` and `startIndependentReview` no longer arm
sign-off. After arming, the rules of 2026-11-30 and 2026-12-02 apply unchanged: two sign-off calls per request, a fix
check of the changed files after a FAIL, a change check after a PASS, BLOCKED after two failures, the pending sign-off
call exempt from rounds and counted against its cap. A request that itself asks for a review gets one round at any
size: `asksForReview` looks for the whole word review, reviews, reviewed, reviewer, reviewers or reviewing in the text
the user typed, taken from Pi's `input` event before a `/skill:name` command or a prompt template is expanded (the
prompt itself when no such event was seen). The cold review never uses that allowance. A refused round is told that
Daddy asks for one final sign-off review when the change is large enough and not to start its own; unlike the
2026-12-02 refusal it does not say how to restate the size. Ambitious, child sessions and the three size definitions
are unchanged. 2026-12-29: the word alone no longer asks. `reviewWish` reads the request clause by clause: one that
starts with a review as the thing to do asks for it, one that starts by turning it down refuses it, and every other use
of the word only allows the model one round. 2026-12-31: so does every wording that the patterns do not know. A clause
that turns a review down is a refusal by default. It only puts the review off when it waits for the state of the work
("until the tests are green", never "until I ..." or "unless ..."), and only mentions it when the user speaks of his own
time or of the past. Behind such a clause "or review it" refuses too. The worst mistake is a paid review that the user
ruled out, then a missed one, then a blocked one. `test/review-wish.test.ts` holds the sentences, and a new pattern
needs one there. 2027-01-01: headings, code blocks, quoted lines and words in quotes (`SHOWN`) ask for nothing, because a
heading "Review the document" in a text to correct demanded a review. They still turn one down, and a request that is
nothing but such text is read whole. "# Done when" is no such heading.

What the rule needs (`signoffFollowsDelivery`): a request snapshot, and a `review` child the hold can be answered
with, meaning `delegate` among the active tools, `tool:delegate`, a depth limit above zero and a `review` definition
that declares `allowed-tools`. Where either is missing, Standard keeps the 2026-12-02 rule entire, rounds by size and
sign-off after a review. Why: with no Git nothing can be measured; without a snapshot the delivery cannot be told from
work that was already there, so a dirty checkout would be held on a question (the 2026-11-30 demo); without a reviewer
the hold asks for a call that cannot run and every two-file change would settle BLOCKED. Arming waits for a completed
outcome, so an interrupted or failed run settles as it did. A change that cannot be measured at settlement, although
the request had a snapshot, counts as large enough.

What forces it: live benchmark runs of 2026-12 (pi-daddy 1.4.0 to 1.5.0 and the unreleased review budget, gpt-5.6-sol).
Complex tasks took plain Pi about 7 model calls, $0.14 and 2 minutes and passed. Standard took 17 to 18 calls, $0.60 to
$0.85 and 6 to 7 minutes and also passed, in the sequence build, model-initiated review (with findings about three
times in four), fix, sign-off review, fix, fix check. In both repetitions of one task the two same-model reviews
contradicted each other: the first demanded stricter behaviour than the request, the sign-off demanded its removal.
The operator decided that Standard is one independent check of a delivered change and Ambitious keeps the depth, and
that the check is the governed sign-off review, a `review` child that reads the delivered files, not the automatic
cold review of a diff. The threshold is the one Standard's cold review already used, now two named constants in
`src/kernel/work-mode.ts`; the cold review still counts lines of diff text, sign-off counts changed lines.

Pinned by `test/standard-signoff.test.ts`, `test-integration/pi-sdk/standard-signoff.it.ts` (a real Pi through settle
and continue), `test-integration/pi-sdk/standard-signoff-cli.it.ts` (the real CLI and the session pi-daddy builds)
and `test-integration/pi-sdk/review-budget.it.ts` (Ambitious, and Standard without a reviewer, keep the older budget).

Not established: that live Standard sessions now cost less or keep their quality (no live run); that a model finishes
after the refusal instead of stating a large size to get its round; that one sign-off review finds what the earlier
round found. The word match is not intent: "add a reviews table" allows a round, and a review asked for in a message
steered into a running request is not seen. A change under the threshold gets no independent check at all unless the
user asks for one. A sign-off the conditions cannot foresee as unobtainable (a `review` grant refused in print mode, a
spawn failure, more changed paths than the 32,000-byte list holds) now ends BLOCKED for every change over the
threshold, where before it did so only after a model-initiated review. No operator setting turns the hold off.
2026-12-29: the list may have 240,000 characters, and a file that cannot be shown is named instead of ending BLOCKED.
2026-12-31: a file whose bytes differ is on the list only when Git would store something else (`storedTheSame` in
`extensions/review-candidate.ts`). With `core.autocrlf` every text file of the project was on it.

### 2026-12-02 — A cold review that cannot finish is recorded and is not a round

The rule: the automatic cold review and an escalation review wait 120 s (a named constant in
`extensions/review-deadline.ts`; `delegation.reviewTimeoutSec` in `ecosystem.json`, 30 to 1800, overrides it), the
tournament judge 60 s, each through a timer cleared when the call ends. A review that started and
gave no verdict (timeout, provider error or stop, no answer text, no review model, anything thrown) appends a
`pi-daddy-cold-review-unavailable` session entry with its purpose, reason, scope and limit, warns in the UI and, in
print mode, on stderr; it is not a review round, and only a review that gave a verdict calls `countColdReview`. It
still activates the final sign-off gate for that checkout, as before. The meter (`extensions/model-usage.ts`) records
an answer with `stopReason: "aborted"` as `usageUnavailable: "stopped"` and `"error"` as `"call-failed"`, keeping its
usage only when it is not zero, as a lower bound; the same for `classify`. The benchmark counts the unavailable
entries per arm and names them under the set's table. What forces it: in the 2026-12-02 live run (gpt-5.6-sol through
openai-codex, pi-daddy 1.5.0 plus the review budget) every automatic cold review, five of five, ended exactly 15.0 s
after it started with a zero-usage `cold-review` call and no `pi-daddy-cold-review` entry. The provider answers a
stopped request with `stopReason: "aborted"` rather than throwing, the review threw "Review model unavailable", the
catch warned only with a UI, and the round was already counted, so the request went on unreviewed with one review
round fewer and nothing in print or JSON mode said so. Why 120 s: the prompt is up to 24,000 characters of diff plus
the request, answered at low reasoning by whatever strong model is configured; 15 s finished for 1.4.0's smaller
whole-diff prompts only sometimes, and two minutes is several times what a short verdict needs while staying far
inside a session. The judge has a deterministic fallback, so it gets less. Pinned by
`test/cold-review-deadline.test.ts` and the benchmark's `observe.test.mjs` and `report.test.mjs`.
Not established: that 120 s is enough for every provider and model (no live run since); how long the reviews in the
2026-12-02 run would have taken; an escalation review's unavailability is recorded but never was a round.

### 2026-11-30 — Ambitious effort follows the stated task size

The rule: an Ambitious root request is asked to state `Size: small|medium|large` before choosing a workflow (small: one
or two files, behaviour fixed by the request or an existing test, no contract, schema, security or public API change;
medium: several files, or behaviour no test pins yet, inside existing contracts; large: a new module or contract, a
shared boundary, or depth the user asked for; the same three definitions as Principal's `bootstrap/BOOTSTRAP.md`). A
`tool_call` hook in `extensions/work-mode.ts` reads the last size the prompt or the model stated and refuses delegation
beyond it: no children at small, two child units per request at medium or when unsized, `delegate_tournament` only at
large. `delegate_all` and `delegate_chain` count their children; `quick_review` counts as one. The `delegate` to
`review` that a pending final sign-off asks for is exempt and uncounted; without that, a sign-off hold after an
exhausted budget would ask for a call the bound refuses until the request is BLOCKED. The model may restate the size;
the refusal says how. The automatic cold review in balanced Ambitious now skips a diff under two files and 60 lines, as
Standard already did; an explicit Deeper proof emphasis still reviews every diff. The parent guidance drops the
24-descendant figure and puts second reviewers and tournaments behind large size. What forces it: the 2026-11-30
benchmark (Pi 1.6.1, one repetition, all 12 sessions passed) cost a one-line fix 5 turns and $0.016 in plain Pi, 10 and
$0.060 in Standard and 13 and $0.119 in Ambitious, which read two skill files and delegated a review; a complex task
cost $0.849 and 8 children in Ambitious against $0.216 in Standard. Unsized requests are medium, not small, so
forgetting the line never removes delegation and no compulsory stage is added. Standard behaviour, session fanout (24 in
Ambitious) and child sessions are unchanged; fanout bounds concurrent descendants, not total spend, which is why the
bound is per request. Pinned in `test/work-mode-effort.test.ts`. It does not establish that sized work costs less or
keeps quality on real models; a model can state a larger size to lift the bound, and nested delegation by children is
not counted. The ambition benchmark can measure it.

### 2026-12-05 — A request's "done when" lines are its contract, recorded and judged line by line

**Amended the same day, after measuring it: only the user's own list is a contract by default.** The worker's list
is asked for and read only with `PI_DADDY_CONTRACT=ask` (the benchmark's `ambitious-contract` arm); `0` or `off` turns
the user's list off too. The contract run of 2026-12-05 (Luna at medium, 96 sessions) missed two of the four pass
marks fixed beforehand: passes 16 of 24 with the worker's list against 18 without (with split-bill rescored for the
quote bug below: 18 against 20), and split-bill could not be tested, because Luna sized it small every time and was
never asked for a list. A list was present in 18 of the 18 sessions that owed one (median 4 lines) and cost stayed
within 10 percent. The losses point at anchoring: in both critical-path failures the worker's lines covered long
chains but not long loops, the sign-off judged all lines met and signed off, and the verifier failed the long-loop
checks; without the list the same task passed 4 of 4. A user's list is kept on because it is the user's own statement
of done, costs nothing when absent, and was not what failed; it has not been measured.

The rule as first built: a `Done when:` list in the user's request is the request's contract in either work mode. In
Ambitious, the parent guidance (`CONTRACT_GUIDANCE` in `src/kernel/contract.ts`) asks the worker for one under its
`Size:` line at medium or large size when the request has none: 3 to 6 checkable lines, a conflict in the request as one line with the
choice made, then start at once, with no approval stop; the final reply marks each line met or not met. Standard gets
no guidance. `extensions/request-contract.ts` keeps the owning parent's record: `contractLines` reads the last list in
a reply (Markdown, bullets, numbers and checkboxes; at most 8 lines of 300 characters; a sentence starting "Done when"
is not a heading), each version is a `pi-daddy-contract` entry, an identical restatement adds none, and the worker's
list never replaces the user's. Both reviews get the lines with one rule (`contractForReview`): an unmet line is a
blocker of kind 1 when the reviewer names the line and what shows it unmet, a requirement the lines left out still
counts, and the lines never make something a blocker that the five kinds do not; a line the request does not support
is a request conflict. A complete sign-off also answers a `CONTRACT:` section, one `N. MET|NOT MET|UNCONFIRMED` line
each; `extensions/final-review.ts` reads a NOT MET line as a blocker, so a PASS with one is no verdict and an
UNVERIFIED with one is a FAIL. Narrower checks (fix, evidence, change) see the lines without being asked to judge
them, and a later PASS marks the lines an earlier review left open as met. The health line carries the contract
(`contract 4/5 met`, `contract: N lines, not judged`, or `contract: none` when an Ambitious request at medium or large
size gave no list) and flags lines not met. Child sessions keep no contract. `PI_DADDY_CONTRACT=0` turns the ask, the
record and the review rule off; the benchmark's `ambitious-no-contract` arm sets it.
2026-12-29: every line of the list counts, however many there are and however long they are.
What forces it: the 2026-12-04 full Luna run. split-bill passed 0 of 8 times in the reviewed arms because no session
named the request's conflict, and wrong floor-area deliveries were signed off twice (and again in the 2026-12-05
smoke run): the reviewer had no written statement of done to check against. Item 2 of the 2026-12-03 build order;
the Bookie half (save, recover after compaction or in a new session, close each line) is item 3.
Pass marks fixed before measuring (Ambitious with the contract against `ambitious-no-contract`, Luna at medium,
complex tier plus split-bill, 4 repetitions): split-bill at least 2 of 4; no drop in passes; a contract present in at
least 80 percent of the sessions that owe one; cost up at most 10 percent. The contract stays on by default only if
they hold. Pinned by `test/request-contract.test.ts` (reading lists and statuses, the user's list winning, versions,
the switch, children, the per-line record, the health line, the sign-off reading NOT MET as a blocker) and
`test/review-calibration.test.ts` (the cold review gets the lines and is not asked to judge them).
Not established: whether a cheap model writes useful lines, whether reviewers judge lines more reliably than the
request, and whether naming a conflict up front makes the delivery handle it; none of it has run live yet.

### 2026-12-05 — The owning parent is offered `delegate_chain` and `delegate_describe` only when asked for

The rule: `extensions/delegation-activation.ts` leaves `delegate_chain` and `delegate_describe` out of the owning
parent's active tools unless the operator asks for them: names them in Pi's `--tools` (`-t`) list or in
`PI_DADDY_OFFER_TOOLS` (a comma list), or, for the chain, switches it on in the dashboard. `PI_DADDY_REQUIRE_DESCRIBE=1`,
which makes a describe a precondition of `delegate`, also brings `delegate_describe` back. A tool named in `--tools`
counts because the operator chose it; a pattern does not.
Child sessions keep whatever their grant activates. `delegate` binds the definition it selects
(`bindDescribedDefinitions`), so nothing a describe did is lost. What forced it: in 282 benchmark sessions
`delegate_chain` was called 0 times and `delegate_describe` 82 times, each an extra model call before a `delegate`
that bound the same definition; every offered tool's schema is also in every request's context. Pinned by
`test/delegate-chain-wiring.test.ts` (including `askedForTool`), `test/definition-input-recovery.test.ts` and the
integration runs that name the tools in `--tools` (`parent-run-tools`, `child-tool-delivery`, `child-usage-total`). Not established: that no workflow
needs the chain unprompted; the switch is one variable away.

The temp folders child runs leave behind were looked at in the same batch and left alone: they hold the receipts the
cleanup and retention checks read, so removing them needs a retention design first, not a sweep.
