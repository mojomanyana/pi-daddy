const inlineWorkTools = new Set(["write", "edit", "bash", "powershell", "apply_patch"]);

type InlineSession = {
  depth: number;
  ownExecutionId?: string;
  taskDispatch?: { captureInline(): (() => Promise<void>) | undefined; assertLastKnownOpen?(): void };
};
export const taskStopped = (error: unknown): error is Error =>
  error instanceof Error && error.message === "Task dispatch is stopped. Inspect task controls before resuming.";

/** Check Pi's root tool call, immediately before its built-in effect may start. */
export async function taskInlineControl(toolName: string, session: InlineSession) {
  if (!inlineWorkTools.has(toolName) || session.depth !== 0 || session.ownExecutionId) return;
  let failure: unknown;
  try {
    await session.taskDispatch?.captureInline()?.();
    return;
  } catch (error) {
    failure = error;
  }
  // Only the user's own stop holds the main session's work. Where the task changed or has two answers, Daddy's journal
  // of the task this folder had last tells whether the user stopped it.
  if (!taskStopped(failure)) {
    try {
      session.taskDispatch?.assertLastKnownOpen?.();
      return;
    } catch {
      /* Stopped. */
    }
  }
  return { block: true, reason: "This task is paused or cancelled. Open task controls to resume when ready." };
}
