/**
 * Acceptance tests written before the implementation (2026-12-06): one call to the strong model as a request begins
 * writes an executable test per requirement clause, pi-daddy freezes it in a private file outside the workspace, the
 * worker runs that file through its own `bash` tool, and pi-daddy reads the recorded run. The text (prompt, script,
 * result lines) lives in src/kernel/acceptance.ts.
 *
 * Why it exists: in the small-model benchmark almost every failed delivery missed a requirement the request states in
 * words, and reviews by a second model signed such work off too often. Tests written while no implementation exists
 * cannot be bent to it. What forced the shape: pi-daddy never executes model-written code on its own authority, so
 * this module only parses the answer (a script that does not parse is refused before it is frozen) and the worker's
 * normal, governed `bash` runs it; and a worker could edit or rewrite a test it fails, so the file lives outside the
 * workspace, read-only, its SHA-256 is checked before a run is trusted, and only the exact command counts as a run.
 * Off by default until measured.
 */
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Script } from "node:vm";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  ACCEPTANCE_PARAMETERS,
  acceptanceBody,
  acceptanceChecks,
  acceptanceFile,
  acceptancePrompt,
  acceptanceResults,
  type AcceptanceSummary,
  type ClauseResult,
} from "../src/kernel/acceptance.ts";
import { askModelOnce, type OneShotUnavailable } from "./one-shot-call.ts";

export const ACCEPTANCE_TIMEOUT_SEC = 180;
export const ACCEPTANCE_DIR_PREFIX = "pi-daddy-acceptance-";
export const ACCEPTANCE_FILE_NAME = "acceptance.test.cjs";
const RETRY_LINES = 8;
const RETRY_LINE_CHARS = 240;

export interface AcceptanceSuite {
  /** Absolute path of the frozen file. */
  path: string;
  /** SHA-256 (hex) of the file's bytes as written. */
  sha256: string;
  /** Exactly what the worker must type: `node "<path>"`. */
  command: string;
  /** How many requirement clauses the tests were written for. */
  clauses: number;
  /** `check(` registrations in the model's part, counted in its text. */
  checks: number;
}

export type AcceptanceUnavailable = { unavailable: OneShotUnavailable | "unusable-answer"; detail?: string };

export interface AcceptanceOutcome {
  /** The worker ran the exact command. */
  ran: boolean;
  /** The file is still the one written. When false the results are not trusted and are empty. */
  intact: boolean;
  results: ClauseResult[];
  failed: ClauseResult[];
  /** The tests did not run to their summary line. */
  broken?: string;
  summary?: AcceptanceSummary;
}

// Constructing an AsyncFunction parses its body as a function body only, without running it, so a part that closes
// the function early (`}); ... (function () {`) to run code outside the runner's guard is a syntax error here.
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...source: string[]) => unknown;

/** Why a part, or the file built around it, does not parse; undefined when both do. Nothing is executed. */
export function acceptanceSyntaxError(body: string, file = acceptanceFile(body)): string | undefined {
  try {
    new AsyncFunction(...ACCEPTANCE_PARAMETERS, body);
    new Script(file, { filename: ACCEPTANCE_FILE_NAME });
    return undefined;
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

/** Asks for the tests once and freezes them; never throws. */
export async function prepareAcceptanceSuite(options: {
  registry: unknown;
  model: unknown;
  pi?: Partial<Pick<ExtensionAPI, "appendEntry">>;
  request: string;
  clauses: readonly string[];
  brief?: string;
  files?: readonly { path: string; text: string }[];
  signal?: AbortSignal;
  timeoutSec?: number;
  /** Test seam: the directory the private directory is made in; default `os.tmpdir()`. */
  dir?: string;
}): Promise<AcceptanceSuite | AcceptanceUnavailable> {
  const { request, clauses, brief, files } = options;
  const answer = await askModelOnce({
    registry: options.registry,
    model: options.model,
    pi: options.pi,
    purpose: "acceptance-tests",
    prompt: acceptancePrompt({ request, clauses, ...(brief ? { brief } : {}), ...(files ? { files } : {}) }),
    reasoning: "high",
    timeoutSec: options.timeoutSec ?? ACCEPTANCE_TIMEOUT_SEC,
    signal: options.signal,
  });
  if ("unavailable" in answer) return answer;
  const body = acceptanceBody(answer.text);
  if (!body) return { unavailable: "unusable-answer", detail: "no fenced js block that calls check(" };
  const file = acceptanceFile(body);
  const syntax = acceptanceSyntaxError(body, file);
  if (syntax) return { unavailable: "unusable-answer", detail: syntax.slice(0, 300) };
  let dir: string | undefined;
  try {
    dir = mkdtempSync(join(options.dir ?? tmpdir(), ACCEPTANCE_DIR_PREFIX));
    chmodSync(dir, 0o700);
    const path = join(dir, ACCEPTANCE_FILE_NAME);
    const bytes = Buffer.from(file, "utf8");
    writeFileSync(path, bytes, { mode: 0o400, flag: "wx" });
    return {
      path,
      sha256: sha256(bytes),
      command: `node "${path}"`,
      clauses: clauses.length,
      checks: acceptanceChecks(body),
    };
  } catch (error) {
    if (dir) rmSync(dir, { recursive: true, force: true });
    return { unavailable: "failed", detail: (error instanceof Error ? error.message : String(error)).slice(0, 300) };
  }
}

const normalized = (command: string) => command.trim().replace(/\s+/g, " ");

/** The command as the worker may have typed it: `node "<path>"` or `node <path>`, and nothing else. */
export function isAcceptanceCommand(suite: AcceptanceSuite, command: string): boolean {
  const typed = normalized(command);
  return typed === normalized(suite.command) || typed === `node ${suite.path}`;
}

function currentSha(path: string): string | undefined {
  try {
    return sha256(readFileSync(path));
  } catch {
    return undefined;
  }
}

/** The last run of the exact command, judged; results only when the file is still the one written. */
export function acceptanceOutcome(
  suite: AcceptanceSuite,
  runs: readonly { command: string; exitCode?: number; output: string }[],
): AcceptanceOutcome {
  const run = [...runs].reverse().find((r) => isAcceptanceCommand(suite, r.command));
  const intact = currentSha(suite.path) === suite.sha256;
  if (!run) return { ran: false, intact, results: [], failed: [] };
  if (!intact) return { ran: true, intact, results: [], failed: [] };
  const read = acceptanceResults(run.output, suite.clauses);
  const broken = read.broken ?? (read.summary ? undefined : "the run printed no ACCEPTANCE line");
  return {
    ran: true,
    intact,
    results: read.results,
    failed: read.results.filter((r) => r.status === "fail"),
    ...(broken !== undefined ? { broken } : {}),
    ...(read.summary ? { summary: read.summary } : {}),
  };
}

const RULES =
  "Fix the code for every FAIL and run the command again. Do not edit, copy or re-create the test file. If a test " +
  "contradicts the request, do not bend the code to it: say in your final answer which clause's test is wrong and why.";

/** What the worker is told the first time. */
export function acceptanceGateText(suite: AcceptanceSuite): string {
  return [
    `Acceptance tests: ${suite.checks} check(s) for the request's ${suite.clauses} requirement clause(s), written from ` +
      "the request before the implementation existed.",
    "Run exactly this now, from the workspace root:",
    suite.command,
    "Each result line it prints is `CLAUSE n PASS|FAIL|SKIP`, then a final `ACCEPTANCE` line.",
    RULES,
  ].join("\n");
}

/** What the worker is told after a run with failures, or a run that broke. */
export function acceptanceRetryText(suite: AcceptanceSuite, outcome: AcceptanceOutcome): string {
  const shown = outcome.failed
    .slice(0, RETRY_LINES)
    .map((r) => `CLAUSE ${r.clause} FAIL ${r.detail}`.slice(0, RETRY_LINE_CHARS));
  const more = outcome.failed.length - shown.length;
  return [
    outcome.failed.length
      ? `The acceptance tests failed ${outcome.failed.length} check(s):`
      : `The acceptance tests did not finish${outcome.broken ? `: ${outcome.broken.slice(0, RETRY_LINE_CHARS)}` : "."}`,
    ...shown,
    ...(more > 0 ? [`... and ${more} more.`] : []),
    RULES,
    `Run exactly: ${suite.command}`,
  ].join("\n");
}

/** Removes the suite's private directory; never throws, and never removes a directory it did not make. */
export function disposeAcceptanceSuite(suite: AcceptanceSuite): void {
  const dir = dirname(suite.path);
  if (!basename(dir).startsWith(ACCEPTANCE_DIR_PREFIX) || basename(suite.path) !== ACCEPTANCE_FILE_NAME) return;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Left for the operating system's temp cleanup.
  }
}
