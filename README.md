# pi-daddy

Use Pi with the model you have to deliver software you can check. Pi Daddy coordinates the work, Principal helps build and review it, and Bookie remembers the result. Scout and Harness are available when a task needs sources or evaluation. The beta is testing how far these tools can help smaller models deliver reliable engineering work. Quality depends on the model and task.


## Ecosystem settings

Start the coding agent with your usual Pi model. Open `/dashboard settings` in Pi, or open the terminal side panel with `/dashboard split` and press **5**. The terminal provides three model controls.

| Key | What it changes |
| --- | --- |
| **p** | Scout model, thinking and research limits, Bookie workspace memory and review capture, dashboard startup |
| **e** | FAST, WORK and STRONG chat model tiers |
| **c** | Harvest mode, synthetic classifier tests and optional routing comparison |

### Scout limits

Open `/dashboard settings` for the web controls. For the terminal panel, use `/dashboard split`, press **5** for Settings, then **p** for preferences. With compatible Scout installed, choose the searches, model calls or tokens per investigation. Enter a whole number to save it. Zero in any field disables new research. In the terminal, enter `reset` to clear a saved value. On the web, use **Reset**. These changes apply to the next investigation.

Scout supplies the effective limits. Its defaults are 8 searches, 24 calls and 240,000 tokens, including cached tokens. Higher limits can use more of your model quota. Each profile saves its own `scout.maxSearches`, `scout.maxCalls` and `scout.maxTokens` in `ecosystem.json`. Reset uses the corresponding `PI_SCOUT_MAX_*` value when set, then the default. These controls leave model context size and provider quotas unchanged. When setting `PI_CODING_AGENT_DIR`, use an absolute directory path.

New profiles created with plain `setup` follow the active Pi model. Choose **Follow Pi** to keep using the model you logged into, including after a model switch. A separately pinned research model requires the matching Scout update. Settings lists connected chat models, including local models exposed through Pi. Use `/login` to add credentials and `/model` to select the coding agent. If a saved tier is unavailable at interactive startup, Pi offers one repair for the affected tiers. If a pinned Scout model is unavailable before dispatch, you can pick a replacement for that request.

In a trusted interactive workspace, Daddy Auto starts on and approves eligible specialist requests, including shell commands and file edits. Bookie workspace memory starts when both startup settings are on. Switching Auto on or off also switches Bookie for that session. Changing Bookie alone leaves Auto as it is. Use **Settings → Ecosystem** to change either startup preference or turn off automatic review capture.

## Harvest and optional model tests

Harvest can propose a local test when it sees repeated work, a review blocker, steering, or recovery from a failed tool. It selects from fixed, invented examples. No prompt, project text, tool output or provider request enters the Harvest test. Skill Harness must validate the proposal before it is saved under `pi-daddy/harvested-evals/synthetic-v2` in your Pi profile. Only a test specification is saved. This requires a matching Skill Harness. An older installation leaves the exercise unavailable. Proposals never enable skills or change policies.

Use `harvest.mode` in `ecosystem.json` to choose `auto`, `suggest` or `off`. A trusted interactive root session and an active Principal observer are required. Private sessions and sessions without the observer skip this step.

The classifier picker is separate. Open `/dashboard settings` or press **5** then **c** in the terminal panel. You can test a configured decision model with one synthetic example. Testing sends a model request and displays the result and latency. Check the provider and model before choosing **test**.

Select **Compare routing in the background for this session** and save to begin a pilot. Starting on the next turn, the first active tool and first eligible Principal specialist delegation are compared when at least two candidates exist. The classifier sees a redacted request, recent tool names, and candidate descriptions. Its prediction stays outside the agent conversation. Under the default profile, the comparison log is `~/.pi/agent/pi-daddy/classifier-routing.jsonl`. Join choices, predictions and completion events by session ID, tool call ID and kind. Compare task results and verification evidence separately when evaluating quality.

## Start here

**Works natively on macOS (Apple Silicon & Intel), Linux, and Windows.** The install block below lists the supported runtimes and tested Pi version.

### Install the ecosystem

With Node and Pi available, install all five ecosystem packages into your Pi profile:

```bash
npx --yes pi-daddy@latest setup --preset auto
```

This command also replaces existing ecosystem pins in your personal profile with updateable sources. The packages live in Pi's profile. Subsequent updates use `pi update --extensions`. Restart Pi afterward. Run `pi list` to see the configured sources.

For the v4 preview, use the `pi install` lines in Director's README instead (npm package `pi-director@principal-v4`).

Setup is optional. Install any component directly with Pi, for example `pi install npm:pi-daddy`, then start Pi. The `auto` preset is a convenience for configuring provider tiers. Choose a preset later with `npx --yes pi-daddy@latest setup --skip-install --preset auto` or edit the tiers in dashboard Settings. For diagnostics, use `npx --yes pi-daddy@latest doctor`.

**Reproduce the tested install:** Use the explicit pins below or pass `--pinned` to setup. If a project has its own package declaration, `pi install --local npm:<package>` switches that entry to tracking.

<!-- verified-beta-install:start -->
Requires Node 24+ and stable Pi 1.6.1+. Tested with Pi 1.9.0.

```bash
pi install npm:pi-bookie@1.4.0
pi install npm:pi-daddy@1.7.0
pi install npm:principal-pi-skills@7.3.0
pi install npm:pi-scout-research@1.3.0
pi install npm:skill-harness@1.2.0

# Optional on a fresh profile without ecosystem.json: initialize the open-weight preset (or use --preset google).
# npx pi-daddy@1.7.0 setup --skip-install --preset open-weight
```
<!-- verified-beta-install:end -->

Maintainers can refresh the published reproduction set from npm with `node packages/pi-daddy/scripts/beta-start.mjs --refresh`. The public install workflow checks the packed candidate with its four companions and the five published reproduction pins.

In an open Pi session, run `/reload`, then `/grants`: `build`, `review`, and `debug` should be listed, even if they need your approval. To install Daddy alone, see [Install and first run](#install-and-first-run).

### Interactive 5-Tab Side-Panel Dashboard

Start Pi in the repository. `/dashboard split` opens the panel using the CLI shipped with the loaded extension. `/dashboard open` opens the browser view. `/dashboard` prints the browser URL and a command you can copy into another terminal. With `dashboard.autoStart` enabled, Pi starts the dashboard for you.

```bash
/dashboard split          # in Pi, open the terminal panel
/dashboard open           # in Pi, open the browser dashboard
```

Tabs & hotkeys: `[1] Overview` (live tokens, prompt cache %, cost, events, harvest status) · `[2] Tasks` · `[3] Memory` · `[4] Research` · `[5] Settings` · `[s]` live steer · `[f]` follow-up · `[m]` work mode · `[a]` auto · `[t]` thinking · `[o]` toggle optional tools (`quick_review`, `delegate_all`) · `[u]` quality features (`tournament` offers `delegate_tournament`) · `[e]` edit `fast`/`work`/`strong` model tiers (persisted to `~/.pi/agent/ecosystem.json`) · `[h]` harvest session eval.

### Key Capabilities

- **Lean Turn-1 footprint:** 5 active tools (`read`, `bash`, `edit`, `write`, `delegate`) by default. Where Pi's `tool_search` is on, `delegate` is loaded when it is needed; optional orchestration tools stay deferred or toggleable from the panel.
- **Two-tier cross-OS `delegate`:** Tier-1 in-process read-only reviews (`<150ms`, `quick_review`) on all OSs; Tier-2 hardened Linux x64 worker on Linux + clean Node process-group `portable-child` runner on macOS and Windows.
- **Parallel Worktree Tournaments (`delegate_tournament`):** runs N competing candidates in isolated git worktrees in parallel, verifies each with anti-gaming verifier restoration, and uses a cold judge to pick and apply the winning diff. With a `score` command, the best measured score that beats the starting state wins instead, and the judge only settles an exact tie. With `explore`, it builds up to six directions the caller names, applies none and preserves a patch per candidate for a person to choose from (see [Bounds and configuration](#bounds-and-configuration)).
- **The verify review, on request:** when a request asks for a review, in Ambitious, or with the `verify` feature on, one independent review of the delivered change that confirms behaviour only from runs and asks the worker to run a probe for each behaviour no run shows (see [Work mode](#work-mode)). The automatic cold diff review and the strong-model escalation were removed in 2.0.0.
- **Local Harvest** selects a fixed synthetic exercise from event types and uses Skill Harness to validate it. See [Harvest and optional model tests](#harvest-and-optional-model-tests).
- **Single Config (`~/.pi/agent/ecosystem.json`):** shared `models.{fast,work,strong}`, `modelFallbacks`, `dashboard`, `features`, `harvest`, `bookie`, and `scout` settings across all 5 packages (`pi-daddy setup --preset auto` asks the installed Pi for available chat models and provider status. It checks thinking-off support for fast-tier defaults and distinguishes Codex OAuth from OpenAI API keys).

**Try a quick verification task.** Create and enter an empty folder, run `git init` and `git -c user.name=Demo -c user.email=demo@example.invalid commit --allow-empty -m setup`, then start `pi` there in Standard work mode. Run `/bookie-task enable` and approve memory access for this workspace so Pi can save the checkpoint.

> Build a public notice exporter in this folder. I should be able to pipe one JSON object into `node public-notice.cjs`. Print its nonempty string `message` unchanged followed by one line ending, even if the object also contains a staff-only note. For malformed JSON, a missing, empty or non-string message, or a message containing a carriage return or newline, exit with a nonzero status and leave stdout empty. Show me what actually happened when you tried it, then save and read back a short “Public notice” checkpoint with the result. Leave the work local.

**Check the delivery yourself.** Download [verify-public-notice.mjs](packages/pi-daddy/scripts/verify-public-notice.mjs) using GitHub's **Download raw file** button and save it alongside `public-notice.cjs`. From that folder run:

```sh
node verify-public-notice.mjs
```

The verifier pipes fresh notices and invalid inputs into the exporter and checks its exit status and exact public output. A successful run prints `Passed all public-notice checks.`.

**Come back to it.** Type `/new` in the same folder. Type `/bookie-task enable` again and approve recall for the workspace. Ask:

> Recall the Public notice checkpoint. What was delivered and checked, and what remains unverified? Use the saved result and leave the files alone.

Compare the recap with the output you saw. If anything took a rescue prompt, lost the result, or claimed a check that never ran, [tell us where](#early-access).

## Early access

We’re inviting five Pi users to try a real change on their usual model. Our goal is to help smaller models deliver work that holds up against a frontier coding setup. The published install and session recovery have been checked on Pi 1.5.2. We don’t yet have a matched result establishing frontier-level quality.

Choose a small feature, bug fix or piece of research you actually need. Before you start, write down one outcome you can observe and one plausible wrong answer. Give Pi the request in your usual words. Try the finished result through the same interface someone would actually use. Record the first result, any help you gave, and the result after a correction. An honest “couldn’t verify” is useful feedback.

[Send a short beta report](https://github.com/mojomanyana/pi-daddy/issues/new?template=beta-feedback.md). A description and sanitized example are enough. Issues are public. You can leave out logs, private documents and source code.

**How we’ll compare quality.** Give plain Pi and the ecosystem the same smaller model, effort setting, starting files, task and limits. Compare the same deliverables with Claude or another frontier setup as a separate reference. Freeze the acceptance checks before the runs and judge the outputs without setup names where practical. Report missed requirements, incorrect approval, rescue prompts, time and total cost including children when available. Report unavailable measurements as unknown. A pass on the starter example covers that example alone.

## How pi-daddy works

**Capability governance and coordination for [pi](https://github.com/badlogic/pi-mono)'s multi-level agent system.**
An orchestrator grants each sub-agent a deliberate subset of what it holds and withholds the rest. A sub-agent may
delegate further, but only ever a subset of what it holds. Enforcement is pi's own `--tools` allowlist on a separate
child process, with an optional append-only, hash-chained governance ledger.

This file is the product description, present tense. If code and this file disagree, fix this file. Agents start at
`AGENTS.md`, which carries the rules, the decisions still in force, the measured facts and the roadmap.

## Work mode

**Standard** is the default: the guards described below, and an independent review only when the request asks for one. **Ambitious** is Standard with the verify review on every delivered change of two or more files or 60 or more changed lines. Grants, approval gates, delegation, fanout and review rounds are the same in both modes. Until 2.0.0 Ambitious also added working-style guidance, optional emphases, a larger delegation budget and more review rounds; none was measured to help, and they were removed (decision 2026-12-11).

Review rounds. A round is one call that starts review work the model chose itself: a `delegate` or `delegate_all` naming `review`, `review-perf` or `review-security`, or a `quick_review` in the review role. Parallel reviewers in one call are one round. In either mode a user request allows one round at `Size: large` or with no stated size, none at `Size: small` or `Size: medium`, and one at any size when the request itself speaks of a review: the text the user typed, before Pi expands a `/skill:name` command or a prompt template, contains the word review, reviews, reviewed, reviewer, reviewers or reviewing, a German form such as reviewen, or "second opinion". A request that refuses one ("no review needed", "I will review it myself") allows none. A call past the limit is refused with what to do instead. The budget belongs to the user's request: settle continuations keep it, and only a new prompt starts a fresh one. The verify review is not a round; it has its own limit below. Once a verify review of the request has passed, any other review call is refused with a request to finish.

The verify review (decision 2026-12-11). When it is on, Daddy holds a completed request once and asks for one independent review of what the request delivered. It is on for any delivered change when the user's request asks for a review, and, in Ambitious or with the `verify` feature switched on, for a delivered change of two or more files or 60 or more changed lines, whatever size the model stated. A request asks for a review when one of its instructions does ("review it", "it must be reviewed", "I require a code review", "with tests and a review", "never merge without a review"); one that only mentions the word ("add a reviewer field", "products without reviews", "address the review comments") does not. What you only show does not ask either: a heading, a code block, a quoted line or words in quotes, such as the text of a document to change. Otherwise, and whenever the request refuses a review, none is asked for. Words that turn a review down refuse it ("no review", "don't test or review it", "do not use a second agent to review it", "no review unless I ask"), unless they only wait for the work ("not before the tests are green") or only say that you have no time to look at it yourself. When a request asks for one and also refuses one ("do not review the docs, but review the code"), it asks. Any other wording counts as a mention, so say it plainly when a review matters: "Have it reviewed." Daddy knows the usual wordings, not all of them. In Ambitious, a refusal that it does not know does not stop the review, so write it plainly too: "No review." Lines are those added plus those removed, as `git diff --numstat` counts them; staged, unstaged, untracked and committed changes all count, work that was already uncommitted before the request does not, and a change Daddy can no longer measure counts as large enough. Before the first call of the request that could change a file, Daddy writes a Git tree of the working copy (tracked and non-ignored untracked files) through a temporary copy of the index, leaving the user's index, files and refs untouched. The rule needs that snapshot and a `review` child Daddy can ask for, meaning `delegate` is among the active tools (where Pi's `tool_search` is on, Daddy activates it for such a request), the session holds `tool:delegate`, spawning is enabled and a `review` definition declares `allowed-tools`. Without a snapshot (no Git; more than 20,000 untracked files, 8,000 on Windows, or more than 256 MiB of them; more than 1 GiB of copies in one window of untracked files that keep changing; or a Git that needs more than ten seconds) the health line says why, the delivery is measured from `HEAD`, and where verify is on, a review the model ran in the checkout makes the verify review owed; without a reviewer to ask, none is asked for. When, at settlement, no file is new, deleted, or different in content or mode from the tree at request start, and `HEAD` still names the request-start commit, the request settles without a hold.

At settlement, Daddy asks for one fresh, read-only `delegate` with `agent: "review"` in the current checkout. The parent supplies the applicable requirements or their authoritative workspace references, and Daddy adds the user's request word for word. The reviewer receives the paths changed since the working copy at request start, including new tests and changes committed during the request, plus bounded pre-images of deleted text files. Where Git converts line ends (`core.autocrlf` or `.gitattributes`), a file is changed when Git would store something else than before. A pass requires successful native file reads covering every changed present file and an affirmative final from the completed child. Read long files in successive chunks. Use `./@name` or `./~name` for literal filenames beginning with these characters. Each credited read range must match the delivered file text. A change during the review invalidates that attempt. Later changes to delivered contents or modes require another review. At most two verify reviews run per request, three after a round to produce evidence (below), counting every `delegate` call for one that launches a review child or answers without an error, whether or not it returns a verdict; a call refused before a review child starts (a tools list, a reused operation ID) does not count, and after three such refusals the request settles blocked. After a complete one, the next is a check of only the files changed since: when it reported blockers, it is asked only whether they are resolved; when it passed, it is asked only whether the later changes are sound. When they are spent, a further review call is refused and the request settles blocked. The assignment names the paths that held uncommitted work before the request and asks the reviewer to treat any removal of it as a blocker unless the request asked for it.

What the reviewer is told (decisions 2026-12-04, 2026-12-10 and 2026-12-11). A blocker breaks a sentence of the request, quoted word for word; breaks existing behaviour that code, tests or callers rely on; gives a wrong result or crashes on an input the request covers (an input its words describe, one of its examples, or data in the project that it names); risks security or data; or makes a change the request did not ask for and does not need. Anything else, an input the request does not cover included, is a note and never fails a review; the worker reports the notes and any conflict in the request in its final reply. A behaviour the request asks for is confirmed only by a run in the evidence with a concrete input and the output the request requires; reading the code confirms only what is not behaviour (a file exists, nothing else changed). The reviewer sees the shell commands the worker ran in the request, recorded by Daddy from the session with exit code and the end of the output (up to 12,000 characters of each run; the newest runs that fit into 60,000 characters, with the number of the earlier ones), each marked as before or after the last `write` or `edit`; the delivery's diff (up to 240,000 characters); and the findings of earlier reviews in the request, which a later review may not reverse unless the request requires it. It answers `VERDICT: PASS`, `VERDICT: FAIL` (a blocker) or `VERDICT: UNVERIFIED` (no blocker, a behaviour unconfirmed). After a FAIL the hold shows the review's words and tells the worker to fix each blocker and run what shows it fixed before calling the check, or to contest a blocker once with its reason; the check rules on it. An UNVERIFIED lists a probe for each behaviour no run shows, one per case: the request's sentence, one command that prints the result, and the exact output the request requires. The worker runs each probe as written and fixes a wrong output; the next review sees the last run of each probe and counts a probe as a blocker only when what it printed contradicts an expectation the request supports. The first complete UNVERIFIED adds one review for that round, so at most three run. A second complete UNVERIFIED settles the request as reviewed and unconfirmed: a `pi-daddy-final-review-unconfirmed` message lists what was not confirmed, no acceptance receipt is written, and the exit status is unchanged. The reviewer thinks at `delegation.reviewThinking` in `ecosystem.json`, or `PI_DADDY_REVIEW_THINKING` (`minimal` to `xhigh`); when neither is set, at medium.

The request's contract (decisions 2026-12-05 and 2026-12-11). A `Done when:` list in the user's request is its contract. Daddy records it in the session (`pi-daddy-contract`). A verify review is given the lines with one rule: a line that is not met is a blocker when the reviewer names the line and what shows it unmet; a requirement of the request the lines left out still counts; the lines never make something a blocker that the definition of a blocker does not. A complete review also marks each line MET, NOT MET or UNCONFIRMED, and a NOT MET line counts as a blocker even under a PASS. The health line below reports `contract 4/5 met`, or `contract: N lines, not judged` when no verify review ran, and flags a line not met. The worker is not asked to write a list of its own.

Features (decisions 2026-12-06 and 2026-12-11). Five switches for the owning session, in either mode. Three are on by default: `editcheck` parses a file after each `edit` or `write` (JavaScript, JSON, TypeScript, Python) and appends a syntax error to that tool result; `brief` gives the worker the workspace's top-level files, package scripts and git state as a session's first request begins; `answer` asks for one final answer shape when files changed: first a plain sentence that says whether everything is done, then what changed, the command that shows each thing asked and the line of its output that matters, conflicts and the choice made, what is not done and every fault that was seen, and a question to you last. Two are off by default: `verify` turns the verify review on in Standard (above; about a minute more on a reviewed change), and `tournament` offers `delegate_tournament` to the model (several builds' cost; `PI_DADDY_OFFER_TOOLS=delegate_tournament` offers it too). Switch them under Quality features in the dashboard (the web view, or `[u]` under Settings in the terminal panel): the choice is saved for every session of the profile and applies from the next request, the tournament tool at once. `PI_DADDY_FEATURES`, a comma list, decides alone whenever the variable is set, an empty value meaning none; `all` names all five. The features `ledger`, `oracle`, `acceptance`, `profile`, `nosignoff`, `fixfirst` (now part of the verify review) and `probes` (now `verify`) were removed on 2026-12-11; a removed name in the saved list or the variable is ignored.

Command time limit (decision 2026-12-07). Pi's `bash` and `powershell` tools have no default timeout, so a command that never returns holds the session until you interrupt it. Daddy gives a command that names no `timeout` a limit of 300 seconds, in the owning session and in children alike; a command that names its own is left alone, however long, except that a named value of 10,000 or more is read as milliseconds and replaced by that many seconds, because Pi counts a timeout in seconds and models name `120000` for two minutes (decision 2026-12-10). A command stopped at the default is told so in its result, with what to do: fix a hang, or call it again with its own `timeout` if it only needs longer. Set `PI_DADDY_COMMAND_TIMEOUT` to another number of seconds, or to `0` or `off` for no limit.

Model-call silence limit (decision 2026-12-10). A model call that sends nothing for 10 minutes is stopped and asked again, at most twice in one request; a third silent call ends the request with the reason. Pi's own limit (5 minutes without data on the provider's stream) does not reach a wait before the request is sent or in a hook the stream waits on, and in one benchmark session such a wait lasted until the session was killed. Time spent running a tool is not watched. The run that asks again belongs to the same request: the delivered change, the verify review it owes and the health line carry across, and the health line says how many calls were stopped. Set `PI_DADDY_MODEL_SILENCE` to another number of seconds, or to `0` or `off` for no limit.

The native session records `pi-daddy-final-review-passed` with the candidate digest and child identity. Missing coverage, unavailable authorization, an unsupported checkout or an exhausted three-continuation budget can leave a visible `pi-daddy-final-review-blocked` result. In plain print mode a blocked request also writes the reason to standard error and sets a nonzero process exit status. RPC and JSON consumers can use the typed boundary entries. The checkout observation is bounded by ten seconds and 4 GiB, and a blocked result names what was in the way. The reviewer reads files of up to 8 MiB through their end. The texts of deleted files, and of files with a line its read tool cannot show, are given to it, up to 240,000 characters together. A file it cannot see in either way (not text, or too large) is named to the reviewer, in the receipt (`notSeen`) and in the health line. An exact reviewed delivery can settle without rerunning earlier specialists.

For Scout requests, the health line shows Scout calls and tokens separately and includes those tokens once in the request total. Counts include cache usage. Partial findings, stops at a research limit and missing measurements are shown when present. Missing prices make the cost a lower bound. Previously saved health lines stay unchanged.

**Worker usage** on the web dashboard and **2 Tasks** in the terminal show the current or last request's completed workers, in completion order within each level. Each row shows the worker's own fresh input, cached input, output and cache percentage. The next line shows model calls, fresh input on the first call, read attempts, verified repeat reads and searches (`grep`, `find`, `ls`). Estimated omitted tokens use the same text estimate as Context use. A repeat can be too small to shorten. An arrow marks a nested worker. Each attempt has its own row. The first 32 rows are shown and further workers are counted. Missing measurements are marked unavailable. These figures already contribute to Pi's totals.

Worker measurements are enabled separately from changes to worker behavior. They add counts and role categories to the request record without extra model calls or saved transcripts. Workers observe by default. When the parent uses `PI_DADDY_CONTEXT=auto`, set `PI_DADDY_WORKER_CONTEXT=auto` to reuse verified identical results within a worker's own task. Set `PI_DADDY_REVIEW_FOCUS=1` with the same parent mode to ask ordinary reviewers to start with the assigned change and trace relevant callers, dependencies and tests. They may expand their search. Verification still requires full coverage of the assigned files. The parent's `observe` or `off` mode also applies to its workers.

**Context use** on the dashboard and the first terminal tab shows the owning request's latest window use, fresh and cached input, repeat reads among eligible reads, and repeated command or search results. It also estimates duplicate and omitted tokens at four characters per token. These figures describe text in tool results, counted once per call. They do not measure provider charges or account for resending a conversation. Only numeric counters are added to request health.

By default, Daddy asks Pi to reuse current text and narrow broad reads. If Pi requests a read anyway, the tool still runs. When the same arguments produce identical plain text (512 to 65,536 characters) and the earlier result is still visible, the model gets a short reference. The original stays in Pi's history. Changed text, errors, truncation details and images stay intact. At 60% of the context window the same rule extends to repeated `bash`, `grep`, `find` and `ls` results. Daddy reminds the model to limit output at 60% and preserve decisions and pending work at 80% on eligible results. Pi controls compaction.

Bookie and Scout each show how many successful visible requests repeat the same arguments and how many of those returned identical visible text. A repeat can be a useful recheck. Withheld Bookie notices, errors and oversized inputs do not count. These counts never shorten results or claim token savings.

Use `PI_DADDY_CONTEXT=observe` for counters alone or `PI_DADDY_CONTEXT=off` to disable this feature before launching Pi. The default is `auto`.

Each request of the owning session ends with a health line, for example `9 model calls (+1 by Daddy) · 41.0 s · $0.0031 · 2 delegations · reviews: 1 verify review · signed off`. It is read from the records Pi and Daddy already write: the session's model calls and their cost, Daddy's own calls, delegations, verify reviews run, calls refused by Daddy's limits, and the review's outcome. A cost Pi recorded as zero without the provider's own figure is unknown, so the line says `at least` or `cost unknown` rather than a false total. Every line is saved as a `pi-daddy-request-health` session entry and shown on the web dashboard's **Request health** card (the last five, read back when a session resumes). The chat shows it, as a `pi-daddy-request-health-flag` message and in print mode on standard error, only when something is off: a BLOCKED or unconfirmed verify review, two or more refused calls, a request sent on after only announcing a plan, two or more reminders to verify, five or more failed tool calls, files the accepted verify review could not see, or a Git working copy that could not be snapshotted when the request began (reviews then compare with the last commit, and the verify review does not follow the delivered change; when there were too many or too large untracked files, the line says so). A request you stopped is recorded but never flagged. The line decides nothing.

Startup shows one line, and adds restored permissions, governance switched off and definitions that cannot start at all. `PI_DADDY_VERBOSE=1` shows the full report.

When the package Director leads the window, it alone speaks to you. Daddy then shows no entries in the status line, no start lines and no health message, and asks for no review of its own. It does not ask about copies from older versions either: Director says once that they are there, and `/daddy-delete-old-copies` deletes them. The health record is still saved and shown on the dashboard. Warnings, errors and the line that governance is off still appear, and `PI_DADDY_VERBOSE=1` still shows the full start report. The sub-agents that Director starts in the background open no question: what would need your answer is refused, unless Auto is on. They do not use up the review rounds of the model. They only read. A skill of your own or of the project may have the name of a role, such as `review`: it then runs with the reading tools of its `allowed-tools`, and gets no shell, no writing tools, no sub-agents and no tools of connected servers. When it names no reading tool, it does not start. Director's tool `subagent` starts them with `delegate`, so it is not refused as other tools of that name are. Daddy believes whichever extension answers for Director on Pi's event bus (`principal:director:v1`), because every extension has all rights in Pi anyway: one that answers there in Director's place makes Daddy quiet too, and its own `subagent` runs. Without Director nothing of this applies.

Open **Settings → Work mode → Choose work mode…**. The editor is a draft until
**Apply work mode**; **Cancel** leaves settings unchanged. Choose:

- **This session:** applies to subsequent requests; replacing it clears a queued
  next-request override. Resuming the same session restores its saved selection.
- **Next request only:** applies to the next Pi run and its descendants, including
  retries and continuations within that run. It is consumed at request start.

The Overview keeps Work mode separate from permissions. Settings distinguish
**active now**, **session default** and **next request only**. Changing a setting
while work is running leaves that run and its children on their captured mode.
`/new` starts Standard; it neither erases project memory nor repeats completed work.
A fork retains its branch's session preference but does not carry a one-shot override.

Without a separate dashboard, use `/work-mode` for the interactive chooser:

```text
/work-mode standard session
/work-mode ambitious session
/work-mode ambitious next
/work-mode status
```

Principal and other installed runtime skills retain their assigned roles and
definitions. Read-only work remains read-only. Bookie, Scout and Harness are optional;
neither mode requires a particular package, research run, memory write or evaluation.
A mode does not grant standing monitoring or background work.

Selections are bounded metadata in Pi's native session, not instructions restored
from project notes. Unsupported or unreadable optional metadata falls back to
Standard with a settings notice. A failed save leaves the prior selection in force;
an override whose consumption cannot be recorded is not used.

Local scripted checks establish control behavior and propagation. Whether the verify review improves delivery
quality is measured in the ambition benchmark (`benchmarks/ambition`), not by these checks.

## Shared task history and controls

Select a task through Bookie to see its title and latest recorded event at the top of Overview and Tasks. Open the row to inspect the reporting tool, event time and dispatch state. Each tool retains its own execution receipts.

In task details, press **p** to pause new work, **c** to request cancellation, **u** to resume or **b** to set a budget. Press Enter to apply. Pause lets admitted work settle. Cancel signals participating workers and displays pending cleanup. Resume after cancellation requires confirmed cleanup. These controls apply to task-bound operations participating in the local protocol. The individual tool still determines what it may execute.

Pausing or cancelling also holds new root Pi shell and file-editing calls (including shell commands used only to inspect files). Where Daddy knows no task, as in your home folder, with Auto off or in print mode (`pi -p`), it goes by its own record of this folder's last task: unless you stopped that task, your own window keeps working and sub-agents may read and review. What starts there counts against no budget. A sub-agent that may change files is refused there, because nothing would count it, keep two of them from changing the same files or stop it when you cancel. With Auto off, `/bookie-task enable` gives this session a task. Without Bookie there are no tasks, and nothing is refused for that reason. The same goes for a folder that never had a task if you switched Bookie's memory off in the settings. A tournament starts only where a sub-agent that changes files may, so not while the task is paused or cancelled. Cancel does not reach one that already runs: press Escape. Direct file reads, searches and task history remain available. Already running inline commands and custom tools outside the task protocol have their own lifecycle. Inline calls consume no delegated attempts.

Use `:task budget 12` to share twelve admitted attempts across participating operations, including children and their enrolled research or evaluation calls. Related subtasks inherit the parent’s allowance and pause state. Select the root task to change its shared controls. Each subtask retains its own observation history. Each distinct owner operation consumes one shared attempt. You can also limit an individual owner. For example, `:task budget scout 4` allows four Scout attempts in total for this task. `:task budget pi-daddy off` removes the parent-delegation cap. Counts and controls follow the selected project and task across sessions in this Pi agent directory. Reusing a retained result consumes no attempt. A budget requires an explicit value. External services, token usage and money have separate accounting. Participating Daddy writers share one reservation per working copy. For parallel edits, choose separate registered Git worktrees. Reads and receipt reuse can proceed alongside a writer. If Pi exits during reservation, its successor can release the writer after proving the original process died before native execution began. A recorded launch intent still requires a native cleanup receipt. If Pi was killed while a writer worked, that receipt can be missing: close all Pi windows and delete the folder `pi-daddy/task-writers` in the Pi agent directory. The original admitted attempt remains in history and retains its budget charge. Other processes can still edit the filesystem.


## Reliable workflow handoffs

Native delegation accepts an optional stable `operation_id`. The session owner admits one
matching request; a concurrent or later duplicate returns its existing execution reference.
It does not launch another child, replay a completed mutation, or grant approval. A changed
request under the same ID refuses. The request identity uses the selected definition's `definitionId`
regardless of how Daddy obtained it. A describe or tree navigation between identical calls preserves
the request identity. A changed definition makes it a different request. An intentional retry needs a new
attempt after the previous operation is proven settled or never started; uncertainty stays blocked.
Principal 4.12.0 introduced automatic operation IDs and exact candidate/report references for this contract.

The dashboard shows the selected task's last observed tool event and time since that event.
In a trusted interactive project, Bookie workspace memory starts by default and can save and recall routine notes for the current folder. Look for **Bookie memory · Ready in this folder** under Overview → Memory. With a Bookie version that reports saved choices, Overview and Tasks list them under **Open choices**. Turning off **Bookie workspace memory** in Ecosystem settings withdraws automatic memory access and hides those choices.

Select an open choice and press **Enter** to answer or **Decide later**. When Bookie supports corrections, **Not a separate decision** offers a separate confirmation: remove only that item from Open choices, keep the original note, and record no answer. Use it for a progress summary mistakenly presented as another decision. Decide later still leaves the choice open. Older Bookie versions retain their existing answer/view controls; no question is hidden by its wording.

**Memory** and **Research** show what compatible tools can currently access and a short preview of saved topics.
Select a row and press **Enter** to browse its summaries and gaps; press **x** in details for exact source references.
An empty inventory, unavailable access, a bounded selection and an unchecked worker are labelled separately.
Saved research can still be useful when Docker is unavailable, and partial findings stay marked partial.
The visible dashboard refreshes these reports while idle, independently of saved choices. It does not start
research, model calls or note writes. A failed check shows the last update and an explanation; disconnected
or expired access hides content until it can be checked again. Older producers continue to show their existing
status rows until updated to support content browsing.
Details include the actual recorded working directory and phase where available. Silence is
not proof of a hang, and a finished process is not an approved task. Tool observations include names, times, local call references and bounded descriptions of the action.
A delegating model can supply a short public `dashboardSummary` during its usual call. The dashboard shows it while the window is open; `PI_DADDY_ACTIVITY_CONTENT=metadata-only` and `off` leave it out there too. Diagnostic retention remains operator opt-in.

The coordinator can use Principal's native tool-only Codemode adapter. Nested calls retain
Pi's normal permission and cancellation hooks. Governed children cannot request `codemode`
or `principal_codemode`; that child execution path is not qualified.

## Install and first run

```bash
pi install npm:pi-daddy
pi
```

Open Pi and start your task. An interactive parent discovers the agents Pi has selected and restores the
project's saved permissions automatically. Additional agents supplied by extensions become available before
the first task. In a fresh project the session uses its observed tools and the existing permission gates.
Run `/dashboard split` in Pi to open the 5-tab side panel. Run `/dashboard` for the browser URL and the command for a second terminal. In Windows Terminal the pane opens whether or not the shell knows it is there: a Command Prompt or WSL shell opened from the Start menu is handed to Windows Terminal without `WT_SESSION`, so Daddy looks for a running Windows Terminal and splits its most recently used window. A classic console window cannot be split; `/dashboard split` says so and prints the command for a second window, in both PowerShell and Command Prompt form on Windows.

Use `/grants` to inspect access. To explicitly save a different project ceiling and enable the project governance
ledger, use `/grants init`. It also creates the review copy at `.pi/pi-daddy/settings.json` and stores the enforced
choice outside the workspace. Headless runs and children keep their existing setup. `PI_DADDY_GOVERNANCE=off`
still disables governance. The standalone `pi-daddy init` command prepares review files.

## Optional local public evidence capture

Set `PI_DADDY_PUBLIC_EVIDENCE_DIR` before starting the coordinating Pi process to retain exact public
`delegate_describe`, `delegate` and `delegate_all` return content. It is off by default,
including source-byte retention. Create a private directory owned by your user first, then use its canonical
absolute Linux path (no symlink components):

```bash
mkdir -m 700 "$HOME/pi-public-evidence"
PI_DADDY_PUBLIC_EVIDENCE_DIR="$(realpath "$HOME/pi-public-evidence")" pi
```

Each returned result keeps its authored text, runtime evidence, error state and structured details. An added
`Public evidence capture:` text block gives `status: "captured"` and a reusable `{path, sha256}` reference to a
versioned `pi-daddy-public-evidence-v1` manifest. Read and hash-check that manifest and its referenced files;
the manifest's `response` copies the exact public `{isError, content}` before the reference block is appended.
This is the extension-return boundary, not a claim about downstream Pi hooks or provider wire serialization.

Selected definition sources are copied from the bytes admitted during discovery, including the inline skill,
Principal binding manifest, package identity and delegated agent where applicable. The exact dispatched body
is a separate file. Raw source-copy SHA-256 preserves every byte, including a BOM; `sourceHash` retains the
runtime's existing decoded-text hash semantics. Changing a source path later does not rewrite the snapshot.
Manifest `requestedDefinitionId` records the ID the caller supplied. It is null when Daddy pins the current
selection or uses a remembered ID. Manifest `definitionId` records the planner's observed selection.
Requested execution IDs are allocated occurrences, not proof that those children started. Runtime outcomes
contain only the existing allowlisted final and process-receipt projection, in original child/step order;
skipped steps have no invented outcome. The captured `response` holds the version 2 summary the model received,
computed from that complete version 1 projection alone. `finals` also copies each complete attributed public
final separately, with its ordinal, execution ID and native session/message/leaf identity. Its byte hash must
match the native final hash; unavailable finals remain null. Consumers never need to reconstruct a final from
report delimiters. Process settlement remains separate from workspace cleanup.

The configured root must already exist with owner-only permissions. Captures use exclusive ordinary files,
held directory descriptors and fsync before publishing a reference; each capture is limited to 64 MiB and
64 files. Files are mode 0600 and capture directories mode 0700. The operator owns total retention and disposal;
there is no automatic deletion or lifetime disk quota. Partial files can remain after a failure.
An unavailable source snapshot, bad path, permission error or capture limit produces a loud `failed` status
without a success reference. It does not rewrite work results, respawn children or turn a failed execution into
success. Typed exceptions before a result is returned preserve their original behavior and have no returned
capture. The directory setting is stripped from captured-child environments. The same Pi owner restores its own setting
on extension reload; unrelated owners do not inherit it. Set the value to literal `off` to explicitly disable
capture on reload; future calls use the replacement setting while in-flight calls retain their original root.

No request task text, tool arguments, credentials, private session/reasoning, raw `details` or hidden diagnostics
are collected by this feature. Public authored output can itself contain sensitive information, so choose the
local root deliberately. Hashes identify retained bytes; they do not authenticate against hostile processes
running as the same user. Capture integrity establishes neither reviewer approval nor task completion and
adds no grants, ledger events or automatic resumption. Future JEV/LoRA experiments may explicitly consume
reviewed public evidence offline; this feature sends nothing to an external evaluator.

## What a definition is

An [Agent Skills](https://agentskills.io/specification) `SKILL.md`. Its `allowed-tools` is the ceiling; its body is
the child's system prompt. The standard specifies `allowed-tools` as "pre-approved" and marks it experimental: it
declares intent and blocks nothing. Passed through `--tools` it becomes structural. That is the contribution.

```yaml
---
name: review-security
description: Reviews a diff for authn/authz, injection and secrets handling.
allowed-tools: Read, Grep
---
Review ONLY the diff you are given, for security. Report findings; never edit.
```

## The two tools

```
delegate({ agent: "review-security", task: "Review the diff." })
delegate_all({ children: [ { agent: "review-security", task: "…" }, { agent: "review-perf", task: "…" } ] })
```

Each child is a separate OS process with its own tool allowlist, its own instructions and no knowledge of its
siblings. `delegate_all` runs children concurrently under the active descendant capacity limit. Within a batch,
children that require a writer reservation on the same working copy take turns. Read-only children and writers in
separate worktrees can run concurrently. For work in sequence, delegate one step, read its result, then delegate the
next. `delegate_chain` was removed in 2.0.0: in 282 benchmark sessions it was never called. An orchestrator
definition that still names it (principal-pi-skills before 7.4.0) spawns without it. A child may itself hold
`delegate` and spawn further, with the same tools, one level deeper, under the same rules.

A child names either `agent` or `tools`, never both. The definition's `allowed-tools` is the whole grant, so a
`tools` list beside `agent` is refused before launch (`NARROWING_VIOLATED`) and the refusal names what the ceiling
lacks; it is not ignored and not read as a narrowing.

## What a child receives

By default a child gets its definition body, trusted locations for that selected definition, and the task. Parent conversation context is a
capability. `context:<mode>` names how much of the parent's own session crosses, and it attenuates like every other
id, so a child can never receive a richer handoff than the definition's ceiling and the parent's grant allow.

```
delegate({ agent: "review", task: "Independently inspect and review the current checkout diff." })

delegate({ agent: "build", task: "Implement it.",
           context: { mode: "files", files: ["src/kernel/resolve.ts"] } })
```

| Mode | What crosses |
| :--- | :--- |
| `none` | nothing beyond the definition and the task; the default |
| `files` | the contents of paths the parent names, confined to the working directory |
| `pruned` | the last few turns of the parent's session, plus older turns naming those files |
| `summary` | what the parent writes in its own words |
| `fork` | the parent's whole session, as a fork; **gated**, so a human answers first |

The modes are ordered, and each subsumes the weaker ones: a parent holding `context:fork` may hand a child
`context:files`. What crosses arrives inside a labelled, nonce-delimited fence marked as data rather than
instructions, capped at 400 KiB. The turns a rule picks, when the parent names no number, share 32 KiB of it. What did
not fit is said inside the fence, and a file that is not whole is named with how much of it is there. The capability
decision record names the mode the child actually received and how much crossed.

The task, the role and the context may be longer than a command line. What does not fit goes to the child through
files that only the owner can open ([What stays on disk](packages/pi-daddy/README.md#what-stays-on-disk)).

`delegate_describe` also returns `contextContract`: the selected definition's permitted modes, the explicit
`none` default and bounds for file inputs. This describes a ceiling, not a grant. For an independent reviewer
with read access to the same checkout, omit `context`; use `files` only when it is permitted and actual file
contents need handing over. A `summary` is not valid for a definition capped at `files`, and must not be
disguised as task or file content. Nothing automatically rewrites or drops a requested handoff.

A refused context request names the correction. If a new operation was recorded `not-started`, the error also
explains recovery: a bound workflow recovers its original operation; a standalone caller can make one corrected
attempt with a new operation ID. Existing operation IDs stay terminal and changed arguments never bypass their
identity check. If the original record cannot be written or already belongs to another attempt, inspect that
operation first; the current request's refusal is not proof that earlier work never ran.

`pruned` keeps recent turns plus turns naming the given files. The deterministic selector keeps those candidates
against the task, keeping a subset. A probe over the operator's sessions measured 0.737 delivered term recall at the
20-turn default; that is not task-success evidence and is not enough to make `pruned` the default.

## The guarantee, and its limit

```
effective = ( requested ∩ parentGrant ∩ ceiling ) \ (gated \ approved)
```

Escalation is impossible by construction on the tool surface: no policy engine, no model on the security path. Depth,
active descendant capacity, approvals and workspace routing attenuate the same way. When a governance ledger is configured, each
decision is recorded and the `denied` set is the signal: an agent repeatedly asking for what it does not hold is the
escalation tell.

What it does not do: contain an agent holding an execution primitive. A child granted `bash` can start a wholly
ungoverned descendant. Containing that is the operating system's job, so `bash` and `powershell` are **gated by default** in a
governed session and gating is closed under subsumption (gating `write` also gates both shells). The escape is not made
impossible; it is made loud, which is what matters when the realistic threat is a confused or prompt-injected agent.

**`write`, `edit` and `edit-diff` are gated too, since 0.40.0, and the reason is the same one.** A review used
pi's own `write` from a governed child to rewrite the operator's stored grant — widening it from `tool:read` to
`tool:bash` — and to write the record that says which workspaces are routable. `write` takes an absolute path and
performs no confinement, so it reaches every operator-state file on the same account. It is therefore much closer
to `bash` than a tool allowlist suggests, and it is now loud for the same reason `bash` is. The cost is real:
most useful delegations write something, so they ask once until an approval is banked. `PI_DADDY_GATED` is the
escape hatch for an operator who wants the old behaviour, and an explicitly empty value gates nothing.

## Approvals

With Auto OFF, a gated capability needs a valid approval or the UI of the session executing the delegation. Captured children use Pi's JSON mode and cannot answer local permission dialogs; a gate with neither a valid approval nor an available UI is denied. The answer is **once**, **for this session**, or **always** (persisted for a bounded period, offered only for a
named definition, keyed `capability@subject`). Approvals inherit down the subtree intersected with each child's grant;
a `once` never crosses a spawn. The approval store and governance ledger never store raw task text. `/grants
approvals` lists what is persisted; `/grants revoke <capability>@<definition>` or `--all` removes it. The store lives
in pi's agent directory, not in the workspace.

**Auto mode** lets the operator approve every Daddy permission request for the current session and its descendants.
`/grants` marks an approval-only gate as `AUTO` when Auto is on. This is a preview of the permission step; actual delegation still rechecks Auto and all other execution conditions. Genuine refusals remain `BLOCK`.
For an explicit launch override, set `PI_DADDY_AUTO_MODE=1` or `PI_DADDY_AUTO_MODE=0`. Headless sessions default to Auto off. Descendants consult their owning session.
In the connected dashboard, press **a** to switch it on or off. `/grants auto on` and `/grants auto off` control the
same session setting; `/grants` shows the current state and source. Reload preserves the session choice, and
Auto that you switched off stays off in the chat you get with `/resume`, `/fork` or `/clone`. Apart from that, a new
chat, also one from `/new`, starts from the launch default.

Auto is checked again before each delegation. Turning it OFF stops future automatic admissions;
already admitted work continues and independently granted manual approvals remain valid. Turning it ON can release
an outstanding Daddy approval prompt. An unavailable owning session never grants automatic permission. Automatic
decisions are recorded as `source: auto`, once for that admission, rather than banked as human or persistent approvals.
Capability grants, definition identity, workspace routing and execution settlement checks still apply. JEV calls and
LoRA storage retain their separate consent controls.

Monetary usage is observational. It never pauses, stops or authorizes a child. Available usage remains in
lifecycle records and episode reports; missing or partial coverage is not a zero-cost claim. Permission approvals,
depth, fan-out limits and execution timeouts are separate controls.

Child usage reaches the Pi session that delegated it. `delegate` and `delegate_all` report their
children's observed model usage in Pi's tool-result usage field, which Pi adds to that session's usage totals,
footer and cost (Pi 1.0.4 and 1.5.2 record it). Each call is counted once, also when a child delegates further: a
child's lifecycle record and `pi-daddy report` keep its own calls, and its report to its parent adds what its own
delegations reported. `details.childUsage` gives measured and unmeasured children and the cost of the usage
reported; unmeasured usage is never estimated. A failed or timed-out child reports what it used, and so does a delegation that stops with an error after
its children ran, such as a critical-assurance veto: Daddy adds their usage to Pi's error result, whose text stays
unchanged. A reused operation reports nothing again. A child stopped while its own delegation was still waiting counts
that delegation as unmeasured, and a figure no delegation could plausibly reach (over 1e13 tokens, $1e8 or 1e7
executions in one value) is counted as unmeasured rather than added. The dashboard's ledger frame, with the owning Pi
session connected, and `pi-daddy report` say this usage is already in the delegating session's totals: compare, do
not add. The dashboard line counts the session's own delegation results only; a `delegate` run from a Codemode
script is in the session's totals through the `codemode` result, but not in that line. A `scout_research` call the
session ran for a child is in its totals on the same delegation result, as the session's own usage, not in that line.

## The ledger

When configured, `.pi/pi-daddy/grants.jsonl` holds capability decisions, child lifecycles, workspace leases, cost
and session configuration, and episode outcomes. Each line is a **record envelope**
`{v, seq, prev, at, kind, id, body, digest}`: `prev` is the hash of the previous line, `digest` the hash of the record.
A damaged file is read up to the damage; the writer then refuses with `LEDGER_DAMAGED` until `pi-daddy ledger repair
<path> --yes` drops the damaged tail. `/grants ledger` reports records,
escalation attempts, integrity, executors and which definition bodies ran, by digest.

The activity timeline (`activity.jsonl`, parent turns, child lifecycles, runtime-skill reads) uses the same envelope
and distinguishes extension-triggered custom runs from user turns. Extension turns retain their custom type
and refer to the starting message, not to unrelated queued messages; details and image payloads are excluded. This
is observation, not evidence of human authorization.
The timeline is enabled by default. It holds times, names, states, and the size and digest of a text, not the text.
`PI_DADDY_ACTIVITY_CONTENT=on` keeps the texts as well. `PI_DADDY_ACTIVITY_TIMELINE=off` disables observation.

Pi saves your conversation; Daddy keeps no second copy of it. What it does write, for how long, what a private window
(`pi --no-session`) leaves, and how to delete the copies of older versions (`/daddy-delete-old-copies`) is in
[What stays on disk](packages/pi-daddy/README.md#what-stays-on-disk).

`pi-daddy outcomes` reads Git history, optional GitHub Actions results from `gh`, and narrowly recognized corrections
in the next recorded operator turn, then appends only changed `episode_outcome` signals. Only commits carrying a
`Pi-Episode: <episode-id>` trailer is considered; `pi-daddy report` can display attribution only when matching episode
data exists in the local ledgers and shows the latest label beside each such episode. These labels are delayed for 48 hours and are operational heuristics, not quality acceptance. The contract
is `packages/pi-daddy/contracts/ledger-record/v1`.
A correction is recognized from the text of your next message, so it takes `PI_DADDY_ACTIVITY_CONTENT=on`. Where that
text was not kept and Git or CI gave no answer, the label is `unknown`, and the command says how many there are.

## Workspaces and leases

A registered worktree is named `workspace:<id>` and routing a child there is a capability that attenuates like any
other. Acceptance is trust on first use: the first session accepts and announces every id already in the registry.
Later additions are refused until `/grants workspaces` accepts the current id set, effective next session. Each session
pins accepted ids to their resolved destinations, so a destination changed during that session is refused; the next
session repins an already accepted id without another acceptance step. A writer routed to a workspace holds an
exclusive lease. A kernel `flock` serializes live writers; execution-bound helper receipts separately prove that
the previous captured subtree settled. Unknown cleanup quarantines the workspace even after the lock disappears,
refusing a successor until the original ownership evidence proves settlement. It coordinates governed children only; it is not a sandbox, path confinement, or proof of
anything a child did.

## Executors and the dashboard

Captured subprocess execution owns and reaps cooperating child subtrees on Linux x64 via the packaged native worker, and uses the portable Node process-group child runner on macOS and Windows.
A packaged native helper owns and reaps the cooperating child subtree. The final is accepted only when Pi's native lifecycle
protocol settles and matches the exact persisted current turn and active branch. Complete final text is preserved;
work, final availability, subtree cleanup and optional observation completeness are separate result fields. A failed
execution returns `isError` with its available evidence. Display, diagnostics and optional recording cannot replace
the primary final. Unknown cleanup retains capacity and workspace exclusion. The coordinating model receives a
version 2 runtime evidence summary per child: those states, any timeout, cancellation, spawn-failure or truncation
flag, a bounded reason, the operation ID (or execution ID), and for a worker that did not exit normally the
receipt's cause and signal. Complete final identities and process receipts stay in the result details, which Pi
persists but does not send to the provider, and in opt-in public capture.

A child whose tools only read (`read`, `grep`, `find`, `ls`, plus context handoff) is replay-safe, and
`delegate_describe` (`replaySafe`), the `/grants` allow lines and the full startup report say so. When such a child
fails without answering (it exited without a final, timed out, could not launch for want of system resources, or its
model request failed), Daddy runs the same request once more in the same tool call: a new execution and process with
the same task, definition, model and context, planned with nobody asked and bounded by the first attempt's
wall-clock deadline. A child killed from outside the tool call (a person's `kill`, the OOM killer) exits like a
crash and is retried once. Daddy never retries a child its parent's tool call cancelled, one whose cleanup is not
settled, one that spent an approval (on a gated tool, or a gated context handoff such as the default-gated
`context:fork`) or one carrying an `operation_id`, and it never retries twice. The summary
then carries `"retry":{"attempts":2,"firstFailure":"…"}`, the details keep the first attempt complete, the
result details link the two executions, and the usage reported to the Pi session covers both attempts. A failure carrying an `operation_id` that would otherwise have been retried is
returned with `"replayable":true` instead, so its coordinator can retry it once as a new operation (Principal does).
A complete answer is never retried, including after a later idle timeout. Bound operation failures retain optional
owner-verified retry eligibility; a coordinator without that evidence keeps its manual retry path. `PI_DADDY_REPLAY_RETRY=0` turns off the retry and the
`replayable` mark; the replay-safe mark stays.

Pi and TypeBox are wildcard host-provided peers so Pi's extension loader supplies one shared runtime copy. Development dependencies pin Pi **1.0.4**; the additional **1.1.0** and **1.4.0** checks have the execution scopes described above. Prefer a Pi-managed install under a measured host and executor combination. An ordinary standalone npm install may resolve untested peer versions. In a Pi-managed no-peer install, standalone help, version and reporting remain available; use `/grants init` inside Pi for an explicit persistent project ceiling. Delegate to a selected Principal phase by its exact name, such as `build` or `review`. Submit independent work in one `delegate_all` batch.

Final capture preserves whitespace and concatenates text blocks without inserting separators. Tool-call terminals, empty visible finals and non-`stop` reasons are unavailable. Persisted message comparisons ignore object key order while preserving array order and every field value. The shared `final-conformance.json` table checks these semantics in both runtime and harness. Capture remains bounded: 4 MiB visible final, 256 MiB for one protocol line and for the persisted session, and a 3-second bounded session read. Exceeding a limit reports an unavailable final with the sizes and blocks dependent handoffs; it does not imply the worker failed to settle.

Retained capacity is rechecked against the original bound ownership and settlement receipt before a new single or parallel dispatch. Exact later proof refunds the reservation once; missing, malformed or mismatched proof and unbound ownership remain retained. Recovery does not rewrite the original failed/unknown outcome or mint new capacity on reload. A single delegation reserves its available subtree; use `delegate_all` to allocate independent parallel children.

Captured subprocess execution is the sole executor across Linux, macOS, and Windows (native subreaper worker on Linux x64; portable child runner on macOS and Windows). Native receipts prove subtree cleanup.

The trusted extension event `pi-daddy:runtime-snapshot:v1` supports Principal's explicitly armed resume checks.
It reports the actual Pi session/canonical working directory, a stable owner scope, current backend qualification,
outstanding execution identities and an exact settlement digest. A private runtime journal under the operator's
Pi agent directory records pending launches before execution and native ownership before the gate opens. An OS
lock excludes concurrent owners; clean same-session restart rechecks original receipts and preserves the digest.
Missing or changed receipts, interrupted unbound launches, live owners and failed control finalization refuse
resume. The journal contains process identities and receipts, never task text or an approval. A model-authored
list of children, successful prose or a progress flag cannot supply these facts. Principal separately verifies
operator authorization, candidate and artifacts before consuming its checkpoint and queueing a fixed continuation.
This bridge never grants capabilities, approves work or calls external models. The ledger schema is unchanged.
Same-user hostile filesystem or co-loaded-extension authenticity is outside this cooperative ownership boundary.

`pi-daddy-dashboard` and `/dashboard` show current work, live usage, and actual pending approvals first; completed history is collapsed by default.
Use **a** to switch Auto, arrow keys to select a row, **Enter** for details, **m** for session models, **h** for history,
and **?** for help. The view fits the terminal and follows resize events. A disconnected control displays its state
as unavailable until the owning session acknowledges a fresh snapshot.

The **Overview** view keeps the current next action visible while you scroll. When a selected project reports
an output ready for review, press **3** for **Reviews** and **Enter** on the output to see the reported
review instructions and evidence reference. Open the owning project to record a decision.

On Pi versions that emit native prompt events, selections, confirmations and
text-entry dialogs appear under **Needs your input** while they are open. The row shows the question and directs you to answer or cancel in the main Pi chat; it clears when
the dialog closes or the session changes. A pending Daddy permission takes priority over a duplicate native
dialog row. Generic custom panels are not inferred to be questions:
informational views and loading screens stay out, while existing producer-owned approvals keep their own status.
The dashboard never grants authority or changes Auto without explicit operator action.

A connected dashboard sends explicit Auto choices and model edits over a private session-local socket. Model edits
use the same in-memory overrides and `session_config` audit path as `/grants models`; `m <definition>
<provider:model> <thinking>` and `m all ...` remain available in command mode. A standalone dashboard is read-only.
Execution history and cost remain observations, and incomplete usage is shown as unavailable rather than zero.

Press **s** for Settings. Select a setting with the arrows;
**Enter** opens or changes it. For child wall and idle times, **0** restores the startup default.
Settings belong to this owner session and survive reload; a different native session starts fresh.
Wall/idle edits affect future child launches from this parent, never a running child's captured deadline.
They are process safety controls, not model time/token budgets. `/grants` reports the effective overrides.

JEV controls require skill-harness in the owning Pi session. Enabling opens its existing paid-call and
LoRA-storage consent prompts in that parent; the dashboard shows waiting-for-consent, key readiness,
remaining calls, storage status and the selected provider/model, transport and shared local data root when reported by Harness. Auto cannot answer either consent prompt. Turning JEV off revokes
its activation, including an outstanding enable request; the switch itself makes no provider call.
No API keys, consent flags or training permissions can be set from this screen.

When Harness offers session controls, the **Call limit** row shows the session total, calls already used,
and how many remain available. Select it to enter a nonnegative whole number in the main Pi session.
The initial limit is **300**; **0** stops new JEV calls. Raising the limit does not reset spending.
**Choose JEV model and storage** opens the provider/model and consent choices. **Tool hints** lets
you opt in separately: a hint names an available tool only when JEV rates its fit above 90%.
Hints share the same call allowance. They do not execute the tool or grant permission.
Older Harness versions keep their existing JEV switch.

Settings shows governed descendant capacity and maximum depth. An explicit startup override takes effect in a new session. With no fanout override, Daddy applies the selected mode’s capacity to each request. The per-call bound and live reservations also apply. Models and package versions keep their existing
**m** and **v** views, keeping the main task view focused on work.

Press **v** for ecosystem versions. Pi, Daddy, Principal and Harness each show the loaded package generation,
version currently installed on disk, source and path. A mismatch calls for a reload (restart for Pi itself).
Older extensions without the reporter show their installed version with the loaded version explicitly unknown.
Multiple sources are flagged for inspection rather than choosing one arbitrarily. Package versions describe
what is present; they do not establish compatibility qualification or that npm has no newer release.
Version details provide native Pi commands for changing an explicit npm pin and rechecking Principal's installed
agent definitions. `pi update --extensions` retains pinned versions; use `pi install npm:<package>@<version>` to
replace a pin, then deliberately reload. There are no background registry checks or silent installations.

**:** opens command mode, **Tab** changes the task filter, **p/f** shows a whole message or answer where Daddy kept it,
**Esc** returns to the previous view and **q** closes the dashboard.


## Bounds and configuration

Every variable is `PI_DADDY_*`. Operator-facing controls are grouped below; the environment overrides stored
configuration where both exist.

| Area | Variables |
| :--- | :--- |
| Governance | `PI_DADDY_GOVERNANCE`, `PI_DADDY_GRANT`, `PI_DADDY_GATED`, `PI_DADDY_MAX_DEPTH`, `PI_DADDY_FANOUT`, `PI_DADDY_LEDGER`, `PI_DADDY_APPROVAL_TIMEOUT`, `PI_DADDY_AUTO_MODE` |
| Child execution | `PI_DADDY_CHILD_IDLE_TIMEOUT`, `PI_DADDY_CHILD_TIMEOUT`, `PI_DADDY_ALLOW_UNRESOLVED_MODELS`, `PI_DADDY_PARENT_TOOLS`, `PI_DADDY_CHILD_MCP`, `PI_DADDY_REPLAY_RETRY` |
| Workspaces and retention | `PI_DADDY_WORKSPACE_REGISTRY`, `PI_DADDY_WORKSPACE_LEASE_DIR`, `PI_DADDY_EXECUTION_ARCHIVE`, `PI_DADDY_RETAIN_NATIVE_SESSIONS`, `PI_DADDY_NATIVE_SESSION_ROOT` |
| Activity | `PI_DADDY_ACTIVITY_TIMELINE`, `PI_DADDY_ACTIVITY_CONTENT` |

`PI_DADDY_FANOUT` limits concurrently active governed delegates. The default is 8 in both modes. An explicit value pins the budget. Zero exhausts it, and malformed values refuse delegation. A reservation covers the child and its descendant allowance, so a subtree may hold slots it is not currently using. A sub-agent that cannot start others takes one slot, so several of them run side by side, also from separate `delegate` calls. Settled work returns capacity. Unconfirmed cleanup retains the reservation. Depth and per-call limits apply independently.

`delegate_tournament` uses a separate runner. Each tournament launches one candidate process per approach, two or three, in isolated Git worktrees. The caller must give `approaches`: a different method for this task each, not a code style. There are no built-in approaches, and a call without them is refused before any worktree is created. An explore run may be given up to six candidates and still runs at most three at once. Those candidates run outside the governed-delegate budget, but a task whose attempts are used up starts no tournament. They, `verifyCommand` and `score` work from the top of the repository, also when Pi runs in a folder below it. Each starts with a copy of the checkout's uncommitted files, up to 256 MiB together. A changed file beyond that refuses the tournament before it starts; an untracked one is left out and named in the result (`tooLargeToCopy`), and a candidate's file of the same name never replaces it. A winner that cannot be written, for example because the disk is full, leaves your files as they are. The result then says `applied: false` and why, names any file that was changed all the same, and keeps the patch. A test or score command may have 8,000 characters on Windows and 100,000 elsewhere, which is what a shell takes; a longer one belongs in a script.

With `score`, a tournament picks its winner by measurement. `score.command` runs in a worktree and its last non-empty stdout line must be one finite decimal number. `score.better` is `higher` or `lower`. `score.protect` lists the files or directories that make up the measurement itself, such as a benchmark script and its data, and is empty only when no file in the repository is part of it. All three are required together, and a malformed request is refused before any candidate starts. After every candidate has finished, Daddy measures the starting state once in a fresh worktree, then each candidate that passed `verifyCommand` (or, when none is given, finished with changes), one at a time, under the verifier's time and output limits and platform rules. Only a score strictly better than that baseline is eligible. The best eligible score wins, an exact tie goes to the cold judge among the tied candidates, and nothing is applied when no candidate is eligible. A failing exit, a last line that is not one number, too much output or an expired limit makes that candidate ineligible, and the result says why. When the starting state cannot be measured, the result says so and candidates are ranked without the baseline check. An optional `score.target` is reported as met or not met. A winner that improves on the baseline is applied under the usual Auto rule even when it misses the target, so repeated calls can climb towards it.

Protected paths are returned to their starting contents after each candidate finishes, before verification, and again before scoring. Edits and deletions are undone and files added under a protected directory are removed. The result names the protected paths each candidate changed. A score is only as trustworthy as its command: a file the measurement reads that is not listed can be changed by a candidate, one measurement per state does not average out a noisy benchmark, and candidates hold a shell, so this is not containment. Without `score`, a tournament restores only test and verifier files that are uncommitted in the checkout, so list committed tests under `score.protect` when they must not change.

With `explore: true`, a tournament builds several different directions for the same request and applies none of them. A person chooses. The caller must give `approaches`: two to six directions, each a different way of meeting the request and not a code style. A missing, blank or repeated approach is refused before any candidate starts, and so is `applyWinner: true`. At most three candidates run at once, the same as a normal tournament, so six run in two rounds. No judge is consulted, no winner is named and nothing is written to the checkout, whatever Auto says. `verifyCommand` and `score` work as in a normal tournament, including the baseline check and the protected paths, and are reported for each candidate. Cross-candidate test runs are skipped, because they only inform the choice of a winner.

Every explore candidate with changes is preserved. The result lists each candidate's approach, summary, changed files, verification result, score when `score` was given, and `patch`: the path of a complete patch against the checkout the run started from. To take a candidate, run `git apply <patch>` from the repository root. Daddy has no command that applies a preserved patch, so the person does this, or the coordinating model does it with its own shell once the person has chosen. A patch holds the files the tournament reports as changed. As in any tournament, that leaves out new untracked files whose path begins with a dot or ends in `.log`, or that have the name of a file of yours that was too large to copy; the result names them (`notTaken`). A candidate whose patch cannot be built, or is larger than 64 MiB, has a `patchProblem` in place of a `patch`. Preserved files stay in the system temporary directory until it is cleaned. In a private window they are deleted when it closes, and the result says so.

For more variations of one candidate, call again with `explore: true` and `moreLike` set to that candidate's `patch`. The new candidates start from the checkout plus that patch. Their own patches are stated against the checkout, so each one applies on its own, and the baseline score and the protected paths stay those of the checkout. A `moreLike` value that is not a complete patch from an explore run, or whose patch no longer applies to the checkout, is refused before any candidate starts.

The retired `PI_DADDY_EPISODE_COST_CEILING`, `PI_DADDY_ADVISOR`, `PI_DADDY_ADVISOR_KEY`,
`PI_DADDY_ADVISOR_MODEL` and `PI_DADDY_ADVISOR_TASK_EGRESS` inputs are inert compatibility inputs.

Interactive approval prompts wait for the human by default. Set `PI_DADDY_APPROVAL_TIMEOUT` to canonical
whole seconds (1 through 2,147,483) for an explicit deadline; unset it or use literal `0` to wait indefinitely.
Expiry, user dismissal and caller cancellation have distinct `expired`, `dismissed` and `aborted` outcomes.
Each grants no permission and explains how to retry the delegation for a new prompt. Existing approvals
remain usable without consulting an unused timeout setting. Malformed values refuse a needed new prompt.

`/grants` shows effective child deadlines, approval waiting policy, and diagnostic retention settings.
Child wall/idle controls remain runtime safety bounds; zero or malformed child settings select their defaults.
They do not add time or token instructions to model prompts.

`PI_DADDY_CHILD_IDLE_TIMEOUT` is seconds without activity before a child is stopped (default fifteen minutes);
activity is output, a child-session-file change, or Linux process-tree CPU/descendant activity.
`PI_DADDY_CHILD_TIMEOUT` is the runaway ceiling for a child that never goes quiet (default six hours). The remaining
names in the source inventory are internal propagation, attribution, workspace-pin, or dashboard-transport fields;
do not set them manually. Prelaunch refusals use stable codes (`CAPABILITY_ESCALATION`, `GATED_UNAPPROVED`,
`DEPTH_EXCEEDED`, `FANOUT_EXCEEDED`, `WORKSPACE_NOT_AUTHORIZED`, `CHILD_TIMED_OUT`, `LEDGER_DAMAGED`, …); the full
enumeration is `REFUSAL_CODES` and is pinned by the contract.

### Child work attribution

Every governed child receives `PI_DADDY_EPISODE` (the ledger episode), `PI_DADDY_DEFINITION` (the definition name),
and `PI_DADDY_EXECUTION` (the lifecycle execution id). These are attribution metadata, not authority.

### Per-definition model and thinking

Child runtime defaults are reviewable beside each definition in `.pi/pi-daddy/settings.json`. Selection applies
explicit argument → session override → project definition settings → an intact authored model/thinking preference
row → normal defaults/current Pi. Authored rows are never combined into a new model/thinking pair. Unsupported
explicit pairs refuse; the runtime does not clamp effort or select a substitute model. Use `/grants models`
or a connected dashboard to edit session overrides. Delegation never opens an automatic model chooser.

```json
{
  "defaults": { "model": "openai-codex:gpt-5.6-sol", "thinking": "medium" },
  "definitions": [
    {
      "name": "review",
      "declares": ["tool:read"],
      "spawnable": true,
      "model": "anthropic:claude-opus-4-6",
      "thinking": "high"
    }
  ]
}
```

Valid thinking values are `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`. `/grants` shows the
resolved value and source for every displayed definition.

### Keep evidence for one diagnostic session

Native child transcripts and execution diagnostics are separate opt-ins. A window started with `--no-session` ignores
them. To retain them for one Pi launch, create private local directories outside the repository and scope the settings
to that command:

```bash
diagnostic_root=$(mktemp -d "${TMPDIR:-/tmp}/pi-daddy-diagnostic.XXXXXX")
mkdir -m 700 "$diagnostic_root/native" "$diagnostic_root/archive"
PI_DADDY_RETAIN_NATIVE_SESSIONS=1 \
PI_DADDY_NATIVE_SESSION_ROOT="$diagnostic_root/native" \
PI_DADDY_EXECUTION_ARCHIVE="$diagnostic_root/archive" \
pi
```

Use `/grants` to confirm the session's opt-in and destinations. The native root must be an existing canonical
absolute path owned by your user, mode 0700, without symlink ancestors. Each delegated execution gets a fresh
native JSONL session. The coordinator keeps its normal Pi session. Diagnostic manifests and bounded captured
bytes go under `archive`; inspect each delegation result's retention status and manifest coverage for losses.
An opt-in is not a claim that every observation was retained. Keep the private directory until diagnosis is done;
the operator controls its lifetime and disposal.
Retention manifests now emit schema **2.1**. The reader still accepts historical 2.0 records; consumers
with a strict 2.0 schema must update before reading new manifests. A `pi-captured-final` branch observation
uses the executor's verified native final and an exact full-session byte hash. An ordinary JSONL file alone
does not establish its active branch. Changed, unavailable or truncated bytes keep that gap explicit.
The 64 MiB diagnostic session-copy bound is a byte-storage limit, not a model token budget or work deadline;
a complete native source may exist even when its archived copy is truncated. Coverage remains incomplete and
retention never supplies task acceptance.

These files may contain task text, tool output and private model reasoning. Local diagnostic retention does not
enable JEV, provider egress, LoRA collection or training. Existing `/skill-harness` consent remains separate.
Without native-session opt-in, temporary child transcripts are removed after settlement and cannot be recovered
later from the activity timeline.

### Export a private diagnostic bundle

Use the offline exporter instead of asking a model to rewrite session records. Create a JSON selection
with only the files and retention roots you intend to inspect; relative paths resolve beside that selection:

```json
{
  "version": 1,
  "sources": [
    { "path": "/absolute/path/coordinator.jsonl", "format": "session" },
    { "path": "/absolute/path/review.md", "format": "text" },
    { "path": "/absolute/path/jev/selection.json", "format": "json" }
  ],
  "retentionRoots": ["/absolute/path/diagnostic/archive"]
}
```

```bash
pi-daddy diagnostics export selection.json /absolute/path/new-private-bundle
```

This offline command runs directly from the installed package without a Pi process or host-provided TypeBox.

The destination must be new with an existing canonical parent. It contains `inventory.json` and deduplicated
`objects/` files, with directories mode 0700 and files mode 0600. Originals remain untouched. Each entry records
its source digest and filtered-object digest separately; unchanged JSON strings inside packets retain their exact
spacing. Optional source `sha256` requires a matching input. Formats are `session` (native Pi v3 visible messages),
`json`, `jsonl`, and `text`. Native exports omit reasoning, images and unsupported entries; structured environment
and credential fields are removed, with omissions recorded. Text files receive heuristic credential filtering.

Retention roots are scanned one directory level for manifests. Referenced session, result and check-receipt
bytes must match their digest and size; raw streams and pane snapshots are excluded. Current losses and recovered
read observations are shown separately. Missing or invalid sources produce explicit inventory gaps and exit 1;
a fully collected selection exits 0. Neither exit code establishes task acceptance. File/count/storage bounds are
reported as gaps or refusals, never model time/token budgets. This is an individually checked collection, not an
atomic snapshot, and free-text secret detection is not exhaustive. Review the private bundle before sharing.
The command never uploads, calls a model, grants training rights, or changes LoRA eligibility.

## Retired intervention inputs

External advisors, monetary cost gates and the first-delegation model chooser were removed. These recognized old
inputs are inert, including malformed values; the package does not rewrite existing configuration or history:

| Input | Compatibility behavior |
|---|---|
| Tool argument `episodeCostCeiling` on single/all | Removed before Pi validates the remaining arguments |
| Settings `episodeCostCeiling`, `advisor`, `sessionModelPrompt` | Ignored; active model and authority fields still validate |
| `PI_DADDY_EPISODE_COST_CEILING`, `PI_DADDY_ADVISOR`, `PI_DADDY_ADVISOR_KEY`, `PI_DADDY_ADVISOR_MODEL`, `PI_DADDY_ADVISOR_TASK_EGRESS` | Never select or execute an intervention; reserved environment stripping remains |

Historical advice/cost-gate records remain readable. Manual model choices and permission approvals remain active.
For future JEV or learned-policy experiments, existing versioned decision/lifecycle records and harness result exports
remain the observation boundary. A separately selected experimental adviser may propose a choice for evaluation; it
must never grant capabilities, approve work, start retries or silently change the selected model. No automatic remote
advisor call or training pipeline is installed. Dataset consent, supported training method and comparative value need
separate qualification.

## Command-line reference

Use `npx --yes pi-daddy@latest <command>` for standalone commands. For the ledger viewer,
use `npx --yes --package pi-daddy@latest -- pi-daddy-dashboard`.

```text
pi-daddy init [--force] [--dir <path>]
pi-daddy ledger repair <path> [--yes]
pi-daddy report [--since <date>] [--definition <name>] [--model <id>]
                [--group-by definition|model|thinking] [--json]
pi-daddy outcomes

pi-daddy-dashboard [--ledger <path>] [--once] [--details] [--no-color]
```

`pi-daddy init` prepares the review files but cannot apply a grant to an already-running session; use `/grants init`
for that. `--force` rewrites copied legacy runtime-skill definitions, never `settings.json`.

## Programmatic API

The package requires Node.js 22.19.0 or newer. Code is exported only from `pi-daddy`; schemas and fixtures are exported
from `pi-daddy/contracts/*`. Layer subpaths are private. The root exports kernel, governance, executor, and product
primitives, including `resolve`, `planSpawn`, `appendLedgerEvent`, `readRecords`, `runChild`, and `buildCatalog`.

## The layers

The Files column names the main modules of each layer, not all of them; the module docstrings are the
specification of who owns what.


| Layer | Answers | Files |
| :--- | :--- | :--- |
| `src/kernel` | What may a child hold, and how is that carried? Mostly pure; the readers that discover what exists are the exception, and they are bounded. | `resolve`, `spawn`, `propagation`, `catalog`, `definitions`, `capabilities`, `approval`, `context-handoff`, `fanout`, `correlation`, `refusals`, `env-names`, `project-paths`, `workspace`, `bounded-read` |
| `src/governance` | What was decided, and where is it written? | `record`, `ledger`, `ledger-events`, `ledger-report`, `approval-store`, `approval-prompt`, `grant-store`, `init`, `workspace-lease`, `execution-retention` |
| `src/executors` | How does a child process start and end? | `executor`, `captured-execution`, `owned-worker`, `portable-child`, `inprocess-readonly`, `worktree-tournament` |
| `src/products` | What does the operator see or report? | `activity-timeline`, `dashboard-*`, `web-dashboard`, `terminal-panel`, `terminal-split`, `setup-doctor`, `provider-detect`, `session-harvest`, `episode-report`, `episode-outcomes` |
| `extensions/` | The pi extension and its wiring: hooks, the three tools, approvals flow, `/grants`. | `grants.ts` is the entry point |

## Tests

```bash
npm run format:check
npm run typecheck
npm test
npm run build --workspace=pi-daddy
npm run test:integration:ci --workspace=pi-daddy # model-free CI subset
npm run test:integration --workspace=pi-daddy    # real Pi integration suite
npm run test:smoke --workspace=pi-daddy          # pack, install into a scratch project, import and use it
PI_DADDY_IT_MODEL=1 npm run test:integration --workspace=pi-daddy # opt-in real-model tier; consumes tokens
```

`pi-daddy` under `packages/pi-daddy` is the only published package; the workspace root is private.


### Exact definition runtime choices (candidate)

A selected definition may author a single-line `runtime-preferences` JSON array:

```yaml
runtime-preferences: '[{"model":"provider/model-id","thinking":"high"},{"model":"provider/other-id","thinking":"medium"}]'
```

Call arguments, per-definition session controls, and per-definition project settings win per field.
The complete needed authored list validates before any candidate is selected. A partial override filters
intact rows; ordinary configured/current defaults may fill missing fields without being labeled an authored
pair. Unsupported explicit effort refuses rather than clamping. Resolution checks only named local models
and passive auth status. Unknown authentication stays unknown; there are no credential commands, remote
health probes, provider-wide searches, or post-launch substitution. With no explicit/current model supplied,
Pi's ordinary configured default remains in effect; this does not attest a resolved pair.

On Pi 1.0.4, the first request or native delegation reads the public selected skill inventory once. To bind
a native Principal phase, Daddy verifies its paths and hashes against the selected package's
`principal-agents.json`. It freezes the generated delegated body and the intersection of inline and delegated
ceilings. An unrelated skill with the same name is never labeled Principal. Failed
binding has no inline fallback. Reload creates a new snapshot; observing provider tools never rereads bodies.

When you name an agent in `delegate` or a `delegate_all` child, you can omit
`definitionId`. By default, Daddy pins the current selected definition for that exact name. To inspect its
identity and context ceiling first, call `delegate_describe({agent:"build"})`. This read-only tool remembers the ID for
`build` in the current session. The owning session is offered `delegate_describe` only when
it is named in `--tools` or `PI_DADDY_OFFER_TOOLS`, or `PI_DADDY_REQUIRE_DESCRIBE=1` (below); child sessions keep it
when their grant includes it. Tool result details record the binding in `definitionBinding.source`.

- `supplied` means the caller passed an explicit ID. It takes precedence for this call.
- `remembered` means Daddy used the last successful describe of this agent in this session.
- `selected` means Daddy pinned the current selection for this call. Only a successful describe updates the remembered ID.

Set `PI_DADDY_REQUIRE_DESCRIBE=1` to disable automatic pinning. In this mode, a bound Principal phase requires
an earlier describe or an explicit ID. Ordinary selected definitions can still run by name alone. `/reload`
retains described IDs. A new session, resume, fork or tree navigation clears them. A stale supplied or remembered
ID refuses before approval or launch. Describe the agent again and omit the stale ID. Every dispatch still checks
the current grant, the definition's capability ceiling and any required approvals.

The description also returns `selectedResources`: version `1`, `selectedSkill` and `definition` objects
containing `path` and `sha256`, and `resourceDirectory` for relative references. A verified Principal binding
adds `package: {name, root, version?}` for that selected package only. The same frozen locations accompany
the unchanged authored body in the child's system prompt and participate in `definitionId`. They do not
load additional runtime skills, grant tools, or attest the contents or availability of referenced helpers.

A tool visible to the parent is not necessarily deliverable to a child. Daddy checks the current public
Pi tool origins before asking for permissions. Native Pi tools and Daddy's explicitly loaded governance
tools are supported; granting a Daddy tool also requires the existing `tool:delegate` capability and its
entrypoint. External extension, MCP and SDK-only tools currently refuse with `child tool unavailable`; for MCP
tools that is the default, and the second exception below is how an operator changes it.
Keep that work in the parent or select a definition using supported child tools; permission alone cannot
install a child provider. Ambient extensions stay disabled and `--tools` remains exact. A refused fan-out
child does not prevent an independent valid sibling from running. The one extension a child gets from its parent
without a setting is `principal-lite`, when the parent loaded it: it refuses commands that leave the machine or
cannot be undone, because nobody can be asked in a child.

One exception, a new path for authority: a tool on Daddy's fixed allowlist, currently only `scout_research`, can
be run **by the root session for its direct child**, through the root's own tool pipeline and permission prompts,
and only when the child uses the root's own provider and model. A child that keeps the root's model qualifies; a
delegation naming another provider or model, or one whose model is not known, is refused before launch with a
sentence saying so. The root checks the model again at launch and at every call, so after `/model` in the root a
running child's next call is refused. Only provider and model id are compared; the child resolves the endpoint
and credentials itself. The tool runs with the root's model, credentials, settings and Docker, and what it saves
is the root's: Scout saves the brief under the root session, where it becomes the root's latest saved research.
Only bounded, fenced text crosses to the child. `PI_DADDY_PARENT_TOOLS=0` restores the refusal. The package
README lists every bound.

A second exception, also a new path for authority, is off unless `PI_DADDY_CHILD_MCP` is exactly `1`: a child can
be given one tool of one MCP server. The capability is `mcp:<server>/<tool>`. It must be named exactly in the
session's grant (`tool:*` does not cover it, and nothing adds it by observation) and in the `allowed-tools` of the
named definition being delegated; a `tools:` list cannot carry it. Only stdio servers from the user-level
`mcp.json` qualify, and a name the project's `.pi/mcp.json` also defines is refused. The root session records
each usable server entry when it starts. An entry that differs afterwards is refused before launch, and the child
checks again before it connects anything. The child starts only the servers its grant names and is declared only
the granted tools. With the switch on, `mcp:` capabilities are gated by default, Auto answers that gate as it
answers the `bash` gate, and an approval lasts for one delegation or one session, never longer. A child whose
granted tool does not arrive stops before its first prompt. Daddy sees nothing a server does, so a server that
can write or execute is as strong as `bash`. The package README lists every bound and what is not established.
