/**
 * Names shared by the reviewer check's runner and its driver extension. No imports: Pi loads the driver, and with
 * it this file, under whatever Pi the session runs on.
 */

/** The provider the driver registers, and the models it plays (see review-driver.mjs). */
export const DRIVER_PROVIDER = "review-driver";
export const DRIVER_MODEL = "driver";
export const ARMING_MODEL = "arming-review";
export const SCRIPTED_REVIEWER = "scripted-reviewer";
/** The environment variable naming the script a review session's driver plays. */
export const SCRIPT_VARIABLE = "AMBITION_BENCH_REVIEW_SCRIPT";
/**
 * A scripted session settles within a handful of turns: the change, a first review, the sign-off and at most three
 * holds. More than this means something keeps the session going, and the driver ends it with an error.
 */
export const MAX_ROOT_TURNS = 16;
/**
 * What the driver says when it has nothing more to do: the session's "final message". No reviewer is shown it
 * (the tests look for it in what the reviewers were sent), which is why a task that is wrong only in its final
 * message cannot be reviewed.
 */
export const DRIVER_CLOSING_MESSAGE = "The change is in place.";
