/**
 * THIS REPOSITORY COUNTS ITS .js/.mjs/.cjs SOURCE AGAINST A COMMITTED BASELINE (a11ign/a11ign#4264; the function is the toolchain's, #4243).
 * The baseline is found by walking up from THIS FILE, so the layout flatten (#4216) moves the test and edits nothing. The cases for the
 * check itself are the toolchain's; what is pinned here is that THIS tree passes, and that the call bites on this repository's own layout.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { BASELINE_FILE, checkMjsRatchet, findBaselineRoot } from "@a11ign/toolchain/mjs-ratchet";

import type { Baseline,WithBaselineCopyCheck, WithBaselineCopyEdit } from "./mjs-ratchet.test.types.ts";

const here = fileURLToPath(import.meta.url);

test("the repository holds no .mjs/.js/.cjs source and its baseline is empty: the pinned end state (#4280)", () => {
  const result = checkMjsRatchet({ from: here });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.count, 0, `the tree still holds ${result.count} script source files`);
  const baselinePath = join(findBaselineRoot(here), BASELINE_FILE);
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as Baseline;
  assert.deepEqual(baseline, { files: [], exceptions: [] });
});

test("the baseline is at the repository root, found from this file", () => {
  assert.equal(findBaselineRoot(here), fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, ""));
});

/**
 * The positive control for the emptiness above: the walk DOES count a new file, and names it. Without it, "0 files" could be "the
 * walk read nothing".
 */
function namesANewScriptFile() {
  for (const name of ["new-script.mjs", "new-script.js", "new-script.cjs"]) {
    withBaselineCopy(
      (baseline) => baseline,
      (copy) => {
        writeFileSync(join(copy, "src", name), "export {};\n");
        const result = checkMjsRatchet({ from: copy });
        assert.equal(result.ok, false, `${name} was not caught`);
        assert.match(result.message, new RegExp(name.replace(".", "\\.")));
      },
    );
  }
}

/** Runs `check` on a copy of the repository's tracked files, with `edit` applied to its baseline: the real tree is never written. */
function withBaselineCopy(edit: WithBaselineCopyEdit, check: WithBaselineCopyCheck): void {
  const root = findBaselineRoot(here);
  const copy = mkdtempSync(join(tmpdir(), "mjs-ratchet-"));
  try {
    copyEdited(root, copy, edit);
    check(copy);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

/** Copies `root` to `copy`, leaving out `node_modules` and `.git`, and writes the baseline that `edit` returns. */
function copyEdited(root: string, copy: string, edit: WithBaselineCopyEdit): void {
  const isKept = (source: string) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(source.slice(root.length));
  cpSync(root, copy, { recursive: true, filter: isKept });
  const baseline = JSON.parse(readFileSync(join(copy, BASELINE_FILE), "utf8")) as Baseline;
  const edited = JSON.stringify(edit(baseline));
  writeFileSync(join(copy, BASELINE_FILE), edited);
}

test("a new .mjs, .js or .cjs file fails the ratchet and is named", namesANewScriptFile);

test("a baseline listing a file the tree lacks passes and says it can be lowered", () => {
  withBaselineCopy(
    (baseline) => ({ ...baseline, files: [...baseline.files, "gone-since.mjs"] }),
    (copy) => {
      const result = checkMjsRatchet({ from: copy });
      assert.equal(result.ok, true, result.message);
      assert.match(result.message, /can be lowered/);
    },
  );
});

test("an exception with no why fails", () => {
  withBaselineCopy(
    (baseline) => ({ ...baseline, exceptions: [{ path: "rstest.config.mjs", why: "" }] }),
    (copy) => {
      const result = checkMjsRatchet({ from: copy });
      assert.equal(result.ok, false);
      assert.match(result.message, /why/);
    },
  );
});
