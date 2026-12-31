/**
 * THE BUILT PACKAGE IS PINNED, because every other test in this package reads `src` (a11ign/a11ign#3762, as #3734 did for the worker).
 *
 * `@a11ign/screenreader-fleet` ships `dist`, built by Rslib (a11ign/a11ign#3554), and nothing else here fails when `exports` or `bin`
 * names a file the build did not make: the one reading that the tarball is whole was taken by hand. CI runs `pnpm run build` before
 * `pnpm test`, so a test that reads `dist` is red there the next time a build breaks one of these.
 *
 * NOT HERE: `doctor.mjs`, `compare-workers.mjs` and `fleet-env.mjs` read `../../../` and `../../control/ansible/`, which was the monorepo's
 * layout and is wrong from an installed package. That is the owner's decision (a11ign/a11ign#3762, "Not in scope"), so no assertion
 * about it is written to pass or fail on it.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { TestContext } from "node:test";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { entriesFromExports, entryProblems } from "@a11ign/toolchain/entries";
import { tsImport } from "tsx/esm/api";

import type { Entry,ExportsAndBinsResult, Manifest } from "./built-package.test.types.ts";

const packageDirectory = resolve(import.meta.dirname, "..");
const distributionDirectory = join(packageDirectory, "dist");
const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8")) as Manifest;

/**
 * `dist` is a build product, so on a fresh checkout `pnpm test` without `pnpm run build` has nothing to read. That is a SKIP that says
 * so, and CI must not be able to take it: there an absent `dist` is a failure, and the last test below asserts it.
 */
const isBuilt = existsSync(distributionDirectory);
const isMustBeBuilt = process.env.CI !== undefined;
const NOT_BUILT = `${distributionDirectory} does not exist: run \`pnpm run build\` first (CI does, before \`pnpm test\`)`;

/** Every string in a `value` that `exports` or `bin` hangs a file on: a condition object (`types`, `default`) nests, `bin` is flat. */
function targetsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(targetsOf);
  return [];
}

const exportTargets = targetsOf(manifest.exports);
const binTargets = targetsOf(manifest.bin);
const builtBinTargets = binTargets.filter((target) => target.startsWith("./dist/"));

/** The entry map Rslib is handed: the `exports` entries the preset derives, then the `bin` commands `rslib.config.ts` adds beside them. */
async function configuredEntries(): Promise<Record<string, string>> {
  const loaded = await tsImport(pathToFileURL(join(packageDirectory, "rslib.config.ts")).href, import.meta.url);
  return loaded.default.lib[0].source.entry;
}

/**
 * The control's entry map comes from the manifest and the disk, NOT from `rslib.config.ts`: it must keep working while the real
 * map is the thing that is broken, or a broken map would fail the control as well as the case that reads it.
 */
async function namesWhatIsMissing() {
  assert.deepEqual(missingTargets(["./package.json", "./dist/no-such-file.mjs"]), ["./dist/no-such-file.mjs"]);
  assert.ok(exportTargets.includes("./dist/index.mjs") && exportTargets.includes("./dist/index.d.ts"), "`exports` names `.` for both conditions");
  assert.ok(builtBinTargets.includes("./dist/doctor.mjs"), "`bin` names `doctor`, which is not an `exports` key");

  const entries = entriesFromExports(exportsAndBins(), { dir: packageDirectory });
  assert.deepEqual(entryProblems(exportsAndBins(), entries), []);
  const withoutHealth = Object.fromEntries(Object.entries(entries).filter(([name]) => name !== "worker-health"));
  assert.deepEqual(entryProblems(exportsAndBins(), withoutHealth), ['exports "./health" builds "worker-health", which has no entry']);
  assert.deepEqual(
    entryProblems(exportsAndBins(), { ...entries, orphan: "./src/orphan.mjs" }),
    ['entry "orphan" is built but no exports subpath points at it'],
  );
}

/**
 * `bin` commands are built but are not `exports` keys, so `entryProblems` would call each one "built but no exports subpath points at
 * it". They are handed over as subpaths of their own, which is what they are: a published name that resolves to a built file.
 */
function exportsAndBins(): ExportsAndBinsResult {
  const asSubpaths = builtBinTargets.map((target) => [`bin:${target}`, target] as const);
  return { exports: { ...(manifest.exports as Record<string, string>), ...Object.fromEntries(asSubpaths) } };
}

function missingTargets(targets: string[]): string[] {
  return targets.filter((target) => !existsSync(join(packageDirectory, target)));
}

test("the guards name what is missing (positive control for the emptiness assertions below)", namesWhatIsMissing);

test("every file `exports` names, for `default` and for `types`, is in the built package", (context) => {
  if (!whenBuilt(context)) return;
  assert.deepEqual(missingTargets(exportTargets), []);
});

/**
 * `a11ign-worker-ctl` is a shell script, which is not built: it ships from `src/local-worker` because `files` says so.
 *
 * @param context the test, skipped when there is no build
 */
function findsEveryBinTarget(context: TestContext) {
  if (!whenBuilt(context)) return;
  assert.deepEqual(missingTargets(binTargets), []);
  const unbuilt = binTargets.filter((target) => !target.startsWith("./dist/"));
  const unshipped = unbuilt.filter((target) => manifest.files.every((entry) => !target.startsWith(`./${entry}/`)));
  assert.deepEqual(unshipped, []);
}

function whenBuilt(context: TestContext): boolean {
  if (isBuilt) return true;
  if (isMustBeBuilt) assert.fail(NOT_BUILT);
  context.skip(NOT_BUILT);
  return false;
}

test("every file `bin` names is in the built package, or in a directory `files` ships", findsEveryBinTarget);

test("`rslib.config.ts`'s entry map and `exports` plus `bin` agree, in both directions", async () => {
  assert.deepEqual(entryProblems(exportsAndBins(), await configuredEntries()), []);
});

/**
 * The built module finds `../src/local-worker` from its OWN file, which only holds while every built file is directly under
 * `dist`: the preset leaves `new URL("../src/local-worker/", import.meta.url)` as written, so a chunk built into a subdirectory
 * would resolve to a directory that does not exist and `leaseWorker` could not find the script it drives.
 *
 * @param context the test, skipped when there is no build
 */
async function namesPathsThatExist(context: TestContext) {
  if (!whenBuilt(context)) return;
  const { fleetScriptPaths } = await import(/* webpackIgnore: true */ pathToFileURL(join(distributionDirectory, "index.mjs")).href);
  const paths: Record<string, string> = fleetScriptPaths();
  assert.ok(Object.keys(paths).length > 1, "the reading is not an empty object, so the loop below asserts something");
  const missing = Object.entries(paths).filter(([, path]) => !existsSync(path)).map(([name, path]) => `${name}: ${path}`);
  assert.deepEqual(missing, []);
  assert.ok(statSync(paths.dir).isDirectory() && statSync(paths.provisioning).isDirectory());
  assert.equal(relative(packageDirectory, paths.dir), join("src", "local-worker"));
}

test("`fleetScriptPaths()` from the BUILT `dist/index.mjs` names paths that exist", namesPathsThatExist);

/**
 * The row's Acceptance greps the literal `"./doctor"` key, which stays green when its `default` target is wrong: this imports the
 * target the manifest names, as a consumer's `import "@a11ign/screenreader-fleet/doctor"` would, so a broken published export is
 * red here.
 *
 * @param context the test, skipped when there is no build
 */
async function importsTheDoctorExport(context: TestContext) {
  if (!whenBuilt(context)) return;
  const entry = manifest.exports["./doctor"] as Entry;
  assert.ok(existsSync(join(packageDirectory, entry.types)), `${entry.types} is on disk`);
  const doctor = await import(/* webpackIgnore: true */ pathToFileURL(join(packageDirectory, entry.default)).href);
  assert.equal(typeof doctor.fleetAgreementLine, "function");
  assert.equal(typeof doctor.missingExportTargets, "function");
}

test("`exports[\"./doctor\"]` resolves to a built module that carries what control's same-words test calls (a11ign/a11ign#5380)", importsTheDoctorExport);

/**
 * A skip that fires always is a check that never runs. Locally an unbuilt `dist` skips with its reason; under CI `whenBuilt` fails
 * instead, so this is the case that says the ordinary run is covered: `dist` is there and holds the entry `fleetScriptPaths()` is
 * read from.
 *
 * @param context the test, skipped when there is no build
 */
function saysCiCannotSkip(context: TestContext) {
  if (!whenBuilt(context)) return;
  assert.ok(existsSync(join(distributionDirectory, "index.mjs")));
}

test("the cases above ran against a build: in CI an absent `dist` fails them, it does not skip them", saysCiCannotSkip);
