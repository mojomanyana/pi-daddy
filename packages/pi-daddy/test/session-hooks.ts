import { afterEach } from "node:test";

type Hook = (event: unknown, ctx: unknown) => unknown;
const sessions = new Set<() => Promise<unknown>>();
afterEach(async () => {
  for (const quit of sessions) await quit();
});

/** A dashboard registering after the owner must not replace the owner's shutdown hook. */
export function sessionHooks() {
  const hooks = new Map<string, Set<Hook>>();
  let context: unknown;
  const quit = () => emit("session_shutdown", { reason: "quit" }, context);
  async function emit(name: string, event: unknown, ctx: unknown): Promise<unknown> {
    if (name === "session_start") {
      context = ctx;
      sessions.add(quit);
    }
    if (name === "session_shutdown") sessions.delete(quit);
    let result: object | undefined;
    for (const handler of hooks.get(name) ?? []) {
      const value = await handler(result ? { ...(event as object), ...result } : event, ctx);
      // Each Pi tool_result hook sees the patches returned by its predecessors.
      if (name === "tool_result" && value) result = { ...result, ...value };
    }
    return result;
  }
  return {
    on(name: string, handler: Hook) {
      const registered = hooks.get(name) ?? new Set<Hook>();
      hooks.set(name, registered);
      registered.add(handler);
      return () => registered.delete(handler);
    },
    get: (name: string) => (event: unknown, ctx: unknown) => emit(name, event, ctx),
  };
}
