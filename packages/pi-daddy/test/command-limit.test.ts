/** The default time limit for shell commands (extensions/command-limit.ts; decision 2026-12-07). */
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  DEFAULT_COMMAND_TIMEOUT_SEC,
  commandLimitNote,
  commandTimeoutSec,
  registerCommandLimit,
} from "../extensions/command-limit.ts";

const saved = process.env.PI_DADDY_COMMAND_TIMEOUT;
afterEach(() => {
  if (saved === undefined) delete process.env.PI_DADDY_COMMAND_TIMEOUT;
  else process.env.PI_DADDY_COMMAND_TIMEOUT = saved;
});

function wired() {
  const hooks = new Map<string, (event: any) => any>();
  registerCommandLimit({ on: (name: string, handler: (event: any) => any) => void hooks.set(name, handler) } as never);
  const call = (toolName: string, input: Record<string, unknown>, toolCallId = "c1") => {
    hooks.get("tool_call")!({ type: "tool_call", toolName, toolCallId, input });
    return input;
  };
  const result = (toolCallId: string, text: string, isError = true) =>
    hooks.get("tool_result")!({ toolCallId, isError, content: [{ type: "text", text }] });
  return { call, result };
}

test("the limit is 300 seconds unless the environment names another, and 0 or off removes it", () => {
  // Breaks if: a mistyped value silently removes the limit, or the documented off switch stops working.
  assert.equal(DEFAULT_COMMAND_TIMEOUT_SEC, 300);
  assert.equal(commandTimeoutSec({}), 300);
  assert.equal(commandTimeoutSec({ PI_DADDY_COMMAND_TIMEOUT: " 120 " }), 120);
  assert.equal(commandTimeoutSec({ PI_DADDY_COMMAND_TIMEOUT: "90.9" }), 90);
  assert.equal(commandTimeoutSec({ PI_DADDY_COMMAND_TIMEOUT: "0" }), undefined);
  assert.equal(commandTimeoutSec({ PI_DADDY_COMMAND_TIMEOUT: "OFF" }), undefined);
  for (const mistake of ["", "five minutes", "-3", "0.2", "NaN"])
    assert.equal(commandTimeoutSec({ PI_DADDY_COMMAND_TIMEOUT: mistake }), 300, mistake);
});

test("a shell command that names no timeout is given the default; one that names its own is left alone", () => {
  // Breaks if: a hung `npm test` can again hold a session for good (four sessions of the holdout run sat for 900
  // seconds), a caller's own longer limit is cut down to the default, or a tool that has no timeout gets one.
  delete process.env.PI_DADDY_COMMAND_TIMEOUT;
  const pi = wired();
  assert.deepEqual(pi.call("bash", { command: "npm test" }), { command: "npm test", timeout: 300 });
  assert.deepEqual(pi.call("powershell", { command: "npm test" }), { command: "npm test", timeout: 300 });
  assert.deepEqual(pi.call("bash", { command: "npm run build", timeout: 1800 }), {
    command: "npm run build",
    timeout: 1800,
  });
  assert.deepEqual(pi.call("bash", { command: "true", timeout: 5 }), { command: "true", timeout: 5 });
  assert.deepEqual(pi.call("read", { path: "a.txt" }), { path: "a.txt" });
  assert.deepEqual(pi.call("delegate", { agent: "review", task: "t" }), { agent: "review", task: "t" });

  process.env.PI_DADDY_COMMAND_TIMEOUT = "45";
  assert.equal(pi.call("bash", { command: "x" }).timeout, 45);
  process.env.PI_DADDY_COMMAND_TIMEOUT = "off";
  assert.deepEqual(pi.call("bash", { command: "x" }), { command: "x" });
});

test("a command stopped at the default limit is told so once; any other result is left as it is", () => {
  // Breaks if: the worker sees only "timed out after 300 seconds" and takes it for its own choice, the note is
  // put on a command that named its own timeout or on one that finished, or it is added twice.
  delete process.env.PI_DADDY_COMMAND_TIMEOUT;
  const pi = wired();
  pi.call("bash", { command: "npm test" }, "hung");
  const noted = pi.result("hung", "TAP version 13\n\nCommand timed out after 300 seconds");
  assert.deepEqual(noted.content[0], { type: "text", text: "TAP version 13\n\nCommand timed out after 300 seconds" });
  assert.equal(noted.content[1].text, "\n" + commandLimitNote(300));
  assert.match(commandLimitNote(300), /default limit of 300 seconds/);
  assert.match(commandLimitNote(300), /fix that and do not simply run it again/);
  assert.match(commandLimitNote(300), /its own `timeout` in seconds/);
  assert.equal(pi.result("hung", "Command timed out after 300 seconds"), undefined, "once per call");

  pi.call("bash", { command: "npm test", timeout: 300 }, "own");
  assert.equal(pi.result("own", "Command timed out after 300 seconds"), undefined);
  pi.call("bash", { command: "ls" }, "fine");
  assert.equal(pi.result("fine", "a.txt", false), undefined);
  pi.call("bash", { command: "false" }, "failed");
  assert.equal(pi.result("failed", "Command exited with code 1"), undefined);
  assert.equal(pi.result("never-seen", "Command timed out after 300 seconds"), undefined);
});
