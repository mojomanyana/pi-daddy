// Historical benchmark for the fixed synthetic corpus. Excluded from all published packages.
// No Pi session hooks, checkpoint writes or scenario writer are imported here.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { harvestProbability } from "../../packages/pi-daddy/src/products/decision-classifier.ts";
import { supportedModelEfforts } from "../../packages/pi-daddy/src/kernel/model-preflight.ts";
import {
  resolveEcosystemModelCandidates,
  selectRegistryModel,
} from "../../packages/pi-daddy/src/kernel/ecosystem-config.ts";
export interface TurnHarvestSignals {
  readonly prompt: string;
  readonly thrashDetected: boolean;
  /**
   * Set by the strong-model rescue until 2.0.0 removed it (decision 2026-12-11); always false since. Kept so the
   * harvest corpus and the classifier's digest read as they were measured.
   */
  readonly escalated: boolean;
  readonly reviewBlockers: number;
  readonly userSteered: boolean;
  readonly toolFailedAndEdited: boolean;
  readonly failureSummary: string;
  readonly editedFiles: readonly string[];
  readonly verifyCommands: readonly string[];
}

export type HarvestCategory =
  "thrash" | "review-blocker" | "user-correction" | "tool-failure" | "trivial" | "uncategorized";

export interface HarvestDecision {
  readonly harvest: boolean;
  readonly category: HarvestCategory;
  readonly confidence: number;
  readonly scenarioId: string;
  readonly reason: string;
  readonly modelUsed?: string;
}

export interface HarvestClassifierRegistry {
  find?(provider: string, modelId: string): unknown;
  hasConfiguredAuth?(model: unknown): boolean;
  getAvailable?(): ReadonlyArray<{ provider?: string; id?: string }>;
  streamSimple?(
    model: unknown,
    context: { messages: Array<{ role: string; content: Array<{ type: string; text: string }>; timestamp: number }> },
    options?: { signal?: AbortSignal; reasoning?: string },
  ): { result(): Promise<{ stopReason?: string; content?: Array<{ type?: string; text?: string }> }> };
}

export function hasHarvestSignal(s: TurnHarvestSignals): boolean {
  return Boolean(
    s.prompt.trim().length >= 12 &&
    (s.thrashDetected || s.escalated || s.reviewBlockers > 0 || s.userSteered || s.toolFailedAndEdited),
  );
}

const QUOTED_SECRET_KEY_VALUE =
  /((["'])[A-Za-z0-9_.-]*(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|auth|credential)[A-Za-z0-9_.-]*\2\s*:\s*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*')/gi;

export function redactHarvestText(input: string): string {
  return input
    .replace(QUOTED_SECRET_KEY_VALUE, (_m, prefix: string) => `${prefix}"[REDACTED]"`)
    .replace(/-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g, "[REDACTED_KEY]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_SECRET]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, "$1[REDACTED_TOKEN]")
    .replace(/\b(Basic\s+)[A-Za-z0-9+/=]{12,}/gi, "$1[REDACTED_TOKEN]")
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi, "$1[REDACTED]$3")
    .replace(
      /\b([A-Z0-9_]*(?:API[_-]?KEY|ACCESS[_-]?KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL)[A-Z0-9_]*)\s*([:=])\s*(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s"'`;,}\]]+)/gi,
      "$1$2[REDACTED]",
    );
}

function slugify(raw: string, maxLen = 48): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, maxLen) || "harvested-regression"
  );
}
export function harvestClassifierDigest(signals: TurnHarvestSignals): string {
  const redactedPrompt = redactHarvestText(signals.prompt).slice(0, 800);
  const redactedEdits = signals.editedFiles
    .slice(0, 10)
    .map((f) => redactHarvestText(f))
    .join(", ");
  const redactedVerify = signals.verifyCommands
    .slice(0, 5)
    .map((c) => redactHarvestText(c))
    .join(" ; ");
  const redactedFailure = redactHarvestText(signals.failureSummary).slice(0, 900);

  return [
    `Prompt: ${redactedPrompt}`,
    `Signals: thrash=${signals.thrashDetected} escalated=${signals.escalated}` +
      ` blockers=${signals.reviewBlockers} steered=${signals.userSteered}` +
      ` toolFailEdit=${signals.toolFailedAndEdited}`,
    `Edited files: ${redactedEdits || "(none)"}`,
    `Verify cmds: ${redactedVerify || "(none)"}`,
    `Failure summary: ${redactedFailure || "(none)"}`,
  ].join("\n");
}

export async function classifyHarvestCandidate(input: {
  readonly signals: TurnHarvestSignals;
  readonly registry?: HarvestClassifierRegistry;
  readonly fallbackModel?: unknown;
  readonly classifier?: { model: string; registry: ExtensionContext["modelRegistry"] };
  readonly minConfidence?: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly signal?: AbortSignal;
}): Promise<HarvestDecision> {
  const minConfidence = input.minConfidence ?? 0.75;
  const skip = (reason: string): HarvestDecision => ({
    harvest: false,
    category: "trivial",
    confidence: 0,
    scenarioId: "",
    reason,
  });
  if (!hasHarvestSignal(input.signals)) return skip("no-harvest-signal");
  if (input.signal?.aborted) return skip("cancelled");

  if (input.classifier) {
    const { model, registry } = input.classifier;
    const { probability } = await harvestProbability(
      registry,
      model,
      harvestClassifierDigest(input.signals),
      input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    );
    const s = input.signals;
    const category = s.reviewBlockers
      ? "review-blocker"
      : s.thrashDetected
        ? "thrash"
        : s.toolFailedAndEdited
          ? "tool-failure"
          : s.userSteered
            ? "user-correction"
            : "uncategorized";
    return {
      harvest: probability >= minConfidence,
      category,
      confidence: probability,
      scenarioId: slugify(redactHarvestText(s.prompt)),
      reason: `Harvest probability ${probability} from ${model}`,
      modelUsed: model,
    };
  }
  const candidates = resolveEcosystemModelCandidates("fast", input.env ?? process.env);
  const picked = selectRegistryModel(input.registry, candidates, input.fallbackModel);
  if (!picked.model || typeof input.registry?.streamSimple !== "function") return skip("classifier-unavailable");

  const reasoning =
    typeof picked.model === "object" && "reasoning" in picked.model && typeof picked.model.reasoning === "boolean"
      ? supportedModelEfforts(picked.model as { reasoning: boolean })[0]
      : "off";
  if (!reasoning) return skip("classifier-unavailable");

  const digest = harvestClassifierDigest(input.signals);

  const instruction = [
    "You triage completed coding-agent turns for a regression benchmark suite (`skill-harness`).",
    "Decide if this turn exposed a generalizable agent/skill failure (thrash loop, wrong assumption,",
    "review blocker, tool misuse) worth saving as a regression eval, vs a trivial/one-off/env hiccup.",
    "Reply ONLY with strict JSON (no markdown fences):",
    '{"harvest":true|false,"category":"thrash"|"review-blocker"|"user-correction"|"tool-failure"|"trivial",',
    '"confidence":0.0..1.0,"scenarioId":"short-kebab-id","reason":"<=140 chars"}',
    "",
    digest,
  ].join("\n");

  let message: { stopReason?: string; content?: Array<{ type?: string; text?: string }> };
  try {
    const stream = input.registry.streamSimple(
      picked.model,
      { messages: [{ role: "user", content: [{ type: "text", text: instruction }], timestamp: Date.now() }] },
      {
        signal: input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
        reasoning,
      },
    );
    message = await stream.result();
  } catch {
    return skip("classifier-error");
  }
  if (input.signal?.aborted || (message?.stopReason && message.stopReason !== "stop")) {
    return skip("classifier-incomplete");
  }

  const text = (message?.content ?? [])
    .filter((c) => c?.type === "text" && typeof c.text === "string")
    .map((c) => c.text!)
    .join("")
    .trim();
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return skip("invalid-classifier-json");
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return skip("invalid-classifier-json");
  }

  const confidence =
    typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence)
      ? Math.max(0, Math.min(1, parsed.confidence))
      : 0;
  const rawCategory = String(parsed.category ?? "trivial");
  const category: HarvestCategory = ["thrash", "review-blocker", "user-correction", "tool-failure", "trivial"].includes(
    rawCategory,
  )
    ? (rawCategory as HarvestCategory)
    : "trivial";
  const scenarioId = slugify(String(parsed.scenarioId ?? input.signals.prompt.slice(0, 48)));
  const reason = redactHarvestText(String(parsed.reason ?? "")).slice(0, 180) || "classifier-triaged";
  const harvest = parsed.harvest === true && confidence >= minConfidence && category !== "trivial";
  return { harvest, category, confidence, scenarioId, reason, modelUsed: picked.label };
}
