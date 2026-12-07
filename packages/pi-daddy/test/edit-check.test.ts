/** The syntax check run after the model's edit or write (extensions/edit-check.ts). */
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { checkEditedFile, editCheckNote, editCheckResult } from "../extensions/edit-check.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

let dir = "";
before(async () => {
  dir = await tempDir("edit-check-");
});
after(cleanupTempDirs);

async function make(name: string, text: string): Promise<string> {
  const file = join(dir, name);
  await writeFile(file, text);
  return file;
}
const hasStrip = typeof (nodeModule as { stripTypeScriptTypes?: unknown }).stripTypeScriptTypes === "function";

test("a valid .cjs and .mjs file pass", async () => {
  // Breaks if: a file that parses is reported, so every good edit gets a false alarm appended.
  assert.equal(await checkEditedFile(await make("ok.cjs", "module.exports = 1;\n")), undefined);
  assert.equal(await checkEditedFile(await make("ok.mjs", "export const a = 1;\n")), undefined);
});

test("an invalid .cjs and .mjs file fail, naming the path as the model wrote it", async () => {
  // Breaks if: node --check is not run, the display path is dropped, or the SyntaxError text is lost.
  for (const name of ["bad.cjs", "bad.mjs"]) {
    const failure = await checkEditedFile(await make(name, "const = ;\n"), { display: `lib/${name}` });
    assert.equal(failure?.command, `node --check lib/${name}`);
    assert.match(failure?.output ?? "", /SyntaxError/);
  }
});

test("valid and invalid .json", async () => {
  // Breaks if: JSON is not parsed in process, or the failure command stops naming JSON.parse and the display path.
  assert.equal(await checkEditedFile(await make("ok.json", '{"a": 1}')), undefined);
  const failure = await checkEditedFile(await make("bad.json", '{"a": }'), { display: "cfg/bad.json" });
  assert.equal(failure?.command, "JSON.parse cfg/bad.json");
  assert.ok(failure?.output);
});

test("a valid .ts file passes", async () => {
  // Breaks if: type annotations are treated as syntax errors.
  assert.equal(
    await checkEditedFile(await make("ok.ts", "const a: number = 1;\nexport type T = { a: string };\n")),
    undefined,
  );
});

test("a .ts syntax error fails where this Node can strip types", async (t) => {
  // Breaks if: a genuine syntax error in a TypeScript file goes unreported.
  if (!hasStrip) return t.skip("this Node has no stripTypeScriptTypes");
  const failure = await checkEditedFile(await make("bad.ts", "const a: number = ;\n"), { display: "src/bad.ts" });
  assert.ok(failure);
  assert.match(failure.command, /src\/bad\.ts$/);
  assert.match(failure.output, /\S/);
});

test("a .ts file with an enum is never a failure", async () => {
  // Breaks if: valid but non-erasable syntax (enum, namespace) is reported as broken, or an old Node fails the file.
  assert.equal(
    await checkEditedFile(await make("enum.ts", "enum Color { Red, Green }\nexport { Color };\n")),
    undefined,
  );
  assert.equal(await checkEditedFile(await make("ns.ts", "namespace N { export const a = 1; }\n")), undefined);
});

test("an unknown extension, a missing file, a directory and an oversized file give undefined", async () => {
  // Breaks if: the module throws or reports on files it should skip.
  assert.equal(await checkEditedFile(await make("notes.txt", "const = ;")), undefined);
  assert.equal(await checkEditedFile(await make("broken.tsx", "const = ;")), undefined);
  assert.equal(await checkEditedFile(join(dir, "missing.cjs")), undefined);
  await mkdir(join(dir, "folder.cjs"), { recursive: true });
  assert.equal(await checkEditedFile(join(dir, "folder.cjs")), undefined);
  assert.equal(await checkEditedFile(await make("big.json", "{" + " ".repeat(1_100_000))), undefined);
});

test("a timeout is not a failure", async () => {
  // Breaks if: a check that could not finish is reported as a broken file.
  assert.equal(await checkEditedFile(await make("slow.cjs", "const = ;\n"), { timeoutMs: 1 }), undefined);
});

test("output is cut to 1,200 characters, keeping the start", async () => {
  // Breaks if: a long error floods the tool result, or the cut keeps the end instead of the first error.
  const failure = await checkEditedFile(await make("long.json", '{"a": "' + "x".repeat(5_000) + "\n"));
  assert.ok(failure);
  assert.ok(failure.output.length <= 1_200);
  const short = await checkEditedFile(await make("long2.cjs", "const = ;\n" + "x".repeat(5_000)));
  assert.ok((short?.output.length ?? 0) <= 1_200);
});

test("a relative path resolves against cwd and an absolute one needs no cwd", async () => {
  // Breaks if: relative paths are resolved against the process directory, or absolute paths need a cwd.
  await make("rel.cjs", "const = ;\n");
  const relative = await editCheckResult({ toolName: "edit", input: { path: "rel.cjs" }, content: [] }, dir);
  assert.ok(relative);
  assert.equal(
    await editCheckResult({ toolName: "edit", input: { path: "rel.cjs" }, content: [] }, undefined),
    undefined,
  );
  const absolute = await editCheckResult(
    { toolName: "write", input: { path: join(dir, "rel.cjs") }, content: [] },
    undefined,
  );
  assert.ok(absolute);
});

test("editCheckResult ignores other tools, errors and missing paths", async () => {
  // Breaks if: a read or bash result is checked, a failed edit is checked, or an empty path is resolved to cwd.
  const path = await make("ignored.cjs", "const = ;\n");
  assert.equal(await editCheckResult({ toolName: "read", input: { path }, content: [] }, dir), undefined);
  assert.equal(
    await editCheckResult({ toolName: "edit", input: { path }, content: [], isError: true }, dir),
    undefined,
  );
  assert.equal(await editCheckResult({ toolName: "edit", input: {}, content: [] }, dir), undefined);
  assert.equal(await editCheckResult({ toolName: "edit", input: { path: "" }, content: [] }, dir), undefined);
  assert.equal(
    await editCheckResult({ toolName: "edit", input: { path: await make("fine.cjs", "1;") }, content: [] }, dir),
    undefined,
  );
});

test("a broken file gets the original parts and one note part", async () => {
  // Breaks if: existing content parts are changed or dropped, the note is not one separate text part, or its format drifts.
  const file = await make("note.cjs", "const = ;\n");
  const original = [{ type: "text", text: "Edited." }];
  const result = await editCheckResult({ toolName: "edit", input: { path: "note.cjs" }, content: original }, dir);
  const failure = await checkEditedFile(file, { display: "note.cjs" });
  assert.ok(result && failure);
  assert.equal(result.content.length, 2);
  assert.deepEqual(result.content[0], original[0]);
  assert.deepEqual(result.content[1], { type: "text", text: "\n" + editCheckNote(failure) });
  assert.equal(
    editCheckNote({ command: "node --check a.cjs", output: "boom" }),
    "[pi-daddy edit check] `node --check a.cjs` failed, so this file does not parse:\nboom\nFix it before you go on.",
  );
  const noContent = await editCheckResult({ toolName: "write", input: { path: "note.cjs" } }, dir);
  assert.equal(noContent?.content.length, 1);
});

test("nothing throws on garbage events", async () => {
  // Breaks if: a malformed tool event crashes the hook and with it the session.
  for (const event of [
    undefined,
    null,
    {},
    5,
    "x",
    { toolName: "edit", input: 5 },
    { toolName: "edit", input: null },
  ]) {
    assert.equal(await editCheckResult(event, dir), undefined);
  }
  assert.equal(await checkEditedFile(undefined as unknown as string), undefined);
});
