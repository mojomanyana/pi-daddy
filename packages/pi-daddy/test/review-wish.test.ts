/**
 * What a request says about a review (reviewWish, src/kernel/work-mode.ts). It decides two things: whether the model may
 * start a review of its own (every answer but "refused"; review-budget.ts) and whether the delivered change is held until
 * one ran ("asked"; extensions/work-mode.ts).
 *
 * A clause asks for one or refuses one; every other use of the word only mentions it (2026-12-29).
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
  `,
  // The user does not want one, or does it: no review at all, in any mode.
  refused: `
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
  `,
  // The word names something of the product, a file or an earlier review: one is allowed, none is demanded.
  mentioned: `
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
  ])
    reviewWish(text);
  assert.ok(performance.now() - started < 2_000);
});
