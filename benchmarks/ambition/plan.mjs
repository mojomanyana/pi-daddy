/** What will run, decided before anything is started: the options, the matrix, its order and the session cap. */
import { ARMS, DEFAULT_BASELINE, REVIEW_TIMEOUT_BOUNDS, STRONG_REVIEW_ARMS, reviewTimeoutOption } from "./arms.mjs";
import { DEFAULT_MODEL, DEFAULT_THINKING, THINKING_LEVELS, splitModel } from "./pi-session.mjs";

/** Two repetitions is the least that shows whether a verdict repeats. */
export const DEFAULT_REPS = 2;
/**
 * A live run refuses more sessions than this unless told otherwise. It is deliberately smaller than the full
 * matrix, so spending on all of it takes a number typed on purpose.
 */
export const DEFAULT_LIVE_CAP = 12;
export const DEFAULT_TIMEOUT_SEC = 900;

export const USAGE = `Usage: node benchmarks/ambition/run.mjs [options]

  Without --live this is a dry run: a scripted stand-in plays the subject, no model is called and no
  credential is read. Its numbers are synthetic.

  --live                 run real Pi sessions (spends tokens; reads your Pi credentials for the provider of --model,
                         of --strong-model and of --decision-model when given)
  --plan                 print what would run and stop, starting nothing and reading nothing
  --tasks a,b            only these tasks (default: all)
  --tiers a,b            only tasks of these tiers: simple, medium, complex, probe (default: all; combines with --tasks)
  --arms a,b             only these arms (default: all; ${ARMS.map((arm) => arm.id).join(", ")};
                         with --strong-model also ${STRONG_REVIEW_ARMS.map((arm) => arm.id).join(", ")})
  --reps N               repetitions of every task in every arm (default ${DEFAULT_REPS})
  --max-sessions N       refuse to start more than N sessions (live default ${DEFAULT_LIVE_CAP}; dry run: no cap)
  --baseline ARM         the arm the others are compared with (default ${DEFAULT_BASELINE})
  --without-base         accept an arm whose own base arm is not in --arms: its comparison with that arm is left
                         out of the report, and it is still compared with --baseline
  --out DIR              results directory, which must not hold a run already (default: a new temporary folder)
  --model PROVIDER/ID    default $PI_BENCH_MODEL or ${DEFAULT_MODEL}
  --thinking LEVEL       default $PI_BENCH_THINKING or ${DEFAULT_THINKING}
  --strong-model PROVIDER/ID  the model pi-daddy's reviews run on in the -strong-review arms (the automatic cold
                         review and the governed review child); the session and everything else stay on --model
  --decision-model PROVIDER/ID  the decision model pi-daddy's request profile asks in the -profile arm (it reads each
                         request and each reply; its reading is recorded and steers nothing); the session stays on
                         --model. openrouter-direct/... reads OPENROUTER_API_KEY from the environment
  --timeout-sec N        time limit for one session, the same for every arm (default ${DEFAULT_TIMEOUT_SEC})
  --review-timeout-sec N how long pi-daddy waits for its automatic cold review, in the ecosystem arms
                         (${REVIEW_TIMEOUT_BOUNDS.min} to ${REVIEW_TIMEOUT_BOUNDS.max}; default: pi-daddy's own, which is what ships). For a model too slow
                         to answer inside that; the report says the run set it
  --ecosystem KIND       checkout (this repository and its sibling checkouts, default) or released
  --allow-oauth-copy     live: copy an OAuth login into the disposable profiles (see README)
  --link-oauth           live: link each disposable profile's auth.json to your own, so a refresh updates the real file
  --link-models          live: link each disposable profile's models.json to your own, for a model on a local or
                         compatible endpoint you added there (Ollama, LM Studio, vLLM); such a provider needs no
                         auth.json entry. Pi's built-in llama.cpp provider needs only LLAMA_BASE_URL or its login
  --models-file PATH     live: link that models.json instead of your own (a run on a machine with no Pi profile)
  --seed N               dry run: which synthetic draw to play (default 1)
  --keep-scratch         keep each session's workspace and profile instead of deleting them
`;

const list = (value) => {
  const items = value.split(",").map((item) => item.trim());
  if (items.some((item) => !item)) throw new Error(`Expected a comma-separated list, got "${value}"`);
  return items;
};
const positive = (flag, value) => {
  if (!/^[1-9][0-9]*$/.test(value)) throw new Error(`${flag} needs a whole number of at least 1, got "${value}"`);
  return Number(value);
};

/** Unknown options and missing values are errors: a mistyped --max-sessions must not fall back to a default. */
export function parseArguments(argv, env = {}) {
  const options = {
    live: false,
    planOnly: false,
    withoutBase: false,
    tasks: null,
    tiers: null,
    arms: null,
    reps: DEFAULT_REPS,
    maxSessions: null,
    baseline: DEFAULT_BASELINE,
    out: null,
    model: env.PI_BENCH_MODEL || DEFAULT_MODEL,
    thinking: env.PI_BENCH_THINKING || DEFAULT_THINKING,
    strongModel: null,
    decisionModel: null,
    timeoutSec: DEFAULT_TIMEOUT_SEC,
    reviewTimeoutSec: null,
    ecosystem: "checkout",
    allowOauthCopy: false,
    linkOauth: false,
    linkModels: false,
    modelsFile: null,
    seed: 1,
    keepScratch: false,
    help: false,
  };
  const flags = {
    "--live": "live",
    "--plan": "planOnly",
    "--without-base": "withoutBase",
    "--allow-oauth-copy": "allowOauthCopy",
    "--link-oauth": "linkOauth",
    "--link-models": "linkModels",
    "--keep-scratch": "keepScratch",
    "--help": "help",
    "-h": "help",
  };
  const values = {
    "--tasks": (v) => (options.tasks = list(v)),
    "--tiers": (v) => (options.tiers = list(v)),
    "--arms": (v) => (options.arms = list(v)),
    "--reps": (v) => (options.reps = positive("--reps", v)),
    "--max-sessions": (v) => (options.maxSessions = positive("--max-sessions", v)),
    "--baseline": (v) => (options.baseline = v),
    "--out": (v) => (options.out = v),
    "--model": (v) => (options.model = v),
    "--thinking": (v) => (options.thinking = v),
    "--strong-model": (v) => (options.strongModel = v),
    "--decision-model": (v) => (options.decisionModel = v),
    "--timeout-sec": (v) => (options.timeoutSec = positive("--timeout-sec", v)),
    "--review-timeout-sec": (v) => (options.reviewTimeoutSec = reviewTimeoutOption(v)),
    "--models-file": (v) => (options.modelsFile = v),
    "--ecosystem": (v) => (options.ecosystem = v),
    "--seed": (v) => (options.seed = positive("--seed", v)),
  };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (Object.hasOwn(flags, argument)) options[flags[argument]] = true;
    else if (Object.hasOwn(values, argument)) {
      const value = argv[++index];
      if (value === undefined || value.startsWith("--")) throw new Error(`${argument} needs a value`);
      values[argument](value);
    } else throw new Error(`Unknown option: ${argument}`);
  }
  splitModel(options.model);
  if (options.strongModel !== null) {
    splitModel(options.strongModel, "--strong-model");
    // The same model twice is the base arm again, and Standard starts no automatic review on its own model.
    if (options.strongModel === options.model)
      throw new Error("--strong-model must name a different model than --model");
  }
  if (options.decisionModel !== null) splitModel(options.decisionModel, "--decision-model");
  if (!THINKING_LEVELS.includes(options.thinking))
    throw new Error(`--thinking must be one of ${THINKING_LEVELS.join(", ")}`);
  if (!["checkout", "released"].includes(options.ecosystem))
    throw new Error("--ecosystem must be checkout or released");
  return options;
}

export class SessionCapError extends Error {}

/**
 * The cells in the order they run. Within each (repetition, task) block the arms are rotated one place further
 * than in the block before, so no arm always runs first, and neither position nor time of day lines up with an arm.
 */
export function planRun({ tasks, arms, reps, maxSessions = null, live = false, baseline = DEFAULT_BASELINE }) {
  if (tasks.length === 0 || arms.length === 0) throw new Error("Nothing to run: no task or no arm selected");
  if (arms.length > 1 && !arms.some((arm) => arm.id === baseline)) {
    throw new Error(
      `The baseline "${baseline}" is not among the arms being run (${arms.map((arm) => arm.id).join(", ")})`,
    );
  }
  const sessions = tasks.length * arms.length * reps;
  const cap = maxSessions ?? (live ? DEFAULT_LIVE_CAP : Number.POSITIVE_INFINITY);
  const shape = `${tasks.length} tasks x ${arms.length} arms x ${reps} repetitions`;
  if (sessions > cap) {
    throw new SessionCapError(
      `This would start ${sessions} sessions (${shape}), above the cap of ${cap}. Nothing was started. ` +
        `Narrow it with --tasks, --arms or --reps, or allow it with --max-sessions ${sessions}.`,
    );
  }
  const cells = [];
  let block = 0;
  for (let rep = 1; rep <= reps; rep++) {
    for (const task of tasks) {
      const shift = block++ % arms.length;
      for (const arm of [...arms.slice(shift), ...arms.slice(0, shift)])
        cells.push({ task, arm, rep, order: cells.length + 1 });
    }
  }
  return { cells, sessions, cap, shape };
}
