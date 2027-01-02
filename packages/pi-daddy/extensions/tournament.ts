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
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { runWorktreeTournament, type CandidateRunResult } from "../src/executors/worktree-tournament.ts";
import {
  resolveTierModel,
  roomIn,
  runInProcessReadOnly,
  type StreamRegistry,
} from "../src/executors/inprocess-readonly.ts";
import {
  loadEcosystemConfig,
  resolveEcosystemModelCandidates,
  selectRegistryModel,
} from "../src/kernel/ecosystem-config.ts";
import { privateFolder } from "../src/kernel/private-session.ts";
import { diffWithin, endOf } from "../src/kernel/shortened.ts";
import { assertDelegationAuthority } from "./delegation-authority.ts";
import type { GrantsSession } from "./session.ts";
import { usageMeter, type UsageMeter } from "./model-usage.ts";
import { principalLite } from "./specialist-helpers.ts";
import { runPiCandidate } from "./tournament-candidate.ts";
import { deadline, JUDGE_TIMEOUT_SEC, type Deadline } from "./review-deadline.ts";

/** The judge reads all candidates in one request. Their changes share this room. */
const JUDGE_ROOM = 240_000;

export async function judgePassingCandidates(
  ctx: ExtensionContext,
  task: string,
  passing: readonly CandidateRunResult[],
  signal?: AbortSignal,
  meter?: UsageMeter,
): Promise<{ winnerIndex: number | null; rationale: string; inconclusive?: boolean }> {
  const found = (ctx as unknown as { modelRegistry?: StreamRegistry }).modelRegistry;
  const registry = meter && found ? meter.registry(found, "tournament-judge") : found;
  const fallbackModel = (ctx as unknown as { model?: unknown }).model;
  if (!registry?.streamSimple || !fallbackModel) {
    return { winnerIndex: passing[0].index, rationale: "Selected first passing candidate." };
  }
  const { model } = resolveTierModel(registry, "review", fallbackModel);
  const room = Math.floor(roomIn(model, JUDGE_ROOM) / passing.length);
  const sections = passing.map(
    (c) =>
      `### CANDIDATE ${c.index + 1} (${c.approach})\nFiles: ${c.changedFiles.join(", ")}\n` +
      `Sibling cross-tests passed: ${c.crossTestsPassed ?? 0}\n` +
      `Verify output:\n${endOf(c.verifyOutput, 4000)}\n` +
      `Diff:\n${diffWithin(c.diff, room, "If the rest could decide, answer inconclusive.")}`,
  );
  const prompt = [
    "You are a cold senior judge picking the best passing implementation for the task below.",
    "Compare correctness, concurrency safety, edge-case coverage, memory cleanup, and simplicity.",
    "If tradeoffs are genuinely inconclusive, set inconclusive: true and winner: null.",
    'Reply with JSON only: {"winner": <1-based candidate number or null>, "inconclusive": <boolean>, "rationale": "<concise reason>"}',
    "",
    "=== TASK ===",
    task,
    "",
    ...sections,
  ].join("\n");
  let limit: Deadline | undefined;
  let problem = "";
  try {
    // JUDGE_TIMEOUT_SEC (decision 2026-12-02); 15 s was too short for a reasoning model's review.
    limit = deadline(JUDGE_TIMEOUT_SEC, signal);
    const stream = registry.streamSimple(
      model,
      { messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() }] },
      { signal: limit.signal, reasoning: "low" },
    );
    const msg = await stream.result();
    if (msg?.stopReason === "error") throw new Error(msg.errorMessage || "the request failed");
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
          rationale: String(parsed.rationale ?? "Inconclusive tradeoffs between passing candidates."),
        };
      }
      const chosen = passing.find((c) => c.index === (parsed.winner ?? 0) - 1);
      if (chosen) {
        return {
          winnerIndex: chosen.index,
          rationale: String(parsed.rationale ?? "Selected by cold diff judge."),
        };
      }
    }
  } catch (error) {
    // Fall back to the smallest passing diff, and say so.
    problem = ` The judge gave no usable answer: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    limit?.clear();
  }
  const smallest = [...passing].sort((a, b) => a.diff.length - b.diff.length)[0];
  return { winnerIndex: smallest.index, rationale: `Selected smallest clean passing diff.${problem}` };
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
      task: Type.String({ minLength: 1 }),
      verifyCommand: Type.Optional(
        Type.String({
          minLength: 1,
          description:
            "Run the test command directly and return its exit status. Output is already shortened. POSIX pipelines use pipefail; native Windows verifiers require a direct command or a test script.",
        }),
      ),
      // Required in `execute` rather than here, so a missing list gets a sentence naming the correction (2026-11-30).
      // Up to 6 only with `explore`. Without it more than 3 are refused in `execute`, as the schema did before.
      approaches: Type.Optional(
        Type.Array(Type.String({ minLength: 1 }), {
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
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      // Every candidate process and the judge record their usage (decision 2026-12-01); the tool's `tool` entry is
      // written however the execution ends, so a reader can tell a finished tournament from one that was stopped.
      const meter = usageMeter(pi, toolCallId);
      try {
        if (!session.mayDelegate) {
          throw new Error("delegation refused: session does not hold tool:delegate");
        }
        // A tournament starts where a sub-agent that changes files may. It takes no place in the task's budget.
        const task = session.taskDispatch?.capture();
        await task?.assertAvailable();
        if (task?.onlyReading) throw new Error(task.onlyReading);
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
        const registry = (ctx as unknown as { modelRegistry?: { find?(p: string, id: string): unknown } })
          .modelRegistry;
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
              guard: principalLite(session),
              meter: () => meter.start("tournament-candidate"),
            }),
          judgeWinner: (passing, judgeSignal) => judgePassingCandidates(ctx, params.task, passing, judgeSignal, meter),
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
          ...(outcome.preservedPatchesDir && privateFolder()
            ? { note: "This is a private window: the patches are deleted when it closes. Apply or copy them before." }
            : {}),
          ...(outcome.score ? { score: outcome.score } : {}),
          ...(outcome.notCopied
            ? { tooLargeToCopy: outcome.notCopied, about: "No candidate saw these untracked files." }
            : {}),
          candidates: outcome.candidates.map((c) => ({
            candidate: c.index + 1,
            approach: c.approach,
            ok: c.ok,
            // A person chooses from an explore result, so it carries what each candidate said it built.
            ...(outcome.explore ? { summary: c.summary } : {}),
            verifyPassed: c.verifyPassed,
            changedFiles: c.changedFiles,
            ...(c.leftOut
              ? {
                  notTaken: shownPaths(c.leftOut),
                  why:
                    "Not taken are new files that begin with a dot or end in .log, and any with the name of your own " +
                    "file that was too large to copy.",
                }
              : {}),
            ...(c.patch ? { patch: c.patch } : {}),
            ...(c.patchProblem ? { patchProblem: c.patchProblem } : {}),
            ...(c.score === undefined ? {} : { score: c.score }),
            ...(c.eligible === undefined ? {} : { eligible: c.eligible }),
            ...(c.ineligibleReason ? { ineligible: c.ineligibleReason } : {}),
            ...(c.protectedChanged?.length ? { protectedChanged: shownPaths(c.protectedChanged) } : {}),
            ...(c.error ? { error: c.error } : {}),
          })),
        };
        return {
          content: [{ type: "text" as const, text: JSON.stringify(summary, null, 2) }],
          details: summary,
          ...(meter.usage ? { usage: meter.usage } : {}),
        };
      } finally {
        meter.close("delegate_tournament");
      }
    },
  });

  pi.registerTool({
    name: "quick_review",
    label: "Fast in-process read-only review/architect",
    exposure: "deferred" as const,
    description:
      "Run a fast (<2s), cross-platform, in-process read-only review, architecture critique, or " +
      "factual investigation over named workspace files without spawning a subprocess.",
    parameters: Type.Object({
      role: stringEnum(["review", "architect", "investigate"] as const),
      question: Type.String({ minLength: 1 }),
      files: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
      extraContext: Type.Optional(Type.String()),
    }),
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      assertDelegationAuthority(session);
      const found = (ctx as unknown as { modelRegistry?: StreamRegistry }).modelRegistry;
      const defaultModel = (ctx as unknown as { model?: unknown }).model;
      if (!found) throw new Error("Pi modelRegistry is unavailable");
      if (params.role === "review" && params.files?.length) noteReviewRequest(session, "review", ctx.cwd);
      // The review's model call records its usage and the result carries it to Pi's totals (decision 2026-12-01).
      const meter = usageMeter(pi, toolCallId);
      const registry = meter.registry(found, "quick-review");
      try {
        // A review that is already admitted may carry verified open checks.
        // This cannot request another review, authorize reads or change the budget.
        let focus = "";
        if (params.role === "review" && params.files?.length) {
          const proposals: string[] = [];
          pi.events?.emit?.("principal:verification-context:v1", {
            version: 1,
            ctx,
            toolCallId,
            reply: (text: unknown) => {
              if (typeof text === "string") proposals.push(text);
            },
          });
          if (proposals.length === 1) focus = proposals[0]!;
        }
        const res = await runInProcessReadOnly({
          role: params.role,
          question: params.question + focus,
          cwd: ctx.cwd,
          files: params.files,
          extraContext: params.extraContext,
          defaultModel,
          registry,
          signal,
        });
        // The model reads only the text, so what the reviewer did not see is said there.
        const unseen = res.skippedFiles.length
          ? `\n\nNot looked at: ${res.skippedFiles.join(", ")}. Look at them yourself or give them to a sub-agent.`
          : "";
        return {
          content: [{ type: "text" as const, text: res.text + unseen }],
          details: {
            role: res.role,
            modelUsed: res.modelUsed,
            filesRead: res.filesRead,
            skippedFiles: res.skippedFiles,
            ...(res.role === "review" ? { reviewedDigests: res.reviewedDigests, followUp: !!focus } : {}),
          },
          ...(meter.usage ? { usage: meter.usage } : {}),
        };
      } finally {
        meter.close("quick_review");
      }
    },
  });
}
