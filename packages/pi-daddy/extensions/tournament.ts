import { noteReviewRequest } from "./final-review.ts";
import { stringEnum } from "./schema-enum.ts";
/**
 * Phase-2 SOTA tools:
 * - `delegate_tournament`: builds the caller's 2-3 approaches as parallel flash candidates in isolated git worktrees,
 *   verifies each objectively with `verifyCommand`, cold-judges ties, and applies the winner. With `score`
 *   the best measured score that beats the starting state wins, and the judge only settles an exact tie.
 *   With `explore` it builds up to six caller-given directions, applies none and returns each candidate's
 *   preserved patch for a person to choose from; `moreLike` starts a further run from one of them.
 * - `quick_review`: Tier-1 fast in-process read-only review/architect/investigate (<200ms overhead,
 *   cross-platform, routes to PI_ECO_MODEL_STRONG / PI_ECO_MODEL_FAST when configured).
 *
 * Both register with `defaultActive: false` (0 Turn-1 schema bytes in Standard mode) and are
 * auto-activated for Ambitious `range` / `altitude` runs in `extensions/work-mode.ts`.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { runWorktreeTournament, type CandidateRunResult } from "../src/executors/worktree-tournament.ts";
import { resolveTierModel, runInProcessReadOnly, type StreamRegistry } from "../src/executors/inprocess-readonly.ts";
import {
  loadEcosystemConfig,
  resolveEcosystemModelCandidates,
  selectRegistryModel,
} from "../src/kernel/ecosystem-config.ts";
import type { GrantsSession } from "./session.ts";

function resolvePiCommand(): { cmd: string; prefix: string[]; shell?: boolean } {
  if (process.platform !== "win32") return { cmd: "pi", prefix: [] };
  const pathVar = process.env.PATH ?? process.env.Path ?? "";
  for (const dir of pathVar.split(delimiter)) {
    if (!dir) continue;
    const shim = join(dir, "pi.cmd");
    if (!existsSync(shim)) continue;
    try {
      const text = readFileSync(shim, "utf8");
      const m = /"%[^"]*dp0%\\([^"]+\.(?:m|c)?js)"/i.exec(text);
      if (m?.[1]) {
        const cli = resolve(dirname(shim), m[1].replace(/\\/g, "/"));
        if (existsSync(cli)) return { cmd: process.execPath, prefix: [cli] };
      }
    } catch {
      /* fallback */
    }
    return { cmd: shim, prefix: [], shell: true };
  }
  return { cmd: "pi", prefix: [] };
}

function runPiCandidate(input: {
  task: string;
  approach: string;
  worktree: string;
  model?: string;
  thinking: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Explore runs: the approach is the direction to build, not an emphasis within one shared design. */
  explore?: boolean;
}): Promise<{ ok: boolean; summary: string; error?: string }> {
  const prompt = [
    input.task,
    "",
    input.explore
      ? `Direction for this candidate: ${input.approach}\nBuild this direction only. Other candidates build the others.`
      : `Design emphasis for this candidate: ${input.approach}`,
    "Implement the changes directly in this workspace, run tests to verify, and summarize concisely.",
  ].join("\n");
  const args = [
    "-p",
    "--no-session",
    "--no-extensions",
    "--no-skills",
    "--no-mcp",
    "--tools",
    "read,bash,edit,write",
    "--thinking",
    input.thinking,
  ];
  if (input.model) args.push("--model", input.model);
  args.push(prompt);
  const resolved = resolvePiCommand();
  return new Promise((resolveDone) => {
    const child = spawn(resolved.cmd, [...resolved.prefix, ...args], {
      cwd: input.worktree,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PI_DADDY_ACTIVITY_TIMELINE: "off" },
      ...(resolved.shell ? { shell: true } : {}),
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (res: { ok: boolean; summary: string; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      resolveDone(res);
    };
    const onAbort = () => {
      try {
        child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
      finish({ ok: false, summary: "", error: "candidate aborted" });
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
      finish({ ok: false, summary: "", error: `candidate timed out after ${Math.round(input.timeoutMs / 1000)}s` });
    }, input.timeoutMs);
    input.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (d) => {
      if (stdout.length < 256 * 1024) stdout += String(d);
    });
    child.stderr?.on("data", (d) => {
      if (stderr.length < 64 * 1024) stderr += String(d);
    });
    child.once("error", (err) => finish({ ok: false, summary: "", error: err.message.slice(0, 400) }));
    child.once("close", (code) => {
      if (code === 0) finish({ ok: true, summary: stdout.trim().slice(-1500) });
      else finish({ ok: false, summary: "", error: (stderr || stdout || `exit ${code}`).trim().slice(0, 400) });
    });
  });
}

async function judgePassingCandidates(
  ctx: ExtensionContext,
  task: string,
  passing: readonly CandidateRunResult[],
  signal?: AbortSignal,
): Promise<{ winnerIndex: number | null; rationale: string; inconclusive?: boolean }> {
  const registry = (ctx as unknown as { modelRegistry?: StreamRegistry }).modelRegistry;
  const fallbackModel = (ctx as unknown as { model?: unknown }).model;
  if (!registry?.streamSimple || !fallbackModel) {
    return { winnerIndex: passing[0].index, rationale: "Selected first passing candidate." };
  }
  const { model } = resolveTierModel(registry, "review", fallbackModel);
  const sections = passing.map(
    (c) =>
      `### CANDIDATE ${c.index + 1} (${c.approach})\nFiles: ${c.changedFiles.join(", ")}\n` +
      `Sibling cross-tests passed: ${c.crossTestsPassed ?? 0}\n` +
      `Verify output:\n${c.verifyOutput.slice(0, 800)}\nDiff:\n${c.diff.slice(0, 8000)}`,
  );
  const prompt = [
    "You are a cold senior judge picking the best passing implementation for the task below.",
    "Compare correctness, concurrency safety, edge-case coverage, memory cleanup, and simplicity.",
    "If tradeoffs are genuinely inconclusive, set inconclusive: true and winner: null.",
    'Reply with JSON only: {"winner": <1-based candidate number or null>, "inconclusive": <boolean>, "rationale": "<concise reason>"}',
    "",
    "=== TASK ===",
    task.slice(0, 3000),
    "",
    ...sections,
  ].join("\n");
  try {
    const timeoutSignal = AbortSignal.timeout(15_000);
    const effectiveSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const stream = registry.streamSimple(
      model,
      { messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() }] },
      { signal: effectiveSignal, reasoning: "low" },
    );
    const msg = await stream.result();
    const raw = (msg?.content ?? [])
      .filter((c) => c?.type === "text" && typeof c.text === "string")
      .map((c) => c.text!)
      .join("\n");
    const match = /\{[\s\S]*\}/.exec(raw);
    if (match) {
      const parsed = JSON.parse(match[0]) as { winner?: number | null; inconclusive?: boolean; rationale?: string };
      if (parsed.inconclusive || parsed.winner === null) {
        return {
          winnerIndex: null,
          inconclusive: true,
          rationale: String(parsed.rationale ?? "Inconclusive tradeoffs between passing candidates.").slice(0, 400),
        };
      }
      const chosen = passing.find((c) => c.index === (parsed.winner ?? 0) - 1);
      if (chosen) {
        return {
          winnerIndex: chosen.index,
          rationale: String(parsed.rationale ?? "Selected by cold diff judge.").slice(0, 400),
        };
      }
    }
  } catch {
    /* Fall back cleanly to deterministic smallest passing diff. */
  }
  const smallest = [...passing].sort((a, b) => a.diff.length - b.diff.length)[0];
  return { winnerIndex: smallest.index, rationale: "Selected smallest clean passing diff." };
}

/** A deleted protected directory can name hundreds of files. The model is shown the first few and the count. */
function shownPaths(paths: readonly string[]): string[] {
  return paths.length > 20 ? [...paths.slice(0, 20), `and ${paths.length - 20} more`] : [...paths];
}

export function registerTournamentTools(pi: ExtensionAPI, session: GrantsSession): void {
  pi.registerTool({
    name: "delegate_tournament",
    label: "Parallel worktree tournament",
    defaultActive: true,
    description:
      "Build each approach as a parallel candidate in an isolated git worktree, " +
      "verify each objectively with verifyCommand, preserve completed patches if a candidate stalls, " +
      "pick the cleanest passing diff via cold judge, apply when Auto is on (or ask when Auto is off), " +
      "and clean up all worktrees.",
    parameters: Type.Object({
      task: Type.String({ minLength: 1, maxLength: 6000 }),
      verifyCommand: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: 500,
          description:
            "Run the test command directly and return its exit status. Output is already shortened. POSIX pipelines use pipefail; native Windows verifiers require a direct command or a test script.",
        }),
      ),
      // Required in `execute` rather than here, so a missing list gets a sentence naming the correction (2026-11-30).
      // Up to 6 only with `explore`. Without it more than 3 are refused in `execute`, as the schema did before.
      approaches: Type.Optional(
        Type.Array(Type.String({ minLength: 1, maxLength: 400 }), {
          minItems: 2,
          maxItems: 6,
          description: "Required: different methods, not code styles.",
        }),
      ),
      timeoutSec: Type.Optional(Type.Integer({ minimum: 30, maximum: 1800 })),
      applyWinner: Type.Optional(Type.Boolean()),
      // Tool text is sent on every turn the tool is active, so this stays short. The schema's own `required`
      // carries the rule that a score needs a direction and a stated protected list; the executor checks the
      // lengths and paths and refuses with the field to correct.
      score: Type.Optional(
        Type.Object(
          {
            command: Type.String({ description: "Last stdout line is the score, one number." }),
            // The shape Pi's own StringEnum helper emits. It is about half the bytes of a union of literals.
            better: Type.Unsafe<"higher" | "lower">({ type: "string", enum: ["higher", "lower"] }),
            protect: Type.Array(Type.String(), { description: "Measurement code and data paths." }),
            target: Type.Optional(Type.Number()),
          },
          { description: "Best score that beats the current code wins." },
        ),
      ),
      explore: Type.Optional(
        Type.Boolean({
          description: "Build 2-6 different directions from approaches. Applies none: a person chooses.",
        }),
      ),
      moreLike: Type.Optional(
        Type.String({ description: "With explore: an earlier candidate's patch to start from." }),
      ),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      if (!session.mayDelegate) {
        throw new Error("delegation refused: session does not hold tool:delegate");
      }
      // 2026-11-30: there are no default approaches. The built-in list was three code styles (state machine,
      // defensive boundaries, functional decomposition) handed to every task, a word counter included, so a
      // normal tournament now needs the caller's own methods, as explore already did. Refused before any worktree.
      // `candidates` went with the defaults: the number of approaches is the number of candidates.
      if ((params as { candidates?: unknown }).candidates !== undefined)
        throw new Error(
          "Tournament refused: candidates is no longer accepted. Remove it; give one approach per candidate.",
        );
      if (!params.explore && !params.approaches?.length)
        throw new Error(
          "Tournament refused: approaches is required. Write 2 or 3 different methods for this task, one per " +
            "candidate (different ways to solve it, not code styles), and call again. Nothing was started.",
        );
      if (!params.explore && params.approaches!.length > 3)
        throw new Error(
          "Tournament refused: approaches takes 2 or 3 entries. Up to 6 are accepted only with explore: true.",
        );
      // An explore run is checked by the executor, which refuses it when the caller gave no directions.
      const approaches = params.approaches ?? [];
      const cfg = loadEcosystemConfig();
      const timeoutSec = params.timeoutSec ?? cfg.delegation?.tournamentTimeoutSec ?? 180;
      const autoOn = Boolean((await session.autoMode?.read().catch(() => undefined))?.enabled);
      const editAllowed =
        session.ownGrant.includes("tool:*") ||
        session.ownGrant.includes("tool:write") ||
        session.ownGrant.includes("tool:edit") ||
        session.ownGrant.includes("tool:bash");
      const ctxModel = (ctx as unknown as { model?: { provider?: string; id?: string } }).model;
      const candidates = [...resolveEcosystemModelCandidates("work"), ...resolveEcosystemModelCandidates("fast")];
      const registry = (ctx as unknown as { modelRegistry?: { find?(p: string, id: string): unknown } }).modelRegistry;
      const picked = selectRegistryModel(registry, candidates, ctxModel);
      const workerModel =
        picked.label !== "session-default"
          ? picked.label
          : candidates.find((c) => c !== "session") ||
            (ctxModel?.provider && ctxModel?.id ? `${ctxModel.provider}/${ctxModel.id}` : undefined);
      const outcome = await runWorktreeTournament({
        repoRoot: ctx.cwd,
        task: params.task,
        approaches,
        verifyCommand: params.verifyCommand,
        score: params.score,
        explore: params.explore,
        moreLike: params.moreLike,
        // Passed as given: the executor applies unless this is false, and refuses an explicit true with explore.
        applyWinner: params.applyWinner,
        autoApplyAllowed: autoOn && editAllowed,
        signal,
        runCandidate: ({ approach, worktree, signal: candSignal }) =>
          runPiCandidate({
            task: params.task,
            approach,
            worktree,
            model: workerModel,
            thinking: "low",
            timeoutMs: timeoutSec * 1000,
            signal: candSignal,
            explore: params.explore,
          }),
        judgeWinner: (passing, judgeSignal) => judgePassingCandidates(ctx, params.task, passing, judgeSignal),
      });
      const summary = {
        winner: outcome.winnerIndex === null ? null : outcome.winnerIndex + 1,
        applied: outcome.applied,
        rationale: outcome.rationale,
        ...(outcome.explore ? { explore: true } : {}),
        ...(outcome.needsDecision ? { needsDecision: true } : {}),
        ...(outcome.inconclusive ? { inconclusive: true } : {}),
        ...(outcome.comparativeRequired ? { comparativeRequired: true } : {}),
        ...(outcome.retriedCandidates ? { retriedCandidates: outcome.retriedCandidates } : {}),
        ...(outcome.preservedPatchesDir ? { preservedPatchesDir: outcome.preservedPatchesDir } : {}),
        ...(outcome.score ? { score: outcome.score } : {}),
        candidates: outcome.candidates.map((c) => ({
          candidate: c.index + 1,
          approach: c.approach,
          ok: c.ok,
          // A person chooses from an explore result, so it carries what each candidate said it built.
          ...(outcome.explore ? { summary: c.summary.slice(-800) } : {}),
          verifyPassed: c.verifyPassed,
          changedFiles: c.changedFiles,
          ...(c.patch ? { patch: c.patch } : {}),
          ...(c.patchProblem ? { patchProblem: c.patchProblem } : {}),
          ...(c.score === undefined ? {} : { score: c.score }),
          ...(c.eligible === undefined ? {} : { eligible: c.eligible }),
          ...(c.ineligibleReason ? { ineligible: c.ineligibleReason.slice(0, 300) } : {}),
          ...(c.protectedChanged?.length ? { protectedChanged: shownPaths(c.protectedChanged) } : {}),
          ...(c.error ? { error: c.error } : {}),
        })),
      };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(summary, null, 2) }],
        details: summary,
      };
    },
  });

  pi.registerTool({
    name: "quick_review",
    label: "Fast in-process read-only review/architect",
    defaultActive: true,
    description:
      "Run a fast (<2s), cross-platform, in-process read-only review, architecture critique, or " +
      "factual investigation over named workspace files without spawning a subprocess.",
    parameters: Type.Object({
      role: stringEnum(["review", "architect", "investigate"] as const),
      question: Type.String({ minLength: 1, maxLength: 6000 }),
      files: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 500 }), { maxItems: 12 })),
      extraContext: Type.Optional(Type.String({ maxLength: 16000 })),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      const registry = (ctx as unknown as { modelRegistry?: StreamRegistry }).modelRegistry;
      const defaultModel = (ctx as unknown as { model?: unknown }).model;
      if (!registry) throw new Error("Pi modelRegistry is unavailable");
      if (params.role === "review" && params.files?.length) noteReviewRequest(session, "review", ctx.cwd);
      const res = await runInProcessReadOnly({
        role: params.role,
        question: params.question,
        cwd: ctx.cwd,
        files: params.files,
        extraContext: params.extraContext,
        defaultModel,
        registry,
        signal,
      });
      return {
        content: [{ type: "text" as const, text: res.text }],
        details: {
          role: res.role,
          modelUsed: res.modelUsed,
          filesRead: res.filesRead,
          skippedFiles: res.skippedFiles,
        },
      };
    },
  });
}
