/** The syntax check run after the model's edit or write (extensions/edit-check.ts). */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test, { after, before } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import * as nodeModule from "node:module";
import { dirname, join } from "node:path";
import { checkEditedFile, editCheckNote, editCheckResult } from "../extensions/edit-check.ts";
import { cleanupTempDirs, tempDir } from "./tmp.ts";

let dir = "";
before(async () => {
  dir = await tempDir("edit-check-");
});
after(cleanupTempDirs);

async function make(name: string, text: string): Promise<string> {
  const file = join(dir, name);
  await mkdir(dirname(file), { recursive: true });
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

test("comments and trailing commas pass only in files whose readers accept them", async () => {
  // Breaks if: a commented tsconfig.json is called broken again, or a comment or a comma left in a file that npm, an
  // app or an MCP client reads with JSON.parse goes unreported.
  const relaxed = '{\n  // why\n  "url": "https://a.test/*b*/", /* kept */\n  "list": [1, 2,],\n}\n';
  for (const name of [
    "tsconfig.json",
    "app/tsconfig.build.json",
    "jsconfig.json",
    ".vscode/settings.json",
    ".devcontainer/devcontainer.json",
    ".eslintrc.json",
    ".babelrc.json",
    "appsettings.Development.json",
    "deno.json",
    "turbo.json",
    "wrangler.json",
  ]) {
    assert.equal(await checkEditedFile(await make(name, relaxed)), undefined, name);
    for (const text of ['{ "a": }', "[,]", '{ "a": 1 "b": 2 }', '{ "a": "// }'])
      assert.ok(await checkEditedFile(await make(name, text)), `${name}: ${text}`);
  }
  for (const name of ["package.json", "src/locales/en.json", "vercel.json", ".mcp.json", "my.vscode/a.json"])
    for (const text of [relaxed, '{\n  "a": 1,\n}\n', '{\n  // a\n  "a": 1\n}\n', "[,]\n"])
      assert.ok(await checkEditedFile(await make(name, text)), `${name}: ${text}`);
  assert.equal(await checkEditedFile(await make("package.json", '\uFEFF{ "a": 1 }')), undefined, "a byte-order mark");
});

test("JSX in a .js file is not a mistake; a lost word, HTML and TypeScript in one are", async () => {
  // Breaks if: Node's "Unexpected token '<'" is reported for JSX, or swallowed for anything else.
  for (const [name, text] of Object.entries({
    arrow: "export const A = () => <div>hi</div>;\n",
    returned:
      "function A() {\n  return (\n    // the page\n    <Page.Body title={1}>\n      hi\n    </Page.Body>\n  );\n}\n",
    closed: "const a = ok && <App/>;\n",
    fragment: "export default <>hi</>;\n",
    split: "const a = <Card\n  wide\n/>;\n",
  }))
    assert.equal(await checkEditedFile(await make(`jsx-${name}.js`, text)), undefined, name);
  for (const [name, text] of Object.entries({
    lost: "for (let i = 0; < 10; i++) {}\nconst tag = '</a>';\n",
    compared: "const a = <b;\n",
    script: "<script>\nconst a = 1;\n</script>\n",
    page: "<!DOCTYPE html>\n<html></html>\n",
    generic: "function first<T>(items) { return '</b>'; }\n",
    extended: "class Cache extends Map<string, number> {}\n",
    conflict: "<<<<<<< HEAD\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> b\n",
  })) {
    const failure = await checkEditedFile(await make(`other-${name}.js`, text));
    assert.match(failure?.output ?? "", /SyntaxError/, name);
  }
});

test("a Python file: a byte-order mark is fine, a mistake names the program that ran", async (t) => {
  // Breaks if: a file saved by a Windows editor is called broken, or the note tells the model to run python3 where the
  // check ran python.
  const program = process.platform === "win32" ? "python" : "python3";
  if (spawnSync(program, ["-c", "import ast"]).status !== 0) return t.skip(`no ${program} here`);
  assert.equal(await checkEditedFile(await make("bom.py", "\uFEFFprint('hi')\n")), undefined);
  const failure = await checkEditedFile(await make("bad.py", "def f(:\n  pass\n"), { display: "lib/bad.py" });
  assert.ok(failure);
  assert.ok(failure.command.startsWith(`${program} -c "import ast`));
  assert.ok(failure.command.endsWith(" lib/bad.py"));
  assert.match(failure.output, /SyntaxError/);
  const latin = join(dir, "latin.py");
  await writeFile(latin, Buffer.from("# -*- coding: latin-1 -*-\nx = '\xe9'\n", "latin1"));
  assert.equal(await checkEditedFile(latin), undefined, "a file this check cannot read is not a broken one");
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
  assert.equal(await checkEditedFile(await make("big.json", "{" + " ".repeat(17 * 2 ** 20))), undefined);
});

test("a broken file of 5 MB is reported, and one of a single line of 800 KB", async () => {
  // Breaks if: a file over 1 MB is skipped again without a word, or a long line that Node prints back ends the check.
  assert.match((await checkEditedFile(await make("data.json", "{" + " ".repeat(5_000_000))))?.output ?? "", /JSON/);
  const minified = "var a=1;".repeat(100_000);
  for (const [name, text] of [
    ["end.min.js", minified + "const = ;"],
    ["start.min.js", "const = ;" + minified],
  ] as const) {
    const failure = await checkEditedFile(await make(name, text));
    // Outside Windows, Node itself loses the end of a printed line this long, and with it the reason.
    assert.match(
      failure?.output ?? "",
      /SyntaxError: Unexpected token '='|\n\[Node stopped here, before the reason\.\]$/,
      name,
    );
    assert.ok(failure!.output.length < 4_200, String(failure!.output.length));
  }
});

test("a timeout is not a failure", async () => {
  // Breaks if: a check that could not finish is reported as a broken file.
  assert.equal(await checkEditedFile(await make("slow.cjs", "const = ;\n"), { timeoutMs: 1 }), undefined);
});

test("a long source line does not hide where and why, and what is left out is counted", async () => {
  // Breaks if: a long error floods the tool result, or only its start is kept: Node prints the whole source line
  // before it says what is wrong, so the model read "does not parse" and no reason.
  const whole = await checkEditedFile(await make("row.cjs", `const = "${"x".repeat(1_500)}";\n`));
  assert.match(
    whole?.output ?? "",
    /^\S.*row\.cjs:1\r?\nconst = "x+";\r?\n +\^\r?\n\r?\nSyntaxError: Unexpected token '='/,
  );
  const failure = await checkEditedFile(await make("long.cjs", `const = "${"x".repeat(9_000)}";\n`));
  assert.match(failure?.output ?? "", /^\S.*long\.cjs:1\r?\nconst = "xxx/);
  assert.match(failure?.output ?? "", /\n\[… \d+ characters left out; the command above prints all of it …\]\n/);
  assert.match(failure?.output ?? "", /SyntaxError: Unexpected token '='/);
  assert.ok(failure!.output.length < 4_200, String(failure!.output.length));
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
