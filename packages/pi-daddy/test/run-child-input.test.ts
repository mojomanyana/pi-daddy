import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { runChild } from "../src/kernel/run-child.ts";

const child = (script: string) => ({
  command: process.execPath,
  args: ["-e", script],
  cwd: process.cwd(),
  env: {},
  timeoutMs: 10_000,
  killGraceMs: 100,
});

test("an empty or exactly 2 MiB snapshot reaches stdin as UTF-8 and ends without an extra argument", async () => {
  const options = child(
    'const hash = require("node:crypto").createHash("sha256");' +
      'process.stdin.on("data", b => hash.update(b)).on("end", () => ' +
      'process.stdout.write(process.argv.length + ":" + hash.digest("hex")));',
  );
  for (const input of ["", "ž".repeat(1024 * 1024)]) {
    const result = await runChild({ ...options, input });
    assert.equal(result.inputFailed, undefined);
    assert.equal(result.code, 0);
    assert.equal(result.text, "1:" + createHash("sha256").update(input).digest("hex"));
  }
});

test("the input cap counts encoded bytes before launching or attaching a lease", async () => {
  let started = false;
  const result = await runChild({
    ...child("process.exit(0)"),
    input: "ž".repeat(1024 * 1024) + "x",
    onSpawn: () => {
      started = true;
    },
  });
  assert.equal(started, false);
  assert.equal(result.spawnError, "Invalid child input");
  assert.equal(result.code, null);
  assert.equal(result.text, "");
});

test("a failed stdin write withholds early output from the display but preserves raw observations", async () => {
  const displayed: string[] = [];
  const observed: Buffer[] = [];
  const result = await runChild({
    ...child('require("node:fs").writeSync(1, "incomplete"); process.exit(0)'),
    input: "x".repeat(2 * 1024 * 1024),
    onOutput: (chunk) => displayed.push(chunk),
    onObservation: (stream, bytes) => {
      if (stream === "stdout") observed.push(Buffer.from(bytes));
    },
  });
  assert.equal(Buffer.concat(observed).toString(), "incomplete");
  assert.deepEqual(displayed, []);
  assert.equal(result.inputFailed, true);
  assert.equal(result.text, "");
  assert.equal(result.code, null);
  assert.equal(result.timedOut, false);
});

test("early output reaches the display once when a pending write succeeds without further output", async () => {
  const displayed: string[] = [];
  const result = await runChild({
    ...child('require("node:fs").writeSync(1, "ready"); setTimeout(() => process.stdin.resume(), 100)'),
    input: "x".repeat(2 * 1024 * 1024),
    onOutput: (chunk) => displayed.push(chunk),
  });
  assert.equal(result.code, 0);
  assert.equal(result.inputFailed, undefined);
  assert.equal(result.text, "ready");
  assert.equal(displayed.join(""), result.text);
});

test("aborting inside the attachment hook is observed before sending the snapshot", async () => {
  const controller = new AbortController();
  const result = await runChild({
    ...child('process.stdin.resume().on("end", () => process.stdout.write("answer"))'),
    input: "fixture",
    signal: controller.signal,
    onSpawn: () => controller.abort(),
  });
  assert.equal(result.aborted, true);
  assert.equal(result.timedOut, false);
  assert.equal(result.text, "");
});
