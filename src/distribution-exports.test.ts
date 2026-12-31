/**
 * `doctor`'s dist-freshness check reads what Rslib's output IS, the files `exports` promises, rather than asking `tsc --build --dry` (a11ign/a11ign#3810):
 * a package built by Rslib has a `noEmit` tsconfig, so tsc has no output to call up to date. These cases are the check's own controls: a built package
 * reads nothing missing, and each way of not being built reads missing or unknown, never clean.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { WithPackageRun } from "./distribution-exports.test.types.ts";
import { missingExportTargets } from "./doctor.ts";

const EXPORTS = {
  ".": { types: "./dist/index.d.ts", default: "./dist/index.mjs" },
  "./rules": { types: "./dist/rules.d.ts", default: "./dist/rules.mjs" },
};

function withPackage(manifest: unknown, files: string[], run: WithPackageRun): void {
  const directory = mkdtempSync(join(tmpdir(), "doctor-exports-"));
  try {
    writePackage(directory, manifest, files);
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** A `dist` holding `files` in `directory`, beside `manifest` as its `package.json` when one is given. */
function writePackage(directory: string, manifest: unknown, files: string[]): void {
  mkdirSync(join(directory, "dist"));
  if (manifest !== undefined) writeFileSync(join(directory, "package.json"), JSON.stringify(manifest));
  for (const file of files) writeFileSync(join(directory, file), "");
}

const ALL = ["dist/index.d.ts", "dist/index.mjs", "dist/rules.d.ts", "dist/rules.mjs"];

test("a package whose every exports target is on disk reads nothing missing", () => {
  withPackage({ exports: EXPORTS }, ALL, (directory) => assert.deepEqual(missingExportTargets(directory), []));
});

test("POSITIVE CONTROL: a dist missing a target names exactly that target, so the clean reading above is not vacuous", () => {
  withPackage({ exports: EXPORTS }, ALL.filter((file) => file !== "dist/rules.mjs"), (directory) =>
    assert.deepEqual(missingExportTargets(directory), ["./dist/rules.mjs"]));
});

test("a dist that was never built names every target, nested conditions included", () => {
  withPackage({ exports: EXPORTS }, [], (directory) => assert.equal(missingExportTargets(directory)?.length, ALL.length));
});

test("a string `exports` and a nested condition map are both read", () => {
  withPackage({ exports: "./dist/index.mjs" }, [], (directory) => assert.deepEqual(missingExportTargets(directory), ["./dist/index.mjs"]));
  withPackage({ exports: { ".": { node: { default: "./dist/n.mjs" } } } }, [], (directory) =>
    assert.deepEqual(missingExportTargets(directory), ["./dist/n.mjs"]));
});

test("null, never an empty list, when the manifest cannot be read or promises nothing", () => {
  withPackage(undefined, ALL, (directory) => assert.equal(missingExportTargets(directory), null));
  withPackage({ name: "no-exports" }, ALL, (directory) => assert.equal(missingExportTargets(directory), null));
});
