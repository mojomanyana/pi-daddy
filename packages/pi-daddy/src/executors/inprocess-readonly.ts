/**
 * Tier-1 Fast In-Process Read-Only Subagent Runner (Layer 2: executors).
 *
 * Executes read-only `review`, `architect`, or `investigate` passes directly in-process
 * via Pi's modelRegistry.streamSimple (<150ms overhead, cross-platform Linux/macOS/Windows,
 * zero OS subprocess spinup, zero write/bash capability by construction).
 */
import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { open, realpath, lstat } from "node:fs/promises";
import { resolve, relative, sep, isAbsolute } from "node:path";
import { resolveEcosystemModelCandidates, selectRegistryModel } from "../kernel/ecosystem-config.ts";

export type ReadOnlyRole = "review" | "architect" | "investigate";

export interface StreamRegistry {
  find?(provider: string, modelId: string): unknown;
  streamSimple?(
    model: unknown,
    context: { messages: Array<{ role: string; content: Array<{ type: string; text: string }>; timestamp: number }> },
    options?: { signal?: AbortSignal; reasoning?: string },
  ): {
    result(): Promise<{
      content?: Array<{ type?: string; text?: string }>;
      stopReason?: string;
      errorMessage?: string;
    }>;
  };
}

export interface InProcessReadOnlyInput {
  readonly role: ReadOnlyRole;
  readonly question: string;
  readonly cwd: string;
  readonly files?: readonly string[];
  readonly extraContext?: string;
  readonly defaultModel: unknown;
  readonly registry: StreamRegistry;
  readonly modelOverride?: string;
  readonly reasoning?: string;
  readonly signal?: AbortSignal;
}

export interface InProcessReadOnlyResult {
  readonly role: ReadOnlyRole;
  readonly text: string;
  readonly filesRead: string[];
  readonly reviewedDigests: string[];
  readonly skippedFiles: string[];
  readonly modelUsed: string;
}

/** The files of one request, together. About 100,000 tokens: more does not fit beside an answer in most models. */
const MAX_TOTAL_BYTES = 400 * 1024;

/** `most` characters, or as many as a small model holds beside the question and its answer: two for each token. */
export function roomIn(model: unknown, most: number): number {
  const tokens = (model as { contextWindow?: unknown } | undefined)?.contextWindow;
  return typeof tokens === "number" && tokens > 0 ? Math.min(most, 2 * tokens) : most;
}

const ROLE_INSTRUCTIONS: Record<ReadOnlyRole, string> = {
  review:
    "You are an independent cold senior reviewer. Inspect ONLY the supplied code/diff against the requirements. " +
    "List concrete [BLOCKER] defects (correctness, concurrency, edge cases, resource leaks, API breaks) with file/line " +
    "and minimal fix, or state VERDICT: PASS if solid. Zero style nitpicks.",
  architect:
    "You are a principal software architect. Identify the deciding constraint, key boundary/concurrency/lifecycle risks, " +
    "and recommend the simplest robust design in concise bullets. Name tradeoffs explicitly.",
  investigate:
    "You are a factual codebase investigator. Report only what the supplied files actually do, with exact file/symbol " +
    "citations and explicit gaps for anything not shown.",
};

export function resolveTierModel(
  registry: StreamRegistry,
  role: ReadOnlyRole,
  fallback: unknown,
  explicitOverride?: string,
  env: NodeJS.ProcessEnv = process.env,
): { model: unknown; label: string } {
  const candidates = explicitOverride?.trim()
    ? [explicitOverride.trim()]
    : resolveEcosystemModelCandidates(role === "investigate" ? "fast" : "strong", env);
  return selectRegistryModel(registry, candidates, fallback);
}

export async function loadBoundedWorkspaceFiles(
  cwd: string,
  files: readonly string[],
  room = MAX_TOTAL_BYTES,
): Promise<{ blocks: string[]; filesRead: string[]; skippedFiles: string[]; reviewedDigests: string[] }> {
  const root = resolve(cwd);
  const blocks: string[] = [];
  const filesRead: string[] = [];
  const reviewedDigests: string[] = [];
  const skippedFiles: string[] = [];
  let totalBytes = 0;

  for (const rel of files) {
    const abs = resolve(root, rel);
    const name = relative(root, abs);
    if (
      !name ||
      (process.platform === "win32" &&
        name
          .split(sep)
          .some(
            (part) =>
              /[. ]$/.test(part) || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part),
          )) ||
      name === ".." ||
      isAbsolute(name) ||
      name.startsWith(".." + sep) ||
      rel.split(/[\\/]/u).includes("..") ||
      /[\p{Cc}\p{Cf}]/u.test(rel) ||
      (process.platform === "win32" && (/^[/\\]{2}/.test(rel) || /:/.test(rel.replace(/^[a-z]:[\\/]/i, ""))))
    ) {
      skippedFiles.push(`${rel} (outside the workspace)`);
      continue;
    }
    try {
      let check = root;
      for (const part of name.split(sep)) {
        check = resolve(check, part);
        if ((await lstat(check)).isSymbolicLink()) throw Error("Review link withheld");
      }
      if ((await realpath(abs)) !== resolve(await realpath(root), name)) throw Error("Review path changed");
      const info = await lstat(abs, { bigint: true });
      if (!info.isFile() || info.nlink !== 1n) {
        skippedFiles.push(`${rel} (not a file of its own)`);
        continue;
      }
      const left = room - totalBytes;
      if (info.size > BigInt(left)) {
        skippedFiles.push(`${rel} (${info.size} bytes; one request holds ${room} bytes, and ${left} were left)`);
        continue;
      }
      // Follow the same size and identity rules as the review receipt.
      // A growing file or a replaced path must not block the interactive runner.
      const matches = (s: BigIntStats) =>
        s.isFile() &&
        s.dev === info.dev &&
        s.ino === info.ino &&
        s.nlink === info.nlink &&
        s.size === info.size &&
        s.ctimeNs === info.ctimeNs &&
        s.mtimeNs === info.mtimeNs;
      const handle = await open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      let data: Buffer;
      try {
        if (!matches(await handle.stat({ bigint: true }))) throw Error("Review file changed");
        const buffer = Buffer.alloc(Number(info.size) + 1);
        let n = 0;
        while (n < buffer.length) {
          const { bytesRead } = await handle.read(buffer, n, buffer.length - n, n);
          if (!bytesRead) break;
          n += bytesRead;
        }
        if (
          BigInt(n) !== info.size ||
          !matches(await lstat(abs, { bigint: true })) ||
          (await realpath(abs)) !== resolve(await realpath(root), name)
        )
          throw Error("Review file changed");
        data = buffer.subarray(0, n);
      } finally {
        await handle.close();
      }
      const raw = data.toString("utf8");
      if (raw.includes("\0") || !Buffer.from(raw).equals(data)) {
        skippedFiles.push(`${rel} (not text)`);
        continue;
      }
      totalBytes += data.length;
      filesRead.push(rel);
      reviewedDigests.push(createHash("sha256").update(data).digest("hex"));
      blocks.push(`=== FILE: ${rel} ===\n${raw}`);
    } catch {
      skippedFiles.push(`${rel} (unreadable)`);
    }
  }
  return { blocks, filesRead, skippedFiles, reviewedDigests };
}

export async function runInProcessReadOnly(input: InProcessReadOnlyInput): Promise<InProcessReadOnlyResult> {
  if (typeof input.registry.streamSimple !== "function") {
    throw new Error("In-process read-only runner requires Pi modelRegistry.streamSimple");
  }
  const { model, label } = resolveTierModel(input.registry, input.role, input.defaultModel, input.modelOverride);
  if (!model) {
    throw new Error("Select a Pi model before invoking quick_review");
  }
  const { blocks, filesRead, skippedFiles, reviewedDigests } = await loadBoundedWorkspaceFiles(
    input.cwd,
    input.files ?? [],
    roomIn(model, MAX_TOTAL_BYTES),
  );
  const promptParts = [ROLE_INSTRUCTIONS[input.role], "", "=== QUESTION / REQUIREMENTS ===", input.question];
  if (input.extraContext?.trim()) {
    promptParts.push("", "=== EXTRA CONTEXT ===", input.extraContext.trim());
  }
  if (blocks.length > 0) {
    promptParts.push("", ...blocks);
  }
  if (skippedFiles.length > 0) {
    promptParts.push("", "=== FILES YOU DO NOT SEE (say so in your answer) ===", ...skippedFiles);
  }
  const reasoning = input.reasoning ?? (input.role === "investigate" ? "low" : "medium");
  const stream = input.registry.streamSimple(
    model,
    {
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: promptParts.join("\n") }],
          timestamp: Date.now(),
        },
      ],
    },
    { signal: input.signal, reasoning },
  );
  const message = await stream.result();
  const text = (message?.content ?? [])
    .filter((c) => c?.type === "text" && typeof c.text === "string")
    .map((c) => c.text!)
    .join("\n")
    .trim();
  const early =
    message?.stopReason === "length"
      ? "it reached the greatest length of this model."
      : message?.stopReason === "error" && (message.errorMessage || "the request failed");
  if (early && !text)
    throw new Error(
      `${label} gave no answer: ${early.replace(/\.$/, "")}. ` +
        "If the request was too long for this model, name fewer files.",
    );
  return {
    role: input.role,
    text: early ? `${text}\n[The answer stops here: ${early}]` : text || "(no output returned)",
    filesRead,
    reviewedDigests,
    skippedFiles,
    modelUsed: label,
  };
}
