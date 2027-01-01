/**
 * The question about copies that older versions kept (AGENTS.md, decision of 2026-12-29). It comes once for a profile
 * and once for each project that still has some, only in an ordinary window with a person, and only when nobody is busy
 * there. Nothing is deleted without a yes. A command asks again later. When Director leads the window, it says one line
 * instead, and only the command asks.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  askedBefore,
  deleteAged,
  deleteOldCopies,
  findOldCopies,
  firstStart,
  mayAsk,
  noteFirstStart,
  type OldCopies,
} from "../src/governance/old-copies.ts";
import { privateFolder } from "../src/kernel/private-session.ts";
import { contentAllowed } from "../src/products/activity-summary.ts";
import { directorHere, tellDirector } from "./director-here.ts";
import type { GrantsSession } from "./session.ts";

const COMMAND = "daddy-delete-old-copies";
const KEEP = "Keep them";
const DELETE = "Delete them";

/**
 * Returns what to call at a start, once the session knows whose it is: until then the next conversation in a window
 * looks like a sub-agent of the last one.
 */
export function registerOldCopies(pi: ExtensionAPI, session: GrantsSession, pauseMs = 3_000) {
  let stopWaiting = () => {};
  let starts = 0;
  let touched = false;
  let asked = false;
  let deleting: Promise<number> | undefined;
  const ordinary = () => session.depth === 0 && !session.ownExecutionId && !privateFolder();
  // Texts that were kept since on purpose are not old. Without that setting every text is one that should not be there.
  const textsBefore = () => (contentAllowed() ? (firstStart() ?? 0) : Infinity);

  /** Resolves in a pause: nothing typed, no key pressed and no other question for a while, and Pi is not working. */
  const pause = (ctx: ExtensionContext) =>
    new Promise<void>((resolve) => {
      let calm = 0;
      touched = asked = false;
      const stopListening = ctx.ui.onTerminalInput((data) => {
        if (isKey(data)) touched = true;
        return undefined;
      });
      // Looks are counted, not the time: a computer that is busy starting Pi gives nobody a pause.
      const timer = setInterval(() => {
        try {
          const busy = touched || asked || !ctx.isIdle() || ctx.hasPendingMessages() || ctx.ui.getEditorText();
          calm = busy ? 0 : calm + 1;
          if (calm < 4) return;
          resolve();
        } catch {
          // Pi gave this window to another conversation, which asks for itself.
        }
        stopWaiting();
      }, pauseMs / 4);
      timer.unref();
      stopWaiting = () => {
        clearInterval(timer);
        stopListening();
        stopWaiting = () => {};
      };
    });
  // A key means that somebody is about to do something. That is over when a message is sent or a question answered.
  pi.on("agent_start", () => {
    touched = false;
  });
  pi.on("ui_prompt_start", () => {
    asked = true;
  });
  pi.on("ui_prompt_end", () => {
    touched = asked = false;
  });

  const askOnce = async (ctx: ExtensionContext) => {
    const start = starts;
    const profile = !askedBefore();
    const project = askedBefore(ctx.cwd) ? undefined : ctx.cwd;
    if (!profile && !project) return;
    const found = await findOldCopies({ profile, project, textsBefore: textsBefore() });
    if (found.folders.length === 0) {
      if (profile) mayAsk();
      return;
    }
    if (start !== starts) return;
    await pause(ctx);
    if (directorHere(pi, session)) {
      // Noted only once Director has taken the line: without it a later window may still ask.
      const own = found.inProject > 0 ? project : undefined;
      if ((profile && askedBefore()) || (own && askedBefore(own))) return;
      const line = `Older versions of Daddy left copies: ${describe(found)}. They stay. /${COMMAND} deletes them.`;
      if (!tellDirector(pi, session, line, "info")) return;
      if (profile) mayAsk();
      if (own) mayAsk(own);
      return;
    }
    if ((profile && !mayAsk()) || (project && found.inProject > 0 && !mayAsk(project))) return;
    await put(ctx, found, remove);
  };

  const stop = () => {
    starts += 1;
    stopWaiting();
  };
  const remove = (found: OldCopies) => (deleting = deleteOldCopies(found));

  // The person said yes, and nobody asks about the rest again. So the window closes after it is done.
  pi.on("session_shutdown", async () => {
    stop();
    await deleting;
  });

  pi.registerCommand(COMMAND, {
    description: "Delete the copies of your conversations and the old reports that earlier versions of Daddy kept",
    handler: async (_args, ctx) => {
      if (!ordinary() || ctx.mode !== "tui" || !ctx.hasUI) {
        const why =
          "Nothing was deleted. Daddy asks first, and only in a normal window of Pi: open one without --no-session " +
          `and type /${COMMAND} there.`;
        if (ctx.hasUI) ctx.ui.notify(why, "warning");
        else console.error(`pi-daddy: ${why}`);
        return;
      }
      stop();
      noteFirstStart();
      const found = await findOldCopies({ profile: true, project: ctx.cwd, textsBefore: textsBefore() });
      mayAsk();
      if (found.inProject > 0) mayAsk(ctx.cwd);
      if (found.folders.length > 0) await put(ctx, found, remove);
      else ctx.ui.notify("There are no old copies, neither in your Pi profile nor in this project.", "info");
    },
  });

  return (ctx: ExtensionContext): void => {
    stop();
    if (!ordinary()) return;
    noteFirstStart();
    const quietly = () => {
      // Neither may disturb a start. The next one tries again.
    };
    void deleteAged().catch(quietly);
    if (ctx.mode === "tui" && ctx.hasUI) void askOnce(ctx).catch(quietly);
  };
}

async function put(
  ctx: ExtensionContext,
  found: OldCopies,
  remove: (found: OldCopies) => Promise<number>,
): Promise<void> {
  const places = [
    ...(found.texts + found.reports > found.inProject ? ["in your Pi profile"] : []),
    ...(found.inProject > 0 ? ["in this project"] : []),
  ];
  const answer = await ask(
    ctx.ui,
    "Older versions of Daddy kept copies of your conversations and of sub-agents' reports, and never deleted them." +
      `${contentAllowed() ? "" : " This one copies no conversations and keeps reports for 30 days."}\n` +
      `Still there: ${describe(found)}, ${places.join(" and ")}.\n` +
      "Delete them? That cannot be undone. The conversations that Pi itself saved stay.",
    [KEEP, DELETE],
  );
  if (answer !== DELETE) {
    ctx.ui.notify(`The old copies stay. /${COMMAND} deletes them later.`, "info");
    return;
  }
  const left = await remove(found);
  if (left === 0) ctx.ui.notify(`Deleted ${describe(found)}.`, "info");
  else
    ctx.ui.notify(
      `Deleted ${describe(found)}, except for ${some(left, "file", "files")} that another program may have open. ` +
        `/${COMMAND} tries again.`,
      "warning",
    );
}

const some = (count: number, one: string, more: string) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : more}`;

function describe({ texts, reports, bytes }: OldCopies): string {
  const parts = [
    ...(texts > 0 ? [some(texts, "text from your conversations", "texts from your conversations")] : []),
    ...(reports > 0 ? [some(reports, "report of a sub-agent", "reports of sub-agents")] : []),
  ];
  const size = bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
  return `${parts.join(" and ")} (${size})`;
}

/** Terminals also send answers, the mouse, the focus and the moment a key is let go. */
const isKey = (data: string) => !/^\x1b(?:\[[?<>IO]|\[[\d;]+[tR]$|\[[\d:;]*:3[u~A-S]$|[\]P_])/.test(data);

/** What a key types. Many terminals send a capital letter, "?" or a quote as a code, and some do so with every key. */
function plain(key: string): string {
  const xterm = /^\x1b\[27;2;(\d{1,6})~$/.exec(key);
  const kitty = /^\x1b\[(\d{1,6})(?::(\d{0,6}))?(?::\d+)?(?:;([12])(?::[12])?)?u$/.exec(key);
  const code = xterm?.[1] ?? ((kitty?.[3] === "2" && kitty[2]) || kitty?.[1]);
  return code ? String.fromCodePoint(Number(code)) : key;
}

/**
 * Pi's question box, for a moment in which someone may start to type. In that box "j" and "k" move the choice and Enter
 * takes it. Here letters go to the next message, and the Enter after them answers nothing.
 */
async function ask(ui: ExtensionContext["ui"], title: string, options: string[]): Promise<string | undefined> {
  let typed = "";
  let typing = false;
  const show = () => ui.setStatus("daddy-typed", typed ? `Kept for your next message: ${typed}` : undefined);
  const stop = ui.onTerminalInput((data) => {
    if (!isKey(data)) return undefined;
    const key = plain(data);
    const pasted = /^\x1b\[200~([\s\S]*?)(?:\x1b\[201~)?$/.exec(data)?.[1];
    // The codes from e000 to f8ff are keys without a letter.
    const letters = pasted ?? (/^[^\x00-\x1f\x7f-\x9f\ue000-\uf8ff]+$/.test(key) ? key : "");
    if (letters) {
      typed += letters;
      typing = true;
    } else if (/^[\x7f\b]$/.test(key) && typed) typed = [...typed].slice(0, -1).join("");
    else if (/^[\r\n]+$/.test(key) && typing) typing = false;
    else {
      typing = false;
      return undefined;
    }
    show();
    return { consume: true };
  });
  try {
    return await ui.select(title, options);
  } finally {
    stop();
    if (typed) {
      ui.setEditorText(ui.getEditorText() + typed);
      typed = "";
      show();
    }
  }
}
