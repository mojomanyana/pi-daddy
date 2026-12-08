/**
 * Starting one headless session: the profile, the environment, the command line and the process.
 *
 * The profile, environment-stripping and Pi-resolution helpers are copied from
 * packages/pi-daddy/scripts/benchmark-live-comparison.mjs, the live benchmark in this repository that is known
 * to run. That script executes on import and cannot be run without provider credentials, so it was left
 * untouched rather than refactored to share them; pi-session.test.mjs fails when its helpers change, so this
 * copy is reviewed with them. Each copy names its source.
 *
 * Nothing in this module reads a credential unless `readOperatorAuth` is called, and only run.mjs calls it, only
 * for a live run.
 */
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import { armEnvironment } from "./arms.mjs";
import { REPOSITORY_ROOT } from "./tasks.mjs";

export const DEFAULT_MODEL = "google/gemini-flash-latest";
export const DEFAULT_THINKING = "low";
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** Copied from resolvePiCli in benchmark-live-comparison.mjs: `pi` on PATH, or the script behind pi.cmd on Windows. */
export function resolvePiCli(env = process.env, platform = process.platform) {
  if (platform !== "win32") return { cmd: "pi", prefix: [] };
  for (const dir of (env.PATH || env.Path || "").split(delimiter)) {
    if (!dir) continue;
    const shim = join(dir, "pi.cmd");
    if (!existsSync(shim)) continue;
    const m = /"%[^"]*dp0%\\([^"]+\.(?:m|c)?js)"/i.exec(readFileSync(shim, "utf8"));
    if (m?.[1]) {
      const cli = resolve(dir, m[1].replace(/\\/g, "/"));
      if (existsSync(cli)) return { cmd: process.execPath, prefix: [cli] };
    }
  }
  return { cmd: "pi", prefix: [] };
}

/**
 * Copied from cleanChildEnv in benchmark-live-comparison.mjs (which reads process.env directly): select the
 * disposable profile, drop every PI_DADDY_ variable and the named provider families, switch the activity
 * timeline off so it does not write into the workspace.
 */
export function cleanChildEnv(baseEnv, profileDir, extra = {}) {
  const env = { ...baseEnv, PI_CODING_AGENT_DIR: profileDir };
  for (const k of Object.keys(env)) {
    if (k.startsWith("PI_DADDY_") || /FIREWORKS|COPILOT|OPENAI|ANTHROPIC/i.test(k)) delete env[k];
  }
  return { ...env, PI_DADDY_ACTIVITY_TIMELINE: "off", ...extra };
}

/**
 * Added here, not in the source script. That script strips four provider families; any other provider key left
 * in the environment (Groq, OpenRouter, Gemini…) would give an ecosystem arm a second provider that plain Pi and
 * the intended single-provider profile do not have. So every credential-shaped variable goes, which also keeps
 * tokens such as GITHUB_TOKEN away from a session told to leave its work local. This is hygiene, not containment.
 */
const CREDENTIAL_SHAPED = /(?:API_?KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS)$|^(?:AWS|AZURE|VERTEX|GOOGLE_CLOUD)_/i;
const HARNESS_PREFIX = "AMBITION_BENCH_";
/**
 * Also added here. pi-daddy lets `PI_ECO_MODEL_FAST|WORK|STRONG` (and `PI_ECO_AUTO_ESCALATE`) in the environment
 * win over `ecosystem.json` (src/kernel/ecosystem-config.ts, resolveEcosystemModelCandidates). One left in the
 * operator's shell would give every ecosystem arm a model tier its profile does not name, so an arm would no
 * longer be its profile, its seed and its environment.
 */
const ECOSYSTEM_OVERRIDE_PREFIX = "PI_ECO_";

/** Variables a shell leaves behind that say where the runner was started, which is where the verifiers are. */
const WHERE_THE_RUNNER_IS = ["OLDPWD", "INIT_CWD"];

export function sessionEnvironment({ baseEnv, profileDir, arm, ledgerPath, cwd, keep = [], extra = {} }) {
  const env = cleanChildEnv(baseEnv, profileDir, armEnvironment(arm, { ledgerPath }));
  for (const key of Object.keys(env)) {
    if (keep.includes(key)) continue;
    if (CREDENTIAL_SHAPED.test(key) || key.startsWith(HARNESS_PREFIX) || key.startsWith("PI_BENCH_")) delete env[key];
    if (key.startsWith(ECOSYSTEM_OVERRIDE_PREFIX)) delete env[key];
    if (WHERE_THE_RUNNER_IS.includes(key) || key.startsWith("npm_")) delete env[key];
  }
  return { ...env, PWD: cwd, ...extra };
}

export function splitModel(model, option = "--model") {
  const slash = typeof model === "string" ? model.indexOf("/") : -1;
  if (slash <= 0 || slash === model.length - 1) throw new Error(`${option} must be provider/id, got ${String(model)}`);
  return { provider: model.slice(0, slash), id: model.slice(slash + 1) };
}

/** Copied from createSingleProviderProfile in benchmark-live-comparison.mjs: the settings.json of the disposable profile. */
export function profileSettings({ arm, model, thinking, packages }) {
  const { provider, id } = splitModel(model);
  return {
    defaultProvider: provider,
    defaultModel: id,
    defaultThinkingLevel: thinking,
    packages: arm.ecosystem ? [...packages] : [],
  };
}

/**
 * Write a disposable profile. `credential` is given only for a live run; a dry run's profile has no auth file.
 * Copied from createSingleProviderProfile: auth.json holds the one selected provider, nothing else.
 */
export function writeProfile(dir, { settings, ecosystemSettings, credential, linkAuth, linkModels }) {
  mkdirSync(dir, { recursive: true });
  // --link-models: the operator's own models.json, where Pi keeps local and compatible endpoints. Linked, not
  // copied, because it may hold a key.
  if (linkModels) symlinkSync(linkModels, join(dir, "models.json"));
  // --link-oauth: one auth file, the operator's own, so a token refresh inside a session updates it instead of
  // spending its refresh token in a copy. The link exposes every provider stored there to the session.
  if (linkAuth) symlinkSync(linkAuth, join(dir, "auth.json"));
  else if (credential)
    writeFileSync(join(dir, "auth.json"), JSON.stringify(credential, null, 2) + "\n", { mode: 0o600 });
  writeFileSync(join(dir, "settings.json"), JSON.stringify(settings, null, 2) + "\n");
  if (ecosystemSettings) writeFileSync(join(dir, "ecosystem.json"), JSON.stringify(ecosystemSettings, null, 2) + "\n");
}

export const operatorAuthPath = (home = homedir()) => join(home, ".pi", "agent", "auth.json");

/** Live runs only. Copied from createSingleProviderProfile: the operator's own Pi credentials are the source. */
export function readOperatorAuth(path = operatorAuthPath()) {
  if (!existsSync(path)) throw new Error(`No auth.json found at ${path}`);
  return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * Pick the one provider's credential out of the operator's. The source script copies whatever is stored. An
 * OAuth credential is refused here unless asked for: Pi's own credential code notes that a refresh may spend a
 * single-use refresh token, so a copy refreshed inside a disposable profile can leave the operator's real
 * profile holding a spent one.
 */
export function selectProviderCredential(
  fullAuth,
  provider,
  { allowOauthCopy = false, linkOauth = false, source = "auth.json" } = {},
) {
  const stored = fullAuth && typeof fullAuth === "object" ? fullAuth[provider] : undefined;
  if (!stored) throw new Error(`Provider "${provider}" not configured in ${source}`);
  if (stored.type === "oauth" && !allowOauthCopy && !linkOauth) {
    throw new Error(
      `The stored credential for "${provider}" is an OAuth login. Copying it into a disposable profile can leave ` +
        "your real profile with a spent refresh token. Use a provider with an API key, pass --link-oauth to link your own auth file, or pass --allow-oauth-copy.",
    );
  }
  // A stored key may name an environment variable; that one variable must then survive the stripping.
  const keep = typeof stored.key === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(stored.key) ? [stored.key] : [];
  return { credential: { [provider]: stored }, keep };
}

export const operatorModelsPath = (home = homedir()) => join(home, ".pi", "agent", "models.json");

/** The operator's models.json, or null without one. Live runs with --link-models only. */
export function readOperatorModels(path = operatorModelsPath()) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`models.json at ${path} does not parse: ${error.message}`);
  }
}

/**
 * A provider the operator added in models.json: an Ollama, LM Studio, vLLM or other compatible endpoint, which is
 * how a local model reaches Pi. Its key, when it has one, is in that file, so it needs no auth.json entry. A key
 * or header written as $NAME or ${NAME} names an environment variable, which must then survive the stripping.
 * Null for a provider the file does not give a base URL.
 */
export function addedProvider(models, provider) {
  const entry = models?.providers?.[provider];
  if (!entry || typeof entry !== "object" || typeof entry.baseUrl !== "string" || !entry.baseUrl) return null;
  const names = new Set();
  const scan = (value) => {
    if (typeof value !== "string") return;
    for (const match of value.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g)) names.add(match[1]);
  };
  scan(entry.apiKey);
  for (const value of Object.values(entry.headers ?? {})) scan(value);
  for (const model of Array.isArray(entry.models) ? entry.models : [])
    for (const value of Object.values(model?.headers ?? {})) scan(value);
  return { keep: [...names] };
}

/** Pi's built-in provider for a llama.cpp router; it can be configured by environment alone (docs/llama-cpp.md). */
const LLAMA_PROVIDER = "llama.cpp";
const LLAMA_VARIABLES = ["LLAMA_BASE_URL", "LLAMA_API_KEY"];

/**
 * What one session needs to reach one model: the credential for its profile, the environment variables that must
 * survive the stripping, and whether the operator's models.json has to be linked into the profile. A hosted
 * provider is read from auth.json as before. Two kinds of local model need no auth.json entry: a provider added
 * in models.json (with --link-models), and the built-in llama.cpp provider when LLAMA_BASE_URL is set.
 */
export function modelAccess(model, { auth, models = null, env = {}, allowOauthCopy, linkOauth, option = "--model" }) {
  const { provider } = splitModel(model, option);
  const added = addedProvider(models, provider);
  if (!auth?.[provider]) {
    if (added) return { credential: {}, keep: added.keep, models: true };
    if (provider === LLAMA_PROVIDER && env.LLAMA_BASE_URL)
      return { credential: {}, keep: LLAMA_VARIABLES, models: false };
    if (!models)
      throw new Error(
        `Provider "${provider}" not configured in auth.json. If it is a local or compatible endpoint from your ` +
          "models.json, pass --link-models.",
      );
  }
  const picked = selectProviderCredential(auth, provider, { allowOauthCopy, linkOauth });
  return { ...picked, keep: [...new Set([...picked.keep, ...(added?.keep ?? [])])], models: Boolean(added) };
}

/**
 * The operator's side of a live run, read once: how to reach each model, and which of the operator's own files
 * every disposable profile links to. A run on a local model alone needs no auth.json at all.
 */
export function operatorAccess(
  options,
  { readAuth = readOperatorAuth, readModels = readOperatorModels, authPath, modelsPath, env = {} } = {},
) {
  // --models-file names a models.json of the run's own (a machine with no Pi profile, or an endpoint the profile
  // does not hold) and is linked like the operator's.
  modelsPath = options.modelsFile ?? modelsPath;
  const wanted = options.linkModels || Boolean(options.modelsFile);
  const models = wanted ? readModels(modelsPath) : null;
  if (wanted && !models)
    throw new Error(
      `${options.modelsFile ? "--models-file" : "--link-models"}: no models.json at ${modelsPath ?? operatorModelsPath()}`,
    );
  let auth = null;
  let noAuth;
  try {
    auth = readAuth();
  } catch (error) {
    noAuth = error;
  }
  return {
    accessOf(model, option = "--model") {
      try {
        return modelAccess(model, {
          auth,
          models,
          env,
          allowOauthCopy: options.allowOauthCopy,
          linkOauth: options.linkOauth,
          option,
        });
      } catch (error) {
        throw auth ? error : noAuth;
      }
    },
    linkAuth: options.linkOauth && auth ? (authPath ?? operatorAuthPath()) : undefined,
    linkModels: models ? (modelsPath ?? operatorModelsPath()) : undefined,
  };
}

/**
 * The five ecosystem packages an ecosystem arm installs, as local paths.
 * Copied from `candidatePackages` and `releasedPackages` in benchmark-live-comparison.mjs: either this checkout
 * with its four sibling checkouts (PI_ECOSYSTEM_REPOS, or the folder holding this repository), or the released
 * copies Pi installed under the operator's profile.
 */
/** Name and version of each package folder, from its own package.json; "unknown" where that cannot be read. */
export function packageVersions(paths) {
  return paths.map((path) => {
    try {
      const { name, version } = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
      return { name: String(name ?? basename(path)), version: String(version ?? "unknown") };
    } catch {
      return { name: basename(path), version: "unknown" };
    }
  });
}

export function ecosystemPackages(kind, { env = process.env, home = homedir(), repository = REPOSITORY_ROOT } = {}) {
  if (kind === "released") {
    const root = join(home, ".pi", "agent", "npm", "node_modules");
    return ["pi-daddy", "principal-pi-skills", "pi-scout-research", "pi-bookie", "skill-harness"].map((name) =>
      join(root, name),
    );
  }
  if (kind !== "checkout") throw new Error(`--ecosystem must be checkout or released, got ${String(kind)}`);
  const repos = env.PI_ECOSYSTEM_REPOS ? resolve(env.PI_ECOSYSTEM_REPOS) : resolve(repository, "..");
  return [
    join(repository, "packages", "pi-daddy"),
    join(repos, "principal-pi-skills"),
    join(repos, "pi-scout-research"),
    join(repos, "bookie-pi-skills", "packages", "pi-extension"),
    join(repos, "skill-harness", "packages", "skill-harness"),
  ];
}

/**
 * Pi's arguments for one session. Copied from runPiJson in benchmark-live-comparison.mjs: print mode with the
 * JSON event stream, an explicit session file, project trust for this run, the model and the thinking level,
 * then the request as the one positional argument.
 */
export function piArguments({ sessionFile, model, thinking, request }) {
  return [
    "-p",
    "--mode",
    "json",
    "--session",
    sessionFile,
    "--approve",
    "--model",
    model,
    "--thinking",
    thinking,
    request,
  ];
}

/** What gets started: the same shape whether `pi` is the real CLI or the dry run's stand-in. */
export function launchPlan({ pi, cwd, env, sessionFile, model, thinking, request }) {
  return { command: pi.cmd, args: [...pi.prefix, ...piArguments({ sessionFile, model, thinking, request })], cwd, env };
}

/**
 * Stop a session and everything it started. On POSIX the session leads its own process group, so the group is
 * signalled. Once the session itself has ended (`ended`), only the group is: its own process id may by then
 * belong to something else, while a group id stays reserved for as long as the group has a member.
 */
function stopProcessTree(child, { ended = false } = {}) {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    if (!ended) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  for (const target of ended ? [-child.pid] : [-child.pid, child.pid]) {
    try {
      process.kill(target, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
}

const active = new Set();
let exitHooked = false;
function stopOnExit() {
  if (exitHooked) return;
  exitHooked = true;
  // A session is its own process group so that a time limit can stop its sub-agents too. The price is that the
  // terminal's Ctrl-C no longer reaches it, so the runner forwards its own end to every session still running.
  process.on("exit", () => active.forEach((child) => stopProcessTree(child)));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      active.forEach((child) => stopProcessTree(child));
      process.exit(130);
    });
  }
}

/**
 * Run a launch plan to its end or to the time limit, whichever comes first. Standard output is handed to
 * `onLine` a line at a time and copied to `eventsPath` up to `eventsLimit` bytes. At the limit the whole process
 * tree is stopped, so a session that ran out of time stops spending.
 */
export function runProcess(plan, { timeoutMs, onLine = () => {}, eventsPath, eventsLimit = 64 * 1024 * 1024 }) {
  stopOnExit();
  return new Promise((done) => {
    const started = performance.now();
    const events = eventsPath ? createWriteStream(eventsPath) : undefined;
    let written = 0;
    let eventsTruncated = false;
    let pending = "";
    let stderr = "";
    let timedOut = false;
    let finished = false;
    const child = spawn(plan.command, plan.args, {
      cwd: plan.cwd,
      env: plan.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    active.add(child);
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      active.delete(child);
      if (pending) onLine(pending);
      const outcome = {
        exitCode: null,
        signal: null,
        spawnError: null,
        ...result,
        timedOut,
        wallMs: Math.round(performance.now() - started),
        stderrTail: stderr.slice(-2000),
        eventsTruncated,
      };
      if (events) events.end(() => done(outcome));
      else done(outcome);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stopProcessTree(child);
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (events) {
        if (written + chunk.length <= eventsLimit) events.write(chunk);
        else eventsTruncated = true;
        written += chunk.length;
      }
      const lines = (pending + chunk).split("\n");
      pending = lines.pop();
      for (const line of lines) onLine(line);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.once("error", (error) => finish({ spawnError: error.message }));
    child.once("close", (exitCode, signal) => {
      // The session has ended; anything it left running in its group is stopped with it.
      stopProcessTree(child, { ended: true });
      finish({ exitCode, signal });
    });
  });
}
