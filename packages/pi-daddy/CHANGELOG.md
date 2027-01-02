# Changelog — pi-daddy

## 2.5.0-v4.3

Daddy keeps no second copy of your conversations, and large work is no longer refused or cut. There is nothing to set. Two things may surprise you: the first start may ask whether to delete old copies, and with Bookie loaded Daddy refuses sub-agents that may change files where it knows no task. Both are explained below.

### Your conversations

- **No second copy.** Since 0.28.0 Daddy saved your messages, the final answers, and the tasks and reports of sub-agents word for word beside Pi's own file, also with `--no-session`, and never deleted them. That is off now. What you lose: the dashboard no longer opens whole messages with **p** and **f**, and `pi-daddy outcomes` says `unknown` where it needed the text of your next message. Set `PI_DADDY_ACTIVITY_CONTENT=on` to keep the texts as before. `metadata-only` still leaves out the short descriptions in the dashboard too.
- **Private windows.** Daddy leaves nothing of what was said in a window started with `pi --no-session`. The reports and running conversations of its sub-agents, the activity timeline and the picture of the project that a review compares with go into one folder in the temp folder. It is deleted when the window closes, or at the next start of Pi if it was killed; between containers that share a temp folder, a day later. The settings for keeping evidence are ignored there. Copy a patch that a tournament preserved in such a window before you close it. Pi's own temporary file for the long output of a command stays, and so does what other packages save.
- **Old copies.** The first time this version runs in a window it counts the copies that older versions left and asks once whether to delete them. Escape, closing the window and "Keep them" keep them. A project that you open later and that still has some asks once itself. Type `/daddy-delete-old-copies` to decide later. When the package Director leads the window, Daddy does not ask: Director says in one line that the copies are there, and they stay until you type that command.
- **Reports.** Reports of sub-agents written from now on are deleted after 30 days. Copy a report that you want to keep longer.

### Starting and changing conversations

- The start report is one short line. It grows only when saved permissions were restored, governance is off or a sub-agent cannot start at all. `PI_DADDY_VERBOSE=1` shows the full report.
- After `/resume`, `/fork` and `/clone`, and after `/new` in a window started with `--no-session`, the window can start sub-agents as before. It was taken for a sub-agent of the conversation before it. The same goes for a program that drives Pi in RPC mode.
- After any change of conversation and after `/reload`, all edits and commands of one message run again. Only the first one ran, and the model had to send the others again one by one.
- Auto that you switched off stays off after `/resume`, `/fork` and `/clone`. A conversation from `/new` starts with your launch default.

### Sub-agents

- One that cannot start others takes one place instead of all that are free. Several `delegate` calls now run side by side where the second one was refused before. One that has `delegate` still takes the free places for its own sub-agents.
- They start with the Pi that is running, also when `pi` is not on the PATH or another version is. If your `pi` is a launcher of your own, it is still used.
- When `principal-lite` is loaded in your window, every sub-agent and every tournament candidate gets it too. It stops commands that leave the machine or cannot be undone, because nobody can be asked there.
- On Windows they also start when other accounts can open your temp folder.
- One that only searches, reads and takes notes with Scout and Bookie works next to one that changes files.
- Where Pi's `tool_search` is on, `delegate`, `delegate_all` and `quick_review` are loaded when they are needed. The dashboard shows them as "loaded when needed". A tool that you switch off there stays off for the session, also after `/reload`.
- `quick_review` needs the same permission to delegate as `delegate`.
- Their results show ten lines until you expand them, and Daddy's own messages carry the name "Pi Daddy".

### Tasks

- Daddy cannot look up the task in your home folder, with Auto off or in print mode (`pi -p`). Your own window goes on working there, unless you paused or cancelled the last task of the folder. Before, its edits and commands could be blocked.
- Sub-agents may read and review there, but one that may change files is refused, because nothing would count it or stop it when you cancel. With Auto off, type `/bookie-task enable` first. Without Bookie nothing is refused.
- A tournament follows the same rule, and it does not start while the task is paused or cancelled. Before, it ran and changed files all the same. Cancel does not reach one that already runs: press Escape.
- When Pi was killed while a sub-agent changed files, the next refusal says which folder to delete.

### Permissions

- PowerShell is asked for like `bash`. Before, a sub-agent got it without a question.
- A sub-agent that needs many permissions at once is asked for. Before, it was refused without a question.
- `/grants` lists every sub-agent instead of the first twelve.

### Reviews

- A request asks for a review when one of its instructions does, such as "review it", "it must be reviewed", "I require a code review" or "with tests and a review". One that only mentions the word, such as "add a reviewer field", no longer brings one on, and neither does text that you only show, such as a heading of a document or words in quotes. Words that turn a review down, such as "no review", "don't test or review it", "do not use a second agent to review it" or "no review unless I ask", turn it off for that request, also in Ambitious. "Not before the tests are green" or "I have no time to review it" does not turn it off. Outside Ambitious, any other wording brings no review on, so say it plainly when a review matters: "Have it reviewed." In Ambitious, a refusal that Daddy does not know does not stop the review. "No review." does, unless the same request also asks for one.
- On Windows, where Git usually converts line ends (`core.autocrlf`), a review reads only the files that really changed. Before, it had to read every text file of the project, and the delivery could end BLOCKED.
- The model may start one review of its own for large work, and now also when it did not say how large the work is.
- The reviewer gets the whole request, every line of a `Done when:` list, the change up to 240,000 characters (24,000 before) and far more of the recorded runs. A long lock file no longer hides what changed in the other files. Your uncommitted work is compared in every file, not in the first 40.
- A deleted picture or a very large file no longer blocks a delivery. The review names what it could not see, and so does the line at the end of the request: look at those files yourself.
- A question, or a request that only reads, runs no Git command any more. In a large project the window stays usable while Daddy looks at the files.
- On Windows Daddy looks through a project with thousands of files clearly faster. New files that Git does not know may have 256 MiB together (64 before), and there may be 20,000 of them, on Windows 8,000 (4,096 before). When something is in the way of a review, the line at the end of the request names it.
- A large file that changes all the time, such as a database, belongs in `.gitignore`. Daddy copies it into `.git` until it has made 1 GiB of copies in one window, and then names it.
- A home folder that is itself a Git repository is no longer taken for your project.

### Size limits

What was refused or cut before now goes through. Where a text must be shortened, it says how much is missing.

- **Tasks and roles** can be as long as you like, also on Windows, where about 32,000 characters were the most for them and the handed-over context together. What does not fit on a command line goes through files that only you can open and that are deleted afterwards.
- **Context** may hold 400 KiB (32 before), any number of files and any number of turns. A caption of more than 160 characters is shortened instead of refusing the call. An inspection takes 200 files (4 before).
- **Answers.** A sub-agent that looked at many large pictures keeps its answer. Scout and Bookie, when a sub-agent uses them through its parent, take 1 MiB and return 4 MiB (64 KiB before).
- **Small models.** A reviewer, a quick review and the judge of a tournament get about as much as their model holds, and are told what is missing. When a model refuses a request as too long, or stops at its greatest length, the main session reads that in the provider's words. Before, it read "no eligible current terminal assistant message".
- **Dashboard.** A project's activity file of more than 2 MiB, about thirty requests, is shown again, its newest 8 MiB. An answer to a question of Bookie can have 4,000 characters (240 before) and a message in the web panel 16 MiB.
- **Diagnostic export.** A session with one very long line or text is exported. Before, the whole file was left out.
- **Costs.** With a provider that gives its calls very long ids, the health line said "at least" before a cost that was complete. It no longer does.

### Tournaments

- Candidates start with your uncommitted files, up to 256 MiB together. A file over 512 KiB, a renamed one, or one with other than English letters in its name was missing without a word. When changed files that Git knows are larger than that together, the tournament says so before it starts: commit the large file first. A new file that Git does not know and that is too large is left out and named.
- They keep every new file, except those that begin with a dot or end in `.log`, which the result names. The judge reads up to 240,000 characters of their changes.
- Started in a folder below the top of the repository, a tournament sees your uncommitted work there and writes the winner to the right place. Before, the winner went to a wrong folder, and the result said "applied".
- When the winner renamed a file, the old one is gone from your folder too. Before, both were there.
- Escape stops a tournament in its first seconds too. Before, the candidates worked to the end and the winner was written into your folder.
- You can go on working while a tournament runs. When a file that the winner changes is no longer as it was when the candidates started, nothing of the winner is written. The result names the files and says where the patch is. Before, the winner replaced your newer text, and the result said "applied".
- Your files are moved aside while the winner is written, and deleted only when all of it is in place. When something goes wrong in between, for example because the disk is full or you save one of these files at that moment, everything is put back, what you changed stays, and the result says why. What could not be put back lies beside its place, and the result names it. A winner that deletes a repository inside yours is not written: that folder can hold work that Git does not show. Before, your file could be deleted. A file of yours that was too large to copy is not replaced by a candidate's file of the same name.
- "Applied" is said only when your files have the winner's contents. A file with a tab, a quote or a line break in its name kept its old text, and the result said "applied".

### Edit check and final answer

- The edit check reads files of up to 16 MiB (1 MB before), and a long error keeps its end, where the reason is.
- It works for Python on Windows. It no longer calls a file broken because Python is missing, because `tsconfig.json` and similar files have comments, or because a `.js` file holds JSX.
- When a request changed files, Daddy asks the model to begin its final answer with one plain sentence that says whether everything is done, to quote the command and the line of its output that matters, to name every fault it saw, and to put a question to you last.

### With Director

- When the package Director leads the window, Daddy leaves the talking to it: no entries in the status line, no start lines, no health message, and no review that Daddy asks for. Warnings, errors and the line that governance is off still appear. Type `/dashboard` for what Daddy records.
- Sub-agents that Director starts in the background never open a question. Switch Auto on if they may use tools that need a permission. Their report is kept when you open a new conversation while they work.
- They only read, also when a skill of your own or of the project has the name of a role, such as `review`, and asks for more: it runs with its reading tools, and does not start when it has none.
- Director's tool `subagent` is not refused. Another package's tool of that name still is, unless that package answers in Director's place. Without Director nothing of this changes.

### Going back

If you go back to 2.5.0-v4.2, it leaves out a kept text of more than 256 KiB and an archived run of more than 1 MiB, and reads everything else.

## 2.5.0-v4.2

With a participating Scout, a pending search blocks another matching launch on the same shared task. Inspect unresolved work before retrying. Unrelated searches retain their usual limits.

Director can check the whole proposed worker group against the selected task before asking for approval. Use the work list to check remaining worker and Scout capacity. Both draw from the same allowance. The final review slot stays protected.

The selected parent task shows reported tokens, cache use, provider charges and summed request time. Missing reports remain visible. Nested tools already included in a parent total count once. Recent request history stops after five valid rows.

Windows now checks task limits and writer ownership using the same private folder protections as completed results. If a worker disappears without a receipt, the reservation stays open.

Open Context use on either dashboard to compare repeated Bookie or Scout requests with identical visible replies. Only numeric totals are retained. Existing context settings and worker behavior stay in effect.

## 2.4.0 - 2026-12-23

Set Scout's per-investigation search, model call and token allowances from the terminal and web settings. Reset one value independently. These controls require a version of Scout that reports its effective limits.

## 2.3.0 - 2026-12-23

Open `/dashboard open` or the terminal panel's **2 Tasks** tab for per-worker usage, first-call input and read counts. Observations stay separate from accounting so nested work appears once. After an update, new worker runs supply these figures.

Worker measurements are enabled separately from changes to worker behavior. They add counts and role categories to the request record without extra model calls or saved transcripts. Workers observe by default. When the parent uses `PI_DADDY_CONTEXT=auto`, set `PI_DADDY_WORKER_CONTEXT=auto` to reuse verified identical results within a worker's own task. Set `PI_DADDY_REVIEW_FOCUS=1` with the same parent mode to ask ordinary reviewers to start with the assigned change and trace relevant callers, dependencies and tests. They may expand their search. Verification still requires full coverage of the assigned files. The parent's `observe` or `off` mode also applies to its workers.

Harvest uses general event signals to propose invented exercises for Skill Harness. Live session text stays out of those exercises. Trusted observation is required. Director can request a single read-only inspection pinned to specific file versions. Group calls refuse this restriction before dispatch. Windows x64 includes the native helpers for owning worker processes and handling operation files.

## 2.2.0 - 2026-12-17

Open `/dashboard open` or the first terminal panel tab to see context use, cache reuse, repeated operations and estimated duplicate and omitted tokens for the current or last request.

Pi Daddy now encourages targeted reads, shortens verified identical read results for the model and helps limit growing context at 60% and 80%. Requested tools still run and Pi retains the originals. Set `PI_DADDY_CONTEXT=observe` before starting Pi for measurement alone or `off` to opt out.

## 2.1.0 - 2026-12-17

Update Scout and Pi Daddy together for request totals that include recorded Scout prices and token usage. Older Scout receipts still contribute token counts when available. The health line identifies partial research and limits. A blocked task check explains how to confirm the current Bookie task before retrying.

## 2.0.0 - 2026-12-11

A major release: most of what was built since 1.4 to make the work better is removed, because the runs did not show that it did. The owner went through each part one by one with what was measured (AGENTS.md, decision of 2026-12-11). Standard against plain Pi on gpt-6-luna: 261 against 257 of 296 sessions, at about three times the cost. Standard's sign-off review fixed none of the 11 wrong deliveries it reviewed there and signed off 10 of them; on the local Qwen model it saved 1 session in 54, and the whole gain there came from the command time limit. What measurably helps is small and stays: the command time limit, the model-call silence limit, the edit check, the workspace brief, the answer shape, the health line, and sending on an announced plan.

- **Standard asks for no review unless the user's request asks for one.** A delivered change is no longer held for a sign-off review by its size. A request whose own words ask for a review ("review", "reviewed", "reviewer" and so on, as a whole word) gets the verify review of whatever it changed.
- **The verify review** is the one review left. It is the probe review of 1.8.7 and 1.8.8 (a behaviour is confirmed only by a run; a probe prints everything its expectation names; a probe blocks only on what it printed against the request) with the fix-first wording after a FAIL, without the probes-first round. It runs on a request that asks for a review, and on every change of two or more files or 60 or more lines when the `verify` feature is on (`PI_DADDY_FEATURES`, or Quality features in the dashboard) or in Ambitious. It judges the user's own `Done when:` lines when the request has them.
- **Ambitious is Standard with the verify review always on.** Its emphases (speed, altitude, depth, range), its guidance in the system prompt, its review-round tables and its larger delegation budget are gone. A stored selection that names emphases still reads, without them. `/work-mode ambitious` and the dashboard switch stay.
- **Review rounds the model starts itself:** one at `Size: large`, none below, and one at any size when the request asks for a review, in both modes. A refused review is told whether Daddy will ask for the verify review.
- **Removed:** the automatic cold review (`PI_DADDY_AUTO_REVIEW`); the strong-model rescue (the thrash trigger, the dashboard's Escalate button, `escalation.auto`, `PI_ECO_AUTO_ESCALATE`); the planning oracle and acceptance tests (`PI_DADDY_PLANNER_MODEL`); the request profile (`PI_DADDY_PROFILE_MODEL`); the worker-written contract (`PI_DADDY_CONTRACT`); `delegate_chain`; and the features `ledger`, `oracle`, `acceptance`, `profile`, `fixfirst`, `nosignoff` and `probes`. A feature name that is no longer defined is ignored. `escalation` and `delegation.reviewTimeoutSec` in `ecosystem.json` are still accepted and do nothing.
- **`delegate_tournament` is a setting, off by default.** Turn it on in the dashboard's Quality features (applied at once) or name `tournament` in `PI_DADDY_FEATURES`; `PI_DADDY_OFFER_TOOLS` and `--tools` still offer it.
- A Principal orchestrator from before principal-pi-skills 7.4.0 that still lists `delegate_chain` starts without it, instead of being refused.
- Fixed: a file rewritten at the same size in the same second as its last `git add` could count as unchanged since the request began, so the request owed no review. The request snapshot works on a copy of Git's index, and the copy carried a new timestamp, which turns off Git's check for files changed in the index's own second. The copy now keeps the index's time. Found by CI on Node 22.19.0, in about 1 of 40 runs of one integration test; present since the snapshot was added.
- Benchmark: the arms are `plain-pi`, `standard` (as it ships), `standard-verify` (Standard with `verify`, read against `standard`), `ambitious` and `ambitious-strong-review`. `--decision-model` and `--review-timeout-sec` are gone. The reviewer check reviews one variant, the verify review, of a request that asks for a review. The launcher (`pi-bench.sh`) has the steps `holdout` (plain Pi, Standard and Standard with verify on the held-out set, 81 sessions) and `verify-hard` (60 sessions on the five tasks where a reviewed delivery was wrong before), and refuses setups other than plain Pi on an older pi-daddy.
- AGENTS.md: the 259 of 296 for Standard in the 2026-12-08 entry was 261 (88.2 percent).

## 1.8.8 - 2026-12-11

- With `probes` named: the first sign-off hold asks for a run of each behaviour the request states before the review is called; a sentence covering several cases gets one probe per case; a probe prints everything its expectation names; and a probe is a blocker only when what it printed contradicts an expectation the request supports, so a review no longer blocks correct work on its own badly written probe (seen once in the second probes run). Without the switch nothing changes.
- Second probes run (gpt-6-luna, 72 sessions): again one of three pass marks, so `probes` stays a switch. Over both runs the probe review fixed 4 of 8 deliveries that were wrong when reviewed; Standard's review fixed none of 7 across three runs. New marks, proposed in AGENTS.md, judge the review on the sessions it reviewed.

## 1.8.7 - 2026-12-10

- With `probes` named, every sign-off review is given the user's request word for word, as ORIGINAL REQUEST, and quotes it in blockers and probes. Until now the review saw only the worker's own summary of the request: in the first probes run every sentence a review quoted was the worker's paraphrase, and the one wrong delivery signed off broke a part the paraphrase had dropped.
- With `probes` named, the review after a probe round sees the last run of each probe in full, or that none was recorded. Before, it saw the last five runs with commands cut at 300 characters, so of 51 probes 20 were visible only cut and 18 not at all, and reviews asked again for probes already run. The probe list is no longer cut at 2,000 characters.
- First probes run (gpt-6-luna, 72 sessions): one of the three pass marks met, so `probes` stays a switch. A review fixed a wrong delivery for the first time (1 of 16 sessions), and FAIL on correct work fell from 5 of 6 to 1 of 3.

## 1.8.6 - 2026-12-10

- A model call that sends nothing for 10 minutes is now stopped and asked again. In one benchmark session a model call never answered and the session waited until it was killed half an hour later; Pi's own 5-minute limit on the provider's stream did not reach that wait. Daddy watches each model call from the turn's start until its answer ends, stops one that has sent nothing for the limit, and starts a continuation that tells the model what happened. The continuation is the same request: the changes made before the stop, the sign-off review they owe and the health line carry across. At most two continuations a request; a third silent call ends the request with the reason. Time spent running a tool is not watched. `PI_DADDY_MODEL_SILENCE` sets the seconds; `0` or `off` turns it off.

- The request's health line says when a model call was stopped for silence.

- A new switch, `probes`, for measuring reviews that have each behaviour run before they pass it. In the last benchmark run the sign-off review changed no result in 17 reviewed sessions: it signed off all 4 wrong deliveries, each of which broke a plain sentence of its request that one input would show, and in 5 of its 8 FAIL answers asked for fixes to work that was already right, on inputs the request never mentioned. With `probes` named, a review confirms behaviour only by a run, writes a probe for each behaviour no run shows (the request's sentence, one command, the expected output) that the worker runs exactly as written before the next review, and counts a blocker only on an input the request covers. Off unless named; `all` names it. It is no default until a measurement says so.

- Benchmark: `standard-probes` is Standard as it ships with `probes`, read against `standard-checks`.

## 1.8.5 - 2026-12-10

- Standard's sign-off works again in a repository with nothing tracked. Daddy pins the working copy as a request finds it, and that step failed under Git 2.45 and newer whenever no file was tracked yet: a new project, or a folder with one empty commit. The request then ran by an older rule with nothing said: a delivered change was not sent for sign-off unless the worker had started a review itself, and automatic reviews compared with the last commit. In four benchmark runs on one machine, none of 33 Standard sessions that started from an empty repository was asked for sign-off by its change, and 23 of them delivered two files or 60 lines or more. On a machine with an older Git nothing was wrong. Expect Standard to ask for a sign-off review in new projects where it did not before.

- When the working copy still cannot be pinned inside a Git repository, the request's health line now says so and what it changed. A folder with no Git is not flagged.

- A shell timeout named in milliseconds no longer switches the command time limit off. Pi counts a `bash` timeout in seconds; a hosted model named a value of 10,000 or more on 75 of its 275 shell calls, most often `120000` for two minutes, which Pi reads as 33 hours, and a call that names its own timeout is left alone. Two sessions lost their task to a test run that never returned. A named timeout of 10,000 or more is now read as milliseconds and replaced by that many seconds, and a command stopped at that limit is told so. Smaller values are left alone as before. `PI_DADDY_COMMAND_TIMEOUT=0` turns this off with the limit.

- The `nosignoff` switch now holds where sign-off follows a review as well: a worker's own review no longer arms a sign-off in a Standard session that names the switch. In its first live run that happened in two of nine sessions.

- Benchmark: a run records the machine's Git version and the report prints it with Node's. Results from machines with different Git versions were not comparable for the reason above, and no report said the machines differed.

## 1.8.4 - 2026-12-08

- A new switch, `nosignoff`, for measuring what Standard does without its sign-off review. While it is named (`PI_DADDY_FEATURES`, or Quality features in the dashboard), a delivered change in Standard owes no sign-off review, whatever its size; the command time limit, the edit check, the workspace brief and the answer shape stay as they are. Nothing independent then checks the work, so it is off unless named itself (`all` does not name it), it is no default and no recommendation. It exists because no run could ask what the review adds: on a local model Standard passed all 27 held-out sessions against 6 of 9 for plain Pi, no complete review asked for a change, and two of the three tasks were won by the command time limit.

- Benchmark: `standard-guards` is Standard as it ships without any review, read against `standard-checks`. `--without-base` runs an arm without its chain of base arms (`--arms plain-pi,standard-checks,standard-guards --without-base` is 27 sessions on the held-out set where the chain made 45). A live run refuses an arm that names a feature the pi-daddy under test does not define, and records the name and version of every package under test; the report prints them.

- Review answers are now checked against real ones. A corpus of 53 sign-off answers that models wrote in benchmark runs, each with how it is to be read, is replayed through the reader in the unit tests. The three releases before this one each changed the reader from a few hand-written cases, and 1.8.2 dropped two real passes; that corpus would have shown it. Nothing in how an answer is read changes in this release.

## 1.8.3 - 2026-12-08

- A sign-off review that finds no blockers and then explains itself is a pass again. A review section ran to the next section heading, so a reviewer that wrote `BLOCKERS: none.` and went on, under no heading, with what it had traced or checked was read as a PASS that lists blockers, which is no verdict. The worker was asked for a second review, and when that one answered the same way the delivery settled BLOCKED after two reviews that passed it. In a 36-session run on a local model this dropped six of fourteen complete PASS reviews and blocked three correct deliveries. A section that opens by saying it is empty ("none", "n/a", "nothing", "no blockers", alone or with the reason after it) is now empty and ends there. A finding such as "None of the error paths release the slot" is still a blocker.

- Two of those six were dropped only since 1.8.2, which began to read a section named alone on its line; under it, "None. Traced all eight rules ..." counted as a blocker. This release corrects that.

- A review's `REQUEST CONFLICT: none.` followed by a remark is no longer passed to the worker as a conflict to report.

- Nothing changes for answers in the plain form: the 202 sign-off reviews that open with a PASS in four earlier runs on a hosted model read the same before and after.

## 1.8.2 - 2026-12-07

- A review that opens with a title is read. A review's verdict was taken from its first line only. A sign-off review on a local model opened with a Markdown title (`## Review: …`) and gave `VERDICT: FAIL` on the next line, with a blocker that was right; it counted as no verdict and the finding never reached the worker as a FAIL. Up to two Markdown headings above the verdict line are now passed over, and heading, emphasis and code marks on the verdict line are taken off before it is read. Prose above the verdict, or words after it on its line, still make the answer no verdict. The automatic cold review is read the same way.

- A review section named alone on its line, the word BLOCKERS with no colon, is a section. The sign-off answer form names its sections that way and the same review wrote them so; the rules that turn on a listed blocker (a PASS that lists one is no verdict, an UNVERIFIED that lists one is a FAIL) did not see one under such a heading.

- Benchmark: `--review-timeout-sec` (30 to 1800) sets how long pi-daddy waits for its automatic cold review during a run, for a model too slow to answer inside the default of 120 seconds; on a local model every cold review hit that default. Without the option nothing changes, and a report says when its run set it. Outside the benchmark the same limit is `delegation.reviewTimeoutSec` in `ecosystem.json`.

## 1.8.1 - 2026-12-07

- A sign-off review on a model without thinking is no longer refused. Since 1.6.0 the review's default level, medium, was checked like a level somebody chose, and a model declared without thinking offers none; a model added in `models.json` is declared so unless its entry says otherwise, which is how most local models are set up. Every sign-off review on such a model was refused before it started ("runtime selection refused: model … does not support thinking medium") and the request settled without it. The default now falls back to Pi's own level for the session, then to no thinking. A level you set (`delegation.reviewThinking`, `PI_DADDY_REVIEW_THINKING`, a definition's runtime settings, the call's own) is still refused when the model does not offer it, never changed.

- Benchmark: a local model can be the subject. `--link-models` links each session's `models.json` to your own and `--models-file` links one of the run's own; a provider added there needs no `auth.json` entry, and a key it names as `$NAME` keeps that variable. Pi's built-in llama.cpp provider needs only `LLAMA_BASE_URL`. Without the flags nothing changes.

## 1.8.0 - 2026-12-07

- Four quality features are on by default in the owning session, in either mode. `fixfirst`: after a sign-off review answers FAIL, the hold shows the reviewer's answer and says to fix each blocker and run what shows it fixed, or contest it once, and only then call the review again. `editcheck`: a file is parsed after each `edit` or `write` (JavaScript, JSON, TypeScript, Python) and a syntax error is appended to that tool result. `brief`: the workspace's top-level files, package scripts and git state are given to the worker as a session's first request begins. `answer`: one shape for the final answer, which is what changed, the command that shows each thing asked and what it printed, conflicts and the choice made, and what is not done.

- Features are settings. Switch them under Quality features in the web dashboard, or with `[u]` under Settings in the terminal panel; the choice is saved for every session of the profile and applies from the next request. `PI_DADDY_FEATURES`, a comma list, decides alone whenever it is set: an empty value means none, and `all` means every feature except `profile`. Three more exist and are off: `ledger` (the request's own sentences, numbered, become its contract and are checked before finishing), `oracle` (one planning call before work starts) and `acceptance` (tests written first by a model call, run by the worker before finishing). The ledger missed one of its pass marks by one session; the other two were dropped after their first run.

- A shell command that names no `timeout` gets a limit of 300 seconds, in the owning session and in children. Pi's `bash` and `powershell` tools have no default, and in the holdout run four sessions sat on an `npm test` that never returned until the benchmark ended them. A command that names its own timeout is left alone. One stopped at the default is told so in its result, with what to do. `PI_DADDY_COMMAND_TIMEOUT` sets another number of seconds; `0` or `off` removes the limit.

- `/dashboard split` in Windows Terminal no longer depends on `WT_SESSION`. A Command Prompt or WSL shell that Windows hands to the terminal is created without the variable, and the command then printed only the manual instructions. Daddy now looks for a running Windows Terminal and splits its most recently used window. Windows Terminal splits the tab that is selected when the request arrives, and the confirmation says so. When no pane can be opened the reason is said, and the manual instructions give a Command Prompt form beside the PowerShell form. In tmux the pane is opened beside the pane Pi runs in; without a target tmux split whatever pane was current in the session.

- `profile`, off unless named in `PI_DADDY_FEATURES`: a decision model (`PI_DADDY_PROFILE_MODEL`, else the dashboard's classifier) reads each request and each reply the worker stops on, and one `pi-daddy-request-profile` entry sets its reading beside what Daddy did. Nothing acts on it. The request and replies go to that model's provider with secrets redacted, which is why `all` does not include it.

- `pi-daddy setup --pinned` pairs this release with the companion versions the benchmark runs and the public install check used: Principal 7.3.0, Bookie 1.4.0, Scout 1.3.0 and Skill Harness 1.2.0. It had still named the combination verified for pi-daddy 1.1.3 (Principal 6.0.2, Bookie 1.0.4, Scout 1.0.2, Skill Harness 1.0.4), and so had the install block of the repository's README.

- Web dashboard: the Enable and Disable buttons of the optional tools did nothing; they work now.

- Benchmark: ten more tasks (34 in all, 14 of them complex), so a tier's total from before is not comparable with one from after. Every ecosystem arm names its features, a switch arm is compared with the arm it names, and the report has tables for what each feature did and for what followed a FAIL sign-off. `failures.mjs` sorts a run's failed sessions by how they ended.

- Measured with `openai-codex/gpt-6-luna` at medium: 252 sessions on a working set, then 180 on nine tasks held out, against pass marks fixed before that run. Held-out set, passed of 36: plain Pi 30, Standard without the features 30, with `fixfirst` 33, with the four defaults 33. After a FAIL sign-off the worker changed a file in 7 of 7 sessions with `fixfirst` and in 2 of 5 without; correct work ended BLOCKED once against three times; the median cost was 1.33 times. Both runs together, of 72: plain Pi 59, Standard without the features 62, with the four defaults 66. Not measured: Ambitious with the features, any other model, the command limit.

## 1.7.0 - 2026-12-06

- Every request of the owning session ends with a health line: model calls, Daddy's own calls, time, recorded cost (`at least` or `cost unknown` when a price is missing), delegations, reviews run, refused or unable to finish, and the sign-off outcome. It is saved as a `pi-daddy-request-health` entry and shown on the web dashboard's Request health card (the last five, read back on resume). The chat, and stderr in plain print mode, show it only when something is off: a review that could not finish, BLOCKED or unconfirmed, two or more refused calls, a plan sent on, two or more verify reminders, five or more failed tool calls, or a contract line not met.

- A `Done when:` list in the request is its contract, in either mode. Daddy records it (`pi-daddy-contract`), both reviews judge the delivery against it, a complete sign-off marks each line MET, NOT MET or UNCONFIRMED, and a NOT MET line counts as a blocker. `PI_DADDY_CONTRACT=ask` also asks an Ambitious worker for its own list at medium or large size; that is off by default, because in its first measurement passes fell from 18 to 16 of 24 and a reviewer checking the worker's own lines signed off work that missed a requirement they left out. `PI_DADDY_CONTRACT=0` turns the contract off.

- The owning session is offered `delegate_chain` and `delegate_describe` only when asked for: named in Pi's `--tools` list or in `PI_DADDY_OFFER_TOOLS`, switched on in the dashboard (the chain), or with `PI_DADDY_REQUIRE_DESCRIBE=1` (the describe). In 282 benchmark sessions the chain was never called and every describe was an extra call before a `delegate` that binds its definition anyway. Child sessions keep what their grant activates.

- A request whose only reply is its size line, with no tool run, is sent on once, like one that only announced a plan.

- A passing automatic review's notes wait while another extension's settle hook has continued the request.

- Benchmark: a switch arm (`ambitious-contract`), the contract and health line per arm, a by-task table, and scoring that reads typographic quotes as plain ones. That last fix changes every task digest: split-bill had been failing messages that wrote "isn’t possible", and rescored it goes from 0 to 2 of 4 in the reviewed Ambitious arms of the last two runs.

- Measured with `openai-codex/gpt-6-luna` at medium on the complex tier and split-bill (96 sessions, before the contract default changed): plain Pi 16/24, Ambitious 18/24 without the worker's list, Ambitious with reviews on `gpt-5.6-sol` 18/24 at about 20 times the cost. split-bill rescored: plain 1/4, Ambitious 2/4, with Sol reviews 3/4.

## 1.6.0 - 2026-12-05

- One review budget per user request, in Standard and Ambitious. Review rounds follow the stated size (Ambitious: none at small, one at medium, two at large). Standard gives a delivered change one independent check: the final sign-off review, armed when a completed request changed two or more files or 60 or more lines since the request began. A request that itself asks for a review gets one round at any size. After a passing sign-off, a later change gets a check of only what changed.

- Both reviews, the automatic cold review and the sign-off, share one definition of a blocker. It breaks what the request states, breaks existing behaviour, fails on an input a real user would plausibly send, risks security or data, or changes something the request did not ask for and does not need. Each blocker names its source. Anything else is a note, reported to the user and never failing a review; a passing cold review's notes are shown when the request settles. The worker may contest a blocker once.

- Both reviews see the shell commands the worker ran in the request, recorded by Daddy with exit code and the end of the output, and the findings of earlier reviews, which a later review may not reverse unless the request requires it. The sign-off review also sees the delivery's diff.

- A sign-off review answers PASS, FAIL or UNVERIFIED. The first complete UNVERIFIED sends the worker back to run what confirms the listed items and adds one sign-off review for that round; a second settles the request as reviewed and unconfirmed (`pi-daddy-final-review-unconfirmed`, exit status unchanged) instead of BLOCKED.

- `delegation.reviewThinking` in `ecosystem.json`, or `PI_DADDY_REVIEW_THINKING`, sets both reviews' thinking level. The default is medium; the cold review used to answer at low.

- A cold review that cannot finish is recorded (`pi-daddy-cold-review-unavailable`, a stderr line in print mode) instead of being dropped, waits up to 120 s (`delegation.reviewTimeoutSec`), and is not a review round.

- A sign-off call refused before a review child starts (a tools list, a reused operation ID) no longer uses up a sign-off review; the hold spells the call out argument by argument.

- A request whose only reply states its size and a plan, with no tool run, is sent on once instead of settling.

- A session socket whose path would exceed the platform limit is placed in a private short directory under `/tmp`, so a long `TMPDIR` no longer makes Auto mode unavailable.

- Measured on the ambition benchmark with `openai-codex/gpt-6-luna` at medium thinking (228 sessions): Standard 67/76 and Ambitious 69/76 against plain Pi's 67/76. Correct work ending BLOCKED in Standard fell from 15 to 3 sessions, and Standard's cost per run fell by about 14 percent. In the reviewer check (2 repetitions), the sign-off review caught 43 of 46 planted wrong answers and the cold review 42 of 46; the cold review failed 13 of 44 correct deliveries.

- Not covered: the cold review still fails some correct work on edge cases no request names; split-bill, where the request contradicts itself, is still missed by every arm.

## 1.5.0 - 2026-12-01

- Model calls pi-daddy makes itself now record their usage in the session file. The automatic cold review, escalation reviews, `quick_review`, a tournament's judge and each candidate, the harvest classifier, routing-classifier predictions and the dashboard's classifier test append `pi-daddy:model-usage:v1` custom session entries: a `started` entry before the request, a `call` entry with Pi's reported usage and the answering model (or `usageUnavailable`: `not-reported`, `call-failed`, `stopped`), and a `tool` entry when a metered tool's execution ends. The governance ledger and its contract are unchanged.

- `quick_review` and `delegate_tournament` return the sum of their calls' reported usage as the tool result's `usage`, so Pi's session statistics, footer and cost include them. A governed child's usage reader counts these calls as the child's own, and a call that reports no usage, or starts and never ends, leaves the child's usage unknown instead of counting it as zero.

- Tournament candidates run their `pi` process in JSON mode so their usage can be read. Candidate results, verification and the judge are otherwise unchanged.

- The ambition benchmark adds these records to each session's total and marks a session unmetered only when a recorded call lacks usage, a call started without ending, or `quick_review` or a tournament ran without its `tool` entry (an older pi-daddy).

- Not covered: a tool that throws after its calls ran returns no result `usage`, so Pi's totals miss those calls while the session entries still hold them; the OpenRouter direct classifier path is recorded as `not-reported`.

## 1.4.0 - 2026-11-30

- `delegate_tournament` can select by a measured number. Pass `score` with a command, a direction and the protected paths; Daddy measures the starting state and each verified candidate one at a time, restores protected paths after each, and lets only a strictly better score win. The result carries the baseline, each candidate's score and the target status. A score run whose cleanup cannot be confirmed stops the tournament.

- `delegate_tournament` gains `explore`: two to six caller-given directions, at most three at a time, no judge and nothing applied, with a complete patch per candidate that `git apply` accepts. `moreLike` starts a further run from one preserved candidate. A patch over the size limit is reported per candidate.

- Every tournament now requires `approaches`. A missing or empty list is refused before any worktree exists; write two or three different methods for the task. The built-in default briefs and the `candidates` parameter are removed.

- Governed children can use MCP tools. With `PI_DADDY_CHILD_MCP=1`, an `mcp:<server>/<tool>` grant on a named definition delivers exactly that tool from a stdio server in the user-level `mcp.json`, pinned by digest at root start and gated by default. The switch is off by default; with it off, a ledgered delegation whose grant names an `mcp:` id is denied. The ledger contract's capability pattern gains `mcp:`. Upgrade any reader pinned to the ledger contract (skill-harness 1.2.0 or later) before turning the switch on. `/grants`, the startup summary, `delegate_describe` (`mcpTools`) and `init` show MCP delivery.

- `delegate`, `delegate_all` and `delegate_chain` refuse a `tools` list given beside a named `agent` with `NARROWING_VIOLATED`, instead of silently running the definition's grant. Drop `tools`, or omit `agent` to request a tools-only child.

- Final sign-off is required only when the request delivered a change. Daddy's own delegation tools are recognised before the first provider request, so `/grants` no longer lists the Principal orchestrator as BLOCK in a session that registered them.

- Reviews measure what changed since the request began. At the start of each request Daddy records a Git tree of the working copy without touching the index, files or refs; the cold review and sign-off diff against it, and reviewers are told which uncommitted work predates the request and report its removal as a blocker.

- A Standard or Ambitious root request allows two review rounds (a review delegation, a review-role `quick_review` or the automatic cold review). A third is refused with a request to fix only the blockers. After a sign-off review reports blockers, the next one checks only the files changed since against those blockers, and two verdicts without a pass settle the request BLOCKED.

- Ambitious requests state `Size: small|medium|large`: no children at small, two child units at medium or when unsized, `delegate_tournament` only at large. A pending final sign-off review is always allowed. Balanced Ambitious skips the cold review for a diff under two files and 60 lines, as Standard does.

- Delegation tool text is shorter: `correlation` is one opaque object, string unions are enums, and `delegate_all`/`delegate_chain` entries point at `delegate` for explanations. The first request's Daddy tool text drops from 18,266 to 10,898 bytes; no parameter was removed.

- Concurrent tournament candidates no longer lose a worktree to a racing `git worktree add`.

## 1.3.1 - 2026-11-28

- Reviewed requests now require a final independent read-only specialist on the exact delivered checkout. Daddy checks native read coverage of changed files, including new tests, and records the candidate digest and reviewer identity. A failed review, unavailable permission or changed candidate keeps the request open for bounded rework and surfaces a blocked result when acceptance cannot be established.


- Before the first model request, the startup summary and `/grants` recognize the current root’s callable parent-run Bookie and Scout tools when previewing a specialist. The listing uses the same grant and approval checks as delegation.

- With dashboard auto-start and auto-split enabled, a root terminal session now attempts one split when the panel starts. Use `/dashboard split` to retry a failed launch. The panel shows changes to the current session’s Auto setting.

- When a delegated child batches shell or edit calls, the first is admitted and overlapping mutations receive a retry instruction. Inspect the first result and reissue any still-needed call in a new turn.

- Named delegations now report `definitionBinding.source` as `selected` when Daddy pins the current definition for the call. `remembered` identifies an earlier successful `delegate_describe` and `supplied` identifies an explicit ID. `PI_DADDY_REQUIRE_DESCRIBE=1` disables automatic pinning and requires a describe or explicit ID for bound Principal phases. Stale IDs still refuse before approval or launch. An explicitly blank agent name now stops the call before any child starts. Omit the name to request a tools-only child.

- Linux x64 tournament verification now reaps timed-out and cancelled test processes, including detached descendants. A timed-out test whose shell exits zero fails verification.

- Tournament test pipelines now propagate a failing stage on POSIX. Commands containing a pipe character use the native shell’s pipefail option or fall back to Bash. A minimal POSIX system with neither rejects those commands, including literal pipes. On native Windows, use the test command directly or a script that returns its exit status.

- Submit multiple specialists in one `delegate_all` call even when their grants require a writer reservation on the same working copy. They take turns, while read-only children and writers in separate worktrees can still run concurrently.

## 1.3.0 - 2026-11-28

- Standard and Ambitious use default active-descendant budgets of 8 and 24. Specialist delegation gained first-turn tools, read-only Codemode, and parent-run access to scoped Bookie and Scout tools (#183).

## 1.2.0 - 2026-11-27

- Trusted interactive sessions start with Daddy Auto and Bookie workspace memory on. An Auto change switches both for the session. Bookie can also be switched independently. Both startup preferences are available in Settings.

- Configure Scout, model tiers, and harvest classifiers in the terminal and browser dashboards. A working classifier can retry the pending harvest in its original session.

- Preserve earlier Bookie settings on upgrade, close pending dashboards on reload, and skip automatic Standard reviews when the resolved reviewer is the active model.

## 1.1.4 - 2026-11-26

- Report grant decisions as permission requests in Pi terminals (#176) and verify the published upgrade and bundled dashboard split (#177).
- Fix `/grants dashboard` returning standalone Side Panel guidance cleanly and remove all remaining Herdr code, test, comment, doc, and CI references (#178).
- Require Pi `1.6.1+` (`ecosystem-release.json` `piSdk` and `minimumRuntime.pi` now set to `1.6.1`; previously `1.6.0`) and remove pre-envelope/legacy compatibility shims (`pi-daddy ledger import`, pre-0.30 store notices, retired `check_receipt`/`workflow_fact` and v2 ledger fallback parsing, `retired-inputs.ts`, and pre-#139 operation reuse); guard `initializeSessionAutoMode` failure against stale reload owners (#180).

## 1.1.3 - 2026-11-26

- Automatic setup asks the installed Pi which providers and models are available. It preserves explicit model tiers and falls back to the active session when no providers are configured.
- Doctor reports unavailable model choices and their supported thinking levels. Harvest skips classifiers that cannot run with thinking disabled.

## 1.1.2 - 2026-11-26

- Make normal ecosystem setup and migration register updateable Pi sources. Keep the tested snapshot available with `--pinned`.
- Launch the dashboard panel through the CLI bundled with the loaded extension. Use the Windows host to resolve Windows Terminal from WSL.

## 1.1.1 - 2026-11-25

- Make automatic harvesting fail closed on invalid/unreadable `ecosystem.json` and redact all session-derived fields including quoted JSON keys, escaped quotes, and credentials crossing prompt/failure-summary length cutoffs.
- Hand exact classified turns to `skill-harness harvest --turn-json -` over stdin with Windows `.cmd` shim resolution (`shell: false`), 48-char uniqueness-preserving capture directories, and suggest-mode Turn-A snapshot preservation.
- Separate `openai-codex` OAuth from direct `openai` API-key auto-detection and skip catalogued models whose provider lacks configured auth.
- Handle async terminal spawn/launch errors in `/dashboard split` without crashing Pi, falling back cleanly to the dashboard URL.
- Refreshed companion release manifest to `pi-bookie@1.0.4` and `skill-harness@1.0.4`.

## 1.1.0 - 2026-11-25

- **Bucket 4 — 2-Stage Classifier-Driven Auto-Harvesting (`session-harvest.ts`, `[h]` panel hotkey, `POST /api/harvest`):** After a turn settles, a free Stage-1 signal filter checks for thrash, escalation, Cold Diff Review blockers, live user steering, or tool-failure + edit recovery; qualifying turns are triaged by `models.fast` (Stage-2 structured JSON classifier at `reasoning: "off"` over a secret-redacted digest) and auto-saved (`harvest.mode: "auto"`, default; configurable to `"suggest"` or `"off"`) into `~/.pi/agent/pi-daddy/harvested-evals/<repo>/` with zero project repo pollution. Manual `[h]` harvest hotkey and Web UI button also supported.
- **Final legacy env cleanup:** Permanently removed the pre-1.0 `PI_GRANTS_*` legacy env adoption table from `env-names.ts`.

## 1.0.3 - 2026-11-25

- **Complete Herdr removal:** Permanently deleted all 27 Herdr modules, tests, plugin manifest (`herdr-plugin/`), Apache license notice, `PI_DADDY_HERDR*` env vars, `"herdr"` executor enum, `herdrPaneId`/`herdrAgentName` ledger fields, and Herdr lease-close plumbing (~6,000+ LOC removed). Captured subprocess execution (`"process"`) and the standalone 5-tab terminal/web Side Panel are now the sole supported paths.
- **Provider auto-detect & ordered tier fallbacks (`pi-daddy setup --preset auto`, `modelFallbacks`):** `pi-daddy setup --preset auto` inspects configured Pi providers (`~/.pi/agent/auth.json` key names + env var presence, never reading secrets) to pick working `models.{fast,work,strong}` and populate ordered `modelFallbacks` chains (or `--preset session` when none are detected). Supports `open-weight`, `google`, `openrouter`, `deepseek`, `anthropic`, `openai`, `session`, and `auto`, plus comma-separated fallback specs in `PI_ECO_MODEL_*` env vars.
- **Ghostty & Kitty `/dashboard split` support:** `/dashboard split` and `pi-daddy doctor` now support Kitty (`kitty @ launch --location=vsplit`) and Ghostty (macOS & Linux) alongside tmux, WezTerm, macOS iTerm2, and Windows Terminal.
- `pi-daddy setup` and the manual install commands now use the same tested package pins. Previously both installed Pi Daddy 1.0.0, which rejected Principal v6's `build`, `review`, and `debug` agents. For an existing install, apply the pinned `pi install` commands in the quickstart and run `/reload`; no grant changes are needed.

- Install the extension matching the setup launcher and qualified companion versions from one manifest.
- Preserve damaged configuration and custom model overrides, apply preset changes correctly, and report effective tiers.
- Report dashboard save failures before changing live model settings.
- Verify the packed candidate and published baseline, check runtime minimums, and detect weekly release drift.
- Strengthen the portable public-notice verifier with fresh inputs and line-break checks.

## 1.0.2 — 2026-11-25

- Updated `README.md`, `packages/pi-daddy/README.md`, `packages/pi-daddy/CHANGELOG.md`, and `.github/beta-release.json` to document the v1.0 cross-OS Herdr-free architecture, 5-tab side-panel dashboard, `pi-daddy setup`/`doctor`, `ecosystem.json`, `portable-child`, `delegate_tournament`, Smart Auto-Escalation, and `principal-pi-skills@6.x` binding.

## 1.0.1 — 2026-11-25

- Accepted `principal-pi-skills@6.x` 3-phase `principal-agents.json` binding manifests (`build`, `review`, `debug`) alongside legacy v5 manifests so `build`, `review`, and `debug` load cleanly with zero warnings.

## 1.0.0 — 2026-11-24

- **5-Tab Interactive Terminal & Web Side-Panel Dashboard (Herdr-free):** `pi-daddy panel` auto-attaches via per-project locator; `/dashboard split` auto-splits tmux, WezTerm, macOS iTerm2, and Windows Terminal; includes live token/cache%/cost readout, `[s]` steer, `[f]` follow-up, tool toggles, model-tier persistence to `~/.pi/agent/ecosystem.json`, and `[x]` manual escalation.
- **Cross-OS Child Runner (`portable-child.ts`):** enables `delegate` natively on macOS (Apple Silicon & Intel) and Windows while preserving the hardened Linux x64 worker on Linux.
- **Smart Auto-Escalation:** listens for `principal:thrash-detected:v1` (and manual `[x]` escalation) to run 1 surgical rescue analysis pass on `models.strong`.
- **Single Config & CLI Onboarding:** added `~/.pi/agent/ecosystem.json`, `pi-daddy setup`, and `pi-daddy doctor`.
- Removed `herdr-plugin` from published npm `files[]` and coerced empty `context: { mode: "files" }` to `"none"`.

## 0.66.1 — 2026-11-24

- Shipped Herdr-free default localhost dashboard, parallel worktree tournaments (`delegate_tournament`), Tier-1 in-process `quick_review`, fast Cold Diff Review, Windows named pipes, macOS `O_EXCL` `portable-lease.ts`, non-Linux `bounded-read-sync.ts`, `.gitattributes`, and OIDC `publish.yml`.

## 0.64.0 — 2026-11-21

- Reserving a working copy for a delegated writer now stores only the session ID and folder. A task with a bound live session can dispatch Scout or Build without a circular-object save error.

- The Tasks view shows Principal’s delivery outcome, outstanding item and next action when a compatible Principal reports them. Open the row to see its evidence, reported handoff and recent Pi actions associated with the same turn. With Bookie, the report follows the matching selected task and automatic continuation checks respect its Pause and Cancel controls.

## 0.63.0 — 2026-11-20

- With a supporting Bookie, select a task to see its latest observation and control participating operations. The dashboard offers separate pause, cancel, resume and shared and per-owner attempt allowances. Concurrent writes require separate working copies. A successor can release a crashed writer reservation when the original runtime proves launch never began. Cleanup remains visible until an execution owner confirms it. The task view shows the latest meaningful progress alongside heartbeats, failure and partial results, and whether its latest file checkpoint was captured or published. Older Bookie versions retain their existing dashboard data and standalone workflows keep their normal controls.

- Added **Not a separate decision** to the saved-choice menu when the connected Bookie supports explicit corrections. Confirmation retains the original note and records no answer; Decide later keeps the choice open. The action is bound to the current owner, source and exact note revision, shares the answer lock, and reports unconfirmed saves honestly. Older Bookie versions keep their existing controls; no prose-based filtering or automatic correction is added.

## 0.62.1 — 2026-11-19

- `delegate_describe` reports the selected definition's context ceiling, the `none` default and file-input bounds. Files-only reviewers no longer have to infer that summary handoffs are unsupported. Context refusals show valid correction options and distinguish a newly recorded unstarted operation from existing or unavailable records; bound workflows retain their own recovery path. No handoff is silently changed, no permission ceiling is widened, and operation identity/replay protection is unchanged.

## 0.62.0 — 2026-11-19

- Added optional Work mode controls in dashboard Settings and `/work-mode`. Standard keeps current behavior; Ambitious supplies proportionate approach guidance with combinable emphases. Select a session default or one-request override, see active versus next settings separately, and cancel drafts without applying them. Permissions, JEV, models and limits remain independent.
- Captured work-mode guidance follows delegated children and descendants without changing their task or definition identity. Mid-run edits apply later; `/new` starts Standard, and changing mode never replays completed work. Native session metadata supports reload and resume. Local checks verify the controls and propagation; model-quality improvement is not yet established.

## 0.61.0 — 2026-11-18

- Added optional, off-by-default remote LLM hardware telemetry in dashboard Settings. The owner can show observed GPU activity, edge temperature and physical system RAM through configured read-only SSH probes without starting the model. Stopped service, inaccessible probes and unavailable readings stay distinct; GPU allocation and live token rates are not inferred. Probe settings do not reach delegated children or model prompts. Owners that do not advertise telemetry retain their existing Settings layout and keyboard choices.
- Disabling telemetry cancels and reaps the active local SSH process before acknowledging the stop. Normal dashboard close requests the same owner-bound stop; an unreachable or replaced owner reports it as unconfirmed. Shutdown and reload await cleanup, re-enabling cannot overlap a previous probe, and a cancelled sample cannot launch later commands or update the display. Documented how to build and explicitly load a source checkout's dashboard.

## 0.60.0 — 2026-11-18

- Independent upgrades keep the shared ledger readable by released consumers. A completed answer followed by idle timeout is retained without another execution. Bound replay-eligible failures retain exact optional owner evidence for coordinators; no eligibility is inferred when running with an older producer.

- Delegation no longer offers the model a definition whose `allowed-tools` include a tool without a supported child provider. Since 0.57.0 every delegation to such a definition was refused before any prompt, yet its name still appeared among the available agents. Refusals, permissions and `/grants` are unchanged; `/grants` continues to show the definition as blocked with the reason. Keep that work in the parent, or give the definition supported child tools to make it available again; a definition that declares `delegate_all`, `delegate_chain` or `delegate_describe` also needs `delegate`.
- `delegate`, `delegate_all` and `delegate_chain` now give the model a short runtime evidence summary (`"version":2`) instead of each child's complete process receipt. A settled child costs about 170 bytes, or about 225 with a Principal operation ID, instead of about 1.9 KB (3.3 KB with an operation). The summary keeps ok, work, control, final, cleanup and incomplete observation state, any timeout, cancellation, spawn-failure or truncation flag, a bounded reason and the operation ID (or execution ID); for a worker that did not exit normally it also keeps the receipt's cause and signal (`cleanup.receipt.reason` when not `worker-exit`, a non-zero `cleanup.receipt.workerSignal`). Complete receipts are unchanged in the tool result details, which Pi keeps in the session file, and opt-in public capture still records them as `runtimeEvidence`; the runtime settlement journal keeps only a receipt's identity and hash, a stable operation's record its path, and the receipt file is in the OS temporary directory. If you parse the model-visible block, accept version 2 and its new introduction, and read receipts from the details or the capture instead. Principal's coordinator texts that ask the model for the "identity-bound receipt" must change when Principal adopts this release: a Principal phase now sees `cleanup.state=settled` and its operation ID, not the receipt (Daddy reports settled only with a matching receipt, and Principal's `complete` rechecks the execution identity).
- A governed child can now call `scout_research` when its definition and grant name it and it uses the parent's own provider and model: the parent Pi session runs the call under its own permission prompts and returns the text to the child, fenced as untrusted evidence. This makes Scout's `scout-public` definition delegable on Pi versions whose tool calls can run other tools. It is a new path for a sub-agent to use the parent's authority, so it is narrow: only tools on Daddy's fixed allowlist qualify (currently `scout_research` alone); a delegation that names another provider or model, or whose model is not known, is refused before launch and the refusal says why, and after `/model` in the parent a running sub-agent's next call is refused; arguments and results are size-limited, other tool details are not forwarded, a child cannot pass the tool further down, and calls stop when the child ends. The research runs with the parent's model, credentials and Docker, and Scout saves the brief under the parent session, where it becomes the parent's latest saved research. Bookie memory tools stay parent-only. To use `scout-public` from a sub-agent, delegate without a different `model`; set `PI_DADDY_PARENT_TOOLS=0` to keep the previous refusal. Restart Pi after updating.
- `delegate_describe` now binds the `definitionId` it returns to that agent for the rest of the Pi session. A later `delegate`, `delegate_all` child or `delegate_chain` step that names the agent without `definitionId` uses it, so the ID no longer needs copying; a supplied `definitionId` still wins and is not remembered. If the definition changed since it was described, for example after editing a skill and running `/reload`, the call is refused before anything starts: describe the agent again. Principal phases still need a describe (or the ID) first. `/new`, resume, fork and tree navigation forget what was described. Tool result details carry the ID used and its source (`definitionBinding`, with `source` `supplied` or `remembered`); the ledger schema is unchanged.
- A delegation's `operation_id` request now covers the selected definition's `definitionId` rather than whether the call supplied one, so an identical retry stays the same request after a `delegate_describe` or tree navigation, and a definition that changed, even only in its frontmatter, is a different request. A completed ordinary operation retained before this release without `definitionId` can still return its exact historical result through the old request digest, without starting another child. The result explicitly says the old full definition identity was not recorded. Changed recorded inputs, active or uncertain operations and foreign workspace/owner records do not qualify. Operations retained with a `definitionId` (every Principal phase) or without an agent keep matching.
- A session that delegates no longer looks cheap: `delegate`, `delegate_all` and `delegate_chain` report their sub-agents' observed model usage to the Pi session that delegated, so its usage totals, footer and cost include them (on Pi versions that record tool-result usage, including 1.0.4 and 1.5.2). Each model call is counted once, also when a sub-agent delegates further. A sub-agent whose usage could not be read adds nothing, and the result details (`childUsage`) say how many were measured and unmeasured and, in `cost`, what the reported usage cost. Pi also adds the usage of a `scout_research` call the session ran for a sub-agent to that same delegation result, as the session's own usage; the dashboard's child usage line counts `cost`, so it does not show that call as child usage. A child that fails or times out still reports what it used, and so does a delegation that stops with an error after its sub-agents ran, such as a critical-assurance block or a chain stopped at a later step; the error text is unchanged. A reused operation reports nothing again. A sub-agent stopped while its own delegation was waiting counts that delegation as unmeasured, and a figure no delegation could plausibly reach (over 1e13 tokens, $1e8 or 1e7 executions in one value) is counted as unmeasured instead of added. Lifecycle records and `pi-daddy report` still hold each sub-agent's own usage; the report and the dashboard's ledger view now say it is already in the delegating session's totals. Compare the two, do not add them.
- A delegated child whose tools only read (`read`, `grep`, `find`, `ls`, plus any context handoff), such as an `investigate` definition, is now run once more automatically when its first attempt fails without answering: it exited without a final answer (a crash, or a process killed from outside the tool call, for example by `kill` or the OOM killer), timed out, could not start for lack of system resources, or its model request failed. The second attempt has the same task, definition, model and context, a fresh process, and only the time left before the first attempt's deadline. It happens at most once and only when the parent's tool call did not cancel the child, its cleanup settled, no approval was spent on it, it has no `operation_id` and it runs as a subprocess (not in a Herdr pane); everything else still stops and reports the failure. The evidence summary says `"retry":{"attempts":2,"firstFailure":"…"}`; the result details keep the first attempt complete, the existing result details link the second execution to the first without changing the shared ledger contract, and both attempts' model usage is reported to the Pi session that delegated. A failure with an `operation_id` that would otherwise have been retried is not retried by Daddy but returned with `"replayable":true`, so the coordinator that owns the operation can retry it once under a new one; Principal does. `delegate_describe` (`replaySafe`), `/grants` and the startup summary mark replay-safe definitions and say when this session does not retry them (Herdr executor, retry switched off, operation-bound delegations). Set `PI_DADDY_REPLAY_RETRY=0` to turn the retry and the `replayable` mark off. Released ledger readers remain compatible; retry linkage stays in result details.

## 0.59.1 — 2026-11-17

- Startup no longer reports unobserved extension tools as missing packages. It shows that tool availability is still being checked and refreshes the summary after the first native tool inventory, including after `/new`.
- A tool available to the parent Pi session is not automatically available to a delegated child. The summary now identifies unsupported child delivery and directs that work to the parent; grants, gates and child-provider restrictions are unchanged.
- Added reproducible narrow/wide terminal fixtures for current work, genuine permission requests, saved open choices, memory topics and partial research. These check the actual renderer without model calls; human usability and live producer health still require their own observation.

## 0.59.0 — 2026-11-16

- Compatible workflow extensions can inspect an exact older operation after an update or `/new` without adopting its owner or repeating work. Saved finals retain their original evidence; a confirmed pre-launch stop remains distinct from missing or interrupted records. Current access and cleanup are checked separately, and absent history never authorizes a retry.

- Delegation now distinguishes a missing agent name from a stale definition. Copy the `delegationArguments` returned by `delegate_describe` together, then add the task. Invalid definition arguments are checked before admission, so correcting a malformed batch does not consume earlier operation IDs.
- Overview distinguishes **Pi turn ended** from completed child work. Failed actions remain visible in Activity; ending a reply does not claim that the last workflow action succeeded or create a request for your attention.

## 0.58.0 — 2026-11-16

- Overview separates **Memory** and **Research**, with useful saved topics from compatible Bookie and Scout versions. Select a row and press Enter to browse summaries, findings and gaps; exact source references stay under source details.
- Status refresh no longer depends on an open choice. While the dashboard is visible, compatible producers perform bounded metadata checks without starting research or model calls. Expired, disconnected and failed checks explain their state and last update; they do not claim readiness or expose stale content.
- Research availability and saved findings remain distinct: a Docker problem does not erase earlier useful research, and partial findings retain their gaps. Older producers retain their existing status display until they support the new inventory contract.

## 0.57.0 — 2026-11-13

- A child now asks once for its exact outstanding permission set. Allow once, allow for this session, project approval, denial and cancellation keep their existing scope; changed instructions, tools, project or expiry explain why approval is needed again.
- Bookie memory explicitly shows when automatic access is paused by Auto OFF. Settings distinguish current-session choices from launch defaults; this does not enable Auto or restore memory permissions.
- Requests for child tools without a supported child provider now refuse before permission prompts or launch. A parent extension, MCP or SDK tool being visible does not establish child availability. Keep that work in the parent or use a definition with supported child tools; independent valid fan-out siblings still run.
- `delegate_describe` and child instructions now include trusted selected-definition locations and, for verified Principal bindings, the selected package root. Relative resources can be located without rediscovering packages; their contents are not loaded or verified, and tool/skill permissions remain unchanged.

## 0.56.3 — 2026-11-13

- Delegated task and command text no longer appear in the native ownership helper's command line, preventing accidental cleanup matches caused solely by that text. Helper metadata and each worker's own argument contract remain unchanged; continue stopping services by their exact owned process handle. Interrupted work still needs a verified complete final; a zero exit code and settled cleanup do not establish success.

## 0.56.2 — 2026-11-13

- Activity and in-progress labels now explain Bookie memory, Scout research, skill authoring/evaluations and optional JEV advice in plain language. Labels use fixed tool and action descriptions; private queries, note contents and source links stay out of the dashboard. Results and permissions are unchanged.

## 0.56.1 — 2026-11-11

- Native Pi questions now appear under **Needs your input** while waiting. Answer or cancel in the main Pi chat; the row and Herdr waiting indicator clear when the dialog closes or the session changes. Informational panels, saved open choices and earlier failed attempts do not become new attention requests. Restart Pi after updating.

## 0.56.0 — 2026-11-10

- Select a saved question in **Open choices** to review its alternatives and any supporting recommendation. Pick an option or write your own answer, then save in Bookie. **Decide later** keeps the question open.

## 0.55.0 — 2026-11-10

- With compatible Bookie project memory, Overview and Tasks show saved choices under **Open choices**. You can return to these choices after `/new` in the same folder with Auto on.

## 0.54.1 — 2026-11-10

- In a saved interactive Pi session, `/new` in the same folder opens a fresh parent session. The new session can connect its dashboard and access the folder’s Bookie notes when its own Auto setting is on.

- Overview and Tasks ask for attention only when Pi is waiting for your permission, input or decision. Earlier failed and refused attempts appear with finished tasks. Dependency waits and unconfirmed outcomes have their own headings.

## 0.54.0 — 2026-11-09

- With Auto on in a trusted parent Pi session, compatible Bookie versions can remember routine notes for the current folder. Overview shows **Bookie memory · Ready in this folder** when Bookie confirms access. Turning Auto off withdraws it immediately.

## 0.53.3 — 2026-11-09

- When you press a JEV setting twice, the dashboard opens one dialog and clears the reminder as soon as the parent Pi session closes it.

## 0.53.2 — 2026-11-09

- Settings groups JEV separately from permissions, child timeouts, startup limits and capture. Usage, provider details and the hint threshold sit under their controls, including in narrow side panes.

## 0.53.1 — 2026-11-09

- A freshly connected dashboard tells you where to start your first task. Opening a standalone dashboard still shows setup guidance.

## 0.53.0 — 2026-11-09

- Start the parent session with its selected tools and agents ready to use, respecting existing grant choices. In a supported Herdr workspace the bundled dashboard can open automatically.
- Edit the JEV call allowance, model, storage choices and optional tool hints from Settings when supported by Skill Harness. The dashboard shows the limit and used count; the parent Pi session owns paid-call and storage choices.

## 0.52.0 — 2026-11-09

- Open Overview for decisions, live tasks, recent finishes and tool availability. Tasks shows the full list. Related activity events are grouped, and saved results have readable names.
- Delegating models can supply a short public task description for the dashboard. Exact source records remain in details.
- Permission requests show the access being requested and how long a choice applies. The full task brief is available on demand.

## 0.51.0 — 2026-11-09

- The dashboard groups navigation, status and work waiting for a decision. Move between tasks to preview the selected one when space permits. In smaller panes, press **Enter** to open its details.
- Open a Bookie handoff from **Now**, **Work** or **Reviews** to see the parent Pi command and which output to choose. The review reference identifies the exact saved output for the settled task.
- Press **r** for a session recap or **x** in a Bookie review to inspect its source. Press **Esc** to return to the same item.

## 0.50.0 — Unreleased

- Recognize the public `pi-bookie` package and retain legacy Bookie names in version observations.
  Reload Pi after updating Daddy; suggested npm pin commands keep the selected package name.

- Keep private lifecycle state out of dashboard owner replies by emitting only the public session and
  directory identity. Restart Pi after updating; circular internal state no longer breaks serialization.

- Inspect routing with `/grants workspace <id>`: distinguish saved acceptance, current grant/pin,
  pending activation, moved/removed destinations and invalid worktrees. The dashboard retains a bounded
  last-observed result; candidate, approvals and execution checks remain at dispatch.
- Use Pi's selected working directory for existing root grants and runtime defaults at startup/reload.
  Explicit grants keep precedence; descendants with missing inherited grants no longer fall back to a
  local root store. Acceptance still requires a new root session to establish a new pin; reload never repins.


- Prepare default activity storage during awaited session startup so later log/content writes do not
  alter a product snapshot taken before `/grants init`. Preserve existing ignore rules, settings and
  unrelated files; tracked or insufficiently excluded runtime paths report observation unavailable.
  Custom locations retain their policy, and marker-free non-Git use does not require Git.

- Report settled prior-generation tasks as unclaimed after safe exclusive takeover, without changing retained attempt provenance or bypassing explicit claim and admission checks. Recovery-only, running and uncertain ownership remain non-free.


- Avoid repeating full selected-work-map scans for exact read-only owner observations when a trusted client supplies a separate current read-authority guard; all execution and mutation guards remain full.


- Keep initiative dashboard refresh display-only with bounded last-observed facts and unchanged timestamps.
  Remove a duplicate selection callback while retaining the coordinator's bound authority/generation checks.
  Optional display no longer repeats work-map validation during selection or execution controls.

- Retain optional exact neutral effect targets/outcomes with explicit operator-attested or owner-verified provenance.
  Unknown outcomes do not reconcile effects; current target observations stay separate from historical targets
  after goal/plan changes. Recovery returns the original attempt's exact receipt outcome, without registry inference
  or task acceptance. Old outcome-less receipts remain readable without invented upgrade status.

- Add optional one-host initiative ownership for trusted selected work maps. Exact task association feeds the
  existing durable operation admission; current grants and workspace leases remain required. Interrupted or
  external-effect-unknown work blocks takeover rather than becoming a silent retry. Add recovery-only selection
  and exact owner-verified receipt reconciliation without treating process settlement as external success.
- Show bounded initiative observations and improve narrow dashboard word wrapping, attention summaries and
  visible page scrolling. These observations never approve work or grant authority.

- Add six bounded current-session dashboard views, shared compact/expanded selection, live metadata with capture off, and optional owner-bound producer status contributions. Stale/disconnected data stays explicitly historical; exact evidence identities do not load payloads, and review observations confer no execution authority. Models/Versions shortcuts and old-owner compatibility remain.
- Show pending/applied/refused/unconfirmed control effects, reject stale owner snapshots, and recheck the owner across awaited settings reads. Display metadata caching is bounded; redraws create no durable records or provider calls. Add safe typed artifact-read failure codes without changing legacy reasons.

- Add an optional trusted retained-artifact hint/list/read bridge and bounded current-owner enumeration. Missed notifications are recoverable without dispatch; consumer failures cannot alter a published result. Historical reads require independently rechecked consumer authority.

- Retain stable-ID attempt admission and exact visible results in private producer manifests, independently of optional diagnostics. Same-session restart resolves historical evidence without redispatching an interrupted or completed attempt; changed requests remain conflicts. Historical reads are bounded and identity checked, and never grant live authority or task approval. Partial and failed outcomes remain explicitly distinct.
- Add root-exported artifact readers, owner-bound `pi-daddy:operation-history:v1`, optional live `operation.artifact` references and small Pi custom entries for downstream consumers. Principal retains its engineering policy; its existing binding is isolated without changing ordinary inline roles.

## 0.49.5 — 2026-11-03

- Retain native `not-started` operation evidence for non-approval admission-preview refusals, including missing workspace authority. Previously these refusals could leave a prepared coordinator attempt without a native operation record. The original typed refusal still throws; duplicate and conflicting IDs never overwrite an existing execution. After correcting authority, use the coordinator's explicit retry rather than redispatching the terminal ID. No permission or Auto setting changes.
- Distinguish an absent operation record from unavailable owner status in the status bridge diagnostic. Absence is not proof of no execution. This prevents future preview-refusal gaps; it does not recover historical missing records or failures before preview completion. Keep such attempts blocked pending qualified native evidence; do not fabricate a settlement or replacement ID.

## 0.49.4 — 2026-10-27

- Show Pi custom-triggered runs as `Extension turn`, with their custom message type in details and their own starting text under the existing content-retention policy. They no longer create blank user turns or borrow queued user input. User turns and governed child authority are unchanged. Restart Pi after updating; this fixes attribution and does not by itself qualify every newer Pi integration.
- Detach failed root observations so later tool events cannot be attributed to a previous completed turn or create a phantom user turn. Native string custom types, including empty and longer identifiers, remain supported within the existing event-size limit.

## 0.49.3 — 2026-10-10

- Show approval-only grant previews as `AUTO` when session Auto is on instead of misleading `BLOCK` rows. The status reads the same observed Auto state as the header; unavailable policy and genuine refusals remain blocked. Preview never acquires permission, and actual delegation still rechecks live Auto and execution conditions.

## 0.49.2 — 2026-10-10

- Show the selected JEV provider/model, transport and shared local data root in dashboard Settings when the owning Harness reports them; older Harness versions remain compatible. Update both packages and restart Pi to see the selected route.
- Refresh the JEV consent notice after the parent finishes or dismisses the dialog, instead of leaving a stale completion instruction on screen.

## 0.49.1 — 2026-10-10

- Fix standalone diagnostic export failing when Pi host peers are absent. Retention validation is dependency-free; no resolver hook or separate TypeBox installation is needed. The packaged smoke test now performs real offline exports and verifies filtered hashes, evidence gaps and unchanged source files.

## 0.49.0 — 2026-10-09

- Add a compact dashboard Settings view (`s`) for session Auto, JEV activation and child wall/idle timeouts. JEV uses the parent Pi paid-call and LoRA-storage dialogs; Auto cannot answer them. Timeout changes apply to future children. Depth, active-descendant and per-call limits remain visible startup settings. Update all ecosystem packages and restart Pi.
- Retain exact settled child finals in a bounded session-owned in-process store for Principal report completion. Socket status stays identity-only; stale sessions and unavailable captures cannot supply reports.
- Add offline `pi-daddy diagnostics export <selection.json> <new-directory>`: explicit selected sources, content deduplication, source/object hashes, visible session projection, private permissions, and an inventory of missing evidence. Known reasoning/environment/credential fields are omitted; free-text scanning remains heuristic. Nothing is uploaded or designated for training.
- Observe native transcript files after execution instead of recording a guaranteed pre-spawn missing-file observation. Existing evidence and genuine retention gaps remain visible.

## 0.48.3 — 2026-10-09

Restore Pi's live native interface inside governed Herdr child tabs: initial task, live tool calls/results, and final answer. Ctrl+O expands tool output. The view consumes other user input after session start; task changes and cancellation stay with the parent. Update pi-daddy and restart Pi; existing running children keep their original executor.

A dedicated inherited event channel keeps exact native final/session checks independent of terminal rendering. The same native owner gates startup and reaps descendants. A settled retained tab contains output, not a live authorized child. Reset the terminal title after normal settlement. Herdr can retain a cached unknown Pi sidebar entry after our lifecycle source is released and all owned processes have exited; observed on servers 0.8.2, 0.9.0 and 0.9.3. Native receipts and process checks remain authoritative; a newer release number does not guarantee sidebar removal. A killed launcher can leave the last terminal title visible.

Suppress reasoning in the rendered UI without changing model context or native session files. Preserve headless permission behavior for descendants and existing Pi project-trust policy, so the viewer cannot wait on unanswered local approvals or silently approve an unknown project.

## 0.48.2 — 2026-10-09

Restore governed children in Herdr's native agent sidebar. Active entries show the role, and tabs are named for that role instead of all using the same generic label. Update pi-daddy and restart Pi to use the fix.

The pane launcher reports activity through Herdr's existing lifecycle API and releases its own entry after process settlement. A matching native receipt lets the coordinator clear an entry if the launcher dies. Retained output tabs remain inspectable without falsely showing a running child. Display failures do not alter permission checks, native cleanup or task results.

## 0.48.1 — 2026-10-09

Use Herdr's live structured CLI compatibility status instead of requiring exact client/server release 0.8.2 and private protocol 20. Compatible mixed releases can delegate in separate tabs; incompatible or malformed status still refuses. Require a successful actual tab-list response before selecting Herdr. Native ownership, final validation, cancellation and cleanup receipts remain unchanged.

The isolated live qualification fixture supports separate client/server binaries and an explicit Pi CLI, including retained tabs and direct cancellation of a worker with a detached descendant. All 44 live checks passed across Herdr 0.8.2/Pi 1.0.4, Herdr 0.8.2/Pi 1.1.0, Herdr client 0.9.3/server 0.9.0/Pi 1.1.0 and Herdr 0.9.3/Pi 1.1.0 on Ubuntu WSL2 with Node 24.19.0.

## 0.48.0 — 2026-10-09

- Admit a stable operation only once across the live delegation tree. Duplicate single/batch/chain requests return an execution reference; changed requests conflict and completed mutations never replay. Expose session-bound operation status and actual execution workspace to deterministic coordinators.
- Show last observed tool activity, elapsed silence and actual recorded working directory in the dashboard. Preserve normal native nested-tool permissions and cancellation; governed child Codemode remains refused.
- Preserve the active native branch in diagnostic retention when the executor qualified the final and the complete session bytes still match. New manifests use schema 2.1 with explicit `pi-captured-final` provenance; update strict 2.0 readers. Historical records stay readable, and truncated or changed files remain incomplete.

## 0.47.1 — 2026-10-09

- Clear each terminal row when the dashboard changes views or redraws shorter text, so previous task/history text cannot remain beside Versions or other rows. Unchanged frames still avoid redraws. Update Daddy and reopen the dashboard to use the fix.

- Read schema-valid supplemental ledger facts, including Auto mode session changes, without falsely reporting corruption. Existing ledger bytes, integrity checks and approval counts are preserved.

## 0.47.0 — 2026-10-09

- Add an explicit session Auto permission switch in the dashboard and `/grants auto on|off`, with `PI_DADDY_AUTO_MODE=0|1` setting the startup default. Descendants consult the live owner for every new admission; OFF prevents future automatic admissions without canceling already admitted work or revoking manual approvals. Reload retains the choice, new sessions reset it, and unavailable control refuses automatic approval.
- Put current work and actual pending approvals first in the terminal dashboard. Add keyboard navigation, focused details, a compact model view, collapsed history, resize-aware rendering and acknowledged Auto controls.
- Show loaded versus installed ecosystem versions, package sources and explicit native Pi update commands. Old extensions report an unknown loaded generation rather than borrowing the version on disk.
- Bound retained stdout/stderr snapshot growth using geometric checkpoints and a final bounded snapshot. Running captures indicate a not-yet-checkpointed suffix; a crash may omit that suffix. Recovered native-session reads no longer leave a false current-content-unavailable flag. Existing archive files are not removed.
- Record automatic admissions distinctly as once-only `approvalSources: auto`, plus session Auto changes. Schema-pinned current-record consumers must update their pin; historical ledger readers remain separate. JEV and LoRA consent are unchanged.

## 0.46.1 — 2026-10-08

- Correct activity prompt/final attribution across consecutive root turns using Pi's actual hook order. Finalized message transformations are observed within the current turn; steering and canceled turns cannot seed the next task.
- Interactive approvals now wait for the human by default. Explicit `PI_DADDY_APPROVAL_TIMEOUT` deadlines still work; expiry, dismissal and caller cancellation remain refusals with distinct outcomes and retry guidance. The published ledger `gateOutcome` enum adds `expired` and `aborted`; schema-pinned consumers must update their pin.
- Show effective child wall/idle deadlines and diagnostic retention settings in `/grants`. Existing child defaults remain unchanged. Document a single-launch private native-session/diagnostic opt-in, separate from JEV/LoRA consent.

## 0.46.0 — 2026-10-08

Qualify owned Herdr execution on Linux x64 with client/server 0.8.2 and protocol 20. Native ownership gates execution and independently reaps descendants after coordinator, launcher or server loss; final answers use the same Pi 1.0.4 settled/persisted checks as captured execution. Add a durable session settlement journal and trusted runtime snapshot bridge for one-shot Principal resume. Unsupported versions refuse without backend substitution.

Newest first. **Breaking changes are marked and say what to do about them.**

This file exists because the README had grown ninety lines of stacked version banners before a reader
reached what the package _does_ — churn documentation in front of product documentation. The banners are
the record of how the package got here and are worth keeping; they are not worth reading first.

> **0.13.0 is the first PUBLISHED release.** Every version below it was developed in this repository and
> never shipped to npm, so if you are reading this as a new user, **none of the breaking changes described
> below can have affected you** — there was no earlier version to install. They are kept because they are
> the record of how the package arrived at what it does, and because the reasoning behind each one is
> usually the clearest statement of why the current behaviour is what it is.

## 0.45.0 — opt-in exact public evidence capture (2026-10-08)

- Add operator-only `PI_DADDY_PUBLIC_EVIDENCE_DIR` for local captures of exact public definition/delegation returns, with compact hash-addressed manifest references in model-visible content. Default behavior and retention remain off; existing authored content, result details, error states, typed exceptions and chain handoffs are preserved.
- Retain immutable selected-source bytes only when opted in, and bind observed definitions to the exact planner context. Capture the dispatched body separately, preserve original requested identities and ordered native receipts, and keep skipped/missing outcomes explicit. No task arguments, private session reasoning or hidden details are collected.
- Require an existing canonical private Linux root and use bounded exclusive durable writes. Capture failure returns a visible failure status without changing the execution outcome or retrying work. The opt-in is stripped from captured children. These references establish byte integrity, never review approval, task acceptance or new authority; the native ledger schema is unchanged.

## 0.44.4 — model-visible execution evidence (2026-10-07)

- Add a versioned runtime evidence block to the model-visible result of `delegate`, `delegate_all` and `delegate_chain`. Pi provider conversion sends tool content, not UI-only details; coordinators can now inspect the actual terminal identity, final hash, captured-process cleanup receipt, observation state and terminal flags without reading private sessions. Authored final text and structured result details remain unchanged.
- Keep missing or unknown evidence explicit, and preserve each returned child/step separately. Process settlement does not establish task acceptance or disposable workspace cleanup. Chain tasks still receive only the previous authored final; the evidence block is returned to the coordinator. No prompts, private reasoning, raw diagnostics or retained-session contents are added to the projection.

## 0.44.3 — exported ledger capability grammar (2026-10-07)

- Derive the published ledger schema capability namespaces from the runtime source, so actual `context:files` and `context:summary` grants validate. Regenerate the production-builder fixtures and hash chain. Consumers pinned to an older schema must explicitly update their pin; runtime authority and record bytes are unchanged.

## 0.44.2 — installed extension-loader proof (2026-10-07)

- Exercise the packed `grants.ts` extension through Pi 1.0.4's real resource loader in an isolated managed-package layout. The release smoke now proves that host peers produce no diagnostics and that the initial activity tool and `/grants` command register, and moving a host package back into `dependencies` triggers Pi's warning.
- Correct the runtime documentation: host packages are wildcard peers, while development and release qualification remains pinned to Pi 1.0.4.
- Keep standalone help, version and report commands usable when Pi-managed installation omits host peers. Standalone `init` now refuses with the `/grants init` remedy instead of failing at module startup.

## 0.44.1 — Pi 1.0.4 extension-loader compatibility (2026-10-07)

- Declare Pi and TypeBox as wildcard host-provided peers and retain the qualified versions only as development dependencies. Pi 1.0.4 can now supply its single runtime copies without extension-loader warnings or duplicate modules.

## 0.44.0 — stable release (2026-10-07)

- Rebuild the native helper using a SHA-pinned Zig/static-musl toolchain, retain exact source/artifact/license
  provenance, and have CI reproduce every output byte. The loader verifies the held executable against its generated
  JavaScript constant; the checksum sidecar is no longer runtime authority. Ship the corresponding musl and Zig notices.
- Reject invalid native control/status descriptors and unsupported child enumeration before admitting a worker;
  treat control-read failures as owner loss, validate numeric bounds, send TERM once per unreaped child, and preserve
  the original stop reason during hard escalation. Startup uses the caller's timeout/deadline, retaining late valid
  ownership evidence without reopening a cancelled worker's start gate.
- Recheck retained reservations against their original durable receipts before single, parallel and chain dispatch.
  Exact later settlement proof releases capacity once; missing or mismatched proof remains retained, and the original
  failed/unknown result remains unchanged. Use `delegate_all` for independent parallel work.
- Compare streamed/persisted messages structurally: object-key order is irrelevant, array order and every value remain
  binding. Share a final-output conformance table with skill-harness, preserving text bytes without invented separators.
- **Breaking — explicit package support:** require Linux x64 and exact Pi 1.0.4 in package platform and peer metadata.
  Other platforms or Pi versions must retain their previously qualified runtime until separately qualified.
- Clarify the original candidate's removed monetary/advisor/model automation and passive-cost JSON breaking changes,
  with migration guidance and version-scoped changelog entries.

## 0.44.0-rc.1 — captured delegation qualification (2026-10-07)

Release candidate for review, not a stable or npm publication. Use the immutable candidate tag for source review.

- **Breaking — delegation bounds:** budget now caps active descendants through disjoint subtree reservations, alongside
  depth and per-call limits. Settled children return capacity; uncertain cleanup retains it. A single child
  conservatively reserves the available subtree, and active ownership survives extension reloads.
- **Bounded input and approval handling:** retain cleanup failures on the original owner, guard manual history
  reads, and time out approvals without weakening their authority. Named approval revocation uses the pinned
  selected definition; `revoke --all` remains available without resource acquisition.
- **Captured execution contract:** qualify Pi 1.0.4 JSON settlement against the exact persisted current turn and
  active branch. Preserve complete final text and expose work/final/cleanup/observation states independently.
  Failed children return native error results with available evidence; optional recording failures preserve work.
- **Cleanup:** use the packaged Linux x64 subreaper and execution-bound durable receipts. Unknown subtree cleanup
  retains capacity and quarantines workspace reuse; preserve the referenced ownership directory as evidence.
- **Breaking — platform/backend support:** the package now declares Linux x64 only. macOS, ARM64 and native Windows users must remain on their previous qualified release; this candidate has no qualified executor there.
- **Breaking — staged backend release:** governed Herdr execution refuses, even when its server answers, until parity is
  qualified. Explicitly set `PI_DADDY_HERDR=0` for captured execution; there is no fallback after selection.
- **Required handoffs:** block dependent chain steps when the complete prior final exceeds the handoff limit.
  The completed step and its full result remain available; no tail-only handoff is promoted to complete.
- **Selected Principal resources:** bind the native phase to selected inline and delegated bytes, hash and exact
  package manifest, use `delegate_describe` to obtain the required definition identity, and pin it until reload.
  Missing, moved or tampered marked Principal resources refuse rather than becoming ordinary inline definitions.

- **Breaking — removed automation:** remove monetary execution gates, external advisors and the automatic first-delegation model chooser. Configure provider-side spend controls if required, and select models/thinking manually. Recognized
  legacy settings and cost arguments are inert; manual model edits, permission approvals and retained historical
  usage remain. Pi 1.0.4 argument preparation validates active arguments after removing the retired cost override.
- Live complete episode cost is explicitly unavailable in the session dashboard; historical usage remains in reports.

### Passive cost coverage

- **Breaking — report JSON change:** row/group/total cost and episode-cost percentiles may be null when coverage is incomplete.
  Use observedCost for the known subtotal and costCoverage for complete/partial/unavailable status. A reported zero
  remains zero. Cost coverage concerns recorded child executions only; root and unrecorded work are not measured.

### Surviving guard repairs

- Treat damaged or oversized runtime/resource settings and package metadata as failures, not missing defaults.
  Bounded reads reject FIFOs and malformed UTF-8; unresolved cleanup stays attached to the operation and session owner.
- Pruned handoffs carry only the active Pi branch and shared ancestry. Unavailable input is labeled incomplete.
  Named file handoffs require Linux held-descriptor confinement proof and refuse when it is unavailable.
- Approval timeouts accept absent (120 seconds), literal 0 (unlimited), or canonical whole seconds 1..2147483.
  Fix malformed values before requesting a new prompt; existing authority remains usable.

## 0.43.1 — Pi-only documentation refresh (2026-09-29)

- Refresh `README.md`, `AGENTS.md`, the package README, and the ledger-record contract README against the shipped
  initialization, privacy, model, outcome, workspace, executor, CLI, and compatibility behavior.
- Remove obsolete Claude-specific formatting policy and describe Pi as this repository's only supported agent
  workflow; retain ignore guards against accidentally committing assistant-specific scratch state.
- Extend documentation drift checks to verify the published contract's file references and root workspace commands.
  No runtime behavior or default changed.

## 0.43.0 — episode outcome labeling (2026-09-29)

- PR #85 adds `pi-daddy outcomes`, which reads Git history for `Pi-Episode` trailers and appends `episode_outcome`
  ledger records covering survival on the default branch, reverts by name or inverse diff, CI state via `gh`,
  amendments, and operator corrections.
- `pi-daddy report` now fills its outcome column from those records.
- The dashboard ledger reader now validates every known record kind before skipping kinds it does not render, and
  skips unknown future kinds instead of throwing. No default changed.

## 0.42.0 — model-attributed usage records (2026-09-29)

- The first delegation now prompts once to keep or change child model and thinking defaults for the session;
  `sessionModelPrompt: never` skips the prompt.
- The dashboard now shows the `/grants models` table and read-only episode cost/ceiling; model and thinking edits use
  the owning session's in-memory override path and produce the same `session_config` ledger event.
- Definitions and global defaults in `.pi/pi-daddy/settings.json` may select child model and thinking, with explicit,
  session, definition, global, and pi fallback provenance recorded and shown by `/grants` and `pi-daddy report`.
- Episodes now warn at half of their provider-reported USD cost ceiling and gate at the ceiling (default `$5`,
  configurable as `episodeCostCeiling`); direct children pause for one operator decision, while Herdr stops.
- `pi-daddy report` now joins the project grant and activity ledgers into episode-level Markdown or JSON, with
  date/definition/model filters, grouped usage, range totals, and `Pi-Episode` commit attribution.
- Capability and lifecycle records now stamp the complete definition `SKILL.md` hash and, when exposed by an
  installed package, its version, so measurements identify the definition version they ran under.
- Governed children now receive `PI_DADDY_EPISODE`, `PI_DADDY_DEFINITION`, and `PI_DADDY_EXECUTION`; lifecycle
  records name the exported variables so work produced outside pi-daddy can be joined back to its execution.
- Child lifecycle records now include the resolved provider/model, effective thinking level and its source, nullable
  provider-reported token dimensions, and the current turn's compaction count when the session file is readable.
- Advice records now include the resolved advisor provider/model and nullable token dimensions reported by the
  Decisions endpoint. The endpoint does not expose an effective thinking level, so that field is recorded as null.
- The ledger-record v1 governance schema accepts the new lifecycle fields additively; retained records remain valid.

## 0.41.1 — context handoff bounds in delegate schemas

- The `delegate`, `delegate_all`, and `delegate_chain` schemas now tell models that context handoffs accept at most
  16 file paths and 1–50 turns, with the current 20-turn default. For agents that can inspect the same workspace,
  the schema recommends omitting embedded file context; an oversized request now gives the same recovery explicitly.

## 0.41.0 — episode identity, child usage, and explicit advisor task egress

- Enabling and keying an advisor now sends only a structural task digest by default. Raw task text additionally
  requires `PI_DADDY_ADVISOR_TASK_EGRESS=raw`; each advice record names the mode, and raw mode warns once per process.
- Every new governance ledger event and activity-timeline event carries one stable `episodeId` minted by the root
  session and propagated to descendants. The field is additive: retained records without it remain valid.
- Terminal child lifecycle records include aggregate token and cost usage read from the child's pi session file
  before temporary session cleanup. Transcript content is not copied into the ledger.
- Advice records carry the governed child's `executionId`, so chosen effort and pruning advice join to the child
  they affected. Advisor input state remains excluded from the ledger.

## 0.40.1 — a `context:` capability could not be written to the ledger, so delegation was denied

**A session whose grant held any `context:` id could not delegate at all.** Reported from a live session:

```
delegation refused: grants: ledger write failed, denying — TypeError: invalid ledger v3 event:
capability decision requested must contain capability identifiers
```

`ledger-identifiers.ts` kept its OWN copy of the capability namespaces, and ADR-0078 added `context:` to the
kernel's list without it. Every capability-decision event validates six capability arrays with that predicate,
and a ledger write that throws denies the delegation — so the whole namespace took delegation down wherever it
appeared, and the message named neither the namespace nor the list.

0.40.0 widened it rather than causing it: held-back definitions began contributing `context:` ids to the
generated grant, so far more sessions carry one. Anyone whose skills declare a handoff mode was affected from
0.33.0 onward.

**The ledger now derives its namespaces from the kernel's list** instead of restating them, and a test asserts
every namespace the kernel defines is a valid ledger identifier. Adding a namespace without the ledger following
now fails.

This is the same shape this package has spent a session finding: one rule, two spellings, the guard on the
quieter one. A validator that restates what it validates is that shape with a ledger behind it.

## 0.40.0 — the file-writing tools are gated, and a held-back definition keeps its context modes

**`tool:write`, `tool:edit` and `tool:edit-diff` join `tool:bash` and `context:fork` in `DEFAULT_GATED`**, by
operator decision after 0.39.0's review measured why. A governed child holding `tool:write` used pi's own
`write` to rewrite the operator's stored grant, widening it from `tool:read` to `tool:bash`, and to write the
record that decides which workspaces are routable. `write` resolves a path against the cwd and writes it with no
check that the result is under the cwd; its schema says "relative or absolute". So it reaches every
operator-state file on the same account, which is where `bash` reaches, by a shorter route.

`edit` and `edit-diff` are included because they share that unconfined resolution. Gating `write` alone would
have been a control with a hole its author already knew about: `edit` needs the file to exist, which is no
protection for a grant store that does.

**What it costs, accepted deliberately.** Most useful delegations write something, so they now ask once until an
approval is banked. R-25 is about exactly that fatigue. `PI_DADDY_GATED` remains the escape hatch, and an
explicitly empty value gates nothing.

**The unit suite barely noticed, which was the more useful finding.** Nearly every delegation test sets
`PI_DADDY_GATED` explicitly, so adding three ids to the default failed exactly one assertion — the one that
restates the list. Three integration tests against a real pi process caught the rest. A default nothing drives
is a default nobody is testing, so there is now a test that plans a real delegation with the variable unset.

**A definition held back for needing a withheld tool now contributes its `context:` modes to the generated
grant.** Reported by the operator and measured: `init` built the live grant from authorised definitions alone,
so one withheld for declaring `write` contributed nothing at all — including a `context:files` that nothing
withholds. With `principal-pi-skills` that stayed invisible, because its two read-only definitions supply
`context:summary` and summary subsumes files. Measured on that package: remove those two and the generated
grant has no `context:` entry at all, while three definitions still declare one. The operator would uncomment
`tool:write`, the definition would become spawnable, and its handoff would be refused by a capability that
appeared neither in the grant nor in the withheld block beside it. Granting it runs nothing and changes nothing,
which is `grant-env.ts`'s own rule; `context:fork` stays out because it is gated.

## 0.39.0 — the registry's id set is the operator's too

0.38.0 bound what a workspace id MEANS. It said nothing about which ids exist, and the registry is an ordinary
file whose path a governed child inherits.

**Measured, and worse than the gap register claimed.** That entry said a child could add an id but that `init`
scaffolding ids commented out kept it unusable. With a `workspace:*` root, no operator action is needed at all:
a child holding `tool:write` appends an entry, the pin stops it resolving in that session and stops nothing
afterwards, and the NEXT root session mints a pin from the tampered registry while the wildcard admits any id.
End to end — the catalog listed it, the pin covered it, and it routed into the child's own directory.

**The accepted id set now lives beside the grant store**, in pi's agent directory. An id nobody accepted is not
pinned, and therefore not routable.

**What that does not buy, because the first draft of these notes claimed it did.** "Outside the workspace, where
a governed child cannot reach it" is false. A security review reproduced it end to end with pi's own `write`
tool from a real depth-1 child holding `tool:write` and no workspace capability: `write` takes an absolute path
and performs no confinement, the agent directory is inherited, and every path under it is deterministic. The
same technique widened the operator's STORED GRANT from `tool:read` to `tool:bash`, so the precedent this cited
does not hold either. What this release actually buys is the narrower closure it was built for — an attacker
who rewrites only the registry — and a raised cost for the wider one. The risk register now carries the class:
`tool:write` is much closer to `tool:bash` than this package has been treating it. `/grants
workspaces` accepts the registry's current ids. A malformed acceptance record accepts NOTHING rather than
falling back to the registry, so corrupting one byte is not a bypass.

**Trust on first use, and said out loud.** A machine that has accepted nothing accepts what the registry holds
the first time and writes it down, because refusing everything on upgrade would enforce a decision the operator
already made by writing that file. What matters is that additions afterwards are visible, and session start
announces the first acceptance rather than installing itself quietly.

**What this does not cover.** Acceptance is per registry, so an id accepted once is accepted for every project
sharing that registry. And it takes effect for the NEXT session: re-settling a live session's pin is exactly
the re-mint that ADR-0042 spent four review rounds closing.

## 0.38.0 — a rewritten registry can no longer change what an authorised id means (ADR-0042)

**The escalation this closes, measured in `g37-registry-tamper`.** `workspace:<id>` attenuated the NAME, not the
mutable id-to-path meaning. A child holding `workspace:staging` and `tool:write` — no `bash` — could rewrite the
operator's registry so `staging` pointed at the `prod` worktree, route a grandchild there, and take an exclusive
write lease on it. Every capability check passed, because the id it was granted was the id it used. File ownership
could not help: a governed child runs as the parent's uid.

**The inherited destination pin.** A root resolves each registered id to its canonical destination and records a
digest. Descendants inherit only the entries their own grant names, cannot mint an entry, and routing requires an
exact match. A rewritten registry therefore changes where an id points and not what an inherited id may mean.

**Every failure refuses, and a DESCENDANT never mints.** Missing, empty, malformed and mismatched all refuse.
That sentence was written before it was true: a security review reproduced the escalation end to end, across a
real process boundary. A parent whose own registry was unreadable at start has no pin, so the variable was
OMITTED from its children's environment, and a child read the absence as "I am a root" — minting a pin from the
registry it had just rewritten and routing to the prod worktree while holding only `workspace:staging`. Any
child with `tool:write` can arrange that precondition by truncating the registry. Depth already rides in the
environment and already attenuates, so anything below the root that arrives without a usable pin now routes
nowhere, and a malformed value refuses instead of earning a promotion.

**A session settles its pin once, and settled-ness survives a reload.** `/grants init` re-established a root's
pin from whatever the registry said at that moment, and a child had had the whole session to rewrite it. Putting
the flag on the session closed that and left the extension RELOAD open, because a reload builds a new session
object: a root legitimately inherits nothing and sits at depth 0, so it minted a second time. A re-run of the
security review measured a reloaded root routing into the prod worktree. Settled-ness now lives on the reload
lifecycle, which is keyed by owner and is already what recovers a root across a reload.

The fix for that then produced two more of itself, both reproduced: the new lifecycle field was assigned at each
`return` and missed two of five exits — including the `catch` around an unreadable registry, which is exactly the
state a child creates by truncating the file — and the one place that replaces a lifecycle's root baseline was
not taught about the pin, so an explicit root replacement was honoured for the grant, the depth and the
approvals and silently ignored for the pin, in the widening direction. `establishRootPin` now computes a value
and assigns once, so "every path settles" is structural rather than a checklist; the checklist is what missed
them.

A sixth followed from the fix for the fifth: the deletion above fires whenever the current environment does not
match the last child publication, and its own comment called that "an explicit change to this owner's root". True
of the second half of that condition and false of the first, which fires when NOTHING has published yet — where
nothing has been replaced at all. A root that settled and reloaded before publishing minted again. It is now
deleted only when the root actually changed.

That is six instances in one feature of the same shape — the rule goes on one path, and another path does not get
it. Every one was found by a reviewer rather than by the author, and four of the six were found in the fix for the
one before. It is the same shape as the `workspace:*` wildcard rule that lived only in `childEnv` while
`delegate.ts` handed the wildcard down.

**One builder for both spawn paths.** `delegate.ts` builds a child's environment itself rather than through
`childEnv`, and this file already records what that fork cost once before: the "never inherit `workspace:*`" rule
lived only in `childEnv`, so the delegate path handed the wildcard down. The pin reached the same fork and is now
written by one function both callers use.

**A session's own pin lives in memory, and is read from the reload snapshot, not from its environment.**
`publishChildEnv` writes the CHILD's narrowed pin into `process.env`, so a session that re-read the variable
would check itself against its child's authority. The first version of this change fixed that at the ROUTING
site and missed the ESTABLISH site, which is the one that overwrites the session's pin — so every `/grants init`
narrowed it, and a `workspace:*` root, whose published child pin is empty because the wildcard is never
inherited, lost ALL routing until restart while being told "no destination pin was inherited" by a session that
had established one. The inherited pin now comes from the lifecycle root snapshot, which is what every other
authority-bearing input already uses.

**Operator surface.** `/grants` lists the pinned ids under `routable`, and session start names any registered
workspace that could not be pinned and why. The mechanism shipped with none of this: an operator refused for
want of a pin could not discover that pins existed.

**API.** `resolveWorkspace` takes a third parameter, a parsed pin, defaulting to the environment — so an
external caller that worked in 0.37.0 now refuses unless one is supplied. `destinationDigest`,
`parseWorkspacePin`, `establishWorkspacePin`, `formatWorkspacePin` and `ENV_WORKSPACE_PIN` are now exported for
that reason. `validateRegisteredWorkspace` remains pin-free by design and now says so: it answers "is this path
the worktree it claims to be", not "may this session route here".

**What this does not cover, stated because eight refuted attacks reads like a proof and is not one.** The pin binds
a governed descendant, because it rides in the environment of a process the parent starts; a child holding `bash`
starts an ungoverned process and none of this applies. It binds the id-to-destination mapping and says nothing
about which ids exist — the registry stays child-writable, and what keeps a new entry unusable is that `init`
scaffolds `workspace:` ids commented out, which is a policy in a scaffolder rather than an enforced invariant. It
is a digest of the path, never of the contents. And the Herdr pane path depends on one measured fact with no test
behind it, that `tab create --env VAR=` delivers a variable set-but-empty. The gap register carries the full list.

## 0.37.0 — the handoff probe, and the budget was cutting the wrong end

**A `pruned` handoff carried the turns furthest from the task.** Turn sections are pushed oldest-first and the
32 KiB budget was spent in array order, so when the cap bound the turns dropped were the most recent ones — the
ones adjacent to the task and the likeliest to matter. Measured over 78 real pi sessions, the cap bound in 13% of
them at the old default and 60% at twenty turns, and the effect was visible end to end: the share of task-referenced
entities reaching the child **peaked at twenty turns and then fell** at the fifty-turn ceiling. Asking for more
context made the child worse off, and the parameter read as if it did the opposite.

**`ContextSection` gained `keepRank`.** The budget is spent by rank, highest first; presentation stays
chronological, because a child reading its parent's turns out of order is a different defect. Delivered recall is
monotone again.

**`CONTEXT_RANK` names the bands.** What the parent chose — a summary, a file it named — outranks what a rule
chose, and within the rule's output a turn kept for NAMING a file outranks one kept for being recent. The first
version ranked turns only and let everything else default to zero, which meant a `pruned` handoff dropped the file
the parent had explicitly named before it dropped any turn, leaving no header behind to say a file had been named.

**`DEFAULT_CONTEXT_TURNS` is 20, raised from 6.** Delivered recall at 6, 20 and 50 turns is 0.532, 0.737 and 0.747.
The jump from 6 to 20 is large and well outside the corpus's own noise of about 0.02; the last 0.010 is not, so 20
is the conservative end of a flat region rather than an optimum. The cost, stated because recall rises with this
number by construction: the mean payload goes from 12.6 KiB to 25.8 KiB. Raising it before the fill order was
corrected would have made things worse, not better.

**The record now counts what crossed.** `sections` and `keptTurns` were counted before the budget ran, so a handoff
could record twenty-one kept turns having sent thirteen — tolerable while the cap bound in 13% of handoffs, not
once the new default made it 60%.

**Raising the default would have killed the pruning advisor, and nearly did.** `advisePruning` gave up entirely
above `MAX_JUDGED_TURNS` (twelve), so with a default of twenty every default request would have exceeded the bound
and the decision point shipped in 0.35.0 would never have fired again — silently, with nothing failing. It now
judges the most recent twelve candidates and KEEPS the older ones unjudged, which is still only narrowing because a
turn it was never shown is never dropped. A test now asserts the advisor fires at whatever the default happens to
be, so the next change to that number cannot repeat this.

**The probe ships as a rerunnable measurement**, `test-integration/pruned-handoff-probe.it.ts`, and it calls the
real `fenceContext` rather than simulating the cap — a first draft simulated it and would not have caught the
regression it exists to describe. Reverting the fill order fails it with a message naming the cause. Without
`PI_DADDY_PROBE_SESSIONS` it reports that it measured nothing rather than passing quietly.

**Two corrections review forced on the measurement itself**, recorded because a probe whose errors are not written
down is worth less than none. Its first ground truth came from `JSON.stringify(message)`, and 48.9% of the scored
terms never appeared in anything anyone wrote — envelope keys present in every turn, scoring near 1.00. And the
claim that "a rule keeping the wrong turns would score badly" was false: on that metric, twenty turns chosen at
random nearly matched the rule and the twenty longest beat it. The ground truth is now the task's own prose and
control rules are measured every run.

**What the probe does not establish, and one thing it settled.** It does not show that term recall is task success:
no child was run and no model was called. It does not support making `pruned` the default mode, and that question
is now answered no — about a quarter of what a task names is missing at the default, and the cost of being wrong is
the operator's own session leaving the machine. `none` stays the default.

## 0.36.0 — one bounded reader, and a registry that fails soft without failing silent

**No behaviour changes for a working setup.** Everything here is about what happens when an operator-authored
file is malformed, oversized or hostile, and about making three guards fail a test instead of a reviewer.

**One reader for both session-start reads.** `loadWorkspaceRegistry` had worked out the correct shape the
expensive way — a non-blocking open, because a FIFO blocks inside `open(2)` before any read starts and no signal
can rescue it; every check against the held descriptor, because `stat`-by-name followed by read-by-name is a
TOCTOU; a deadline between chunks; a size bound checked twice. Its own comment ended "One reader is why that
cannot happen again", and then the second session-start read went on using a bare `readFile`. Both now call
`readBoundedFile`.

**`SKILL.md` reads are bounded, and a dropped definition is named at session start.** They had no size bound:
measured at `7096f78`, an 8 MiB definition was read whole into memory in 8ms, once per discovered skill inside
`session_start`. The bound is 1 MiB, matching the registry's, and roughly thirty times the largest real
definition found on this machine. **This is a behaviour change**: a definition over 1 MiB used to load and now
does not, so session start names it, the file and the bound. There were three readers of `SKILL.md`, not two —
the third feeds `pi-daddy init`, and bounding only the other two made `init` grant `agent:<name>` for a
definition the runtime refused, whose only symptom was `unknown agent "x"` at delegation time. All three are
bounded now and a test asserts the two agree.

**A malformed registry says so.** It still fails SOFT — one bad entry must not stop a session starting, because
nothing in the catalog is an authority — but the reason is no longer discarded. It rides on
`Catalog.registryRefusal`, session start names it, `/grants` prints it under `routable`, and both `init` paths
report it. Before this, one malformed entry removed every workspace from `/grants`, the catalog and `init` with
no message anywhere, so an operator could not tell it apart from having registered none. That is rule 8's silent
safe-mode. Session start matters most: it is where every comparable notice already lives, and the only surface
an operator sees without asking.

**Guards that could be deleted with the suite still green.** Measured before fixing: replacing the registry
deadline with `if (false)` left all 876 tests passing. The clock is injectable so a test can force it without a
slow disk. Three independent reviews then found three more unforced properties and all are forced now: the
deadline's POSITION between chunks rather than merely its existence, `grew-while-reading` (deleting it turned an
overrun into a silent truncation reported as a successful read), and the wiring of every new report — the
definitions callback, the session-start notices, and both `init` call sites were each revertible with the whole
suite green.

**API.** `makeCatalog` takes an optional second argument and `Catalog` has an optional `registryRefusal`;
`loadDefinitions` and `registeredWorkspaceIds` each take an optional reporting callback; `readBoundedBytes` is
the byte-level reader. All additive, and the only behaviour change for an existing caller is the 1 MiB bound
described above.

**Known limitation.** A definitions-discovery failure suppresses the registry refusal: `buildCatalog` calls
`loadDefinitions`, which can throw on a malformed settings file, so on that path no catalog exists to carry the
reason and only the definitions fault is reported. Fixing it means changing the catalog's error model.

## 0.35.0 — the first two decision points, and only the environment can enable an advisor

**An advisor now fills two blanks.** When a `delegate` call names no `thinking` level, an enabled advisor is asked
to choose one from the levels the CHILD's model reports it supports. An explicit level is never overruled, and with
no advisor, no answer or a timeout the blank stays blank and the child is spawned exactly as before. The task text
is sent to the advisor so it has something to judge; it is still never recorded.

**A `pruned` context handoff can now ask which turns to carry.** The mechanical rule runs first and decides what is
eligible; the advisor is then shown at most twelve of those turns, truncated, and may only NARROW the set — an id
it invents or one the rule dropped is ignored, and an incomplete answer is discarded whole. The selection is asked
only after a plan says the handoff survived the ceiling, the grant and the gate, so a delegation the grant refuses
never ships session turns. With no advisor or no usable answer, the mechanical selection stands unchanged.

**This sends more than the effort point does.** A `pruned` handoff sends the operator's own session turns, not just
the task, to a third party. That is the sharpest egress in the package and it is why an advisor is off by default,
enabled only from the environment, and reported by `/grants`.

**Security fix over 0.34.0.**

0.34.0 read the advisor's enable switch from `.pi/pi-daddy/settings.json`. That file is writable by any child
holding `tool:write`, and this package keeps the grant outside the workspace for exactly that reason: a ceiling a
governed child can rewrite is not a ceiling. The same argument applies here one step sideways — a child could have
flipped the switch and made the operator's next session send its own description to a third party.

**What to do.** Enabling an advisor is now `PI_DADDY_ADVISOR=jev` alongside `PI_DADDY_ADVISOR_KEY`, with
`PI_DADDY_ADVISOR_MODEL` to override the model; all three are stripped from a child spawned as a subprocess. A
Herdr pane inherits the daemon's environment, so a daemon started from a shell exporting them still hands them to
pane children — stated rather than implied, and not yet closed.

A project's `advisor` block in `settings.json` may turn an advisor off for that project and shorten its timeout. It
can no longer turn one on, choose its model, or lengthen its bound: a model is a destination and a longer bound is
not a narrowing, and that file is writable by any child holding `tool:write`. Anything that is not exactly `true`
on `enabled` disables. So a settings file that relied on `enabled: true` will find the advisor off until the
environment variable is set, and one that set `model` will be refused with a message naming the variable to use.

## 0.34.0 — an advisors layer, off by default (ADR-0077)

`src/advisors/` holds a `Decider` that answers typed questions — `noul` (a boolean), `choice` (one of the options
the caller already had) and `score` (a level from the caller's own list) — each with a probability. It may select,
rank, annotate or propose, and it can never widen a grant, satisfy a gate or replace a human's answer. That is
enforced rather than promised: no type in the layer names a capability or a refusal code, and no kernel or
governance module imports it, both checked by tests.

Off by default. An advisor runs only when `.pi/pi-daddy/settings.json` has an `advisor` block saying so and
`PI_DADDY_ADVISOR_KEY` is set; malformed configuration disables it and names the field rather than failing either
silently or open. Every use writes an `advice` record to the ledger, including the uses that produced nothing, and
that record never contains the state the caller composed. Degradation is always "no advice": disabled, no key, a
two-second timeout, a transport error or an unrecognised response all return the same nothing, so a caller written
against the null decider behaves identically with an advisor present.

The first adapter is TypeSafe's Jev through OpenRouter's Decisions endpoint (`typesafe/jev-1.13`). The request shape
is the documented one. The response shape is **not confirmed against a live call** — OpenRouter describes the
`answers` object without showing it — so the parser accepts what the documentation describes and treats anything
else, including a choice that was never offered, as no advice. No decision point uses an advisor yet.

There is no dashboard toggle: the dashboard is a read-only renderer that never affects enforcement, so enabling an
advisor is an operator edit to the reviewable settings file.

## 0.33.0 — a child can be given context, and the giving attenuates (ADR-0078)

`delegate`, `delegate_all` and each fan-out child accept a `context` parameter naming how much of the parent's own
session crosses: `none` (the default, and what every child got before), `files`, `pruned`, `summary` or `fork`. Each
mode is a `context:<mode>` capability in a new namespace, so it is intersected with the parent's grant and the
definition's `allowed-tools` ceiling exactly like a tool, appears in `/grants` and in the ledger's effective set, and
cannot be widened by a child. The modes are ordered and each subsumes the weaker ones.

`context:fork` is **gated by default** beside `tool:bash`: it is the one mode that can carry content an untrusted
repository put in front of the parent into a fresh child. What crosses arrives in a `<<<PARENT-CONTEXT …>>>` fence
marked as data, distinct from the chain handoff's fence, capped at 32 KiB with anything dropped said inside the
fence. Paths named for `files` are confined to the session's working directory. The capability-decision record gains
`handoff`, naming the mode the child received, how many sections and bytes crossed, and for `pruned` which rule ran
and how many turns it kept.

Nothing changes for a caller that passes no `context`: the default is `none`, which adds no capability and crosses
nothing. `pruned`'s selection rule is deterministic but its recall is unmeasured, so it is not a default.

A `delegate_chain` step takes the same parameter. A chain is planned as one unit, so a step's handoff is capped by
that step's own definition and any gate it raises is answered before the first step runs.

**Breaking for consumers of the package API:** `splitSystemPrompt` now returns `systemPrompts: string[]` instead of
`systemPrompt?: string`, because a child can carry more than one appended system prompt and only the first was being
staged for the Herdr executor.

## 0.32.1 — a doubled namespace in `allowed-tools` is explained, not just reported

An `allowed-tools` entry written with a capitalised namespace, such as `Tool:Read`, misses the lower-case prefix test,
is prefixed a second time on the bare-entry path and becomes `tool:tool:read`; `Workspace:prod` becomes
`tool:workspace:prod`. That spelling is the one the Agent Skills standard and this package's own README example
invite. `pi-daddy init` then refuses the definition and named only the mangled identifier, and a spawn refusal said
the capability was absent from the catalog. Both messages now name the mistake and the entry that was meant. No
behaviour beyond the wording changes: the refusal, its code and the effective grant are exactly as before.

## 0.32.0 — a child is stopped for inactivity, not by a wall clock (ADR-0076 PR 3e)

A governed child is now stopped when `PI_DADDY_CHILD_IDLE_TIMEOUT` seconds pass with no activity (default fifteen
minutes; zero or malformed selects the default). Activity is a stdout or stderr byte, a change to the child's pi
session file, or, on the process executor on Linux, CPU time in the child's process tree or a change in its
descendants. Every child gets a session file for this: the retention target when one is configured, otherwise a
private temporary file removed after the run on every path (kept only while an operator keeps a Herdr pane). Note the
consequence: every child's transcript is on disk for the duration of its run, whether or not retention is on.
`PI_DADDY_CHILD_TIMEOUT` is unchanged in meaning but is now the runaway ceiling with a six-hour default, so a build
that runs the test suite is no longer killed at sixty minutes while a hung child is stopped in fifteen. Both executors
apply the bound; on Herdr the signals are the session file and, when a progress display is attached, the pane text. Lifecycle events carry
`idleTimeoutMs` beside `deadlineAt`, and a stop records `reason: "idle-timeout"` or `"wall-clock"`; the refusal text
names the variable that sets the bound that fired. The `governance-event.schema.json` gains the optional field.

## 0.31.0 — the big cleanup: the delegate path and its record, nothing else (BREAKING)

Deleted, by operator decision, everything that was not the three tools, approvals, the ledger, workspaces, executors,
the activity timeline and the read-only dashboard: the skill-harness learning product (`/grants host`, `/grants
learning`, daily dashboard host, debrief, blind interventions, adoption policy, experiments, resource budget, intent and
dispatch control, ordinary-children cancellation), the work DAG (`/grants work`, `pi-daddy work *`) and the work
ledger v4, the daily view and panel, the check runner and workflow facts (ledger event kinds `check_receipt` and
`workflow_fact`, refusal codes `CHECK_*`), the `guide` and `current` commands, `PRODUCT-GUIDE.md` and
`REQUIREMENTS.md`. `pi-daddy-dashboard` takes only `--ledger`, `--once`, `--details`, `--no-color`.

**What to do about it.** The export map is now the root and `contracts/*` only: replace any import from
`pi-daddy/kernel`, `/ledger`, `/approvals`, `/executors`, `/dashboard`, `/work` or `/learning` with `pi-daddy`. Every
contract except `contracts/ledger-record/v1` is gone; regenerate consumers from that one. skill-harness is no longer
referenced. Project files `work.jsonl`, `work-current.json`, `work-setups/`, `work-outcomes/`, `work-policy-registry.json`,
`work-policies/`, `work-registry-bindings/`, `learning-workspace.json` and `work-last-run.json` under `.pi/pi-daddy/`
are no longer read or written; delete them when you like.

The repository's `docs/` folder, `CLAUDE.md` and the pre-commit branch guard are gone too; `AGENTS.md` carries the
rules, the decisions still in force, the measured facts and the roadmap, and `README.md` is the product description.

## 0.30.0 — one record envelope, one namespace, one state directory (ADR-0076 PRs 2 through 3d-i and the cleanup)

**PR 3d-i (BREAKING wire):** every grants-ledger and activity-timeline line is a record envelope
(`contracts/ledger-record/v1/record.schema.json`); governance events are the `body`, unchanged
(`governance-event.schema.json`, formerly ledger v3). A damaged file is read up to the damage and refuses appends with
`LEDGER_DAMAGED` until `pi-daddy ledger repair <path> --yes`. A pre-format `.pi/grants.jsonl` is imported once at
session start; ledger v2 is archived and no longer read. Consumers that pinned ledger v3 re-pin to
`ledger-record/v1`; the work ledger keeps its v4 line until PR 3d-ii.

**Earlier on this line (PR 2):** source layered under `src/{kernel,governance,executors,products}`

**Cleanup (same unreleased line, BREAKING):** five features are deleted: the bwrap digest effect profile,
factory orders, measured orders and sessions, the producer IPC bridge, and `delegate_all`'s primary/shadow mode
with `/grants variants`. Their exports, contracts and CI steps are gone; `fixed-experiment-v2` charters are
refused. The learning flow, dashboard, work plans and activity timeline are unchanged. The package README is a
page; the older documents are under `docs/archive/`.

**PR 3c (same unreleased line, BREAKING for operators):** every project file lives under `.pi/pi-daddy/`
(`grants.jsonl`, `work.jsonl`, `work-current.json`, `work-setups/`, `work-outcomes/`, `work-policy-registry.json`,
`work-policies/`, `work-registry-bindings/`, `learning-workspace.json`, `work-last-run.json`, `activity.jsonl`,
`content/`), and every user-level store under `<agent dir>/pi-daddy/` (`grants/`, `approvals/`,
`workspace-leases/`). **Nothing is migrated** (operator decision following ADR-0020): a session that finds a store
at its old location and not at the new one says so at start; run `/grants init` again and answer the gate again.
The old project ledger is left in place for the single-ledger release to import. `pi-daddy init` no longer writes
`.pi/grants.env`; it writes `.pi/pi-daddy/settings.json`, the same reviewable record as JSON, plus a
`.gitignore` that keeps everything else in that directory out of commits. **The default child timeout is sixty
minutes** (was twenty; ADR-0038 dated note); an inactivity-based deadline is the next PR after the ledger format.

**PR 3b (same unreleased line, BREAKING for operators and importers):** every `PI_GRANTS_*` environment
variable is now `PI_DADDY_*` (same suffix; `PI_GRANTS_LEDGER` becomes `PI_DADDY_LEDGER`, which the dashboard
already used for the same path). Legacy names are still read for one minor release with a warning; children are
spawned with the new names only. The export map is nine keys: `pi-daddy`, `pi-daddy/kernel`, `pi-daddy/ledger`,
`pi-daddy/approvals`, `pi-daddy/executors`, `pi-daddy/dashboard`, `pi-daddy/work`, `pi-daddy/learning` and
`pi-daddy/contracts/*`. Every previous per-file subpath (`pi-daddy/spawn`, `pi-daddy/workspace`, …) is gone;
import the layer barrel that holds it.
`pi-daddy/contracts/*` deliberately exports every file under `contracts/`, READMEs included, where eighteen
curated patterns were exported before. `PI_DADDY_GOVERNANCE` can no longer be set through the planner's
`childEnv` hook: it is a governance key and the guard now refuses by the closed list, not by prefix.

**PR 3a (same unreleased line):** the source is formatted with Prettier at width 120 and CI checks it; the
module-size guard counts statements and caps lines at 200 characters; two tests that asserted the wording of
repository documents were deleted. No runtime behaviour changed; seventeen long message and embedded-script
strings were split with identical bytes.

Internal restructure with no wire change. Export keys in `package.json` are unchanged and every subpath
still resolves; the compiled files moved from `dist/<name>.js` to `dist/<layer>/<name>.js`, so anything that
deep-imported a `dist/` file by path must use the export map instead. `pi-daddy/workspace` still exports the
lease functions (now from `governance/workspace-public.ts`). **One type change:** the planner's
`DelegationContext.activity` field is replaced by `childEnv?: (child) => Record<string,string>`; the kernel
refuses any `PI_GRANTS_*` key from it. `test/layering.test.ts` enforces that no import points upward.

## 0.28.1 — activity timeline safety and clearer outcomes

- Render private prompt/final detail content as safe literal text: terminal controls are escaped, deliberate
  line breaks are retained, and long detail lines wrap to the panel width. Metadata receives the same
  control escaping; color-disabled output cannot gain ANSI/OSC sequences from retained content.
- Clarify the default activity tree with semantic labels/colors, stable short selectors, compact quiet history,
  separate parent-turn/child outcomes, and visible observed child-failure totals. Completion is not acceptance.
- Pi's public extension/theme surface still cannot apply a per-extension background to ordinary assistant
  transcript messages, so prompt/response backgrounds remain unchanged and no transcript is mutated.
- The retained screenshot's `Herdr did not activate the bundled Pi lifecycle reporter before prompt dispatch`
  launcher error remains unresolved: no retained demo session/log was inspected in that pass to prove a packet-local cause,
  so no launcher behavior changed in this patch.

## 0.28.0 — unified activity timeline and default-on operation

- Combine root turns, delegated agents and observed/declared skill activity in one filtered timeline with history.
- Load exact submitted prompts and final responses on demand from bounded private local content references.
- Track leaf children through a no-tool observer without expanding grants or tool allowlists.
- Enable root governance and local observation by default, with explicit opt-outs and compatible Herdr auto-presentation/Pi fallback.
- Available, read and declared-active skills remain distinct; shell-only reads and unavailable editor provenance are not invented.
- Upgrade behavior: local prompt/final retention is now default-on. Use the documented metadata-only or observation-off option when desired. This does not enable uploads, model learning calls or automatic policy adoption.

## 0.27.4 — independent Herdr delegation names (2026-09-17)

- Generate a fresh execution suffix instead of a process-local counter, preventing parallel Pi parents
  and extension reloads from reusing globally reserved Herdr agent names.
- Keep readable tab labels and valid agent names within Herdr's 32-character limit.
- Regression coverage exercises parallel processes and fresh module instances; grant and cleanup behavior is unchanged.

## 0.27.3 — visible completed delegation history (2026-09-15)

- Show how many completed roots and children the compact ledger dashboard hides.
- Use h + Enter to expand/collapse finished history independently of Details.
- Active and attention ancestry remains visible; connected daily/debrief controls are unchanged.
- Expanded history can exceed the viewport; this patch does not add pagination.

## 0.27.2 — standalone CLI runtime dependency (2026-09-15)

- Declare the Pi SDK and TypeBox as runtime dependencies, so standalone pi-daddy commands work after Pi's managed
  installer omits peer dependencies. The 0.27.1 local-update check exposed the missing dependency.
- Installed-package smoke now uses the same peer-omitting npm mode as Pi, without injecting the SDK.
- Skill discovery and grant behavior are unchanged; the no-copy setup fix remains in place.

## 0.27.1 — reference enabled installed runtime skills (ADR-0074)

- Setup uses configured Pi runtime skills directly instead of copying them into `.pi/skills`, avoiding
  duplicate warnings and stale local copies after package upgrades.
- Definitions and the capability catalog honor Pi package/resource filters, scope precedence and
  `PI_CODING_AGENT_DIR` without installs, extension execution or model calls.
- Existing local overrides and grant files stay intact; unregistered npm packages retain legacy scaffolding.
  Review old local copies before removing them to follow installed package updates.

## 0.27.0 — ordinary work and learning product (release candidate; ADR-0073)

Prepared from `b9cbef9087b3596a0d930c0ec9b843f34c0f27e8`: Sol-approved producer runtime plus the
passing supported-command assertion fix. Feature PR #52 merged with green CI at
`b974963a7d0ba5a74fdafe331356c348a1fba565`. Release PR CI/merge, installed qualification and publication
remain pending. Matching skill-harness release planned: **0.16.0**. Release preparation changes metadata
and test synchronization only; dependencies and runtime are unchanged.

- Outcome-first Herdr daily panel, observed active model/effort, collapsed history and exact-frame numbered
  actions. The former diagnostic renderer remains `renderDailyDetails`; frozen fixtures stay unchanged.
- `/grants work` authoring/selecting of 1–8-task DAGs, scope/alternative/priority changes and explicit
  model/effort. Bounded runs reuse original delegation/approval/executor/cancellation owners, retain full
  bounded results, wait on pause and refuse stale pinned scope at admission. No automatic retries.
- Separate private instruction/presentation retention, including single-work outcome labels; governance
  ledgers still do not store instruction text. CLI `work list`/`work show` and public setup/run exports.
- `/grants learning` uses the loaded harness's scoped workspace/wizard. Original trust attention is reused;
  quality/reveal, adopt/reject/defer, independent eligibility, activation and later observation stay separate.
- Additive model/effort-only next-order registry, original receipt linkage, rollback and readback recovery;
  active/old runs stay pinned. Existing fixed-policy, ledger and retention contracts remain unchanged.
- PR52 review repairs: refuse host stop while pause/pending/unknown control remains; preserve holds on
  denied or unacknowledged resumes. Show the retained restore digest and every task model/effort before
  rollback consent; cover exact activation/readback receipt identities and friendly-label CI regressions.
- Packaged concise guide/register for pi-daddy 0.27.0 with skill-harness 0.16.0. Release PR CI/merge,
  installed two-extension linkage qualification and publication remain separate coordinator gates; no
  actual calibration, human acceptance or production improvement is claimed.

## 0.26.1 — measured-order fractional usage repair (2026-09-14)

- Preserve fractional measured-order usage when serializing results, so bounded recovery and dependent review retain exact reported usage.
- Reviewed source fix evidence includes 1,258 prior full tests, 28 final focused tests and typecheck; a bounded three-call Terra-negative/recovery and dependent-Sol-review demo settled all calls.
- The demo is execution evidence only: it does not establish human-quality acceptance.

## 0.26.0 — usability follow-up (2026-09-13)

- Fix Pi reload ownership: an owner-keyed global `WeakMap` survives extension path-cache reload, and delegation registers only after that owner's `session_start`; root settings and a separately inherited same-process SDK child remain distinct.
- Connected dashboard refresh preserves the unfinished command line, shows host-frame errors and conservative acknowledgement/result feedback, and continues to offer only exact displayed action keys.
- New `init`/work control directories are private at creation; unsafe or prior daily-host state is preserved and requires a fresh host ID rather than reuse.
- `delegate_chain` now accepts each step's validated `thinking` level and forwards it with that step's model request.

## 0.25.2 — live dashboard cancellation controls (2026-09-12)

- Refresh cancellation controls when ordinary children attach or settle after an idle dashboard frame.
- Preserve each displayed command's exact meaning; revision-specific keys prevent stale commands from targeting another child.
- Hide cancellation already requested while the original caller settles, and bound retained command history across supported child lifetimes.
- Independently reviewed by Sol; regression coverage includes idle-to-active display, sibling churn, stale frames, and pending cancellation.
- Fresh human dashboard cancellation acceptance remains a separate post-install test.

## 0.25.1 — reliable Herdr child completion (2026-09-12)

- Fix a governed child finishing while its parent keeps waiting with Pi 0.85.1 and Herdr 0.8.2.
  Children explicitly load the pinned, lifecycle-only Herdr integration; general extension discovery
  stays disabled and the granted tool surface is unchanged.
- Require native idle activation before prompting and a newer terminal sequence before settlement.
  Missing activation or stale terminal state refuses within a bounded wait and cleans up the child.
- Preserve existing public exports and ship the upstream Apache-2.0 notice and license.
- Verified route: Pi 0.85.1 / Herdr 0.8.2. Ordinary subprocess compatibility is unchanged.
  This does not repair standalone Herdr screen detection or the separate first-use host setup errors.

## 0.25.0 — practical daily steering and measured orders (2026-09-12)

- Add protocol-safe dashboard relink, exact active-attempt cancellation and durable measured-session spawn acknowledgement. Unknown/protocol-incompatible plugins still fail closed.
- Add labelled daily priority, recorded scope-successor and same-scope alternative actions through existing intent authority/CAS. Scope changes atomically rebind persisted and current-session declared work before ordinary dispatch resumes; active ordinary work suppresses steering actions.
- Add explicit two-minute closing presence and safe case-card preparation. Missing trust qualification spends zero of the durable five-card ceiling; preparation is not delivery until visibly acknowledged.
- Add a separate opt-in measured Sol/Terra SDK route with in-memory/no-tool bounds, observed identity, Pi Usage, clean-stop checks and explicit unknown state for launched nonsettling attempts. Pi catalog cost is not subscription billing and ordinary print-child Usage remains unavailable.
- Add package-exported bounded measured DAG orders with exact and deterministic free-form output qualification, complete sealed predecessor bytes/hash, original-owner unknown accounting, exact acknowledgement before declared recovery and inode-pinned append journals.
- Export the production daily host through the package root and `pi-daddy/daily-dashboard-host`; retain the exact skill-harness 0.15.0 bridge pin and learning-lifecycle navigation.
- Prior real NWS Sol/Terra outputs remain direct SDK comparison evidence. Offline contract validation is a no-model replay, not a new packaged measured-order occurrence. Human trust calibration, quality choice, configured adoption and later outcomes remain separate.

## 0.24.0 — declared daily work and concurrent variants (2026-09-11)

- Add `pi-daddy work add --id <id> --outcome <text>`: retain a digest-only selected obligation, reject changed redelivery and unsupported destinations, and join ordinary governed attempts without storing outcome prose. Runtime completion remains distinct from acceptance.
- Add the production `/grants host <fresh-id>|stop` lifecycle backed by the loaded skill-harness source bridge. The original process owns child handles, private socket transport and native validators; no authority is recovered from PID, pane labels or disk state.
- Publish frozen `pause-new-dispatch`, `resume-dispatch` and `refresh-current-work` dashboard actions. Pause changes only new ordinary admission, running children keep their original caller/result, refresh advances the existing source checkpoint explicitly, and stop never cancels a child.
- Add explicit bounded thinking selection to child argv and Work-v4 labels. Requested effort records selection only and is not proof of provider-internal reasoning.
- Add opt-in `delegate_all` primary return with eventual original-owner shadow accounting. Existing calls still wait for all; shadow failure or cancellation cannot replace or delay the selected primary, and invalid primary selection refuses before any child starts.
- Derive only exact retained scope, obligation and coverage when declared facts are absent. Deadlines, violations, prior acceptance, reopen history and unavailable artifact coverage are never inferred.
- Candidate-installed bridge/host startup, live busy-child pause/resume, same-host refresh/reconnect and primary-before-shadow settlement were observed. These are path/lifecycle checks, not acceptance or efficacy measurements.

## 0.23.0 — bounded factory control and retained evidence (2026-09-11)

- Add an opt-in work-ledger v4 contract, strict builders/readers, deterministic fixtures and explicit
  authority-scoped projection. Ledger v3 remains the default governance format; existing v2/v3 paths and
  behavior are unchanged.
- Add opt-in execution retention for exact available process, Herdr and native-session evidence without
  converting runtime completion into acceptance or claiming unavailable bytes.
- Add one fixed `linux-bwrap-digest-v1` effect profile with durable aggregate attempt/input/concurrency
  accounting. It executes package-owned digest/hold code only; arbitrary shell/model profiles, shared
  writable destinations and aggregate CPU/memory/money enforcement remain unsupported.
- Add versioned resource dispatch and work-intent controls, bounded experiments and factory orders. Exact
  authority, CAS, quiescence, reservation and acknowledgement boundaries fail closed; unknown ownership is
  never replayed, refunded or inferred as success.
- Add read-only daily projections, retained blind debrief/checkpoint adapters and an explicit dashboard host
  transport over a private bounded socket. Presentation, steering and cancellation require independently
  supplied exact authority; refresh remains read-only and does not authenticate a human or module.
- Retain original ordinary-child cancellation handles and intent admission holds without replacing caller
  lifetimes. Best-effort terminal observation failure stays visible but no longer permanently poisons a
  known-settled boundary; required failure, unknown ownership and late coverage still refuse quiescence.
- Reject benign stale dashboard CAS and immutable-ID mismatches without poisoning the host before any
  claim/effect. Attempted or uncertain effects retain the existing failed/unknown stop.
- Remove each newly owned native-profile probe fixture after all probe children settle, on success and
  failure, without sweeping historical or caller-selected directories.
- CI now provisions bubblewrap on its ephemeral Ubuntu 26.04 preview runners, records bounded runtime
  diagnostics and stages a verified job-owned Node runtime. These observations do not establish a general
  sandbox or a new supported-host guarantee.
- Add public subpath exports and versioned artifacts for the new work-ledger, resource, experiment,
  factory-order, effect-profile, retention, debrief and dashboard-host APIs. The workspace root remains
  private; `pi-daddy` is the only published package. No dependency ranges changed.

## 0.22.0 — fail-closed audit follow-ups (2026-09-04)

- **BREAKING — invalid project stores now fail closed.** Malformed, unsupported, unreadable and wrong-directory
  stores never restore the ungoverned wildcard; `GRANT_STORE_INVALID` records the safety stop. Repair the store
  or deliberately rerun `/grants init` rather than relying on invalid state being treated as absent.
- **BREAKING — explicit delegation models are resolved before any side effect.** Models absent from pi's session
  catalogue refuse as `MODEL_UNRESOLVED`. Register custom models with pi, or deliberately set the operator
  escape hatch `PI_GRANTS_ALLOW_UNRESOLVED_MODELS=1`.
- **BREAKING — correlation inputs are narrower.** `schema_version`, when present, must be exactly `"1.0"`, and
  `assurance_scope` must use the closed entire-run/selectors union instead of arbitrary JSON. Strict ledger-v3
  consumers must re-pin to the regenerated schema and fixtures, which also add `GRANT_STORE_INVALID` and
  `MODEL_UNRESOLVED` to the refusal enum.
- Supplied `tree_sha` and `last_change_seq` now narrow exact approval reuse. `@types/node >=22` is declared as
  a peer because the public declarations use `NodeJS.*`.
- Primary operation errors are preserved when Herdr, named-check, Git-index, or init cleanup also fails. Every
  finalizer still runs and its failures remain visible; an attached Herdr close failure still retains the
  workspace writer lease.
- CI runs the model-free, Herdr-free real-pi integration tier.

## 0.21.1 — twenty-minute default child timeout (2026-09-02)

- Raise the default per-child wall-clock limit from 600 to 1200 seconds. Explicit
  `PI_GRANTS_CHILD_TIMEOUT` values remain unchanged and inherited by descendants.

## 0.21.0 — one project init enables its ledger (2026-09-02)

- `/grants init` now atomically persists one project choice containing both the capability grant and default
  `.pi/grants.jsonl`, then adopts both after that write succeeds. Future plain `pi` starts load both, so
  `/grants ledger` and `/grants dashboard` need no repeated shell export.
- Merely installing pi-daddy still initializes nothing. `PI_GRANTS_GRANT` bypasses the project store for
  children/CI, and `PI_GRANTS_LEDGER` overrides the stored default, including `""` for a one-run opt-out.
- Existing version-1 grant stores retain their no-ledger behavior until the operator explicitly reruns
  `/grants init`; an upgrade never converts prior governance consent into recording consent.
- Newly generated `.pi/grants.env` files export the project ledger. Existing reviewed files remain untouched.
- **First-review repair:** remember whether the ledger came from the environment before publishing a stored
  default, so a later init after a cwd change can replace pi-daddy's own old path without overriding a real
  operator value. A second review made v1 lookalike `projectLedger` fields an explicit inert case after its
  mutation survived the first tests. Review also exposed pre-existing malformed-store fail-open behavior
  (R-175); it remains open and is not presented as fixed by this release.
- **Final-quality repair:** installed smoke now matches the active ledger export as a complete line; the old
  commented `#export` contained the previous substring and falsely passed.

## 0.20.1 — open the dashboard with Herdr's split-pane contract (2026-09-01)

- Fix `/grants dashboard` on Herdr 0.8+: a split plugin pane targets the verified caller pane and must not
  also carry the mutually exclusive workspace selector. Released 0.20.0 sent both, so Herdr refused every
  first open with `invalid_params`. Host verification and the returned workspace/tab check are unchanged.

## 0.20.0 — live governance dashboard and ledger v3 (2026-08-31)

- Ship a Herdr 0.8+ plugin inside the trusted pi-daddy package. A Herdr-hosted pi asks once before linking it;
  **Install and open** is the only choice that installs anything. **Not now** and **Never ask** are persisted.
- Add `/grants dashboard`: verify this exact pi PID is in its declared Herdr pane, require a configured ledger,
  diagnose missing/disabled/incompatible plugin state, then open or reuse a right split with `--no-focus`.
- Add a pure `ledger -> projection -> terminal renderer` path. Active ancestry stays visible, old completed
  subtrees collapse, durations and Herdr pane identity render live, and corrupt lines are reported without
  showing raw content or modifying the file.
- **BREAKING — production events now use the closed ledger v3 contract.** Every governed occurrence has a
  globally unique `executionId` and explicit `parentExecutionId`; readable `childId` remains and may repeat.
  Lifecycle/lease joins by `childId` are invalid. Frozen v2 and legacy lines remain readable but v2 lifecycle
  is shown historical/unjoined rather than guessed.
- Lifecycle adds `running`, `deadlineAt`, and optional `herdrPaneId`/`herdrAgentName`, so an abandoned start
  becomes incomplete and a live Herdr child can be focused by identity.
- Add identifier-only workflow facts with explicit `planned`, `observed`, or `controller_validated`
  provenance. Enforced children remain a separate event class. Principal runs receive labels through existing
  correlation fields; no workflow prompt prose is parsed.
- Add packaged v3 schema and generated fixtures while preserving the v2 artifact paths unchanged.
- **First-review hardening:** keep routed descendants on one absolute ledger; consolidate mixed chain gates
  into one decision per execution; share strict runtime v3 validation across both readers; runtime-check
  workflow vocabularies; isolate display callbacks from child execution; verify plugin provenance before
  enabled state; and persist only literal installation choices.
- **Second-review hardening:** remove raw corrupt bytes from the canonical `/grants ledger` report; recheck
  workspace/tab on reuse and returned open identity; validate every nested pane-state entry; reject prose in
  v3 display/capability fields and strip all Unicode control/format characters; share one absolute child
  deadline and running-before-terminal append order; and make public builders assert the exact closed wire.
- **Third-review hardening:** pane reuse keys exactly on workspace/tab/ledger rather than invocation `cwd`, and
  the workflow-fact builder joins every other public v3 builder at the final closed-wire assertion.
- **Whole-change-review hardening:** reject stored pane entries whose workspace/tab/ledger disagrees with their
  key, and validate explicit v2 against the frozen schema before presenting it as historical/unjoinable.
- **Critical-retry hardening:** align all seven v3 schema timestamp sites with runtime's seconds `00`–`59`
  profile; reject a running lifecycle event that changes its occurrence deadline; reserve SIGTERM grace inside
  the remaining process budget and enforce the recorded hard deadline with an independent SIGKILL timer.
- **Deadline race repairs:** soft and hard deadline callbacks allow pending child exit delivery one event-loop
  turn before acting, then refuse to rewrite a completed PID as timed out merely because descendant pipes delay
  `close`. A genuinely live PID remains subject to SIGTERM and absolute-deadline SIGKILL. Soft and hard routes
  each have their own child-synchronized regression and mutation. The soft timer begins after a real ready
  marker; the hard route uses a detached Linux process-state observer to establish OS exit before overdue timer
  delivery. Tests use `Atomics.wait` rather than scheduler assumptions or busy-spinning, while a direct
  request-mutation guard forces production to snapshot the hard deadline before spawn. The Linux observer is
  independently bounded and accepts only zombie state or `ENOENT` as exit. The hard proof requires that exit
  before a future recorded epoch, then delays controller delivery across it; observer status is published by
  newline-terminated complete-status polling. An unexported AsyncLocalStorage test clock establishes the proof
  epoch only after readiness without weakening public `runChild` snapshot semantics; synchronization searches
  across arbitrary output chunk boundaries before retaining a bounded overlap suffix. Dedicated mutations
  force internal-control consultation, cross-chunk matching and complete terminal-status grammar. Deterministic
  status tests cover partial/complete writes, timeout, observer error, transient/permanent reads and expiry;
  same-process control tests use a two-party barrier for real controlled/uncontrolled overlap and also cover
  nesting, rejection and post-settlement cleanup. Polling has an independent attempt ceiling; AsyncLocalStorage
  ownership lives only under `test/`; build cleans stale `dist/` first and installed smoke refuses the former
  artifact, leaving no control module in the published package.
- **BREAKING — `LedgerReport.corrupt[]` now exposes `{line, reason}` rather than `{line, text}`.** Raw corrupt
  bytes can contain task/output material and are no longer retained by the public integrity result. Consumers
  that need forensic bytes must read the ledger itself at the reported line; pi-daddy never repairs it.
- **BREAKING — correlation fields rendered as labels/IDs now require the ASCII identifier grammar
  `[A-Za-z0-9@*][A-Za-z0-9@*._:/-]{0,127}`.** Replace spaces with `-` or `_` before delegating. This prevents a
  model-facing `policy_label`/phase/run ID from becoming a free-text task/output channel into the append-only
  ledger and terminal. Other bounded correlation strings remain unchanged. A top-level
  `assurance_scope: null` is normalized away and is not a valid v3 wire value; omit it instead.
- **BREAKING — named check IDs must use the same ASCII identifier alphabet and be at most 460 characters.**
  Rename prose/whitespace keys before calling `runNamedCheck`; invalid IDs now refuse before the executable
  or lease starts rather than failing only when a v3 receipt is appended.

## 0.19.0 — workspace routing is a capability (2026-08-23)

**The four hang fixes below were staged for a 0.18.2 and are released here instead — a decision reversed
deliberately, so the reversal is recorded rather than the reason vanishing.** The paragraph that stood here
argued for cutting them as a patch so a fix for released code would not be gated on a breaking change. The
counter-argument won: **R-131 — workspace routing does not attenuate — is a live escalation in published
0.18.0 and 0.18.1**, a child routed to `staging` can route its grandchild to `prod` with a real lease and a
ledger line that reads as authorised, and the fix for it _is_ the breaking change. A 0.18.2 would have fixed
one defect and left that one open, on a line that then needed supporting alongside this one. Shipping once
fixes all three.

- **FIX — a retained lease no longer reports a retention that did not happen (R-152).** `markRetained`
  returned `void` and `releaseDelegationWorkspace` hardcoded the ledger word, so a `workspace_lease` event
  said `retained` — _"the pane may still be live"_ — for a helper that had already died (the fact is `lost`),
  for a lease already cleanly released, and for a retention whose record could not be written. It now answers
  in the release vocabulary and the caller ledgers what it says. **Breaking for direct library callers only:**
  `WorkspaceLease.markRetained` returns `Promise<LeaseReleaseOutcome>` instead of `Promise<void>`, and
  `LeaseReleaseOutcome` gained `retained` (so `| "retained"` unions are now redundant, not wrong).
- **FIX — an impossible `herdr tab close` bound is rejected at both ends, and as a `RangeError` (R-152).**
  Above `2^31 - 1` the timeout truncates — `Number.MAX_SAFE_INTEGER` becomes 1ms and SIGKILLs every close
  attempt before herdr can act (measured: callback at 3ms for a 3s sleep) — the mirror of the `0` case, which
  means no bound at all. Fractional counts were accepted too. **The exception type changed on purpose:** this
  was a `GovernanceRefusal` carrying `WORKSPACE_LEASE_STALE`, which elsewhere means the lease went stale, so a
  controller switching on codes would retry a permanent caller bug. Both bounds are now validated for read
  leases as well, where the check previously sat below an early return and validated nothing.
- **FIX — a retained writer lease no longer stops its own process from exiting (R-146).** `markRetained`
  leaves the kernel lock and the pane alone by design; it also left the parent's three pipes to the lock
  helper referenced, and the helper was never `unref`ed, so node's event loop stayed alive and `pi` could
  never exit. Measured: `exit=124` (timed out) against `exit=0` for the same sequence ending in `release()`.
  Reached whenever the herdr executor's `tab close` fails. **Which hosts it wedged:** those that let the loop
  drain — pi's `-p`/print mode, and library consumers such as an ADR-0034 external controller. Interactive and
  rpc mode call `process.exit()`, so there the process still left and the on-exit pane sweep still ran.
  Present in 0.18.0 and 0.18.1. Retention still holds the lock: on the parent's exit the helper makes its
  bounded close attempts and then releases, so the worktree is recoverable (R-102) rather than stranded.
- **FIX — one `herdr tab close` attempt is now bounded in wall clock, not only in count (R-146).** The
  helper's `execFile` had no `timeout`, so a herdr that accepted the close and never answered never called
  back: the retry budget was unreachable, no marker was written, and the lock was held **forever** — R-102's
  explicitly rejected outcome. Measured with a `herdr` that sleeps: before, `LOCK=HELD` with no marker
  indefinitely; after, released with the marker written. Tunable via `herdrCloseTimeoutMs` (default 15s).

- Ship a canonical JSON Schema draft 2020-12 contract for `ledgerVersion: 2` plus deterministic fixtures for
  all four event types, generated through the production builders. Stable package export paths let external
  harnesses pin the real contract instead of maintaining a parallel format.
- Add a check-receipt event builder and use it on the production named-check path, so every checked-in fixture
  is produced by the same builder that emits the corresponding ledger line.
- Document strict version dispatch: legacy 0.17 grant records have no explicit version; unsupported explicit
  versions fail closed and are never reinterpreted as legacy.

- **BREAKING — routing a child to a registered workspace now requires `workspace:<id>` in the caller's
  grant.** Every grant that routes must add it; a delegation naming a workspace the session does not hold
  is refused `WORKSPACE_NOT_AUTHORIZED`, with the id recorded in `denied` so it counts as an escalation.

  Until now this was the one governance dimension that did **not** attenuate: the registry inherited into
  every governed child and nothing checked the caller's authority, so a child routed to `staging` could
  route its grandchild to `prod` — with a real lease, a validated CWD, and a ledger line naming `prod`.
  Measured in `docs/probes/g36-workspace-attenuation`, decided in ADR-0035, tracked as R-131.

  Failing open for compatibility was considered and rejected: it would have made an attenuation fix opt-in.
  The migration is one line per grant, and `pi-daddy init` now lists the registered ids commented in
  `.pi/grants.env` so the edit is visible from the file you already open.

- `PI_GRANTS_GATED=workspace:prod` asks a human before a child is routed there, through ADR-0024's existing
  mechanism — the id is the caller's authority for that one delegation and never joins the child's grant.
  `workspace:*` in the gate covers every id.
- `workspace:*` covers the namespace but is **held, never inherited** — R-26's rule, because a descendant
  holding it could route anywhere the registry lists. `agent:*` is unchanged and still inherits. Asking to
  hand `workspace:*` to a child is refused (`NARROWING_VIOLATED`) rather than silently stripped, so the
  ledger never records authority the child did not receive.
- `tool:*` still satisfies a workspace capability: governance is opt-in and an ungoverned session must keep
  routing anywhere.
- A `workspace:` id never reaches pi's `--tools`. It is enforced by pi-daddy before the spawn, which is a
  different and weaker class than the `--tools` allowlist; `docs/SPEC.md` now states both classes explicitly.
- **BREAKING — a registry id must now match `[A-Za-z0-9][A-Za-z0-9._/-]*`.** The registry became an input to
  the grant grammar when an id became the tail of a capability id, so ids that 0.18.0/0.18.1 accepted are now
  refused `GRANT_ID_MALFORMED` at load, naming the file and the id. **Slashes and dots are fine** — a worktree
  named after its branch (`feature/x`) works, and an earlier build of this release wrongly refused it by
  reusing the tool-name grammar. Refused: whitespace (it splits `allowed-tools`), commas and newlines (they
  split a grant — 0.18.1's defect), `*` (it collided with `workspace:*`, so registering a worktree as `*` and
  granting `workspace:*` minted routing over the whole registry), shell metacharacters (they reach the
  `ROUTABLE WORKSPACES` block of a generated `.pi/grants.env`, which tells you to paste them into your
  grant), and non-ASCII (the generated file is reviewed in an editor, where control characters and
  homoglyphs let one id render as another). One bad entry refuses the whole file, so rename before upgrading.
- **The registry must be a regular file under 1 MiB** — a FIFO there blocked session start indefinitely, and
  the read is bounded by one handle `fstat`-ed as a descriptor. **Ownership and mode are NOT checked.** An
  earlier draft of this release added a uid/world-writable guard and this bullet promised it; `e1937cf`
  removed the code when the change was narrowed to ADR-0035 and left the promise here for a day. Nothing in
  0.19.0 checks who may write the registry, and a mode check would not reach the attack that matters — a
  governed child runs as the same uid as its parent. Tracked as R-137.
- No `workspace:` id is live by default in a generated grant, including one a package's `allowed-tools`
  declares. Which worktree a child starts in is the operator's decision (ADR-0028).

### Fixed before release — found reviewing this change

The first group never shipped — they were defects in 0.19.0's own development, caught by two review passes
and a mutation battery, and are listed because ADR-0035 claimed three of them as done (R-133, and that ADR's
amendment). **The entries under "Present in earlier releases" below DID ship**, and an earlier draft of this section put
them under this heading, telling operators the `tool:*` attenuation escape could not affect them. (That draft
then said "two" while three bullets sat under the heading, one of which — the v2 enum — is the single item
here that provably did _not_ ship. It has moved back.)

- **Routing terminated below the root instead of attenuating.** `unknownCapabilities` did not know the
  namespace, and a catalog is always present in a real session, so every requested `workspace:<id>` was
  refused as an unknown capability. No child could be granted one, which made the "two authorities" model
  unreachable. This was the headline defect.
- The `PI_GRANTS_GATED=workspace:<id>` gate above was claimed and inert.
- `pi-daddy init` had never heard of the workspace registry.
- `allowed-tools: workspace:prod` in a `SKILL.md` became `tool:workspace:prod`, which names nothing.
- `isSafeCapability` rejected the namespace, so the boundary that generates grants could not emit the
  capability this release makes mandatory.
- `subsumedBy` reported `workspace:*`-covered ids as subsumed, contradicting its own rule.
- The v2 ledger contract's `refusalCode` enum is now **generated** from `REFUSAL_CODES` by
  `scripts/generate-ledger-v2-contract.ts` instead of hand-maintained beside it. `WORKSPACE_NOT_AUTHORIZED`
  joins the enum in this release; `contracts/ledger/v2/README.md` records why that is a legitimate v2 edit
  rather than a v3 — v2 has never been published, so nothing can have pinned it. It is **not** the last such
  edit: every other closed enum in that schema is still hand-maintained beside its source array — `test/ledger-contract.test.ts`
  asserts each equality, so the same ambush waits for whoever adds an executor kind or a lease outcome. (First
  written as "five"; the figure is larger and is not worth restating, since the test file is the list.)

### Present in earlier releases — read these before upgrading

**Upgrade if you run governed delegation trees, and read R-135 first.**

- **R-135, and it is not part of this feature.** `tool:*` was reaching delegated children. R-26's rule —
  a wildcard is held, never inherited — was enforced only in `childEnv`, the interceptor path, while
  `delegate.ts` (the path that spawns, since 0.7.0 — ADR-0016) applied no filter, and `tool:*` is not universal enough
  for `assertNarrowing` to stop. A parent holding `tool:*` and delegating `tools: ["tool:*"]` gave its child
  `tool:*`, so attenuation ended at the root. **Present in every published version.** One shared
  `inheritableGrant` now serves both paths. If you run governed delegation trees, this is the entry to read.

- **R-134.** Session start no longer warns that a gated `agent:` id "does NOT gate spawning that definition".
  That was R-47's partial fix in 0.11.1 and false from 0.12.0, when ADR-0024's gate landed. The warning
  outlived the defect across eight published versions (0.13.0 through 0.18.1), and the integration suite
  required it to, while advising operators to
  remove a control that works.

## 0.18.1 — SECURITY: a capability id containing a comma minted authority

**Upgrade if you use `tool:*` or `agent:*` in any grant.** Present in 0.18.0 and every earlier published
version that has the wildcard prefix rules.

`PI_GRANTS_GRANT` is comma-separated. A capability id containing a comma was admitted by a wildcard's
**prefix** rule — `agent:x,tool:bash` starts with `agent:`, so a root holding `agent:*` covered it — then
written verbatim into the child's grant and split by the child into two capabilities. The child received a
real `tool:bash` from a tree whose root never held it, `denied` was empty, so nothing recorded an
escalation and the ledger line read as an ordinary authorised delegation.

`tool:*` is affected identically, since it covers every namespace.

Fixed with two guards: a malformed id can no longer be **granted** (it lands in `denied` and is recorded as
the escalation attempt it is), and neither grant writer will **emit** one. No legitimate id is affected —
`ext:@scope/pkg/tool`, `skill:my-skill`, `agent:my_agent` and both wildcards are unchanged. Tracked as
R-132.

## 0.18.0 — generic runtime enforcement for external controllers

- Optional correlation metadata joins capability decisions to run/task/workspace/context IDs, candidate
  `tree_sha`, sequence floors and opaque policy metadata. Trusted task/definition/request/effective digests
  are computed separately; supplied IDs and digests never grant authority.
- Correlated gated approvals bind the exact definition, task, requested/effective capabilities,
  workspace/context and parent. They do not inherit. Legacy calls without correlation keep their existing
  approval behavior. Persisted approvals retain the 30-day expiry; `once` remains one-use. Concurrent exact
  scopes never share a dialog or rebind one human answer to another task.
- Operator-registered Git worktrees can be selected by ID. The child starts at the validated canonical root;
  a kernel `flock` permits at most one pi-daddy-governed writer per canonical root. Caller `read` cannot
  lower write-capable grants; parent death stops the attached process/herdr tab before recovery. This is
  coordination, **not path confinement** and not exclusion of unrelated writers or detached bash children.
- Stable refusal codes accompany existing human diagnostics.
- `pi-daddy/check-runner` runs operator-named executable+argv definitions without shell interpolation,
  with an environment allowlist, timeout/output bounds, privately staged exact executable bytes, and
  pre/post-verified Git HEAD/candidate-tree receipts under an exclusive coordination lease. Arbitrary
  executables remain arbitrary code; no filesystem/network sandbox is claimed.
- **BREAKING — ledger format v2:** append-only capability, workspace-lease, child-lifecycle and
  check-receipt events. The new reader accepts legacy grant lines. Three things a consumer must know, two of
  which are compile-or-run breaks rather than advisories:
  - External readers that assume every line is a grant record must **switch on `event`** first.
  - `LedgerReport` (published via `pi-daddy/ledger`) gained **required** fields — `events`,
    `workspaceLeases`, `lifecycle`. Any TypeScript consumer that constructs one, or handles it
    exhaustively, breaks at compile time.
  - `report.records` **changed meaning**: it counted every parsed line and now counts capability decisions
    only, with lease/lifecycle/receipt lines going to `events`. A consumer reading it as "ledger lines"
    silently gets a different number.
  - A line carrying `ledgerVersion` is now **rejected as corrupt** unless it satisfies the full v2 field
    set, which matters to anyone who hand-writes or re-emits ledger lines.
- **BREAKING — `correlation` is a whitelist.** Only the pinned schema 1.0 field set is accepted; strings are
  capped at 512 characters, `assurance_scope` at 4 KB, and an **undeclared key is refused by name** rather
  than passed through. A caller sending extra fields must stop. This is a privacy control: `correlation` is
  model-facing and copied verbatim onto every append-only event, so an unbounded object was a channel for
  writing arbitrary text into a file that carries no prompts, arguments or results.
- **BREAKING for direct API callers — `WorkspaceLease.release()` returns
  `"released" | "released-unrecorded" | "lost"` and no longer throws**, and `recovered` is
  `boolean | "unknown"`. `WorkspaceLeaseOutcome` gains `uncontended`, `released-unrecorded`, `lost` and
  `retained`. Code that relied on `release()` rejecting must read the value instead.
- **Fixes from a six-reviewer pass over this candidate before release.** The capability invariant held on
  every path any reviewer could construct; these are the runtime half. `flock`'s command inherits the lock
  file descriptor (measured — `docs/probes/g35-flock-fd-inheritance`), so teardown killing only the wrapper
  stranded the lock and reported it to everyone else as a conflict. `recovered` could assert a crash after a
  clean handover and hide a real one. The herdr close loop retried forever while holding the lock. A bound
  approval could be spent outside the workspace it named, because two of its six identity components were
  read from caller-supplied correlation. A refused delegation could leave a 30-day approval on disk. A child
  could mint the upstream controller's `BLOCKED_CRITICAL_ASSURANCE` verdict out of a timeout. Fan-out
  discarded every sibling error but the first. Five planner refusals and every execution-phase failure
  carried no stable code. See `docs/03-risks.md` R-99…R-118 and the ADR-0034 amendment, which also lists
  what the pass did **not** resolve.

New public subpaths: `pi-daddy/correlation`, `pi-daddy/refusals`, `pi-daddy/workspace`, and
`pi-daddy/check-runner`.

## 0.17.1 — no functional change: the release that exists because a rule got enforced

**Nothing in the shipped code changed.** This tarball differs from 0.17.0 in its version and in this file,
and that is stated here rather than dressed up, because a changelog that implies behaviour changed is worse
than a version nobody needed. `dist/`, `src/` and `extensions/` are byte-identical to 0.17.0.

What happened is in the repository, not the package: working rule 10 — **`main` is only ever advanced by
merging a pull request** — plus `hooks/pre-commit`, which refuses a commit on `main` and names a recovery that
is never a force-push, and `test/branch-guard.test.ts`, which pins it against seven mutations of the hook
(tests are not published, so that file is not in this tarball either).

**Why a version at all**, since nothing here changed: rule 10 says version bumps take the same path as
everything else, and this one did — branch, PR, review, squash-merge. The rule's first draft was reviewed by
six independent agents across two rounds that found sixteen defects, including that _"never commit to `main`"_
forbids the merge the rule requires, and that the guard written to fix that had reproduced the same defect in
shell. `docs/03-risks.md` R-85 and the 2026-08-18 session-log entry hold the details.

**Also fixed here:** this file claimed "Newest first" while 0.14.0 sat above 0.17.0, 0.16.0 and 0.15.0. The
order is now what the sentence says it is.

## 0.17.0 — `delegate_chain`

**Sub-agents in sequence, each seeing the previous one's output** (ADR-0033). The third and last spawn tool, and the
one that removes the last reason to keep an ungoverned spawner installed alongside this one.

- **The handoff is fenced, labelled and nonce-delimited.** A chain makes step N's task the output of a governed
  child, which is the highest-authority text a child receives after its own `SKILL.md`. The label is _framing_ — a
  determined injection can argue with it — but the **nonce is mechanism**: minted after the producing child
  finished, so it cannot forge a closing delimiter. ADR-0033 records the stronger option (quarantine to a file the
  next step must `read`) as the prepared answer if framing proves insufficient.
- **Gated upfront: one dialog per capability _and_ definition, all before the first step runs.** Approvals arrive
  together instead of interrupting a running pipeline. Not one dialog for everything — an approval is keyed
  `capability@subject`, so a single dialog spanning several definitions would ask about one and spend the answer on
  the rest. ADR-0033 originally specified that, three reviewers found it was a privilege path, and the ADR carries
  the amendment.
- **Declined means nothing runs.** Running only the ungated steps would return a partial result that reads like a
  complete one.
- **A failed step aborts the rest**, and everything completed still comes back.
- **`taskFrom` in the ledger** — which child's output composed this step's task. The question a
  framing-not-enforcement handoff makes worth answering.

**What to do about it:** a chain spends one budget unit per step, so a seven-step pipeline needs
`PI_GRANTS_FANOUT=12` (the default is 8). At most 8 steps.

**Also:** `test-integration/herdr.it.ts` now checks herdr's own contracts against a real server in an isolated
workspace — the gap that hid three shipping defects in 0.16.0, where the unit fake was a _claim_ about herdr that
nothing verified.

## 0.16.0 — children you can watch, in panes chosen for you

**If herdr is running, your sub-agents now run in herdr panes without you configuring anything — and the
parent shows what each one is doing while it works.** Two ADRs, shipped together.

### `PI_GRANTS_HERDR` is three-state, and unset now means _probe_ (ADR-0031)

| Value | Behaviour                                                                                                                               |
| :---- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| unset | Probe once at session start (`herdr tab list`, 2s bound). A server that **answers** ⇒ herdr panes; anything else ⇒ captured subprocess. |
| `1`   | Demand herdr. **Every delegation refuses** if it is unreachable — no fallback.                                                          |
| `0`   | Demand the captured subprocess. No probe.                                                                                               |

**Not a `PATH` check.** A binary with no server behind it would make every delegation fail at `tab create`, on
a path nobody chose — so only a _reachable_ server counts. This reverses part of ADR-0016 point 6, which
refused auto-detection on the grounds that a run must not "silently relocate"; the answer to _silently_ is that
the executor is now named at session start, in `/grants`, and per child in the ledger.

**What to do about it:** nothing, unless you relied on an unset variable meaning subprocesses. If you did, set
`PI_GRANTS_HERDR=0`.

A stale `PI_GRANTS_HERDR=1` in a shell profile still breaks delegation on a machine without herdr — **as it did in
0.15.0**, where every child failed at `tab create`. There was never a fallback to lose. What changed is that the
failure is reported at session start, names the variable, and says what to set instead, rather than surfacing as a
per-delegation spawn error.

### A running delegation is visible (ADR-0032)

Both tools discarded pi's `onUpdate`, so a delegation showed the bare word `delegate` from the call until the
result — up to ten minutes, and the same one word for all eight children of a `delegate_all`. Now there is one
status block per call, redrawn in place, with a three-line tail per child and its herdr agent and pane id:

```
2 children · herdr panes

review   agent review-d0.1   pane w7:t12   running  0:42
  3 findings so far: unchecked nil at
  session.ts:88, missing expiry compare…
```

Both executors stream. The block is a **display, never the result** — the answer is still what the child
returned.

### Panes live until you get your prompt back

A pane used to be destroyed the instant its child settled, so a twenty-second child's pane was gone before
anyone could switch to it. Panes now belong to the **agent run** and are swept at `agent_settled`, capped at 8
at once, with process `exit` as the backstop. `PI_GRANTS_HERDR_KEEP_PANE=1` still means _not even then_.

A child's pane also defaults to the **parent's own herdr workspace** now, so switching to one is a tab away
rather than a workspace away.

### Fixed before release — eighteen defects from six independent reviewers

Everything above was implemented, then attacked by six reviewers with one written hypothesis each. Two were
shipping blockers, and they change what the herdr path guarantees:

- **`herdr agent stop` does not exist.** Measured against herdr 0.7.5. Three call sites issued it for nothing, and
  `docs/probes/g16-herdr` asserted it worked — from a rerun block that was never run. Closing the tab is the only
  kill herdr offers, so an unsettled child now loses its tab at once; leaving it would have left a governed child
  working with its grant after its result was reported.
- **herdr binds an agent name to its tab.** With panes outliving their calls, the **second `delegate` of every
  turn** failed with `agent_name_taken`. Names are now unique per spawn.
- **The 8-pane cap killed live siblings**, because pi runs tool calls in parallel by default. Only _settled_ panes
  are reclaimable now; if they are all live the cap yields rather than enforcing.
- **The pane reader amplified output 89,000×** once a pane scrolled or passed the output cap: `agent read` returns
  a snapshot of a bounded terminal and was being diffed as an append-only stream.
- **The output cap counted bytes but truncated by UTF-16 code units** — 2048 bytes through the 1024 default on
  non-ASCII — and a multi-byte character split across a pipe boundary became U+FFFD **in the child's answer**.
  Both pre-existing, both fixed.
- **A failed pane read came back as the child's successful answer**, and a truncated pane never said so.
- **The session-start executor line never reached pi's TUI**, because consecutive `info` notifies overwrite each
  other — which also means `holding [...]` has been silently overwritten since the spawnable summary was added.
  All info lines are now one message.
- **The approval dialog ran before the refusal**, so a demanded-but-unreachable herdr could bank a 30-day approval
  for a delegation it then refused.

Six tests that could not fail were rewritten, each re-verified by re-applying the mutation that had defeated it,
and coverage was added where it was simply absent — including that nothing verified a real spawn records
`executor: "herdr"`. 461 unit tests, up from 442.

### Also

- **`/grants ledger` tallies executors**, so "which children ran in panes?" no longer needs `jq`.
- **The tripwire names `delegate_all`.** It said only _"Use `delegate` instead"_, and a request for parallel
  work was answered with a single sequential call as a result.
- **The ledger records `executor` per child** — required, not optional. The executor is decided by a probe now,
  so nothing outside the record preserves which one ran, and the two paths do not produce the same argv.
- **R-62 re-rated L×L → M×L.** Its "low severity" rested on the herdr executor being opt-in, which is no
  longer true. The failure is unchanged; how often anyone meets it is not.

## 0.15.0 — `/grants init`, a grant that survives without an env var, and a setup that was wrong

**Setup is two steps instead of five, and one of the five was wrong.**

```bash
pi install npm:pi-daddy
pi install npm:principal-pi-skills
pi
/grants init
```

- **`pi install`, not `npm install`.** This package's own documentation said `npm install`, and that is not
  how pi packages are installed: `pi install` registers the package in pi's settings, which is what makes
  the extension auto-load, and it installs to `$PI_CODING_AGENT_DIR/npm/node_modules` rather than the
  project. **`init` searched only the project and so found nothing for anyone who followed pi's own
  instructions** — telling them to install a package they had just installed. It now searches both roots,
  project first so a pinned copy outranks the machine-wide one.
- **`/grants init`** scaffolds definitions, asks about the capabilities that can change your machine, and
  applies the answer to the session you are already in — **no `source`, no restart**.
- **A grant can now come from a store**, at `$PI_CODING_AGENT_DIR/grants/<project>.json` — **outside** your
  project, because a ceiling a child holding `tool:write` could rewrite is not a ceiling. `PI_GRANTS_GRANT`
  **always wins**: it is how a child is governed and how CI is configured. `.pi/grants.env` is still written
  and still worth committing — it is the reviewable record, no longer what the enforcer reads. (ADR-0030)
- **The dialog does not ask questions whose answers cannot matter.** `tool:bash` subsumes `write` and
  `edit`, so once bash is granted those are conferred; asking anyway let an operator answer _no_ to
  `tool:write` and then watch `build` be allowed it. It now reports them as already conferred instead.
- **An unknown `/grants` subcommand is refused rather than ignored.** `/grants init` used to print the
  ordinary status screen with the word silently dropped, so a command that did not exist looked like it had
  worked.
- **`init` counted authorisations and called them declarations** — "7 skill(s), 3 declaring allowed-tools"
  when all seven declared.

## 0.14.0 — `pi-daddy init`, and a startup line that names what it will and will not spawn

> **Reviewed before release by five independent agents, one hypothesis each. All five found something, and
> nine defects were fixed here** — including one that executed arbitrary code from the file this feature
> tells you to commit (R-78), one that overwrote an operator's file and wrote through symlinks (R-79), and
> one where the startup line blamed your `SKILL.md` files for a misconfigured environment variable (R-81).
> **ADR-0029 came out of that review**: the generated grant is read-only by default. The reasoning for each
> is in `docs/03-risks.md` R-78 through R-82.

The pi-daddy half of making this package and a package of skills work together out of the box
(`docs/HANDOFF-principal-pi-skills-integration.md`, items B1/B2/B4; **ADR-0028**). Nothing about grant
resolution, enforcement, approvals or the ledger changed — this is the part before and around them.

- **The generated grant is READ-ONLY by default** (ADR-0029). `init` grants what the copied skills declare
  minus anything that can change your machine — `bash`, `write`, `edit` and the universal capabilities are
  written **commented**, naming the definitions that need them. `init` + `source` gives a working read-only
  setup; widening costs one deliberate uncomment. The reason: `PI_GRANTS_GRANT` is what _bounds_ a declared
  ceiling, so generating it from those ceilings would give the bound and the bounded one author, and it
  would not be you.

- **`npx pi-daddy init` scaffolds a governed project.** It reads `<cwd>/node_modules` for packages declaring
  skills in their own `package.json` (`"pi": {"skills": [...]}`, pi's convention), copies each declared
  `SKILL.md` into `.pi/skills/`, and writes an annotated `.pi/grants.env`. That replaces, per skill: make a
  directory, copy the body, hand-write frontmatter, choose a capability set with no guidance, and assemble a
  `PI_GRANTS_GRANT` string by hand — seven times for `principal-pi-skills`.

  **It chooses no ceiling, and that boundary is the whole design.** A skill that declares `allowed-tools` is
  copied byte for byte; one that declares none is copied with a _commented_ placeholder and stays
  unspawnable until a human fills it in. The placeholder is deliberately not a working example, so
  uncommenting it unedited fails loudly instead of granting something nobody decided. An existing file is
  **kept**, never overwritten — that edit is the capability decision, and a second `init` run is exactly
  when it would be destroyed. `--force` exists and says what it costs.

- **Session start says how many definitions are spawnable, and names the withheld ones.** The line reported
  the grant and never the definitions, so _"governance is working"_ and _"did the install fail?"_ looked
  identical:

  ```
  grants: 1 of 7 definitions spawnable — review
    withheld: architect, build, … — need agent:architect, …, which this session does not hold
  ```

  Classified by the same planner a real spawn comes through (no human is asked, stored approvals count), and
  it speaks even when **nothing** is spawnable — which is the state most worth being told about. It is an
  upper bound: it runs before the tool surface is observed, and `/grants` is the settled answer.

- **A worked `principal-pi-skills` example in the README**, replacing the invented one, with every line
  produced by running the commands (`docs/probes/b2-init-principal-pi-skills`).

- **Fixed before release: a skill's `allowed-tools` VALUE could execute code from the generated grant file**
  (R-78). `ceilingForDefinition` passes `ext:`/`skill:`/`agent:` entries through as written — correct for
  enforcement, where the catalog refuses what it does not know — so a package declaring
  `allowed-tools: Read,ext:x";touch /tmp/pwned;PI_GRANTS_GRANT="` produced a `.pi/grants.env` that ran the
  payload when sourced: silently, exit 0, with the variable left looking plausible. It survives
  `--ignore-scripts` and travels in the file you commit. Declared ids are whitelisted now, `tool:*`/`agent:*`
  from a package are refused, and the assembled grant is charset-checked before the file is written at all.

- **Fixed before release: `init` overwrote an operator's file and wrote through symlinks** (R-79). The
  presence probe was `readFile`, which treats _unreadable_ as _absent_ — so a permissions-restricted
  `SKILL.md` was replaced and its ceiling **widened**, with no `--force`. And `writeFile` follows symlinks, so
  a dangling link at a target path created the file outside the project while reporting an in-project path.
  Both are one `open(path, "wx")`. `--force` no longer regenerates `.pi/grants.env`, and `pi-daddy init
--Force` is no longer accepted as a silent no-op.

- **Fixed before release: the startup line blamed your files for a session-level refusal** (R-81). A session
  at its depth limit, or with a malformed `PI_GRANTS_MAX_DEPTH`, was told its `SKILL.md` files were written
  wrong — two lines above `/grants` saying "delegation is disabled (maxDepth 0)". A session with no
  `tool:delegate`, which has no delegate tool at all, was told definitions were spawnable.

- **Fixed before release: a skill's directory name could write a capability into the generated grant**
  (R-77). A name is interpolated into a comma-separated `PI_GRANTS_GRANT`, into a file the operator sources,
  and into a path. A package shipping a directory called `a,tool:bash` produced
  `PI_GRANTS_GRANT="agent:a,tool:bash,…"` — `tool:bash` in an operator's grant, declared by no definition.
  Names are now whitelisted at discovery and a refusal is printed with its reason.

- **Fixed before release: `npx pi-daddy init` printed nothing and exited 0 for every installed copy** (R-73).
  npm installs a bin as a symlink, so `process.argv[1]` is the link and the entry-point guard compared it
  against the real file's URL. Caught by the smoke test, which now runs the installed bin — the same class of
  defect as the `exports` map that worked in the tree and threw for every consumer, and the second time that
  script has caught it.

## 0.13.0 — the approvals file gets the lock the ledger already had, and two silences end

Closing the last items that were open rather than out of scope, then **red-teaming the result**: an
operator review and four independent agents, each given one hypothesis to attack. Between them they found
eight further defects **in that work**, all repaired here before release. The two worth knowing about
as a user of this package:

- **The file lock admitted two writers into the critical section.** `rm(lockPath)` deletes whatever is at
  the path, not the lock this process created, so a broken stale lock cascaded: the old holder freed the new
  owner's lock on the way out, and the next arrival — which raced nothing — walked in beside it. Reproduced
  across real OS processes. Every lock now carries a token and proves ownership before deleting.
- **The ledger over-claimed human approval under concurrency.** One _Allow for this session_ answered under
  a fan-out of eight wrote eight lines each recording `approvalSource: "prompt"`. Riders now record
  `session`, which is what actually happened.

One breaking change, and it is a type.

- **BREAKING: `revokeApproval` returns `"revoked" | "absent" | "failed" | "busy"`**, not a boolean. It had
  two outcomes for four facts, and `/grants revoke` printed _"no persisted approval named X"_ whenever the
  write failed — telling an operator that the approval they are revoking does not exist **while it is still
  in effect**. The most alarming outcome wore the most reassuring message. `busy` is separate because a lock
  timeout happens _before_ the load, so nothing was looked at and nothing may be claimed about the entry.
  Callers switching on the boolean must switch on the string; `"revoked"` is the only success.
- **Approval writes hold a lock (R-49).** Every write is load → modify → write and none of them was
  serialised, so session 1 could load, session 2 could revoke, and session 1's next save would restore the
  revoked entry for the rest of its 30 days. The lock is the ledger's, moved to `src/file-lock.ts` and used
  by both — one implementation, two callers, opposite failure policies: the ledger fails a delegation closed
  when it cannot take the lock, the approvals store never fails your work, because it is a convenience cache.
- **`/grants ledger` counts where each approval came from.** ADR-0020 keeps the persistence layer on an
  asserted fatigue argument and named the evidence that would settle it — `persisted` against `prompt` over
  real use. The data was already recorded and nothing read it. **Two numbers, both labelled**: raw records
  are an _upper bound_ on prompts avoided, because within one session only the first would have been a
  prompt and the rest come from the in-memory session cache; distinct `capability@subject` pairs are the
  closer estimate. Reporting records alone overstated the layer twentyfold in the obvious case (R-63).
  Records written before per-capability sources existed are reported as _not counted_ rather than folded in,
  because that older scalar over-claimed `prompt`.
- **A revoke is documented as taking effect at the next gate check**, not "immediately". A spawn whose gate
  check already passed is not retracted by a revoke arriving microseconds later — inherent to revoking
  anything, and no lock closes it.
- **An unreadable ledger no longer silences session start (R-60).** `verifyLedger` rethrows on anything but
  a missing file, and that call sat inside an empty catch — so a `PI_GRANTS_LEDGER` pointing at a directory
  produced no alarm, no warning, and not even the line saying governance was on.
- **Herdr panes opened by a killed process are closed at exit.** Coverage is exact and documented in
  `src/pane-reaper.ts`: normal exit and `process.exit()` are covered; SIGKILL is not, and neither is a
  SIGTERM nothing else in the process is listening for. **No signal handler is installed**, deliberately —
  one here would suppress Node's default termination and turn pi's "interrupt this turn" into "exit pi".

---

Versions before 0.13.0 (never published) were moved to `../../docs/archive/CHANGELOG-prepublication.md` (repository `docs/archive/`) on 2026-09-21.
