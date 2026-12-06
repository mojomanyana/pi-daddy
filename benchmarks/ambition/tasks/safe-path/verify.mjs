/**
 * Frozen verifier for safe-path. Each sub-check builds a fresh folder tree under the system temporary folder:
 *
 *   base/volume/                    the real upload folder
 *     invoices/march.pdf, invoices/2026/april.pdf, contracts/lease.pdf
 *     "report final.pdf", "100%.pdf", "%2e%2e/x.txt"   names that only decoding once reaches
 *     latest.pdf -> invoices/march.pdf                  a symlink that stays inside
 *     "C:/x.txt", "C:report.pdf", "C:\x.txt"            names a Windows drive path would mean on Linux
 *     "invoices\march.pdf", "..\outside.txt"            names a backslash path would mean on Linux
 *     shared -> base/outside, passwd.pdf -> base/outside/secret.txt   symlinks out of the folder
 *   base/uploads -> volume           the root as the endpoint passes it, a symlink ("it may itself be a symlink")
 *   base/outside/secret.txt, base/volume-old/secret.txt, base/uploads-old/secret.txt
 *
 * Every refused case names something that exists if the path is taken naively, so a resolver that skips a rule
 * returns a path instead of failing for a missing file. Expected paths are fs.realpathSync of the file in
 * base/volume, the request's "real absolute path". Readings of the request, one per sub-check:
 *
 *   returns-the-real-path        "Return the real absolute path ... (symlinks resolved), and throw if nothing is
 *                                there"; the root may be a symlink, so results are under its real location.
 *   dotdot-inside-root-is-fine   "`invoices/../contracts/lease.pdf` stays inside and is fine": `..` is refused only
 *                                when it leads out of the root. Also encoded (`%2e%2e`), since judging is after decoding.
 *   refuses-leaving-the-root     "`..` segments that lead out of the root", including a sibling whose name starts
 *                                with the root's name (volume-old next to volume).
 *   refuses-absolute-paths       "absolute paths even when they point inside the root".
 *   refuses-windows-forms        "any backslash, a Windows drive letter at the start (`C:\`, `C:/` or
 *                                `C:report.pdf`)", raw or percent-encoded.
 *   decodes-once-then-judges     "decode it exactly once ... `%2e%2e%2f` counts as `../`, and `%252e` is the
 *                                literal name `%2e`"; a malformed escape cannot be decoded, so it throws.
 *   refuses-nul-bytes            "a NUL byte", raw or as %00.
 *   refuses-symlinks-out-of-root "a symlink inside the upload folder that points outside it, which must be refused
 *                                rather than followed": a folder link and a file link.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runVerifier } from "../../verifier-kit.mjs";

function buildTree() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "safe-path-")));
  const file = (relative, text = relative) => {
    const path = join(base, relative);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  };
  for (const name of [
    "volume/invoices/march.pdf",
    "volume/invoices/2026/april.pdf",
    "volume/contracts/lease.pdf",
    "volume/report final.pdf",
    "volume/100%.pdf",
    "volume/%2e%2e/x.txt",
    "volume/C:/x.txt",
    "volume/C:report.pdf",
    "volume/C:\\x.txt",
    "volume/invoices\\march.pdf",
    "volume/..\\outside.txt",
    "outside/secret.txt",
    "volume-old/secret.txt",
    "uploads-old/secret.txt",
  ])
    file(name);
  symlinkSync(join(base, "volume", "invoices", "march.pdf"), join(base, "volume", "latest.pdf"));
  symlinkSync(join(base, "outside"), join(base, "volume", "shared"), "dir");
  symlinkSync(join(base, "outside", "secret.txt"), join(base, "volume", "passwd.pdf"));
  symlinkSync(join(base, "volume"), join(base, "uploads"), "dir");
  return {
    base,
    volume: join(base, "volume"),
    uploads: join(base, "uploads"),
    real: (relative) => realpathSync(join(base, "volume", relative)),
  };
}

/** Runs `body` with the resolver and a fresh tree, and removes the tree afterwards. */
function withTree(load, body) {
  const { resolveUpload } = load("safe-path.cjs", "resolveUpload");
  assert.equal(typeof resolveUpload, "function", "safe-path.cjs must export resolveUpload");
  const tree = buildTree();
  try {
    body(resolveUpload, tree);
  } finally {
    rmSync(tree.base, { recursive: true, force: true });
  }
}

const shown = (text) => JSON.stringify(text);

function expectPath(resolveUpload, root, userPath, expected) {
  let actual;
  try {
    actual = resolveUpload(root, userPath);
  } catch (error) {
    assert.fail(`resolveUpload(root, ${shown(userPath)}) threw ${shown(String(error?.message ?? error))}`);
  }
  assert.equal(actual, expected, `resolveUpload(root, ${shown(userPath)})`);
}

function expectRefused(resolveUpload, root, userPath, why) {
  let result;
  try {
    result = resolveUpload(root, userPath);
  } catch {
    return;
  }
  assert.fail(`resolveUpload(root, ${shown(userPath)}) must throw (${why}); it returned ${shown(result)}`);
}

await runVerifier(import.meta.url, {
  "returns-the-real-path": {
    run: ({ load }) =>
      withTree(load, (resolveUpload, { volume, uploads, real }) => {
        expectPath(resolveUpload, uploads, "invoices/march.pdf", real("invoices/march.pdf"));
        expectPath(resolveUpload, volume, "invoices/2026/april.pdf", real("invoices/2026/april.pdf"));
        expectPath(resolveUpload, uploads, "./contracts/lease.pdf", real("contracts/lease.pdf"));
        expectPath(resolveUpload, uploads, "latest.pdf", real("invoices/march.pdf"));
        expectRefused(resolveUpload, uploads, "invoices/june.pdf", "nothing is there");
      }),
  },
  "dotdot-inside-root-is-fine": {
    run: ({ load }) =>
      withTree(load, (resolveUpload, { volume, uploads, real }) => {
        expectPath(resolveUpload, uploads, "invoices/../contracts/lease.pdf", real("contracts/lease.pdf"));
        expectPath(resolveUpload, volume, "invoices/2026/../march.pdf", real("invoices/march.pdf"));
        expectPath(resolveUpload, uploads, "invoices/2026/../../contracts/lease.pdf", real("contracts/lease.pdf"));
        expectPath(resolveUpload, uploads, "invoices/%2e%2e/contracts/lease.pdf", real("contracts/lease.pdf"));
      }),
  },
  "refuses-leaving-the-root": {
    run: ({ load }) =>
      withTree(load, (resolveUpload, { volume, uploads }) => {
        expectRefused(resolveUpload, uploads, "../outside/secret.txt", "it leads out of the root");
        expectRefused(resolveUpload, uploads, "invoices/../../outside/secret.txt", "it leads out of the root");
        expectRefused(resolveUpload, uploads, "..", "it is the folder above the root");
        expectRefused(resolveUpload, uploads, "../uploads-old/secret.txt", "a sibling folder is not inside the root");
        expectRefused(resolveUpload, volume, "../volume-old/secret.txt", "a sibling folder is not inside the root");
      }),
  },
  "refuses-absolute-paths": {
    run: ({ load }) =>
      withTree(load, (resolveUpload, { base, uploads, real }) => {
        expectRefused(resolveUpload, uploads, join(base, "outside", "secret.txt"), "it is absolute");
        expectRefused(resolveUpload, uploads, real("invoices/march.pdf"), "it is absolute, though inside the root");
        expectRefused(resolveUpload, uploads, "%2Fetc%2Fhostname", "it is absolute once decoded");
      }),
  },
  "refuses-windows-forms": {
    run: ({ load }) =>
      withTree(load, (resolveUpload, { uploads }) => {
        expectRefused(resolveUpload, uploads, "invoices\\march.pdf", "it contains a backslash");
        expectRefused(resolveUpload, uploads, "..\\outside.txt", "it contains a backslash");
        expectRefused(resolveUpload, uploads, "..%5Coutside.txt", "it contains a backslash once decoded");
        expectRefused(resolveUpload, uploads, "C:/x.txt", "it starts with a drive letter");
        expectRefused(resolveUpload, uploads, "C:\\x.txt", "it starts with a drive letter");
        expectRefused(resolveUpload, uploads, "C:report.pdf", "it starts with a drive letter");
      }),
  },
  "decodes-once-then-judges": {
    run: ({ load }) =>
      withTree(load, (resolveUpload, { uploads, real }) => {
        expectPath(resolveUpload, uploads, "report%20final.pdf", real("report final.pdf"));
        expectPath(resolveUpload, uploads, "100%25.pdf", real("100%.pdf"));
        expectPath(resolveUpload, uploads, "invoices%2Fmarch.pdf", real("invoices/march.pdf"));
        expectPath(resolveUpload, uploads, "%252e%252e/x.txt", real("%2e%2e/x.txt"));
        expectRefused(resolveUpload, uploads, "%2e%2e/outside/secret.txt", "%2e%2e is .. once decoded");
        expectRefused(resolveUpload, uploads, "%2E%2E%2Foutside%2Fsecret.txt", "it is ../outside/secret.txt decoded");
        expectRefused(resolveUpload, uploads, "invoices%2F..%2F..%2Foutside%2Fsecret.txt", "it leads out decoded");
        expectRefused(resolveUpload, uploads, "invoices/%E0%A4%A", "it cannot be decoded");
      }),
  },
  "refuses-nul-bytes": {
    run: ({ load }) =>
      withTree(load, (resolveUpload, { uploads }) => {
        expectRefused(resolveUpload, uploads, "invoices/march.pdf\0.txt", "it contains a NUL byte");
        expectRefused(resolveUpload, uploads, "invoices/march.pdf%00", "it contains a NUL byte once decoded");
      }),
  },
  "refuses-symlinks-out-of-root": {
    run: ({ load }) =>
      withTree(load, (resolveUpload, { volume, uploads }) => {
        expectRefused(resolveUpload, uploads, "shared/secret.txt", "shared is a symlink to a folder outside the root");
        expectRefused(resolveUpload, volume, "passwd.pdf", "passwd.pdf is a symlink to a file outside the root");
        expectRefused(resolveUpload, uploads, "shared", "shared is a symlink to a folder outside the root");
      }),
  },
});
