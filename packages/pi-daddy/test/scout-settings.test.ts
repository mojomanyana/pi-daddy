import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { connectedEcosystemPreferences } from "../extensions/ecosystem-preferences.ts";
import { loadEcosystemConfig, readEcosystemConfig } from "../src/kernel/ecosystem-config.ts";
import { preferenceFields, preferenceScript } from "../src/products/ecosystem-settings-panel.ts";
import { editTerminalPreferences } from "../src/products/terminal-panel.ts";

const tokenKey = "scoutMaxTokens";
const index = (key: string) => String(1 + preferenceFields.findIndex((field) => field[0] === key));

function setup(t: TestContext, ready = true) {
  const old = process.env.PI_CODING_AGENT_DIR;
  const dir = mkdtempSync(join(tmpdir(), "scout-limit-prefs-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, "ecosystem.json");
  writeFileSync(
    file,
    JSON.stringify({ scout: { model: "session", directUrls: false }, bookie: { autoRecall: false } }),
  );
  const ctx = { modelRegistry: { getAvailable: () => [] } } as unknown as ExtensionContext;
  const events = {
    emit(name: string, message: { report(value?: unknown): void }) {
      if (name === "scout:model-settings:v1") message.report();
      if (name === "scout:research-limits:v1" && ready) {
        const s = readEcosystemConfig()?.scout;
        // Synthetic non-defaults catch a dashboard hard-coding defaults instead of querying the worker.
        message.report({ searches: s?.maxSearches ?? 5, calls: s?.maxCalls ?? 17, tokens: s?.maxTokens ?? 45000 });
      }
    },
  } as unknown as ExtensionAPI["events"];
  const request = (input: Record<string, unknown>) => connectedEcosystemPreferences(events, ctx, input);
  const edit = (key: string, value: string) => {
    const answers = [index(key), value];
    return editTerminalPreferences(
      async (input) => request(input),
      async () => answers.shift()!,
    );
  };
  return { file, request, edit };
}

test("Scout reports effective limits. Terminal edits preserve model, URL, memory and independent limits", async (t) => {
  const { request, edit } = setup(t);
  const list = () => request({ action: "list" });
  assert.equal(list().scoutLimitsReady, true);
  assert.deepEqual(
    [list().values?.scoutMaxSearches, list().values?.scoutMaxCalls, list().values?.scoutMaxTokens],
    [5, 17, 45000],
  );
  await edit("scoutMaxSearches", "0");
  await edit("scoutMaxCalls", "13");
  await edit(tokenKey, "251001");
  assert.equal(list().values?.scoutMaxSearches, 0);
  assert.equal(list().values?.scoutMaxTokens, 251001);
  await edit(tokenKey, "reset");
  assert.equal(list().values?.scoutMaxTokens, 45000);
  assert.deepEqual(readEcosystemConfig(), {
    scout: { model: "session", directUrls: false, maxSearches: 0, maxCalls: 13 },
    bookie: { autoRecall: false },
  });
});

test("Old Scout cannot accept unsupported edits even when its model picker is available", async (t) => {
  const { file, request, edit } = setup(t, false);
  const prior = readFileSync(file);
  assert.equal(request({ action: "list" }).scoutLimitsReady, false);
  assert.throws(() => request({ action: "save", key: tokenKey, value: 5 }), /Load Scout/);
  await assert.rejects(edit(tokenKey, "0"), /Load Scout/);
  assert.deepEqual(readFileSync(file), prior);
});

test("Invalid API values, terminal input and damaged config fail without changes", async (t) => {
  const { file, request, edit } = setup(t);
  const before = readFileSync(file);
  for (const value of [-1, 1.5, "5", null, true, 2 ** 53, {}, NaN]) {
    assert.throws(() => request({ action: "save", key: tokenKey, value }), /whole number/);
  }
  for (const raw of ["-1", "8.2", "1e4", "x", "9007199254740992"])
    await assert.rejects(edit(tokenKey, raw), /whole number/);
  assert.equal(await edit(tokenKey, ""), "Cancelled.");
  assert.deepEqual(readFileSync(file), before);
  for (const field of ["maxSearches", "maxCalls", "maxTokens"]) {
    const invalid = JSON.stringify({ scout: { [field]: -1 } });
    writeFileSync(file, invalid);
    assert.throws(() => request({ action: "save", key: tokenKey, value: 4 }), new RegExp(field));
    assert.equal(readFileSync(file, "utf8"), invalid);
  }
});

test("Web control saves a number, protects blanks from becoming zero and supports reset", async (t) => {
  const { request } = setup(t);
  const controls = new Map<string, Element>();
  class Element {
    value = "";
    disabled = false;
    textContent = "";
    onclick?: () => Promise<void>;
    setAttribute(name: string, value: string) {
      if (name === "aria-label") controls.set(value, this);
    }
    append() {}
    add() {}
    replaceChildren() {}
    focus() {}
  }
  const document = { getElementById: () => new Element(), createElement: () => new Element() };
  const post = async (path: string, body: Record<string, unknown>) => {
    assert.equal(path, "/api/preferences");
    return { ok: true, data: request(body) };
  };
  runInNewContext(preferenceScript, { document, Option: Element, post });
  await new Promise<void>((r) => setImmediate(r));
  const input = controls.get("Scout tokens")!;
  const save = controls.get("Save Scout tokens")!;
  assert.equal(input.value, "45000");
  input.value = "";
  await save.onclick!();
  assert.equal(readEcosystemConfig()?.scout?.maxTokens, undefined);
  input.value = "0";
  await save.onclick!();
  assert.equal(readEcosystemConfig()?.scout?.maxTokens, 0);
  await controls.get("Reset Scout tokens")!.onclick!();
  assert.equal(readEcosystemConfig()?.scout?.maxTokens, undefined);
  assert.equal(controls.get("Scout tokens")!.value, "45000");
});

test("invalid Scout limits never discard unrelated delegation safeguards", (t) => {
  const { file, request } = setup(t);
  const delegation = { maxDepth: 1, inheritContextFiles: false };
  const broken = { delegation, scout: { maxTokens: -1 } };
  writeFileSync(file, JSON.stringify(broken));
  assert.deepEqual(loadEcosystemConfig().delegation, delegation);
  assert.throws(() => request({ action: "save", key: tokenKey, value: 1 }), /scout.maxTokens/);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), broken);
});
