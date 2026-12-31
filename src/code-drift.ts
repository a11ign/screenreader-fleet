// @ts-check
/**
 * Compare a fleet's `/health.code` readings against an EXPECTED hash, and describe the result — the half
 * of `worker-code-check.mjs` that has no opinion about what "expected" means.
 *
 * Split out on 2026-09-05 so a SECOND caller could reach it. `worker-code-check.mjs`'s `expectedWorkerCode`
 * imports `codeVersion`/`workerSourceDir` through a SUBPATH export (`@a11ign/screenreader-worker/code-version`)
 * rather than a relative path, because a relative one drags `nvda-worker`'s `.mjs` files into
 * `worker-fleet`'s own tsc project and the build dies with TS5055 ("would overwrite input file"). That
 * subpath resolves through `node_modules` — fine for `worker-fleet`, which is a normal installed package,
 * and fatal for `packages/control`, which runs from a raw git checkout with none (ADR 0012):
 * `control-has-no-dependencies.test.ts` walks every import reachable from there and refuses exactly this
 * shape. So the two constraints — no TS5055 here, no `node_modules` there — cannot both be satisfied by one
 * import line in one file, and this file exists to be the copy neither constraint touches: every function
 * below takes `expected` as a plain string, computed by whichever caller can safely reach a hasher.
 *
 * It imports `node:child_process` and, for `readWorkerCode`, this package's own `./worker-http.ts` —
 * relative, and itself importing nothing but `node:http`/`node:https`, so it resolves without
 * `node_modules` exactly like this file already does. Verified against
 * `control-has-no-dependencies.test.ts` before relying on it, since "should resolve" and "does resolve" are
 * different claims and this file's whole reason for existing is being the copy the second one has to hold
 * for. `fetch` (a global, needing no import) is what it replaced, kept out for the reason
 * `worker-http.mjs`'s own header gives: undici silently caps the wait for response headers at ~300 s
 * regardless of an `AbortSignal`, which this file's own question — does the fleet run this checkout — must
 * never answer wrongly because of a truncated response.
 *
 * The comparison, the refusal texts and the remedy are in `code-drift/`; they stay as free of dependencies as this file.
 *
 * `lab-job.mjs` is that second caller — it needs this BEFORE dispatching to the lab at all, from
 * `packages/control`, which cannot import `worker-code-check.mjs` directly for the reason above.
 */
import { execFileSync } from "node:child_process";

import type { AssertWorkersServeOptions, CodeDriftResult } from "./code-drift.types.ts";
import { codeDrift } from "./code-drift/compare.ts";
import { describeCodeDrift, describeEmptyPool } from "./code-drift/refusal.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "./git-safe-env.ts";
import { requestJson } from "./worker-http.ts";
import type { RequestJsonResult } from "./worker-http.types.ts";

export { codeDrift } from "./code-drift/compare.ts";
export { describeCodeDrift, describeEmptyPool } from "./code-drift/refusal.ts";
export { remedyLines } from "./code-drift/remedy.ts";

/** How long a worker gets to answer `/health`. Matches `check-worker-code.mjs`: a cold Windows box needs it. */
const HEALTH_TIMEOUT_MS = 15_000;

/**
 * Refuse to run against a fleet that is not serving `expected`: the shared body of `assertFleetRunsThisCheckout`, taking the
 * hash as a parameter rather than computing it.
 *
 * That split is the whole reason this function exists rather than living only in `worker-code-check.mjs`: computing `expected`
 * needs `codeVersion`/`workerSourceDir`, and reaching those from `packages/control` cannot go through a relative path (TS5055
 * in `worker-fleet`'s own build) or a package-name import (no `node_modules` on the control plane, ADR 0012) at once: see this
 * file's header. So the caller computes `expected` however it can safely reach a hasher, and this starts from the answer.
 *
 * Exits 3, matching `assertOneBrowserAcross`: a precondition the operator must act on, distinct from 1 (captures failed) and
 * 2 (the request was malformed).
 *
 * @param expected the hash every worker should serve
 * @param workers the URLs a capture is about to dispatch to
 * @param options how the check is run
 * @param options.allow skips the check, and says so
 * @param options.read how to ask one worker for its code
 * @param options.when the moment in the run, for the refusal
 * @param options.bareMetalUrls the workers listed in `inventory.yml`, which decides the remedy
 * @param options.sourceDir the worker source `expected` was computed over, so a dirty tree is read from the same place
 */
export async function assertWorkersServe(expected: string, workers: string[], options: AssertWorkersServeOptions) {
  const { allow = false, read = readWorkerCode } = options;
  if (allow) {
    process.stdout.write("--allow-stale-workers: NOT checking that the fleet runs this checkout.\n");
    return;
  }
  const empty = describeEmptyPool(workers, expected);
  if (empty) refuse(empty);
  const readings = await Promise.all(workers.map(async (worker) => ({ worker, code: await read(worker) })));
  judge(codeDrift(expected, readings), readings.length, options);
}

function refuse(message: string): never {
  process.stderr.write(message);
  process.exit(3);
}

/**
 * A pass says it checked, not merely that nothing was wrong: a silent pass and a check that never ran look identical from
 * outside, which is the `refreshBrowseBuffer` lesson applied to a precondition.
 *
 * @param drift the comparison
 * @param asked how many workers were asked
 * @param options what `assertWorkersServe` was given
 */
function judge(drift: CodeDriftResult, asked: number, options: AssertWorkersServeOptions) {
  const { when = "before the run", bareMetalUrls = [], sourceDir } = options;
  const refusal = describeCodeDrift(drift, { when, bareMetalUrls, sourceDirty: workerSourceDirty(sourceDir) });
  if (refusal) refuse(refusal);
  process.stdout.write(`Fleet runs this checkout (worker code ${drift.expected}, `
    + `${checkedCount(asked, drift.unreachable.length)} worker(s) checked).\n`);
}

function checkedCount(asked: number, silent: number) {
  return silent > 0 ? `${asked - silent} of ${asked}` : String(asked);
}

/**
 * Is the worker source in `sourceDirectory` modified against HEAD?
 *
 * The directory is the caller's, never a path guessed here: this file is reached from `control` (which asks
 * `layer-checkouts.mjs`) and from `worker-fleet` (which asks the worker package by name), and a guessed monorepo path would
 * read the wrong tree the day the layer lives in another repository (#3394).
 *
 * @param sourceDirectory the worker source to ask git about; a missing one is a caller's bug and throws, rather than reading
 *   as "clean"
 */
export function workerSourceDirty(sourceDirectory: string) {
  if (typeof sourceDirectory !== "string" || !sourceDirectory) {
    throw new TypeError("workerSourceDirty needs the worker source directory to read; there is no default");
  }
  return modifiedFiles(sourceDirectory);
}

/**
 * Guarded exactly like `protocolBumpNote`: outside a git checkout there is nothing to add, and a precondition that throws
 * because `git` is missing is worse than the drift it was checking for.
 *
 * @param directory the tree to ask git about
 */
function modifiedFiles(directory: string) {
  try {
    return execFileSync("git", ["-C", directory, "status", "--porcelain", "--", "."],
      { encoding: "utf8", env: sandboxGitEnvironment() }).trim().split("\n").filter(Boolean).join("; ");
  } catch {
    return "";
  }
}

/**
 * What a single worker is serving, or `null` when it did not answer.
 *
 * `requestJson`, not `fetch`: undici silently caps the wait for response headers at ~300 s regardless of an AbortSignal (see
 * `worker-http.mjs`'s header), and "does the fleet run this checkout" must never be answered from a truncated response.
 * `requestJson` imports only `node:http`/`node:https`, so `packages/control` can still resolve this file from a raw checkout.
 *
 * @param url the worker's base URL
 */
export async function readWorkerCode(url: string) {
  try {
    const response = await requestJson(`${url.replace(/\/$/, "")}/health`, { timeoutMs: HEALTH_TIMEOUT_MS });
    return servedCode(response.json, url);
  } catch {
    return null;
  }
}

/**
 * `json` is `undefined` when the answer did not parse (`requestJson`'s contract), and that throws into the same "did not
 * answer" path as a network failure, as fetch's `.json()` did. `"absent"` rather than null: a worker that answers without a code
 * field predates `/health.code`, which is a stale deploy and not silence.
 *
 * @param json the parsed body
 * @param url the worker, for the message
 */
function servedCode(json: RequestJsonResult["json"], url: string) {
  if (json === undefined) throw new Error(`invalid JSON from ${url}`);
  return json.code ?? "absent";
}
