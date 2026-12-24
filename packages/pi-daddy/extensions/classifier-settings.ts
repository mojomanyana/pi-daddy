import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { usageMeter } from "./model-usage.ts";
import {
  readEcosystemConfig,
  saveEcosystemConfig,
  type EcosystemHarvestConfig,
} from "../src/kernel/ecosystem-config.ts";
import {
  classifierCatalog,
  classifierRecovery,
  harvestProbability,
  thresholdFor,
} from "../src/products/decision-classifier.ts";

export function createClassifierSettings(
  getContext: () => ExtensionContext | undefined,
  isRoot: () => boolean,
  recorder?: Pick<ExtensionAPI, "appendEntry">,
) {
  let catalog = new Set<string>();
  async function refresh(ctx: ExtensionContext) {
    const previous = catalog;
    const result = await classifierCatalog(ctx.modelRegistry);
    if (previous !== catalog || !isRoot() || getContext() !== ctx)
      throw Error("Refresh the classifier settings for this session.");
    catalog = new Set(result.models);
    return result;
  }
  return {
    reset() {
      catalog = new Set();
    },
    async action(input: Record<string, unknown>) {
      const ctx = getContext();
      if (!isRoot() || !ctx) throw Error("Classifier settings require the root session.");
      const config = readEcosystemConfig() ?? {};
      const harvest = config.harvest ?? {};
      if (input.action === "mode") {
        const mode = input.mode;
        if (Object.keys(input).length !== 2 || (mode !== "auto" && mode !== "suggest" && mode !== "off"))
          throw Error("Invalid Harvest mode.");
        const changed = mode !== (harvest.mode ?? "auto");
        if (changed) saveEcosystemConfig({ ...config, harvest: { ...harvest, mode } });
        return { mode, changed };
      }
      if (input.action === "list") {
        const result = await refresh(ctx);
        const ids = [...catalog];
        if (harvest.classifier && !catalog.has(harvest.classifier)) ids.push(harvest.classifier);
        return {
          ...result,
          selected: harvest.classifier ?? "",
          recovery:
            harvest.classifier && !catalog.has(harvest.classifier) ? classifierRecovery(harvest.classifier) : "",
          thresholds: Object.fromEntries(ids.map((id) => [id, thresholdFor(harvest, id)])),
          defaultThreshold: harvest.minConfidence ?? 0.75,
        };
      }
      if (
        (input.action !== "save" && input.action !== "test") ||
        Object.keys(input).some((k) => k !== "action" && k !== "model" && k !== "threshold")
      )
        throw Error("Invalid classifier settings.");
      const model = input.model;
      if (typeof model === "string" && model && catalog.size === 0) await refresh(ctx);
      if (typeof model !== "string" || (model && !catalog.has(model)))
        throw Error(
          typeof model === "string" && model
            ? "Classifier unavailable: " + model + ". " + classifierRecovery(model)
            : "Refresh the catalog and select an available classifier.",
        );
      const threshold = input.threshold;
      if (typeof threshold !== "number" || !Number.isFinite(threshold) || threshold < 0 || threshold > 1)
        throw Error("Threshold must be a number from 0 to 1.");
      if (input.action === "test") {
        if (!model) throw Error("Choose a decision classifier to test.");
        const digest = "A fictional check failed to run. Would a verification regression test help?";
        const start = performance.now();
        // A test is a real model call; it is recorded in the session file like any other (decision 2026-12-01).
        const registry = usageMeter(recorder).registry(ctx.modelRegistry, "classifier-test");
        const answer = await harvestProbability(registry, model, digest, AbortSignal.timeout(15000));
        return { ...answer, save: answer.probability >= threshold, latencyMs: Math.round(performance.now() - start) };
      }
      // A catalog lookup can finish after a settings change in another panel.
      const latest = readEcosystemConfig() ?? {};
      const next: EcosystemHarvestConfig = { ...latest.harvest };
      if (model) {
        next.classifier = model;
        next.thresholds = { ...next.thresholds, [model]: threshold };
      } else {
        delete next.classifier;
        next.minConfidence = threshold;
      }
      saveEcosystemConfig({ ...latest, harvest: next });
      return { saved: true };
    },
  };
}
