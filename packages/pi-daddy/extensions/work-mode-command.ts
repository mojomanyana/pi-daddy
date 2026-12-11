/** Human command access without a dashboard. This command is not exposed as a model tool. */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GrantsSession } from "./session.ts";
import { setWorkMode, workModeSnapshot } from "./work-mode.ts";
import { workModeLabel, type WorkModeSelection } from "../src/kernel/work-mode.ts";

export function registerWorkModeCommand(pi: ExtensionAPI, session: GrantsSession): void {
  pi.registerCommand("work-mode", {
    description: "Choose Standard, or Ambitious (verify review on every change), for this session or the next request",
    handler: async (args, ctx) => {
      try {
        const initial = workModeSnapshot(session);
        if (args.trim() === "status") {
          ctx.ui.notify(
            [
              `Session: ${workModeLabel(initial.selection)}`,
              `Active: ${initial.active ? workModeLabel(initial.active) : "idle"}`,
              `Next: ${workModeLabel(initial.nextRequest ?? initial.selection)}`,
            ].join("\n"),
            "info",
          );
          return;
        }
        const owner = session.reloadLifecycle.workMode;
        let selection: WorkModeSelection;
        let scope: "session" | "next-request";
        if (args.trim()) {
          // Emphases after the scope were taken until 2.0.0 and are ignored now (decision 2026-12-11).
          const [mode, target = "session"] = args.trim().split(/\s+/);
          if ((mode !== "standard" && mode !== "ambitious") || !["session", "next"].includes(target))
            throw new Error("Use /work-mode, or /work-mode standard|ambitious session|next");
          selection = { mode, emphases: [] };
          scope = target === "next" ? "next-request" : "session";
        } else {
          if (!ctx.hasUI) throw new Error("Use /work-mode standard|ambitious session|next");
          const mode = await ctx.ui.select("Work mode", [
            "Standard · review only when you ask for one",
            "Ambitious · verify review on every change",
          ]);
          if (!mode) return;
          const target = await ctx.ui.select("Apply to", [
            "This session · /new resets to Standard",
            "Next request only · includes its children",
          ]);
          if (!target) return;
          scope = target.startsWith("This session") ? "session" : "next-request";
          selection = { mode: mode.startsWith("Standard") ? "standard" : "ambitious", emphases: [] };
        }
        if (session.reloadLifecycle.workMode !== owner) throw new Error("Session changed; choose the mode again");
        setWorkMode(session, selection, scope);
        ctx.ui.notify(
          `${workModeLabel(selection)} · ${scope === "session" ? "this session; /new resets to Standard" : "next request only"}. Running work keeps its captured mode.`,
          "info",
        );
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : "Work-mode selection was not applied", "error");
      }
    },
  });
}
