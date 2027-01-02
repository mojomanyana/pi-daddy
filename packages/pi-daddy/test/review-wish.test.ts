/**
 * What a request says about a review (reviewWish, src/kernel/work-mode.ts). It decides two things: whether the model may
 * start a review of its own (every answer but "refused"; review-budget.ts) and whether the delivered change is held until
 * one ran ("asked"; extensions/work-mode.ts).
 *
 * A clause asks for one or refuses one; every other use of the word only mentions it (2026-12-29), and so does what is
 * not clear: no paid review is forced by it, and none is forbidden (2026-12-31). A clause that turns a review down refuses
 * it, unless it speaks of the state of the work ("not before the tests are green"), of the user's own time or of the past.
 *
 * One sentence a line, \\n for a line break. A new pattern needs a sentence here that fails without it.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { asksForReview, reviewWish, type ReviewWish } from "../src/kernel/work-mode.ts";

const SENTENCES: Record<ReviewWish, string> = {
  // A review of the work is wanted, also in words that hold a "not": the delivery waits for it.
  asked: `
    Please review.
    Fix the bug and then review
    review everything
    review all changes
    review our changes
    review the changes
    review the last commit
    review the new code
    review the branch
    review the pull request
    review src/foo.ts
    review PR 12
    Review PR #12 and fix what you find
    review what you did
    review what I changed
    make sure it's reviewed
    I want this reviewed before I merge
    have the change reviewed
    have the changes reviewed by a second agent
    get it reviewed
    needs review
    do a final review
    do a careful independent review
    do a thorough code review
    do an independent review
    run the review
    and give it a review
    with review at the end
    then a review please
    Have a reviewer look at it
    use a reviewer agent when done
    spawn a reviewer
    get a second opinion / peer review
    Re-review after the fix
    REVIEW my change
    Fix the limiter and get a review of it
    /principal-review-branch main
    /skill:review
    /skill:review-security src
    add the endpoint, review and commit
    implement it, test it, review it
    Bitte ein Review machen
    Mach danach ein Review
    Don't forget to review it
    don't skip the review
    do not finish without a review
    never merge without a code review
    Do not commit before you review it
    It's not working, review it
    This is not urgent but review the code
    No tests yet, review the code
    I'm not sure, review my change
    There was no review yet, so please review it
    Build the limiter, then get a review of it
    please review this
    Build the thing, then review the change
    Clamp negative widths in area() and have the change reviewed
    please review page 3 of the report
    Review comments in src/a.ts for typos
    review the review page
    Fix the review page and then review the change
    Fix the login page and review it
    Add a page for orders, then have it reviewed
    Add a form to edit the order. Review it when done
    Finish the feature with a review
    Let the users table migration be reviewed
    Let customers edit orders; review my diff first
    run two reviews
    get reviews from two agents
    No, review it
    don't commit without a review
    nothing gets merged without a review
    no merge without review
    You can't skip the review
    not a full review, just a quick review of the diff
    fix it and review/test it
    Do it without changing the API and review it
    I will need a review
    I need to review PR 12, help me
    Can you review it?
    could you review that for me
    I'd like you to review it
    make the reviewer check the tests
    don't stop until a reviewer approves
    do not merge until it has been reviewed
    don't just write it, review it
    Never ever skip the review
    I want a review of this
    Do a peer review
    I'll need this reviewed by tomorrow
    Fix src/review.ts and review it
    I will review the plan; build it and have it reviewed
    Don't change the API. Review the code.
    Do not touch the tests, but do review them
    No problem, review it then
    after the review, commit
    Review the spec and build it
    review and fix the tests
    - fix the bug\\n- review it
    fix the bug\\nreview it\\n
    Don't merge anything to main without a review
    Nicht ohne Review mergen
    run /principal-review-branch at the end
    run /skill:review when done
    I don't want to skip the review
    Have it built by one agent and reviewed by another
    Can I get a review?
    Let me know when the review is done
    I'll wait for the review
    we will ship after a review
    Don't review the old code, review the new one
    Fix the list and run the review step
    Get a second opinion on this.
    Fix it and let another agent review it
    Please double-check your work with a reviewer.
    Review: is slug.js correct? Fix what is wrong
    Do it without tests but with a review
    Fix the bug and do not stop until a review found nothing
    The last PR had no review, so please do one this time
    There was no review last time, please get one now
    I can't review it myself, so please review it
    Nobody will review it, so review it yourself
    Fix it. I will not have time to review it, so have another agent review it
    Skip the review of the docs but review the code
    Merge it only after a review
    When you're done, please review it
    At the end, do a review and fix what it finds
    Write the import script. Then let a reviewer go over it.
    Mach bitte ein Code-Review davon.
    Could you give src/auth/session.ts a quick review?
    Implement the refund flow, and once it works start a reviewer for it.
    pls review my PR
    At the end do a review
    Let's carefully review the diff
    Can someone review this?
    help me review PR 12
    Perform a security review of the parser
    Implement it with a final review
    Implement the CSV export with a review.
    Implement this with a review
    Build the filter with a final review at the end.
    Can you fix the failing test with a code review?
    Refactor src/a.ts with an independent review
    Add pagination with a review by another agent
    Migrate the tests to vitest with a quick review afterwards
    Port the script to Python with a review of the result
    Request a review after that
    Would you mind reviewing this?
    Start with a review of the auth module, then fix it
    Ask another agent for a review
    Implement the export and don't forget the review step
    There were no reviews on my last two PRs, so review this one properly.
    Skip the unit tests for now, but do review the diff before you stop.
    Build the limiter. It must be reviewed by an independent agent.
    The change must be reviewed before you finish
    The change should be reviewed
    The code has to be reviewed
    The code needs to be reviewed
    The result should be reviewed by another model
    everything must be reviewed before you finish
    Add the endpoint. Must be reviewed.
    This has to be reviewed by a second agent
    Your work should be reviewed at the end
    All changes need to be reviewed by a sub-agent
    Make sure the change gets reviewed
    Make sure it gets reviewed
    Make sure a reviewer looks at it
    Ensure the code is reviewed before you stop
    Implement the export; a review is required
    a review is required before we merge
    Add the endpoint. Review required.
    A final review is needed
    A review by a second agent is needed
    Launch a reviewer when done
    Call the reviewer
    Trigger a review
    Trigger an independent review when you are finished
    Delegate a review to a sub-agent
    Delegate the final review to another agent
    End with a review.
    Conclude with an independent review
    Wrap up with a review
    Follow up with a code review
    Kick off a review once the tests pass
    Bring in a reviewer
    Build the limiter with tests and a review
    Build the limiter with tests and a final review
    Build the limiter with unit tests, docs and a review
    Build the limiter, including a review
    Implement the parser including a code review
    Build the limiter incl. code review
    Have a sub-agent review the change
    Ask a sub-agent to review the change.
    Ask a subagent for a review
    Use a sub-agent to review it
    Use a subagent for the review
    Start a sub-agent that reviews your work
    Spawn two reviewers
    Let two reviewers check the change
    Have two agents review the diff
    Get three independent reviews
    We need two reviewers on this
    Use the review skill at the end
    Run review-security on it
    Run the review agent
    Refactor the parser, reviewed by a sub-agent
    Fix the bug.\\n1. Write tests\\n2. Independent review\\n
    Also: independent review of the change
    Fix the bug + review
    Steps: implement, test, review
    I expect a review at the end
    Don't call it done without a review
    It is not done until it is reviewed
    You're not done until a review has passed
    Once done, ask for a review
    After implementing, run a review
    A second agent should review it
    Another model should review the change
    Someone else should review this
    You should get this reviewed
    You must have this reviewed
    I'd appreciate a review
    I'd love a second opinion on this
    A review would be great
    A review at the end, please
    Could we get a review on this?
    Can you get it reviewed?
    Would you please have this reviewed?
    Don't forget to have it reviewed
    Don't forget about the review
    No need for tests, but do a review
    I don't need docs, I need a review
    Lass es reviewen
    Lass die Änderung von einem zweiten Agenten reviewen
    Bitte mit Review
    Bitte reviewe den Code
    Mach am Ende ein Review
    Danach bitte ein Review
    Ich möchte ein Review
    Ein Review am Ende bitte
    Es muss reviewt werden
    Vergiss das Review nicht
    Baue den Export mit Tests und Review
    Nicht ohne Review committen
    When everything works, have somebody independent review it.
    Add retries to the client. I want a reviewer to check it.
    Fix the race in the queue and ask for a code review before you tell me it's done.
    Please implement dark mode, test it, and run a reviewer over it.
    Implement the importer; once the tests are green, start an independent review.
    Finish the migration, and don't hand it over before someone reviewed it.
    Do the refactoring and let a fresh agent review the result.
    Write the script, then have it checked by a reviewer.
    This is risky code, so a review is a must.
    Please get a second opinion before you commit.
    Change the timeout to 30 s and get the change reviewed.
    Make the change, then do a review pass.
    Fix the tests. Afterwards a code review, please.
    Let the review agent check your diff.
    Before finishing, have the security reviewer go through the changes.
    At the end I want a review by another model.
    Every change has to be reviewed.
    Please review your own changes at the end.
    Implement it carefully and review your work.
    Get someone to review the patch.
    After you finish, send it to a reviewer.
    Bau den Filter ein und lass ihn danach reviewen.
    Add tests and request review.
    Do the upgrade with review.
    Check the result with a reviewer.
    Please make sure that an independent reviewer approves the change.
    Final step: review.
    Do not report success until the review has passed.
    Refactor the store. I'd like someone else to review it when you are finished.
    Port the CLI to TypeScript and make sure to run a review before you hand it back to me.
    Fix the memory leak. Have an independent agent review the fix and address what it finds.
    Can you add caching to the client and then have it reviewed?
    Add input validation. Then ask for a review and fix the findings.
    Do the change in small steps and get each step reviewed.
    Finish by having a reviewer look at the diff.
    Implement SSO. Security matters, so do a security review at the end.
    Update the parser; please also run a code review.
    When done, launch the review agent.
    Add a retry. A second pair of eyes would be good, so please get a review.
    I want you to build it and have another agent review it.
    Please implement the feature, write tests and let it be reviewed.
    Make it work, make it clean, get it reviewed.
    Rewrite the scheduler (and get a review).
    Rewrite the scheduler - with a review at the end.
    Once everything is green, request a code review.
    Before you commit, let a subagent review the changes.
    Fix #123. Needs a review before merge.
    Fix the crash and have the fix reviewed by a different model.
    Clean up the CSS, then request a review from another agent.
    Do a self-review at the end.
    Your changes must be reviewed by a second model before you report back.
    The patch should get reviewed too.
    I would like to have the result reviewed.
    I'd want an independent review for this one.
    We should have this reviewed.
    Upgrade React to 19, then double check with a reviewer that nothing broke.
    Spawn a review subagent at the end.
    Use two reviewers for this change.
    Let Opus review it when you're done.
    Implement it test-first and close with an independent code review.
    Please do not skip the final review.
    Never deliver without an independent review.
    pls get this reviewd by an agent and review the result
    Review the diff before you finish.
    Review my last three commits
    Do the migration. Review everything carefully before you answer.
    You must run a review when the work is finished.
    It would be nice to get a review
    Add the button and please review the result with a fresh reviewer.
    And don't forget: a review at the end!
    IMPORTANT: have the result reviewed
    TODO:\\n- fix the date parser\\n- add a test\\n- code review by a second agent
    1) implement 2) test 3) review
    Implement, test and review the export.
    Bitte lass das am Ende von einem anderen Agenten reviewen.
    Implementiere den Export und mach dann ein Code-Review.
    Fixe den Bug und reviewe danach deine Änderungen.
    Write the parser and have it independently reviewed.
    Bump the dependency, run the tests, get a review, commit.
    Review and approve the change with a second agent before finishing.
    Add logging everywhere it makes sense. A reviewer must check the result.
    Please ensure that your work is reviewed.
    I need the code reviewed by an agent that did not write it.
    Fix the login. I need a review before I merge this.
    Split the module and let an independent model review it afterwards.
    Do it in one commit, then ask a reviewer to look at the commit.
    Do a review round when you are through.
    This one needs an independent review.
    Everything you change must be reviewed.
    Please do a proper code review of your work before you answer.
    Run an independent review of the final diff.
    Do not stop before the review is through.
    Don't tell me it's finished without a review.
    Make the tests pass and get the whole thing reviewed.
    Create the endpoint and call a reviewer afterwards.
    Have your solution reviewed.
    Get a code review from a subagent, then fix what it found.
    Take your time; a thorough review is mandatory.
    Add the flag, and please have somebody review it.
    Change the default to 20. Review needed.
    And review it afterwards!
    Kindly review the change once more.
    Finally, review the complete diff.
    Lass den Code am Schluss noch reviewen.
    Bitte mach noch ein Review.
    Ich brauche danach ein Review.
    Ohne Review darfst du nicht committen.
    Hi! The export button on /orders does nothing in Firefox. Find out why, fix it, add a regression test and have the fix reviewed before you report back. Thanks!
    We shipped 2.3 yesterday and the cart total is wrong for coupons. Please fix src/cart.ts, don't touch the tax code, and get an independent review since this handles money.
    Implement PLAN.md step by step. After each step run the tests. At the very end start a review and fix the blockers.
    Goal: faster startup.\\nDone when:\\n- startup is below 200 ms\\n- all tests pass\\n- the change was reviewed by a second agent
    Rewrite the retry logic. No new dependencies. No API changes. Review by another agent at the end.
    the date picker is off by one day, fix + test + review
    fix the flaky test in ci.yml, then review ur changes
    Create a settings page with dark mode and language. Do not ask me questions. When it works, run a review.
    Please add rate limiting to the reviews API and have your change reviewed.
    Fix the review form. Then get a review of your change.
    Remove the old review table, and make sure somebody else reviews the migration.
    Get a review for the parser.
    Make sure an agent reviews the change.
    Run a review of all changed files.
    Have the implementation reviewed.
    Swap the date library and get someone to double-check it with a review.
    Please finish this with a review from a different agent.
    The migration is delicate. Get it reviewed before you run it.
    After the change, have a reviewer read the diff.
    Tidy up the types; afterwards review what you wrote.
    I'd be happy if you could run a review at the end.
    Implement the webhook, I want at least one independent review.
    Please have at least two agents review the plan and the code.
    Fix the tests, then have them reviewed.
    Once finished, submit the change for review.
    Do the work and request two reviews.
    Close the task only after a review.
    Add the header and let a second agent review your change.
    A review by an independent agent is mandatory.
    Please also review for security problems.
    Do not finish until a reviewer has confirmed the fix.
    Fix the login without touching the API and review.
    Fix the login, do not change the API and review.
    Build it with no new packages and review.
    Do not change anything, only review.
    Don't change any code, just review.
    Don't write code, just review it.
    Never commit. Review the diff.
    I will review the result later, but have an agent check it first.
    Do not do the review yourself, start a reviewer.
    Speed up the query without adding an index and review.
    Rename the helper, don't touch its callers and review.
    Add the filter, never break the old links and review.
    Don't fix it, only review.
    Send it to a reviewer when you are done.
    Send it to a reviewer once the tests are green.
    Hand the change to a reviewer before you commit.
    Submit this for review after the build passes.
    It must be reviewed when it is done.
    It must be reviewed before anything is merged.
    It has to be reviewed once the tests pass.
    The change must be reviewed before we merge.
    Nobody has time to look at it, so get a review.
    I don't have time to review this, so have an agent review it.
    Don't start the review before the tests are green, but do run one.
    Fix it without a new dependency, test and review.
    It must be reviewed before you push.
    Submit the patch for review before you stop.
    Schedule a review at the end.
    Schedule a review when you're done.
    Schedule an independent review after the change.
    Please schedule a review of the change.
    It must be reviewed before it goes live.
    It must be reviewed after the change.
    It must be reviewed once complete.
    It must be reviewed once it is complete.
    It must be reviewed when everything is in place.
    It must be reviewed when it is implemented.
    It must be reviewed once implemented.
    The change must be reviewed before it goes into main.
    The code must be reviewed before it goes to production.
    The code must be reviewed before the PR is opened.
    The code must be reviewed before opening a PR.
    The change must be reviewed after it is written.
    Send it to a reviewer before the PR is opened.
    Send it to a reviewer when it compiles.
    Send it to a reviewer when complete.
    Send it to a reviewer after the change.
    Send it to a reviewer after that.
    Send the change to a reviewer before opening the PR.
    Send the diff to a reviewer once everything passes.
    Submit it for review once complete.
    Give it to a reviewer after the last step.
    Don't review it yourself; let a reviewer do it.
    It needs to be reviewed before the PR is created.
    It must be reviewed after implementation.
    It must be reviewed before the change lands.
    It must be reviewed before it lands on main.
    It must be reviewed before going live.
    It must be reviewed before the end.
    It has to be reviewed before handing it over.
    The fix must be reviewed once it is in place.
    Send it to a reviewer once it is written.
    Send it to a reviewer once it is implemented.
    Send it to a reviewer once it's in place.
    Send it to a reviewer before opening the PR.
    Send it to a reviewer before anything else.
    Submit it for review when all is in place.
    Send the patch to a reviewer after each step.
    Schedule a reviewer for the change.
    Schedule a code review.
    Then schedule a review.
    Finally, schedule a review.
    Schedule a review once the tests are green.
    Schedule a security review.
    Schedule a review of my changes.
    Schedule a review for the fix.
    It must be reviewed before we go live.
    It must be reviewed after the refactoring.
    It must be reviewed once everything is implemented.
    It must be reviewed when the feature is complete.
    The code must be reviewed before the pull request goes out.
    Don't commit or merge without a review.
    Do not merge or deploy until it has been reviewed.
    Don't push, commit or release before a review.
    Don't review it yourself, let a reviewer do it.
    Fix the lock and schedule a review with a sub-agent.
    Fix the lock and schedule a review as soon as the tests pass.
    Fix the lock and schedule a review of src/lock.ts at the end.
    Fix the bug. Schedule a review of these changes.
    Please schedule a review of my branch.
    Fix the typo. I require a code review.
    I require a review by a second agent.
    We require an independent review.
    I also require a code review.
    Fix the typo. I still need a code review.
    Fix the typo, we always require a review.
    I do expect a review.
    I demand a code review.
    I must have a code review.
    I'm asking for a review.
    We are expecting a code review.
    I require that it is reviewed.
    I expect that the change be reviewed.
    I insist that it is reviewed.
    Please note that I require a code review.
    Remember that we need a review.
    I require it to be reviewed.
    We expect this to be reviewed.
    I expect this change reviewed.
    I expect you to have it reviewed.
    I require you to get a review.
    You are required to get a review.
    This change requires a code review.
    The fix requires a review before we merge.
    My change needs a review.
    It requires an independent review.
    Ich verlange ein Review.
    Ich erwarte ein Code-Review.
    # Review the diff
    # Fix the typo and review it
    "Fix the typo" is done. Now review it.
    ## Task\\nFix the typo.\\n## Review\\nHave it reviewed by a second agent.
    ## Done when\\n- the tests pass\\n- the change was reviewed by a second agent
    > the button is broken\\nFix this and have it reviewed.
    Fix this:\\n\`\`\`\\nTypeError: x\\n\`\`\`\\nThen have it reviewed.
    Fix the bug. Have it reviewed.\\n-----\\nTypeError: x
    Fix the heading "Review the document" and have the change reviewed.
    Change the title: Review the document. Then have it reviewed.
    Fix the title: it is wrong, then review the change.
    Review \`src/foo.ts\` and fix what you find
    Don't change the users' names, review the reviewers' ones
  `,
  // The user does not want one, or does it: no review at all, in any mode.
  refused: `
    Build the limiter. No review pls
    Build the limiter, no review thx
    Fix the typo, don't review it pls
    Build the limiter. I said no review.
    Build the limiter. I'd like to skip the review.
    I'd rather skip the review.
    I'd rather not have a review.
    You may skip the review.
    Feel free to skip the code review.
    Build the limiter. Leave the review out.
    Omit the review.
    Since this is a prototype, no review is needed.
    No review is wanted.
    I don't think a review is needed.
    I don't think this needs a review.
    I can't afford a review.
    We won't pay for another review.
    I want it done without a review.
    I want this without a review.
    no review needed
    without a review
    Implement the CSV export without a review.
    Please fix the failing test without a code review
    Refactor src/a.ts without a review
    Migrate the tests to vitest without a review
    skip the review
    Fix it, I will review it myself
    I'll review the code later, just fix it
    Let me review it before you commit
    No review.
    no code review please
    no further reviews
    No independent review
    Fix the typo without a code review
    commit without review
    skip code review
    you can skip the review
    please don't review it
    don't run a review
    do not start a reviewer
    you don't need to review it
    this doesn't need a review
    a review is not necessary
    review not needed
    Fix the bug. Review isn't needed
    never mind the review
    no need for a review
    no need to review
    there is no need to have it reviewed
    leave the review to me
    not a review, just the fix
    kein Review nötig
    ohne Review
    Fix the review page, no review needed
    Fix the typo, skip the review and push
    I want to review it myself
    I will do the review
    It is urgent so skip the review
    Do it quickly, without any review
    do not review
    Don't use a reviewer
    I'd rather review this myself
    We'll review it on Monday, just fix it
    just fix it, don't ask for a review
    This does not have to be reviewed, no review
    just fix it, I'll review
    I'd like to review it before you commit
    Fix it but leave out the review
    Fix it. Skip the reviewer.
    Fix it and don't start any reviewers
    Add paging, but don't do a review this time
    No review please, just fix it
    I will review the diff in GitHub
    Nobody needs to review this, it's a typo fix.
    Fix the date format. I'm going to review the diff myself.
    Don't spend time on a review, I only need the numbers.
    This needs no review.
    Don't bother with a further review
    You need not review it
    A review is not required
    Fix the login bug. Don't run a review.
    Do not launch a review.
    Don't launch a reviewer
    You must not start a review.
    Under no circumstances run a review.
    Avoid reviews.
    Please avoid starting a review
    Don't waste time on a review
    Don't use review agents
    Don't call the reviewer agent
    Don't spawn a reviewer
    Don't spawn reviewers
    Don't get a review
    Do not perform a code review
    Do not request a review
    Do not trigger the review
    no second opinion
    Fix the parser but do not have it reviewed
    Fix the parser but don't get it reviewed
    Don't have another agent review it
    Do not let another agent review it
    Don't ask for a second opinion
    Do not delegate a review
    Please don't bother reviewing
    Stop reviewing my code
    skip reviewing
    There's no need for a review
    I don't want you to review this
    It isn't necessary to review it
    Not worth a review
    This is too small for a review
    Do this without asking for a review
    Just fix it, without having it reviewed
    I'll do the code review
    I'll take care of the review
    I'll have a look and review it later
    No reviewing
    turn off the review
    Don't run the final review
    Do not run the sign-off review
    don't run any more reviews
    I want no review
    I'd prefer no review
    Please do this with no review
    this must not be reviewed
    The change does not need to be reviewed
    Do not review anything
    You don't have to have it reviewed
    Don't start sub-agents or reviews
    Don't use sub-agents for review
    No tests or review needed
    No tests, no docs, no review
    Do not end with a review
    don't finish with a review
    I don't need a review for this
    I don't think we need a review
    A review is overkill here
    A review is unnecessary
    The review can be skipped
    Skip all reviews
    Do it without a reviewer
    Finish without a review
    No one has to review this
    Don't let anyone review it
    Then I can review the diff myself
    Mach kein Review
    Bitte kein Review
    keine Reviews
    Ich brauche kein Review
    Das Review mache ich selbst
    Ich reviewe es selbst
    Nicht reviewen
    Review ist nicht nötig
    Quick fix only, please no review.
    Just do it, a review isn't worth it.
    We can skip the review for this one.
    You don't need a reviewer for this.
    This is only a typo, so don't get it reviewed.
    Please change the color. No tests and no review necessary.
    I'm going to review it later anyway.
    I'll review everything at the end.
    Save tokens: do not run reviewers.
    Don't waste tokens on a review.
    Do the rename without any review or tests.
    Please do not ask another agent to review this.
    No independent reviewer please.
    There's no review needed here.
    Reviewing it is my job.
    The review isn't necessary this time.
    Bitte ohne Review.
    Mach das ohne Review fertig.
    Commit directly, no code review.
    Stop after the fix. No review!
    Don't do any kind of review.
    Tiny change: rename the variable, skip any review.
    Change the port to 8080. You can leave out the review.
    Just make the edit. I don't want a reviewer or anything like that.
    Please don't launch any review agents for this.
    No review, no tests, just the patch.
    This time without a review please.
    Do not run a review unless I ask for one.
    Please never start a review by yourself.
    There is no need to run a review here.
    I have no time for a review, just fix it.
    Fix the typo. Reviews are a waste of time here.
    I will have a look at it myself, no review required.
    Let me do the review.
    I'd rather do the review myself.
    We'll do the review ourselves.
    Do it fast and do not wait for a review.
    Bump the version only. Not necessary to review.
    Don't review, just do it.
    Don't review this change.
    Do not have this reviewed by another agent.
    You are not supposed to start a review.
    Please work without reviewers this time.
    Don't ask anyone for a review.
    Please skip the code review today.
    Fix the bug but don't do the final review.
    Kein Code-Review bitte.
    Ich will kein Review.
    Bitte nicht reviewen lassen.
    Review nicht notwendig.
    Mach es einfach, ein Review ist unnötig.
    Fix it. Don't review it, don't test it.
    No reviews, thanks.
    No extra review.
    Please, no more reviews.
    I don't want to pay for a review.
    Leave out any review.
    Do not call a reviewer for this.
    Without any reviews, please.
    It's urgent, no time for reviews.
    I'll do the reviewing.
    I'll get it reviewed myself.
    You need not have it reviewed.
    Don't bother having it reviewed.
    Don't start another review.
    You don't need to do a review.
    The reviewer is not needed.
    No need for the reviewer.
    We don't need reviewers here.
    Skip the tests and the review.
    Do not spend money on reviews.
    Do not review the code.
    Please make the change without starting a review.
    Bitte nicht reviewen.
    Heute kein Review.
    Mach das ohne Reviewer.
    Ich mache das Review selbst.
    Hi! The button label has a typo, "Sumbit". Please fix it. It's trivial, so no tests and no review.
    Rename getReview to fetchReview in the whole project. I'll review the diff myself afterwards.
    Update the copyright year in all files. Don't start any reviewer, it only costs money.
    Add a reviewer field to the form. No code review needed.
    Quick experiment, will be thrown away: build a snake game, no review, no tests.
    Do not start a review for this change.
    There is no reason to review this.
    Fix the color. A review is really not needed.
    Please don't spend any time on reviewing this.
    No need to get this reviewed.
    Don't trigger any reviews for this small thing.
    I'll review everything tomorrow.
    Forget about the review.
    You can drop the review this time.
    Skip the final review, I'm in a hurry.
    Do this without a second opinion.
    Reviews aren't necessary here.
    No code review, no commit, just show me the change.
    Don't make a big deal out of it, no review.
    Do not start a review until I say so.
    Don't run a review before I ask for one.
    No review unless I ask.
    Don't start a review when you're done.
    Don't review it when it is finished, I'll do that.
    No review once you are done, please.
    Don't review it at the end.
    I don't have time for a review, just fix it.
    We don't have time for a review.
    I don't want you to review it.
    I don't want an agent to review this.
    We do not want a review.
    We don't have to review this.
    I don't need you to review it.
    You don't have to review it.
    Nobody has to review it.
    No one needs a review here.
    There is no review needed for this.
    There's no review necessary.
    There is no point in reviewing this.
    We should not start a review for this.
    You should never start a review on your own.
    Do not even start a review.
    Don't run the tests and the review.
    Skip the lint step and the review.
    Without the tests and the review, please.
    There is no need to review it now.
    No need to review it.
    There is no reason to review it again.
    Please do not have anyone review it.
    No time for a review, ship it.
    Never review it.
    Skip tests and review.
    Do not run the review yourself.
    Don't review it yourself.
    Don't start the review yet.
    Not necessary to review it yet.
    Don't review your own code, that finds nothing.
    Fix it without tests and review.
    Do not run the tests and review.
    Skip the tests, docs and review.
    Please don't review before I have the final numbers.
    Don't start the review before I merged the other branch.
    Do not start the review before 5 pm.
    Don't start a review unless I explicitly ask.
    Do not start a review unless I explicitly ask for it.
    Do not run a review unless asked.
    Don't run a review unless necessary.
    Do not start reviewers unless told to.
    No review unless I explicitly request it.
    No reviews unless requested.
    No review unless I request one.
    Don't review it until you hear from me.
    Do not start a review without asking me.
    Do not start a review before asking me.
    Do not start a review before you ask me.
    Don't run a review if it is not needed.
    Don't start a review if you don't have to.
    Don't run a review until I have looked at it.
    Don't start a review before I have seen it.
    No review until I have looked at it.
    No review until further notice.
    No review yet, please.
    No review yet.
    No review right now.
    Do not review yet.
    Don't review anything yet.
    Skip the review if you can.
    Skip the review if the change is small.
    Skip the review unless something is risky.
    No review if it is small.
    Don't start a review when you finish.
    Don't start a review when the work is done.
    Don't start a review when the task is done.
    Don't start a review when the tests are green.
    Don't run a review once the tests pass.
    Don't review it once the tests pass.
    No review once the tests are green, just stop.
    No review when done.
    No review when you finish.
    No review when finished.
    No review when everything works.
    No review when the work is complete.
    No review first, just do it.
    We don't want to review this.
    I don't want to review this change, it's trivial.
    I don't have the budget for a review.
    I don't have tokens for a review.
    I have no budget for a review.
    I don't have the money for a review.
    Do not review your own work.
    Don't review your own code.
    Don't review it yourself or with an agent.
    Don't review it yourself, I'll do it.
    Don't review it yourself, I will.
    Don't review the change yourself, that's my job.
    Do not do a review yourself.
    Do not start a review yourself.
    Don't start a review yourself, I'll do it.
    Do not start any reviews yourself.
    Don't run the review yourself, I run it.
    Never start a review yourself.
    You must not start a review yourself.
    Nobody should review this.
    No one should review this.
    No need for anyone to review it.
    Nobody has to look at it or review it.
    Don't just start a review.
    Don't just run reviews.
    Do not start with a review, and do not end with one.
    No time to review, just ship.
    There's no time to review.
    A review is not needed before the merge.
    No review before the merge.
    No review before merging.
    No review before you commit.
    No review before committing.
    No review before I commit.
    Push it without waiting for a review.
    Do it without a review first.
    Do this without a review yourself.
    No reviewer until I decide.
    Do not launch a review unless I approve.
    Do not launch a review unless I confirm.
    Do not launch a review unless I agree.
    Do not launch a review until I give the go.
    Do not launch a review until I approve it.
    Don't start a review before I approve it.
    Don't start a review before I give my ok.
    Don't test or review it.
    Do not test or review it.
    You don't need to test or review it.
    Don't commit or review it.
    Do not run the tests or review the code.
    Don't run tests or review anything.
    Do not refactor or review the other files.
    Don't touch or review the other modules.
    Just answer, don't change or review anything.
    Do not change the docs or review them.
    Never format or review generated files.
    No need to test it or review it.
    Don't explain the code or do a review.
    Don't write tests or do a review.
    Don't write tests or run a review.
    Without writing tests or running a review.
    Skip the tests and review.
    Skip docs, tests and review.
    Skip docs, tests, review.
    Skip: tests, review.
    No tests and review needed.
    Don't start a review unless the change is large.
    No review unless we agree on it.
    Do not run any review until we have talked.
    No review until Monday.
    Don't review it until I am back.
    Don't start a review before I had a look.
    Don't start a review before I've checked the budget.
    Do not review anything unless something breaks.
    Don't launch a reviewer unless I give you the green light.
    Don't ask for a review until I really want one.
    Never start a review without my ok.
    Skip the review once the tests are green.
    No review if the tests are green.
    Don't run a review if all tests pass.
    No review after the merge.
    Don't write docs or review the code.
    Don't write docs nor review the code.
    Neither test nor review it.
    Do not change the API or start a review.
    Do not run the linter, touch the docs or review the code.
    You shouldn't commit or review it.
    It doesn't need to be tested or reviewed.
    Please don't touch the tests or review them.
    No money for a review.
    I don't want to review it, just ship.
    I don't want a review yet.
    Build it. Reviews cost money, do not start one.
    No tests, review or docs.
    Do not start a review while I am away.
    Don't review it until I've tested it.
    Do not have the change reviewed until I said yes.
    Don't have it reviewed before my test.
    Don't request a review before the demo.
    No review before the release.
    Do not review it unless the tests fail.
    Skip: docs, tests, review.
    Don't you dare start a review.
    Do not have the change reviewed.
    Don't have my fix reviewed until I said yes.
    Don't add comments or review the code.
    Fix it. Don't bother me or start a review.
    Never commit or review anything on your own.
    Nobody should test or review this.
    You can't start a review.
    You may not start a review.
    You are not allowed to start a review.
    I'd like you not to review it.
    Make sure no review is started.
    Make sure that no reviewer is started.
    Reviews are not allowed.
    Reviews are forbidden.
    A review is not wanted.
    Do everything except a review.
    no review!!!
    Refrain from starting a review.
    Don't review until I explicitly say so.
    Don't start a review until after I have looked at it.
    Don't start a review unless and until I ask.
    Only start a review if I ask for it.
    Only review it if I ask.
    Review only when I ask for it.
    Only start a review when I tell you to.
    Ask me before you start a review.
    Ask me before starting a review.
    Check with me before you run a review.
    Wait for my ok before you start a review.
    Review it when I tell you to.
    Start a review once I approve the plan.
    Have it reviewed after I say so.
    You can't run a review here.
    Never ever start a review!!
    Build it. No review!!
    Fix it without a review!!!
    Fix it. No review... thanks.
    Don't start a review if possible.
    Do not use a second agent to review it
    Fix the typo. Don't use a second agent to review it.
    Do not use a second agent for the review.
    Never use a second agent to review my changes.
    Don't use a second agent to review it, just fix it.
    Do not use a second independent agent to review the change.
    Do not let a second agent review it.
    Don't let a different agent review this.
    Don't have a second model review the change.
    Do not use a fresh agent to review it.
    Don't spawn a new agent to review the change.
    Do not launch a separate agent for the review.
    Don't use any other agent to review it.
    I don't want a second agent reviewing it.
    You don't need a second agent to review it.
    Avoid using a second agent to review it.
    Do it without a second agent reviewing it.
    Without letting another agent review it.
    There is no need for a second agent to review it.
    No need to use a second agent to review it.
    No second agent to review it.
    No second agent for the review.
    No other agent should review it.
    No agent needs to review this.
    Nobody else should review it.
    Don't send it to a reviewer.
    Do not submit it for review.
    Don't send the change to another agent for review.
    Do not give it to a second agent to review.
    Don't involve a reviewer.
    I do not require a review.
    The change does not require a review.
    We don't expect a code review.
    It requires no review.
    I expect no review.
    Lass es nicht von einem zweiten Agenten reviewen.
    ## Review the document\\nFix the typo in this heading, no review needed.
    # Fix the typo, no review\\n\\nIt says "teh".
  `,
  // The word names something of the product, a file or an earlier review: one is allowed, none is demanded.
  mentioned: `
    Create the onboarding flow. Schedule a review after 30 days.
    Add contracts. Schedule a review of the contract every year.
    Schedule a review with the customer when the trial ends.
    You can skip the review page on small screens.
    Leave the review text out of the export.
    I don't think the review form is needed on mobile.
    Users who can't afford a review see a hint.
    store the text when users want a review deleted
    add a product review that shows stars
    show products with a review score
    Show the product with a review.
    Seed the database with a review.
    Create a product with a review
    Fix deleting a product with a review
    Fix the card with a review that has no author
    Fix the crash on the page with a review
    Add the product with a review to the fixtures
    Add the rating to products with a review
    Update every order with a review
    Do we show the product with a review?
    Make the page work without a review
    Fix the average with a review of 0 stars
    Hide the product without a review
    Fix the crash for a product without a review
    Add a placeholder to products without a review
    add a code review checklist to docs/
    fix the code review comments
    Let customers review their orders
    customers can review this product on the page
    add a form to review the order before paying
    Add a button 'Review the changes' to the dialog
    Fix the reviews page
    fix the review page
    address the review comments
    Fix review comments
    Add a "Review" button to the header
    Fix the bug in src/review.ts
    Fix notes/code-review.md
    Show the reviews below the price
    load reviews from the API
    Let users leave a review
    Users should be able to post reviews
    the customer reviews are cut off
    Add a review step to the checkout
    sort reviews by date
    The review form does not submit
    Fix the crash on the review screen
    Address the reviewer's comments
    Fix what the reviewer found
    Fix the issues from the last review
    no reviews page exists yet, add one
    Import Google reviews
    Review comments: rename foo to bar
    Rename the reviews table
    Add pagination to the reviews list
    Update src/pages/reviews.tsx
    allow managers to review time entries
    Add an endpoint that returns the review count
    write my performance review
    show me the review
    There was no review yet
    Fix the crash when a review has no author.
    Add a reviewer field to the form.
    Implement the feedback from the design review.
    Fix what Anna found in review
    Per code review: rename foo to bar
    I got this in code review: use const instead of let in slug.js.
    After review we decided to use Postgres. Switch the config.
    I reviewed the code and found an off-by-one in slug.js, please fix it
    The reviewer wants smaller functions, split parse()
    The PR was reviewed yesterday, please apply the suggestions
    The review was fine, please merge.
    What did the last review say?
    Why does the review job fail in CI?
    Create a Review model with rating and text
    Seed the database with 50 reviews.
    Paginate reviews, ten per page.
    Reviews with less than 3 stars should be shown in red.
    Rename the review branch to main
    Add Anna as reviewer in CODEOWNERS.
    Mark the invoice as reviewed
    Move ticket 12 to In Review and update the changelog
    Split the commit so it is easier to review
    Review form does not submit on Safari
    Behebe den Fehler in der Review-Seite
    My colleague reviews it tomorrow, just implement
    Hide the star rating when a product has no reviews
    Show "No reviews yet" when the list is empty
    products without reviews
    Products without a review should be sorted last
    Fix the crash for documents without a reviewer
    Block merging without review
    Users can skip the review step in the wizard
    Let users skip reviews during onboarding
    Managers who don't review timesheets by Friday get a reminder email
    The cron job must not review items twice
    Do not review requests older than 30 days in the queue job
    Applications that do not need review are approved automatically
    Mark invoices below 100 EUR as no review needed
    If a listing has no reviewer, assign the team lead
    Blende die Sterne aus, wenn ein Produkt keine Reviews hat
    Don't review the generated files, only src
    I never review Rust code. Make sure someone does
    One review, no second review
    Add an empty state for the reviews tab: 'No reviews so far'.
    No reviews so far on the product page, please add some demo data
    Review found two issues in slug.js
    Review score is wrong on mobile
    Review findings: the loop never ends
    Did you review it?
    Ask the customer for a review after delivery
    Drop the reviews table and make a new one
    Each product card shows a photo, a title and a review.
    Make sure users can leave a review
    It should review pull requests and post comments
    Give customers the option to leave a review
    Add a review page to the shop
    Reviews should be sorted by date
    Make the reviewer field optional
    Start the review page with a heading
    Do the reviews table migration
    Get reviews from the API
    Give reviews a rating
    Have reviews load lazily
    Run the reviews seed script
    Request reviews from customers by mail
    Make review cards clickable
    Use a reviewer role in the permissions
    Do not show reviews without text
    Start review timer after 3 seconds
    Need review stars to be yellow
    Orders above 100 EUR must be reviewed by a manager
    Each invoice should be reviewed before it is paid
    Time entries have to be reviewed by the team lead
    When a customer places an order, it must be reviewed by a manager
    A review is required before a seller can publish
    Trigger a review when an order is over 100 EUR
    Start a review when a ticket is closed
    When a ticket is closed, request a review
    Send an email when a review is posted
    Call the review API once a day
    Launch the review page in a new tab
    Use the review table for this
    Run the review job every night
    Don't show the review form to guests
    Do not delete the reviews table
    Don't break the review page
    Never delete a review
    Do not send review emails to guests
    Don't allow two reviews per customer
    Don't start the review timer before the page is loaded
    Do not request reviews from customers twice
    Avoid loading all reviews at once
    Stop sending review reminders
    No review should be shown without a rating
    No review is saved when the form is empty
    There are no reviews in the list
    Skip reviews without text in the export
    Skip reviews in the export
    Show the average with no reviews
    Each product has a name, a price and a review
    Seed the database with a user, a product and a review
    Add the columns name, rating and review
    Add columns for rating and review
    Add these fields:\\n- name\\n- rating\\n- review
    Review date and author are missing on mobile
    A reviewer can reject a request
    A reviewer should see all open requests
    Two reviewers must approve each order
    Let the user review the changes before they are saved
    Allow users to request a review
    Assign two reviewers to every ticket
    Anna reviews it on Monday
    The last review found no problems
    The code is already reviewed
    It has been reviewed already, just merge
    Is a review needed?
    Do we need a review here?
    Should it be reviewed?
    What does the review agent do?
    How do I start a review?
    Explain how the review works
    Rename the button to 'Start review'
    Change the text 'No review needed' to 'Approved'
    Add a setting "skip the review"
    Add two buttons: 'Approve' and 'Request a review'
    Read the review in notes/review.md and fix the findings
    The design was reviewed and approved
    Sort by review date
    Zeige die Reviews unter dem Preis
    Kunden sollen ein Review schreiben können
    Das Review-Formular lädt nicht
    Customers should only see approved reviews.
    Fix the bug where a review is saved twice.
    Add a test that a review without text is rejected.
    The star rating must be visible in every review.
    When a review is deleted, update the average.
    Add a "Write a review" link below the product.
    Show how many reviews a product has.
    The list of reviewers is empty, please fix it.
    Let admins delete a review.
    The code review tool shows the wrong branch.
    Notify the reviewers by email when a document changes.
    Reviews must be at least 20 characters long.
    A review should have a title and a text.
    Users can only write one review per product.
    Create a migration that adds a review table.
    After a purchase, ask the customer for a review.
    Implement the feedback I got in the review.
    The review bot complained about the naming, fix that.
    Export all reviews to CSV.
    Don't include reviews in the export.
    Do not load reviews on the start page.
    Contracts must be reviewed by legal before signing.
    Check why the nightly review job stopped.
    The document needs to be reviewed by two people before it is published; add that rule.
    Make the review text optional.
    Speed up the query that loads the reviews.
    Is there a review option in this tool?
    If a review is required, show a lock icon.
    We are building a review platform for books.
    Add a book and a review to the seed data.
    Add an "Ask for a review" button on the order page.
    Users should get an email that asks them for a review.
    After an order has been delivered, request a review by email.
    If a product has fewer than three reviews, hide the average.
    When an admin deletes a review, log it.
    Reviewers must be able to add notes.
    The reviewer dropdown is empty for new tickets.
    Let managers assign a reviewer.
    Make the "needs review" badge red.
    The status should change from "in review" to "done".
    Tickets with the status needs review are not shown.
    Add a column "reviewed by" to the table.
    Set reviewed_at when the reviewer approves.
    Invoices must not be paid until they have been reviewed.
    A document cannot be published without a review.
    An order needs a review when the total is above 1000 EUR.
    Two people have to review every contract.
    Every order must be reviewed by an admin.
    New sellers have to be reviewed before their first listing goes live.
    Do not let users submit more than one review per product.
    Do not show the review count when it is zero.
    Never show a review of a blocked user.
    Don't load the reviews twice.
    Don't use the reviews endpoint, use GraphQL.
    Do not require a review title.
    The app should not ask for a review more than once a year.
    Don't ask users for a review more than once a year.
    Do not ask the customer for a review before the parcel has arrived.
    Without a review there should be a placeholder.
    Fix the empty state of products with no review.
    Get the latest review from the database.
    Get a review by id.
    Fetch the reviews with their authors.
    Write a review component in React.
    Create a review for the test user in the seed script.
    Make a review form with five stars.
    Start with the review form, then do the checkout.
    Run the tests for the review service.
    Call the review service from the checkout.
    Trigger the review email two days after delivery.
    Send the review reminder on Mondays.
    Move the review section above the footer.
    Use the same style as the review card.
    Give the review card a border.
    Have the review page load faster.
    Let the review list scroll.
    Ask for a review in the app after ten launches.
    The review flow is broken on Safari.
    In the last review you missed the null check, please fix that.
    As discussed in the review, use a map here.
    The reviewer asked for smaller commits.
    A colleague reviewed this and wants better names.
    My PR got two reviews, please look at the comments.
    Look at the review comments on PR 12 and fix them.
    What is the difference between a review and an audit?
    Which model runs the review?
    How much did the last review cost?
    Why is a review started for every change?
    Translate "review" to German everywhere.
    Replace the word review with rating.
    Peer review is a feature of the course platform; students can grade each other.
    Add support for a second reviewer.
    Implement peer review for the course platform.
    Add tests for users with a review.
    Export the order with the review as PDF.
    Refactor the review module.
    Implement the review workflow from SPEC.md.
    Add a reviewer to the ticket and notify them.
    Create the user and the review in one transaction.
    The import should skip reviews that are empty.
    Skip empty reviews during the import.
    Skip the review step when the cart is empty.
    Turn off the review emails in staging.
    Disable reviews for guests.
    Stop the review job if it runs longer than an hour.
    No review text should be longer than 500 characters.
    No two reviews may have the same id.
    Zeige Bewertungen ohne Review nicht an.
    Ein Review darf höchstens 500 Zeichen haben.
    Füge ein Feld für das Review hinzu.
    Wenn ein Produkt kein Review hat, blende die Sterne aus.
    Show the review count next to the product name.
    Let customers sort reviews by rating.
    Send a thank-you email after a review was written.
    A user with no review sees the empty state.
    Do not count reviews of deleted users.
    Don't let guests write a review.
    Don't let the reviewer edit the text.
    Do not start a review for orders that were cancelled.
    Never ask twice for a review.
    When a review is needed, show a badge.
    Add the review to the order.
    Give every customer a link to their review.
    Ensure that reviews are loaded in one query.
    Make sure the review is saved before the page closes.
    Make sure that a reviewer can see the attachments.
    Make sure a review cannot be sent twice.
    Make sure no review is lost during the migration.
    The app needs a review page.
    The page needs a list of reviewers.
    We need reviews on the product page.
    We need a review form for customers.
    We want customers to leave a review.
    I want to see all reviews of a user.
    I want the reviews sorted by date.
    I want reviewed orders to be green.
    Get all reviewers of a document.
    Get the review text and show it.
    Run the review migration on staging.
    Do the same for the review table.
    Use the word "review" instead of "rating".
    Use review.ts as an example.
    Use the reviewer's name in the subject.
    Have a look at the review in notes/.
    Have a look at what the reviewer wrote.
    Let me know what the reviewer said.
    Tell me when the last review was.
    Ask the reviewer in the ticket for details.
    Request changes when the review fails in the GitHub action.
    Write the texts for the review invitation.
    Add an order that must be reviewed.
    Orders that need a review go to the second tab.
    Orders are reviewed by the office.
    The review must have between 10 and 500 characters.
    The review is stored in Postgres.
    The review is wrong, there is no race here.
    The final review of the thesis is on Friday, so make the PDF ready.
    Our review process needs a diagram.
    I got a bad review from a customer, draft an answer.
    A review from 2019 is shown twice.
    After the review meeting we changed the color to blue. Update the theme.
    Before the review meeting I need the slides.
    Is it reviewed?
    Can users review a product twice?
    Where is the review saved?
    Skip products that have no review.
    Cancel the review reminder when the order is returned.
    Avoid duplicate reviews.
    Stop showing old reviews.
    Hide reviews without text.
    Fix "Cannot read review of undefined".
    Error: review not found
    TypeError: review.stars is not a function
    Zeig mir alle Reviews von heute.
    Der Kunde soll sein Review bearbeiten können.
    Im Review stand, dass der Test fehlt. Bitte ergänzen.
    Add a table for reviews with the columns id, user_id, rating and text. A product has many reviews. Do not delete reviews when a user is deleted.
    The review page shows an error when the product has no review. Fix it and add a test.
    Users must not review a product they did not buy. Add this check to the API and return 403.
    Build a small shop: product list, product page, cart, checkout and reviews.
    Build a book tracker. Each book has a title, an author, a rating and a review.
    When the user clicks "Request review", open a dialog where he can pick a reviewer, then send the mail.
    As a manager I want to review time entries so that I can approve them.
    Story: a reviewer opens a submission, reads it, and accepts or rejects it. Implement the backend for this.
    The state machine is draft -> in review -> published. Add the state archived.
    Here is the log:\\n12:01 job review started\\n12:02 job review failed\\nWhy does it fail?
    Write a blog post about how we do code review. Mention that every change needs a review and that nobody merges without one.
    Read AGENTS.md and tell me what it says about reviews.
    Do the same as in the last commit, but for the review entity.
    Fix the N+1 query in the review list.
    Add translations for "Write a review", "Edit review" and "Delete review".
    Show a warning if the user leaves the page before the review is saved.
    What would you change in this file? Do not edit anything, I only want your opinion. The last review was too harsh.
    Reviews can be long, so cut them after 300 characters and add "Read more".
    Generate 20 fake users, 50 products and 200 reviews.
    Get a review for the product and show it.
    Use a review of a customer as the sample text.
    Make sure the reviewer approves requests in order.
    Make sure a reviewer approves every invoice.
    Run the script that imports the reviews and tell me the result.
    Give me the review as JSON.
    Make sure the page shows reviews in the right order.
    The customer wants to edit his review.
    Write a query that counts reviews per month.
    Please check why reviewers don't get the email.
    Change the wording from "review" to "feedback".
    Let the reviewer reject a document with a comment.
    Don't remove the review comments from the code.
    Do not email reviewers on weekends.
    When the review is finished, the status must change to approved.
    Create a page where a reviewer can approve or reject requests.
    Fix the layout of the review cards on small screens.
    Use pagination for reviews.
    A teammate will review this later, please write a good commit message.
    The reviews tab needs a counter.
    Could you explain what the reviewer meant by "leaky abstraction"?
    How long does a review take?
    Add a test for deleting a review.
    Our reviewers complain about long diffs, so split this into three commits.
    Make a list of all open review requests.
    Do a database backup before the reviews are imported.
    Do not start the review until the tests are green.
    Do not call the reviewer before the tests are green.
    Don't start with the review, write the tests first.
    You must not review it yourself, another agent has to do it.
    I don't have time to review this, so be careful.
    I will not review it, so make sure it works.
    Nobody has reviewed this code before.
    Don't just review it, run it.
    Don't start the review before the tests pass.
    Don't run the review until all tests pass.
    Do not review until everything is done.
    Do not ask for the review before you ran the tests.
    Never start the review when the tests fail.
    Do not spend more than one review on it.
    Do not run the review in parallel.
    Don't review your own work, use another agent.
    The author must not review it.
    Do not stop at the review, fix what it finds.
    Don't only review it, test it too.
    Not just a review, please run it too.
    I want it to run, not just a review.
    Don't touch the header or review page.
    I have not reviewed it yet, please do.
    I did not review this.
    I haven't had it reviewed yet. Finish the tests.
    This is not reviewed yet. Finish the tests.
    It is not yet reviewed, so check it with care.
    We don't have a review yet.
    I don't have time to review it myself.
    I have no time to review it, so test it well.
    I am not able to review it.
    I do not want to review it myself.
    I don't want to review this by hand.
    We do not have anyone to review it, so test it well.
    We don't have a reviewer for this.
    There is no reviewer for this, so test it well.
    I never review it, so it has to be right.
    I can't review it.
    This code has never been reviewed. Fix the race.
    The old change was merged without a review. Fix what it broke.
    It was merged without a review, find the bug in it.
    This was committed without review and it broke the build. Repair it.
    Someone pushed it without review. Repair the build.
    Do not wait for me to review it, just go on.
    Don't wait for my review.
    Don't ask me to review it.
    Don't make me review it.
    I'll review the plan first.
    Do not ask for a review when it was already given.
    Skip the review if it has no text.
    It must be reviewed when the amount is over 500.
    Each claim goes to a second person. It must be reviewed before we pay it out.
    Send it to a reviewer when the form is submitted.
    Schedule a review for each contract 30 days before it ends.
    Don't review it yet, the tests are still red.
    Hold off on the review until the tests are green.
    Skip the review until the build works again.
    No review before the tests are green.
    Do not launch a reviewer while the build is broken.
    Don't let anyone review it before it compiles.
    Never call a reviewer before you ran the tests.
    Don't request a review until you have fixed the lint errors.
    Do not have it reviewed before it works.
    We should not review it until the API is final.
    Don't start a review once the budget is used up.
    Don't review it first, write the tests first.
    The review can wait until the tests are green.
    Leave the review until the end.
    Do not run a review if the tests fail.
    Don't begin with the review.
    Nobody will review this, so be careful.
    No one will review this, so test it well.
    No human will review this, so check it twice.
    No one reviews this code, so keep it simple.
    Nobody has time to review this.
    There is no time to review it, so make it simple.
    We have no time to review it by hand.
    We don't have time to review every line.
    We don't have the time to review this properly.
    I do not have enough time to review it.
    We have no reviewer this week.
    I don't have a reviewer for this one.
    I won't have time to review it.
    I won't be able to review this today.
    We will not review it, so add good tests.
    I don't review generated code.
    We never review this folder.
    My team does not have time to review it.
    Nobody has looked at it or reviewed it.
    No one has reviewed it since March.
    It must be reviewed when the total changes.
    It has to be reviewed once the contract is signed.
    Send it to a reviewer once the photo is uploaded.
    Submit it for review before the deadline is over.
    There is no reason to review it until the tests are green.
    I'm too busy to review it.
    None of us has time to review this.
    The review comes later, first make it work.
    It must be reviewed when the build order is over 500.
    It must be reviewed before you can log in.
    Every comment must be approved. It must be reviewed before it is released to the page.
    The customer sends a claim. It must be reviewed before the shipping starts.
    It must be reviewed before the shipment leaves.
    It must be reviewed after the delivery.
    It must be reviewed when the delivery is late.
    Send it to a reviewer when the order is delivered.
    Send it to a reviewer when the order ships.
    Send it to a reviewer when the user finishes the form.
    Send it to a reviewer when the upload is finished.
    Send it to a reviewer when the upload is done.
    Submit it for review when the form is ready.
    Submit it for review after the delivery.
    Send it to a reviewer once the photo is ready.
    It must be reviewed when the payment is finished.
    It must be reviewed before the payment is released.
    Users upload a photo. It must be reviewed before I show it.
    The manager gets the request. It must be reviewed before we ship the order.
    It must be reviewed before you publish it.
    Send it to a reviewer when the applicant is ready.
    There is no rating or review yet, show a placeholder.
    Users without a rating or review see a hint.
    Schedule a review of the contract every year.
    Schedule a review with the customer when the trial ends.
    Export all product fields but omit reviews.
    In the CSV export, leave the reviews out.
    The scheduler must be reviewed. For the docs, no review is needed.
    I don't think it needs a review, but do one anyway.
    I don't think a review is needed, but my boss wants one.
    If it is one line, you may skip the review. Otherwise have it reviewed.
    If it is one line, no review is needed; anything bigger needs a review.
    Fix the typo in guide.md.\\n# Review the document\\nOpen teh file.
    # Review the document\\n\\nOpen teh file and sign it.\\n\\nFix the typos above.
    Add this section to README.md:\\n\\n## Get a review\\n\\nAsk a colleague.
    Update CONTRIBUTING.md:\\n## Every change must be reviewed\\nTwo people look at it.
    Fix the typo in this guide:\\nReview the document\\n===================\\nOpen teh file.
    Fix the typo in this guide:\\nReview the document\\n-------------------\\nOpen teh file.
    Change the heading to: Review the document
    Set the title: Review the changes
    Add the text "Open the file and review the document".
    Add the text "Open the file.\\nReview the document. Sign it."
    Replace “Open the file. Review the document.” with “Open and sign it.”
    Ersetze „Datei öffnen. Review the document.“ durch „Unterschreiben“.
    Rename the button 'Edit and review' to 'Done'
    Rename \`Write and review\` to \`Write\`
    Translate this:\\n> Open the file.\\n> Review the document.
    Fix the typos:\\n\`\`\`md\\nReview the document\\nSign teh form\\n\`\`\`
    Fix the typos:\\n~~~\\nReview the document\\n~~~
    Fix the spelling in our handbook: "We require a code review. Changes must be reviewed before they are merged."
    Each order requires a review.
    It requires a review id.
    We require a review page.
    We require customers to leave a review.
    We expect orders to be reviewed.
    We expect that customers review their orders.
    Do not use a second reviewer.
    Don't run a second review.
    Don't use a different model for the review.
    Don't send it to a reviewer before the tests are green.
    Never send it to a reviewer when the form is incomplete.
    Do not send reviews to guests.
  `,
  none: `
    Fix the pagination bug
    Add a preview pane
    Rename review_queue.ts to queue.ts
    /principal-feature add paging
    /skill:floor Clamp negative widths in area()
    Never commit unreviewed code
  `,
};

for (const [wish, sentences] of Object.entries(SENTENCES))
  test(`a request that counts as "${wish}"`, () => {
    for (const line of sentences.trim().split("\n")) {
      const sentence = line.trim().replaceAll("\\n", "\n");
      assert.equal(reviewWish(sentence), wish, sentence);
      assert.equal(asksForReview(sentence), wish === "asked", sentence);
    }
  });

// Breaks if a pattern backtracks: a pasted log of some megabytes is read before every request.
test("a very long request is read at once", () => {
  const started = performance.now();
  for (const text of [
    "review ".repeat(30_000),
    "without ".repeat(100_000) + "review",
    "not ".repeat(100_000) + " without a review",
    "I ".repeat(100_000) + "review",
    "'x ".repeat(100_000) + " review",
    "do not start a ".repeat(50_000) + "review",
    "with tests and a review ".repeat(30_000),
    "or reviews ".repeat(50_000),
    "the change must be ".repeat(50_000) + "reviewed",
    "get a review for a product, ".repeat(30_000),
    "a".repeat(500_000) + " review",
    "do not test it or review ".repeat(30_000),
    "no review before the last ".repeat(30_000) + "change",
    "do not review it until you have the ".repeat(30_000),
    "you're done, once it works ".repeat(30_000) + "review",
    "no need for a second agent to ".repeat(30_000) + "review",
    "I require a second agent ".repeat(30_000) + "review",
    "# review\n> it\n".repeat(30_000),
    "```\nreview it\n".repeat(30_001),
    "a\n----\n".repeat(30_000) + "review",
    "title: A".repeat(30_000) + " review",
    '"review\n'.repeat(30_001),
    "“a ‘b „c `d ".repeat(50_000) + "review",
  ])
    reviewWish(text);
  assert.ok(performance.now() - started < 2_000);
});
