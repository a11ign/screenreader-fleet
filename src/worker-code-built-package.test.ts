/**
 * The expected worker hash is computable from the BUILT `@a11ign/screenreader-worker` (a11ign/a11ign#3740, orchestrator Ruling 2 on #3552).
 *
 * Its 0.2.0 is a build: `workerSourceDir()` is the package's `dist/`, which holds none of the files a guest runs (a guest runs the raw
 * `src/*.mjs`, ADR 0031), so `resolveExpectedWorkerCode()` as it was, `codeVersion(workerSourceDir())`, threw ENOENT, and `a11ign-worker-code` and
 * every capture's `assertFleetRunsThisCheckout` with it. This repository pins 0.1.0 (raw `src`), where that call works, so a test against
 * the INSTALLED package cannot be red here; the fixture below is a package laid out the way the build emits it, and is what can be.
 *
 * NOT HERE: the equality with the layer's own `codeVersion()` over its `src`. That needs the layer's checkout, which this repository does
 * not have; it is read from a PACKED install on the pull request, and pinned in `screenreader-worker`'s `scripts/built-package.test.ts`.
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { tsImport } from "tsx/esm/api";

/** The check and everything it imports at run time, copied into the fixture beside the built worker. */
const SIBLINGS = ["worker-code-check.ts", "code-drift.ts", "code-drift/compare.ts", "code-drift/refusal.ts", "code-drift/remedy.ts",
  "git-safe-env.ts", "worker-http.ts", "http/exchange.ts", "http/worker-address.ts"];
const BAKED = "0123456789abcdef";

/**
 * `dist/code-version.mjs` as the build emits it, which is `src/code-version.mjs` bundled, with `codeVersion()`'s default the baked hash
 * (`scripts/write-code-version.mjs` in the worker). `WORKER_FILES` is one name that is NOT in `dist`, as in the real package, where
 * Rspack names the chunks `src_capture-core_mjs.mjs`.
 */
const BUILT_CODE_VERSION = `import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const WORKER_FILES = ["capture-core.mjs"];
const workerSourceDir = ()=>fileURLToPath(new URL("./", import.meta.url));
const SOURCE_CODE_VERSION = "${BAKED}";
function codeVersion(dir) {
    if (dir === undefined) return SOURCE_CODE_VERSION;
    for (const file of WORKER_FILES) readFileSync(resolve(dir, file), "utf8");
    return "unreached";
}
export { codeVersion, workerSourceDir };
`;

/** A directory holding this package's check beside a `node_modules` whose worker package is built. */
function fixtureWithBuiltWorker(): string {
  const root = mkdtempSync(join(tmpdir(), "worker-code-built-"));
  for (const folder of ["code-drift", "http"]) mkdirSync(join(root, folder));
  for (const file of SIBLINGS) copyFileSync(join(import.meta.dirname, file), join(root, file));
  const packageDirectory = join(root, "node_modules", "@a11ign", "screenreader-worker");
  mkdirSync(join(packageDirectory, "dist"), { recursive: true });
  writeFileSync(join(packageDirectory, "package.json"), JSON.stringify({
    name: "@a11ign/screenreader-worker", type: "module", exports: { "./code-version": "./dist/code-version.mjs" },
  }));
  writeFileSync(join(packageDirectory, "dist", "code-version.mjs"), BUILT_CODE_VERSION);
  return root;
}

/**
 * The control: the fixture is shaped like the build, so the expression `resolveExpectedWorkerCode` replaced,
 * `codeVersion(workerSourceDir())`, fails on the build under `root` as it failed on the worker's 0.2.0.
 */
async function assertOldExpressionThrows(root: string) {
  const built = await import(pathToFileURL(join(root, "node_modules/@a11ign/screenreader-worker/dist/code-version.mjs")).href);
  assert.throws(() => built.codeVersion(built.workerSourceDir()), { code: "ENOENT" });
}

/** `checkoutRoot: root` holds no `layers.json`, so the installed (here: built) package under `root` answers. */
async function assertExpectedIsBakedHash(root: string) {
  const { resolveExpectedWorkerCode } = await tsImport(pathToFileURL(join(root, "worker-code-check.ts")).href, import.meta.url);
  const expected = await resolveExpectedWorkerCode({ checkoutRoot: root });
  assert.equal(expected.code, BAKED);
}

test("`resolveExpectedWorkerCode()` is the hash a BUILT worker package carries, and the old expression against that package throws (control)", async () => {
  const root = fixtureWithBuiltWorker();
  try {
    await assertOldExpressionThrows(root);
    await assertExpectedIsBakedHash(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("`resolveExpectedWorkerCode()` answers with the package that is installed, whatever shape that is", async () => {
  const { resolveExpectedWorkerCode } = await import("./worker-code-check.ts");
  const expected = await resolveExpectedWorkerCode({ checkoutRoot: tmpdir() });
  assert.equal(expected.source, "installed");
  assert.match(expected.code, /^[0-9a-f]{16}$/);
});
