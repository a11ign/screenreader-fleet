/**
 * The hash `worker:code` and every capture's preflight EXPECT is the layer CLONE's, the same one `fleet:deploy` and the lab ask for
 * (`layerCodeVersion("nvda-worker")`, a11ign/a11ign#3781, found by `orchestrator` on #3455/#3733).
 *
 * Before this, both read the INSTALLED `@a11ign/screenreader-worker`. A guest deployed at a layer sha whose `.mjs` differs from the
 * installed release (which is what `--layer-ref` is for) serves the clone's hash, and every worker then read STALE against a remedy
 * ("redeploy") that could not clear it. Equal only while the clone's sources equal the release, which is the reading that hid it.
 *
 * The fixture is a CHECKOUT ROOT: `packages/control/layers.json` declaring `nvda-worker` at `packages/nvda-worker`, and a clone there
 * whose `src/` is SYNTHETIC (a `code-version.mjs` hasher and a `capture-core.mjs`, written below) with ONE byte appended for the diverged
 * case. It is not the installed package's `src/` any more: `@a11ign/screenreader-worker` ships `dist/` only since 0.9.0, so there is no
 * `src/` to copy, and a fixture that copies it fails with ENOENT the moment the pin moves. The clone is a raw-`src` layer checkout, which
 * is what `layerCodeVersion` reads, and the test owns its shape. The expected value is computed the way `layerCodeVersion` does (the
 * clone's own `code-version.mjs` over the clone's `src/`), never by the code under test, so the assertion is independent of it.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { codeVersion } from "@a11ign/screenreader-worker/code-version";

import { TSX_ARGS } from "./tsx-import.test.support.ts";
import { assertFleetRunsThisCheckout } from "./worker-code-check.ts";
import type { PreflightResult, RootCheck, RunCheckResult, Shape,WithCode, WithExitCode, WithPort, WorkerServingResult } from "./worker-code-clone.test.types.ts";

const CHECK = join(import.meta.dirname, "check-worker-code.ts");
const CLONE_PATH = "packages/nvda-worker";

/**
 * The test's own small copy of the clone's hasher: `codeVersion(dir)` over the clone's worker files, line endings normalised as the
 * real one does. Written out rather than imported, so the expected hash is still computed by the CLONE's hasher and never by the code
 * under test, and so the fixture needs nothing from the installed package's layout.
 */
const CLONE_HASHER = `import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const WORKER_FILES = ["capture-core.mjs"];
export function codeVersion(dir) {
  const hash = createHash("sha256");
  for (const file of WORKER_FILES) hash.update(readFileSync(resolve(dir, file), "utf8").replace(/\\r\\n/g, "\\n"));
  return hash.digest("hex").slice(0, 16);
}
`;

/** `withClone`, with ONE byte of `capture-core.mjs` appended: a layer clone that differs from the code a guest was released with. */
function withDivergedClone(): string {
  const root = withClone();
  appendFileSync(join(root, CLONE_PATH, "src", "capture-core.mjs"), "\n");
  return root;
}

/** A checkout root whose clone is a synthetic raw `src/`: the hasher above and one worker file. */
function withClone(): string {
  const root = withoutClone();
  const source = join(root, CLONE_PATH, "src");
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, "code-version.mjs"), CLONE_HASHER);
  writeFileSync(join(source, "capture-core.mjs"), "export const capture = () => 'core';\n");
  return root;
}

function withoutClone(): string {
  const root = mkdtempSync(join(tmpdir(), "worker-code-clone-"));
  mkdirSync(join(root, "packages", "control"), { recursive: true });
  writeFileSync(join(root, "packages", "control", "layers.json"),
    JSON.stringify({ layers: { "nvda-worker": { path: CLONE_PATH, remote: "https://example.invalid/nvda.git" } } }));
  return root;
}

async function checkAgainst(root: string, servedCode: string) {
  const { url, server } = await workerServing(servedCode);
  try { return await runCheck(root, url); } finally { server.close(); }
}

/**
 * `a11ign-worker-code` run from `cwd` against the one worker at `workerUrl`. Async, because a sync spawn would block that
 * worker's own event loop.
 */
function runCheck(cwd: string, workerUrl: string): Promise<RunCheckResult> {
  return new Promise((done) => {
    execFile(process.execPath, [...TSX_ARGS, CHECK], { cwd, env: { ...process.env, A11Y_WORKERS: workerUrl, A11Y_WORKER: "" } }, (error, stdout, stderr) =>
      done({ status: error ? (error as WithCode).code ?? 1 : 0, out: stdout + stderr }));
  });
}

/** A worker that serves `/health` with `{ code }`, `code` being the hash it claims to run. */
async function workerServing(code: string): Promise<WorkerServingResult> {
  const server = createServer((_request, response) => { response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ code })); });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as WithPort;
  return { url: `http://127.0.0.1:${port}`, server };
}

/** Run `check` on the checkout `root`, and remove it afterwards whatever happens. */
async function withRoot(root: string, check: RootCheck) {
  try {
    await check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the control: one appended byte changes the clone's hash, and the clone's hash is not the installed copy's", async () => {
  await withRoot(withClone(), (clean) => withRoot(withDivergedClone(), async (diverged) => {
    assert.notEqual(await cloneHash(diverged), await cloneHash(clean), "one appended byte must change the hash, or the fixture proves nothing");
    assert.notEqual(await cloneHash(diverged), codeVersion(), "the clone must not hash like the installed copy, or 'stale' below proves nothing");
  }));
});

test("`worker:code` expects the CLONE's hash: a worker serving it matches, and the output names the clone", async () => {
  await withRoot(withDivergedClone(), async (root) => {
    const clone = await cloneHash(root);
    assertNamesCloneAndMatches(await checkAgainst(root, clone), clone);
  });
});

/** The output of the run, `result`, must say the hash is `clone` and where it came from, not only exit 0. */
function assertNamesCloneAndMatches(result: RunCheckResult, clone: string) {
  const { status, out } = result;
  assert.match(out, new RegExp(`this checkout: ${clone}`), out);
  assert.match(out, /layer clone/i, out);
  assert.match(out, /matches/, out);
  assert.equal(status, 0, out);
}

test("`worker:code` against the clone calls a worker serving the INSTALLED copy's hash stale (the other direction)", async () => {
  await withRoot(withDivergedClone(), async (root) => {
    const { status, out } = await checkAgainst(root, codeVersion());
    assert.match(out, /STALE/, out);
    assert.equal(status, 1, out);
  });
});

test("with NO clone, `worker:code` expects the installed copy's hash and SAYS that it did", async () => {
  await withRoot(withoutClone(), async (root) => {
    assertNamesInstalled(await checkAgainst(root, codeVersion()));
  });
});

/** The output of the run, `result`, must say the installed copy answered, and why. */
function assertNamesInstalled(result: RunCheckResult) {
  const { status, out } = result;
  assert.match(out, new RegExp(`this checkout: ${codeVersion()}`), out);
  assert.match(out, /installed/i, out);
  assert.match(out, /no layer clone/i, out);
  assert.equal(status, 0, out);
}

test("the capture preflight asks the SAME question: the clone's hash passes, the installed copy's is refused", async () => {
  await withRoot(withDivergedClone(), async (root) => {
    await assertCloneHashPasses(root);
    const refused = await preflight(root, codeVersion());
    assert.equal(refused.exitCode, 3, refused.out);
  });
});

/** The preflight on `root` must pass a worker serving the clone's hash, and say it was the clone's. */
async function assertCloneHashPasses(root: string) {
  const clone = await cloneHash(root);
  const passes = await preflight(root, clone);
  assert.equal(passes.exitCode, null, passes.out);
  assert.match(passes.out, new RegExp(clone), passes.out);
  assert.match(passes.out, /layer clone/i, passes.out);
}

/**
 * `assertFleetRunsThisCheckout` on the checkout at `root`, with `process.exit` turned into a throw and the one worker serving
 * `served`.
 */
async function preflight(root: string, served: string): Promise<PreflightResult> {
  const intercepted = interceptProcess();
  try {
    await assertFleetRunsThisCheckout(["http://worker.invalid"], { read: async () => served, checkoutRoot: root });
    return { exitCode: null, out: intercepted.output() };
  } catch (error) {
    return exitedWith(error, intercepted.output());
  } finally {
    intercepted.restore();
  }
}

/** The result for an `error` thrown by the stubbed exit, with what was written in `out`; anything else is rethrown. */
function exitedWith(error: unknown, out: string): PreflightResult {
  if ((error as WithExitCode).exitCode === undefined) throw error;
  return { exitCode: (error as Shape).exitCode, out };
}

/** Collects what the process writes and turns `process.exit` into a throw, until `restore` is called. */
function interceptProcess() {
  const { exit, stdout: { write: writeOut }, stderr: { write: writeError } } = process;
  let out = "";
  const didCollect = (chunk: string | Uint8Array) => { out += String(chunk); return true; };
  process.stdout.write = didCollect as typeof process.stdout.write;
  process.stderr.write = didCollect as typeof process.stderr.write;
  process.exit = ((code?: number) => { throw Object.assign(new Error("exit"), { exitCode: code }); }) as typeof process.exit;
  return {
    output: () => out,
    restore: () => { process.exit = exit; process.stdout.write = writeOut; process.stderr.write = writeError; },
  };
}

/** `layerCodeVersion` for the checkout at `root`, as `packages/control` computes it: the CLONE's own hasher over the CLONE's `src/`. */
async function cloneHash(root: string): Promise<string> {
  const source = `${join(root, CLONE_PATH, "src")}/`;
  const hasher = await import(pathToFileURL(join(source, "code-version.mjs")).href);
  return hasher.codeVersion(source);
}

test("a clone that is THERE but cannot hash is refused, never answered for by the installed copy", async () => {
  await withRoot(withoutClone(), async (root) => {
    mkdirSync(join(root, CLONE_PATH, "src"), { recursive: true });
    assertRefusedByCloneName(await checkAgainst(root, codeVersion()));
  });
});

/** `result` must be a failure that names the clone, with no verdict taken from the installed copy. */
function assertRefusedByCloneName(result: RunCheckResult) {
  const { status, out } = result;
  assert.notEqual(status, 0, out);
  assert.match(out, new RegExp(CLONE_PATH.replace("/", "[/\\\\]")), out);
  assert.doesNotMatch(out, /matches/, out);
}
