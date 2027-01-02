import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { privateFolder } from "../src/kernel/private-session.ts";
import { exerciseRunner } from "../src/products/exercise-checks.ts";
import type { saveHarvestedEval, TurnHarvestSignals } from "../src/products/session-harvest.ts";

/** A saved exercise tells what went wrong in a session, so a private one proposes none. */
export const practiceIsOff = () =>
  !!(
    privateFolder() ||
    process.env.PRINCIPAL_SESSION_PRIVATE ||
    process.env.PRINCIPAL_DIRECTOR_OFF ||
    process.env.PRINCIPAL_TODAY_OFF
  );

export function createDashboardPracticeEvaluator(
  pi: ExtensionAPI,
  currentContext: () => ExtensionContext | undefined,
  canPropose: (ctx?: ExtensionContext) => boolean,
) {
  const runPractice = exerciseRunner();
  return (saved: ReturnType<typeof saveHarvestedEval>, ctx?: ExtensionContext) =>
    runPractice(
      saved,
      () => canPropose(ctx),
      (request) => pi.events.emit("principal:exercise:v1", request),
      (exercise) => {
        if (!ctx) return;
        const cwd = ctx.cwd;
        const owner = ctx.sessionManager.getSessionId();
        const mode = readEcosystemConfig()?.harvest?.mode ?? "auto";
        if (!owner || mode === "off") return;
        pi.events.emit("principal:practice-ready:v1", {
          version: 1,
          exercise,
          current: (folder: string, sessionId: string) => {
            const liveContext = currentContext();
            return (
              folder === cwd &&
              sessionId === owner &&
              liveContext?.cwd === cwd &&
              liveContext.sessionManager.getSessionId() === owner &&
              (readEcosystemConfig()?.harvest?.mode ?? "auto") === mode &&
              canPropose(liveContext)
            );
          },
        });
      },
    );
}

export function registerDashboardLessonHandoff(
  pi: ExtensionAPI,
  mayPropose: () => boolean,
  currentContext: () => ExtensionContext | undefined,
  proposeExercise: (signals: TurnHarvestSignals, ctx?: ExtensionContext) => void,
): void {
  // A review command can finish outside an agent turn. Accept only a fixed
  // signal and preserve any live turn or earlier dashboard suggestion.
  pi.events?.on?.("principal:lesson-handoff:v1", (event: unknown) => {
    if (event !== true || !mayPropose()) return;
    proposeExercise(
      {
        lessonHandoff: true,
        reviewBlocker: false,
        thrashDetected: false,
        userSteered: false,
        toolFailedAndEdited: false,
      },
      currentContext(),
    );
  });
}
