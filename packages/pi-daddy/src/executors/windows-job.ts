/** The native owner creates and waits for one isolated Windows job. Never release on an exit code alone. */
import { spawn } from "node:child_process";
import type { BigIntStats } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import {
  isCapturedWorkerIdentity,
  readCapturedWorkerReceipt,
  readWorkerRecord,
  sameWorkerIdentity,
  matchesWorkerWorkspace,
} from "../governance/captured-worker-record.ts";
import { inspectWindowsWorkerEntry } from "../governance/operation-artifact-windows.ts";
import { localOperationPath } from "../governance/operation-local-path.ts";
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_ACTIVITY_PROBE_INTERVAL_MS,
  takeBytes,
} from "../kernel/run-child.ts";
import type {
  CapturedWorkerIdentity,
  CapturedWorkerCleanup,
  CapturedWorkerReceipt,
} from "../kernel/captured-worker-contract.ts";
import type { OwnedChildRunRequest, OwnedChildRunResult } from "./owned-worker.ts";

const expected = "4488097dbd0da6ff6239007bf17317c3aaa85694ffc006aba1f0a36f3e8f4c33";
const statusBase = 0x1960000;
const helper = fileURLToPath(new URL("../../native/win32-x64/job-owner.exe", import.meta.url));

async function verifiedHelper() {
  const st = await lstat(helper, { bigint: true });
  if (
    !st.isFile() ||
    st.nlink !== 1n ||
    st.size > 2_000_000n ||
    (await realpath(helper)) !== helper ||
    createHash("sha256")
      .update(await readFile(helper))
      .digest("hex") !== expected
  )
    throw Error("Packaged Windows job owner unavailable");
  return st;
}
async function record(path: string, value: unknown) {
  const fd = await open(path, "wx", 0o600);
  try {
    const info = await fd.stat({ bigint: true });
    const pin = inspectWindowsWorkerEntry(path);
    if (info.ino !== pin.ino || info.dev !== pin.dev) throw Error("Worker file replaced");
    await fd.writeFile(JSON.stringify(value));
    await fd.sync();
  } finally {
    await fd.close();
  }
}
async function validateBinding(identity: CapturedWorkerIdentity) {
  const saved = (await readWorkerRecord(identity.ownershipPath)) as { state?: string; identity?: unknown };
  if (
    saved?.state !== "ready" ||
    !isCapturedWorkerIdentity(saved.identity) ||
    !sameWorkerIdentity(identity, saved.identity) ||
    !(await matchesWorkerWorkspace(identity, identity.root))
  )
    throw Error("Worker binding changed");
}

export async function runWindowsJob(
  request: OwnedChildRunRequest,
  resolved: { cmd: string; argv: string[]; shell?: boolean },
): Promise<OwnedChildRunResult> {
  const notStarted = (reason: string, aborted = false, timedOut = false): OwnedChildRunResult => ({
    code: null,
    aborted,
    timedOut,
    text: "",
    truncated: false,
    ...(!aborted ? { spawnError: reason } : {}),
    cleanup: { state: "not-started", reason },
  });
  const start = Date.now();
  const limit = Math.min(
    request.hardDeadlineAt ?? Infinity,
    request.disableWallTimeout ? Infinity : start + (request.timeoutMs || DEFAULT_TIMEOUT_MS),
  );
  if (request.signal?.aborted) return notStarted("Cancelled before worker admission", true);
  if (limit <= start) return notStarted("Elapsed deadline before admission", false, true);
  if (resolved.shell)
    return notStarted(
      `${resolved.cmd} is not Pi's installed launcher. On Windows a sub-agent can only start Pi through that launcher ` +
        "or pi.exe, so put the folder of the installed Pi first on PATH and restart Pi.",
    );
  if (
    process.platform !== "win32" ||
    process.arch !== "x64" ||
    request.terminalUi ||
    !isAbsolute(resolved.cmd) ||
    !localOperationPath(resolved.cmd) ||
    !/[.]exe$/i.test(resolved.cmd) ||
    !request.executionId ||
    request.executionId.length > 512 ||
    !localOperationPath(request.ownershipDir)
  )
    return notStarted("A Windows x64 job needs a local executable, a unique identity and captured output");
  let root: string, rootInfo: BigIntStats, ownerInfo: Awaited<ReturnType<typeof verifiedHelper>>;
  try {
    ownerInfo = await verifiedHelper();
    root = await realpath(request.cwd);
    if (!localOperationPath(root) || (await realpath(dirname(request.ownershipDir))) !== dirname(request.ownershipDir))
      throw Error("A canonical local workspace and receipt folder are required");
    rootInfo = await stat(root, { bigint: true });
    if (!rootInfo.isDirectory()) throw Error("Workspace unavailable");
    await mkdir(request.ownershipDir, { mode: 0o700 });
    inspectWindowsWorkerEntry(request.ownershipDir, true);
  } catch (err) {
    return notStarted(String(err));
  }
  if (request.signal?.aborted || Date.now() >= limit)
    return notStarted("Authorization window ended before launch", !!request.signal?.aborted, Date.now() >= limit);
  let proc;
  try {
    proc = spawn(helper, [resolved.cmd, ...resolved.argv], {
      cwd: root,
      env: request.env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
    });
  } catch (err) {
    return notStarted(String(err));
  }
  const child = proc;
  return new Promise((resolve) => {
    // The initial line is consumed before a worker can write output. From that
    // point, only the job owner's reserved completion codes carry control data.
    let identity: CapturedWorkerIdentity | undefined;
    let failure: string | undefined;
    let closed = false,
      stopping = false,
      aborted = false,
      timedOut = false,
      idle = false,
      started = false,
      ready = false,
      bound = false;
    let text = "",
      kept = 0,
      truncated = false,
      header = Buffer.alloc(0);
    const max = request.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
    const decoder = { stdout: new StringDecoder("utf8"), stderr: new StringDecoder("utf8") };
    let wall: NodeJS.Timeout | undefined,
      silence: NodeJS.Timeout | undefined,
      watch: NodeJS.Timeout | undefined,
      probe: NodeJS.Timeout | undefined;
    function stop(reason?: string) {
      if (closed || stopping) return;
      if (reason) failure ??= reason;
      stopping = true;
      // EOF also cancels. This channel is never inherited by the target.
      if (child.stdin.writable) child.stdin.end("C");
      watch = setTimeout(() => {
        if (closed) return;
        failure ??= "Job owner did not settle before its deadline";
        child.kill();
        child.stdout.destroy();
        child.stderr.destroy();
      }, 5700);
    }
    function deadline() {
      if (!Number.isFinite(limit) || closed || stopping) return;
      const left = limit - Date.now();
      if (left <= 0) {
        timedOut = true;
        stop();
        return;
      }
      wall = setTimeout(deadline, Math.min(left, 0x7fffffff));
    }
    function armIdle() {
      if (!request.idleTimeoutMs || closed || stopping) return;
      clearTimeout(silence);
      silence = setTimeout(
        () => {
          idle = true;
          timedOut = true;
          stop();
        },
        Math.min(request.idleTimeoutMs, 0x7fffffff),
      );
    }
    const cancel = () => {
      aborted = true;
      stop();
    };
    request.signal?.addEventListener("abort", cancel, { once: true });
    child.stdin.on("error", () => {
      /* The independent job result determines cleanup. */
    });
    child.once("error", () => {
      failure ??= "Windows job owner could not start";
      stop();
    });
    if (request.signal?.aborted) cancel();
    deadline();
    armIdle();
    if (request.activityProbe && request.idleTimeoutMs) {
      let busy = false,
        last: string | number | undefined;
      probe = setInterval(
        () => {
          if (busy || !started || closed || stopping) return;
          busy = true;
          void Promise.resolve()
            .then(request.activityProbe)
            .then((value) => {
              if (value !== undefined && value !== last) {
                last = value;
                armIdle();
              }
            })
            .catch(() => {})
            .finally(() => {
              busy = false;
            });
        },
        Math.max(25, request.activityProbeIntervalMs ?? DEFAULT_ACTIVITY_PROBE_INTERVAL_MS),
      );
    }
    const retain = (s: string) => {
      const part = takeBytes(s, Math.max(0, max - kept));
      text += part;
      kept += Buffer.byteLength(part);
      if (part)
        try {
          request.onOutput?.(part);
        } catch {
          /* display only */
        }
      if (s.length !== part.length) {
        truncated = true;
        if (request.stopOnOutputLimit !== false) stop("Worker output limit reached");
      }
    };
    async function admit(line: string) {
      const match = /^READY ([1-9]\d{0,9}) ([1-9]\d{0,9}) ([1-9]\d{0,19})$/.exec(line);
      if (!match || Number(match[1]) !== child.pid || !child.pid) throw Error("Invalid worker admission");
      const current = await verifiedHelper();
      if (current.dev !== ownerInfo.dev || current.ino !== ownerInfo.ino || current.ctimeNs !== ownerInfo.ctimeNs)
        throw Error("Windows helper changed");
      identity = Object.freeze({
        revision: 1 as const,
        executionId: request.executionId,
        nonce: randomUUID(),
        root,
        rootDevice: String(rootInfo.dev),
        rootInode: String(rootInfo.ino),
        bootId: "windows-job",
        pidNamespace: "windows-job",
        helperPid: child.pid,
        workerPid: Number(match[2]),
        helperStartTicks: match[3],
        helperSha256: expected,
        ownershipPath: join(request.ownershipDir, "ownership.json"),
        receiptPath: join(request.ownershipDir, "receipt.json"),
      });
      await record(identity.ownershipPath, { state: "ready", identity });
      await validateBinding(identity);
      if (closed || stopping) return;
      await request.onOwnership?.(identity);
      bound = true;
      await validateBinding(identity);
      if (closed || stopping) return;
      if (Date.now() >= limit) {
        timedOut = true;
        stop();
        return;
      }
      if (request.signal?.aborted) {
        cancel();
        return;
      }
      if (!child.stdin.writable) throw Error("Admission pipe unavailable");
      started = true;
      child.stdin.write("G");
      try {
        request.onSpawn?.(identity.workerPid);
      } catch {
        /* report only */
      }
      armIdle();
    }
    for (const stream of ["stdout", "stderr"] as const) {
      child[stream].on("error", () => stop("Windows output stream failed"));
      child[stream].on("data", (bytes: Buffer) => {
        if (stream === "stdout" && !ready) {
          if (header.length + bytes.length > 112) {
            stop("Malformed ownership header");
            return;
          }
          header = Buffer.concat([header, bytes]);
          if (!header.includes(10)) return;
          if (header.indexOf(10) !== header.length - 1) {
            stop("Unexpected data before gate");
            return;
          }
          ready = true;
          void admit(header.subarray(0, -1).toString("utf8")).catch(() =>
            stop("Could not bind the job to this execution"),
          );
          return;
        }
        if (!started) {
          stop("Unexpected output before gate");
          return;
        }
        armIdle();
        try {
          request.onObservation?.(stream, bytes);
        } catch {
          /* observer only */
        }
        if (stream === "stderr" || request.captureStdout !== false) retain(decoder[stream].write(bytes));
      });
      child[stream].on("end", () => {
        if (started) retain(decoder[stream].end());
        try {
          request.onStreamEnd?.(stream);
        } catch {
          /* observer only */
        }
      });
    }
    child.once("close", async (raw) => {
      closed = true;
      clearTimeout(wall);
      clearTimeout(silence);
      clearTimeout(watch);
      clearInterval(probe);
      request.signal?.removeEventListener("abort", cancel);
      // The helper returns a normal exit byte only for a verified empty job.
      // Cancellation, an abnormal exit or a residual child can free verified
      // capacity but must never supply a successful work result.
      const status = raw === null ? -1 : raw - statusBase;
      const normal = status >= 0 && status <= 255;
      const code = normal ? status : null;
      if (!ready && !started && !identity && (status === 0x200 || !child.pid)) {
        resolve(notStarted(failure ?? "No Windows worker was admitted", aborted, timedOut));
        return;
      }
      if (status === 0x103) failure ??= "Worker left an active descendant, which was stopped";
      if (status === 0x102) failure ??= "Abnormal Windows worker exit";
      if (status === 0x101 && !timedOut && !aborted) failure ??= "Windows task cancelled before completion";
      let cleanup: CapturedWorkerCleanup = {
        state: "unknown",
        ...(identity ? { identity } : {}),
        reason: "Missing verified job settlement",
      };
      if (identity && bound && ((normal && started) || status === 0x101 || status === 0x102 || status === 0x103)) {
        try {
          await validateBinding(identity);
          const receipt: CapturedWorkerReceipt = {
            state: "settled",
            identity,
            workerCode: code,
            workerSignal: 0,
            reason: normal ? "worker-exit" : status === 0x101 ? "cancelled" : "helper-signal",
            reapedAll: true,
          };
          await record(identity.receiptPath, receipt);
          const proof = await readCapturedWorkerReceipt(identity);
          if (!proof || proof.workerCode !== code || proof.reason !== receipt.reason) throw Error("Receipt changed");
          cleanup = { state: "settled", identity, receipt: proof };
        } catch {
          failure ??= "Could not verify fresh Windows job receipt";
        }
      } else failure ??= "Windows owner did not verify an empty job";
      resolve({
        code,
        text,
        truncated,
        aborted,
        timedOut,
        ...(idle ? { idle: true } : {}),
        ...(failure ? { spawnError: failure } : {}),
        cleanup,
      });
    });
  });
}
