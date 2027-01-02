/**
 * The cheapest syntax check for a file the model just edited or wrote, appended to the tool result when it fails.
 *
 * A model that breaks a file with one edit often builds on it for several turns before a test run shows the
 * parse error; SWE-agent, Aider and opencode all check at once for that reason. The check here is mechanical: it
 * parses, it does not lint or type-check, and a passing file adds nothing to the result. It must never break or
 * slow the session, so everything that is not a genuine syntax error (no check for the file type, a missing
 * interpreter, a timeout, a Node without `stripTypeScriptTypes`, syntax that strip-only mode refuses but that is
 * valid TypeScript, such as enums) means "no failure" and the function never throws.
 */
import { execFile } from "node:child_process";
import { stat, readFile } from "node:fs/promises";
import { extname, isAbsolute, resolve } from "node:path";

export interface EditCheckFailure {
  /** The check as a person would type it, with the path as the model named it, e.g. "node --check lib/area.cjs". */
  command: string;
  /** What the check printed, trimmed; of more than 4,000 characters the start (where) and the end (why). */
  output: string;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const START_CHARS = 2_500;
const END_CHARS = 1_500;
/** A check prints the broken line, and a mark under it: for a file that is one line, twice the file. */
const MAX_BUFFER = 4 * MAX_FILE_BYTES;
const EDIT_TOOLS = new Set(["edit", "write"]);
/** Files whose own readers accept comments and trailing commas. Every other .json file is read strictly. */
const JSON_WITH_COMMENTS =
  /(?:^|[\\/])(?:[tj]sconfig[^\\/]*|\.vscode[\\/][^\\/]+|\.?devcontainer|\.eslintrc|\.babelrc|appsettings[^\\/]*|deno|turbo|wrangler)\.json$/i;
const withoutComments = (text: string) =>
  text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "$1").replace(/(["\]}\w]\s*),(?=\s*[}\]])/g, "$1");
/** Exit code the TypeScript child uses for a genuine syntax error, so that no other exit can be mistaken for one. */
const TS_SYNTAX_EXIT = 3;
const TS_SCRIPT = `
const { readFileSync } = require("node:fs");
const { stripTypeScriptTypes } = require("node:module");
if (typeof stripTypeScriptTypes !== "function") process.exit(0);
try {
  stripTypeScriptTypes(readFileSync(process.argv[1], "utf8"));
} catch (error) {
  if (error && error.code === "ERR_INVALID_TYPESCRIPT_SYNTAX") {
    process.stderr.write(String(error.message));
    process.exit(${TS_SYNTAX_EXIT});
  }
}
`;
// utf-8-sig: Python itself accepts the byte-order mark that Windows tools write.
const PY_SCRIPT = "import ast,sys; ast.parse(open(sys.argv[1],encoding='utf-8-sig').read(), sys.argv[1])";
const PYTHON = process.platform === "win32" ? "python" : "python3";

function childEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ["PATH", "Path", "SystemRoot"]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function cut(text: string): string {
  const trimmed = text.trim();
  const left = trimmed.length - START_CHARS - END_CHARS;
  if (left <= 0) return trimmed;
  const note = `[… ${left} characters left out; the command above prints all of it …]`;
  return `${trimmed.slice(0, START_CHARS)}\n${note}\n${trimmed.slice(-END_CHARS)}`;
}

/** Runs a child process; resolves its exit code and printed text, or undefined when it could not run or was killed. */
function run(file: string, args: string[], timeoutMs: number): Promise<{ code: number; output: string } | undefined> {
  return new Promise((done) => {
    try {
      execFile(
        file,
        args,
        { timeout: timeoutMs, maxBuffer: MAX_BUFFER, env: childEnv(), windowsHide: true, encoding: "utf8" },
        (error, stdout, stderr) => {
          const printed = String(stderr || "").trim() || String(stdout || "").trim();
          if (!error) return done({ code: 0, output: printed });
          const failure = error as { code?: unknown; killed?: boolean; signal?: unknown };
          if (typeof failure.code !== "number" || failure.killed || failure.signal) return done(undefined);
          done({ code: failure.code, output: printed });
        },
      );
    } catch {
      done(undefined);
    }
  });
}

/** JSX in a .js file is something Node cannot parse, and no mistake: `<Name` or `<>` where a value may start. */
function isJsx(printed: string, text: string): boolean {
  const [where = "", line = "", marks = ""] = printed.split(/\r?\n/);
  const column = marks.indexOf("^");
  const row = Number(/:(\d+)$/.exec(where)?.[1]);
  if (!/Unexpected token '<'/.test(printed) || column < 0 || !row) return false;
  const earlier = text.split("\n", row - 1).join("\n") + "\n" + line.slice(0, column);
  const before = earlier.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").trimEnd();
  return (
    /^<(?:>|(?!script\b)[A-Za-z][\w.:-]*(?:[\s/>]|$))/.test(line.slice(column)) &&
    /(?:[(,=?:&|{[]|=>|\breturn|\bdefault)$/.test(before) &&
    /<\/|\/>/.test(text)
  );
}

/** Runs the syntax check for one file. undefined when there is no check for it, the check passed, or it could not run. */
export async function checkEditedFile(
  file: string,
  options: { timeoutMs?: number; display?: string } = {},
): Promise<EditCheckFailure | undefined> {
  try {
    const display = options.display || file;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const extension = extname(file).toLowerCase();
    if (![".js", ".cjs", ".mjs", ".json", ".ts", ".mts", ".cts", ".py"].includes(extension)) return undefined;
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return undefined;

    if (extension === ".json") {
      const text = (await readFile(file, "utf8")).replace(/^\uFEFF/, "");
      try {
        JSON.parse(JSON_WITH_COMMENTS.test(file) ? withoutComments(text) : text);
        return undefined;
      } catch (error) {
        return {
          command: `JSON.parse ${display}`,
          output: cut(error instanceof Error ? error.message : String(error)),
        };
      }
    }
    if (extension === ".js" || extension === ".cjs" || extension === ".mjs") {
      const result = await run(process.execPath, ["--check", file], timeoutMs);
      if (!result || result.code === 0 || isJsx(result.output, await readFile(file, "utf8"))) return undefined;
      // Outside Windows, Node stops in the middle of a line of more than about 146,000 characters.
      const reason = /Error/.test(result.output.slice(-END_CHARS)) ? "" : "\n[Node stopped here, before the reason.]";
      return { command: `node --check ${display}`, output: cut(result.output) + reason };
    }
    if (extension === ".py") {
      const result = await run(PYTHON, ["-c", PY_SCRIPT, file], timeoutMs);
      // Any other failure is a missing interpreter, such as the Microsoft Store stub, not this file.
      if (!result || result.code === 0 || !/(?:Syntax|Indentation|Tab)Error/.test(result.output)) return undefined;
      return { command: `${PYTHON} -c "${PY_SCRIPT}" ${display}`, output: cut(result.output) };
    }
    const result = await run(process.execPath, ["--no-warnings", "-e", TS_SCRIPT, file], timeoutMs);
    if (!result || result.code !== TS_SYNTAX_EXIT) return undefined;
    return { command: `node:module stripTypeScriptTypes ${display}`, output: cut(result.output) };
  } catch {
    return undefined;
  }
}

/** The text appended to the tool result. */
export function editCheckNote(failure: EditCheckFailure): string {
  return `[pi-daddy edit check] \`${failure.command}\` failed, so this file does not parse:\n${failure.output}\nFix it before you go on.`;
}

/**
 * For Pi's `tool_result` hook. `event` is { toolName, input, content, isError }. Returns { content } with the note
 * appended as one more text part when the edited file fails its check; undefined otherwise (nothing changes).
 */
export async function editCheckResult(
  event: unknown,
  cwd: string | undefined,
): Promise<{ content: unknown[] } | undefined> {
  try {
    const { toolName, input, content, isError } = (event ?? {}) as Record<string, unknown>;
    if (typeof toolName !== "string" || !EDIT_TOOLS.has(toolName) || isError === true) return undefined;
    const path = (input as { path?: unknown } | null | undefined)?.path;
    if (typeof path !== "string" || path === "") return undefined;
    if (!isAbsolute(path) && cwd === undefined) return undefined;
    const file = isAbsolute(path) ? path : resolve(cwd as string, path);
    const failure = await checkEditedFile(file, { display: path });
    if (!failure) return undefined;
    const parts = Array.isArray(content) ? content : [];
    return { content: [...parts, { type: "text", text: "\n" + editCheckNote(failure) }] };
  } catch {
    return undefined;
  }
}
