// @ts-check
/**
 * Is every worker running the code in this checkout?
 *
 *   npm run worker:code
 *
 * Deploying is push-then-restart and both halves fail silently: `utmctl exec` reports success
 * whether or not it ran, so a worker can serve the previous process indefinitely. Reading the
 * guest's file hash does not help, because that read goes through exec too -- when exec is
 * dead the check returns empty rather than mismatched, which reads as a flaky tool instead of a
 * failed deploy. That cost an hour, and the stale workers looked exactly like a logic bug.
 *
 * This asks each worker over HTTP, which is reachable exactly when the worker is usable and
 * involves no guest agent. Exit 0 when every worker matches, 1 otherwise.
 *
 * The comparison, the remedy and the expected hash live in ONE place (`worker-code-check.ts`), because the capture entry points
 * ask the same question before every run and a second copy of "is this worker stale" is a second answer.
 *
 * It takes no flags, and refuses any: an unrecognised flag would otherwise be ignored, so it would run the default and report
 * success.
 *
 * `main` runs only when this file is the program. The path is realpath'd because Node's ESM loader resolves `import.meta.url`
 * through symlinks and `process.argv[1]` is not, so a bin reached via its `.bin` symlink (how npm installs one) mismatched, and
 * the tool loaded, did nothing and exited 0. `/var` and `/tmp` are symlinks on macOS. Same fix as `cli.ts`'s `isProgram`.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { errorText } from "@a11ign/screenreader-worker/error-text";

import type { Vm, WithIpPort } from "./check-worker-code.types.ts";
import { refuseUnknownFlags } from "./cli-flags.ts";
import type { CodeDriftReading } from "./code-drift.types.ts";
import { configuredWorkers, inventoryWorkerUrls, resolveWorkerPool } from "./fleet-env.ts";
import { fleetScriptPaths } from "./fleet-scripts.ts";
import { codeDrift, remedyLines, resolveExpectedWorkerCode } from "./worker-code-check.ts";
import { requestJson } from "./worker-http.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "npm run worker:code" });

/**
 * Resolved from THIS module: the fleet scripts ship with this package, so a cwd-relative path was only ever
 * right when run from the repo root.
 */
const CTL = fleetScriptPaths().workerCtl;
/**
 * /health now reports installed runtime versions as well as the code hash. The first
 * request after a Windows boot may need PowerShell file-version discovery, so four seconds
 * was too tight and made a healthy worker look unreachable.
 */
const HEALTH_TIMEOUT_MS = 15_000;

/**
 * Nothing here runs on import: a module that probes every worker
 * over HTTP should be invoked, not merely mentioned. It also lets `code-version.test.ts` import this rather
 * than parse its source as text.
 *
 * The output names which tree the hash is of (the clone's and the installed copy's differ the moment a guest is deployed at a
 * layer sha whose `.mjs` is not the release's) and which list of workers was checked: "all current" means nothing until you
 * know whether it examined the fleet or the empty pool on your laptop.
 */
async function main() {
  const { code: expected, note } = await resolveExpectedWorkerCode();
  const { urls, source } = workerUrls();
  console.log(`this checkout: ${expected}  (from ${note})`);
  if (urls.length === 0) exitWithNothingToCompare();
  console.log(`checking ${urls.length} worker(s) from ${source}`);
  const staleUrls = report(expected, await Array.fromAsync(urls, readingOf));
  process.exit(staleUrls.length > 0 ? 1 : 0);
}

function exitWithNothingToCompare(): never {
  console.log("no worker configured, running locally, or listed in inventory.yml — nothing to compare");
  process.exit(0);
}

/**
 * Read first, classify second, with the classifier the capture preflight uses: deciding staleness here too would be the same
 * judgement in a second place, which `worker-code-check.ts` exists to stop. `versionOf` stays only because the CLI reports the
 * network error text per worker, which a preflight has no use for. Workers are asked one at a time.
 *
 * @param url the worker to ask
 * @returns its code: "absent" when it predates /health.code, which is itself a stale deploy, and `null` when it did not answer
 */
async function readingOf(url: string): Promise<CodeDriftReading> {
  try {
    return { worker: url, code: await versionOf(url) };
  } catch (error) {
    console.log(`  ${url}  unreachable (${errorText(error)})`);
    return { worker: url, code: null };
  }
}

/**
 * Print each answer and the remedy for the stale ones.
 *
 * @param expected the hash this checkout computed
 * @param readings what each worker answered
 * @returns the stale workers
 */
function report(expected: string, readings: CodeDriftReading[]) {
  const staleUrls = codeDrift(expected, readings).stale.map((s) => s.worker);
  const stale = new Set(staleUrls);
  const answered = readings.filter((r) => r.code !== null);
  for (const { worker, code } of answered) {
    console.log(`  ${worker}  ${code}  ${stale.has(worker) ? "STALE — redeploy and REBOOT the guest" : "matches"}`);
  }
  if (staleUrls.length > 0) printRemedy(staleUrls);
  return staleUrls;
}

function printRemedy(staleUrls: string[]) {
  for (const line of remedyLines(staleUrls, inventoryWorkerUrls())) console.log(line);
}

/**
 * `requestJson`, not `fetch`: it gives a real error code (`ECONNREFUSED`, `EHOSTUNREACH`) for the per-worker line, in place of
 * fetch's undifferentiated `TypeError: fetch failed`. It returns `undefined` for unparseable JSON rather than throwing (a cache
 * miss is normal for its usual callers), and the caller here relies on a throw to report a worker that answered garbage as
 * unreachable, as fetch's `.json()` did.
 *
 * @param url the worker's base URL
 */
async function versionOf(url: string) {
  const response = await requestJson(`${url.replace(/\/$/, "")}/health`, { timeoutMs: HEALTH_TIMEOUT_MS });
  if (response.json === undefined) throw new Error(`invalid JSON from ${url}`);
  return response.json.code ?? "absent";
}

/**
 * Which workers to ask, and where that list came from: the second half is not decoration.
 *
 * This once answered the local UTM pool or nothing. Measured 2026-08-28 with five bare-metal workers serving `/health`, all
 * stale: the bare command reported nothing to compare, and with `A11Y_WORKERS` set it reported `5 stale worker(s)`. "None here"
 * and "none anywhere" are different answers (`lab:inventory`'s lesson), and a false clean is the failure this command exists to
 * prevent.
 *
 * One precedence, in `fleet-env.mjs`: this held its own (named, local UTM pool, inventory) while `doctor` went named then
 * inventory, so on a Mac with a registered guest the two described different fleets.
 *
 * Reading the inventory is safe here in a way it would not be for a capture run: this probes `/health` and starts nothing, so
 * the rule that naming workers means you are managing them does not apply.
 *
 * @param [options] where each list comes from, so a test can supply them
 * @param options.named the workers named in the environment
 * @param options.local the local UTM pool
 * @param options.inventory the bare-metal workers in `inventory.yml`
 */
export function workerUrls({
  named = configuredWorkers, local = localPoolUrls, inventory = inventoryWorkerUrls,
} = {}) {
  return resolveWorkerPool({ named, inventory, local });
}

/**
 * The local UTM pool, or none: `utmctl` is absent on a machine that never had one. Never silent under `A11Y_DEBUG`, because
 * "there is no UTM here" and "utmctl failed" differ, and the second would send somebody to the inventory believing the local
 * pool was empty.
 */
function localPoolUrls() {
  try {
    return poolUrls();
  } catch (error) {
    if (process.env.A11Y_DEBUG) console.log(`  (local pool unavailable: ${errorText(error)})`);
    return [];
  }
}

function poolUrls() {
  const pool = JSON.parse(execFileSync(CTL, ["pool"], { encoding: "utf8" }));
  return pool.filter((vm: Vm) => vm.ip)
    .map((vm: WithIpPort) => `http://${vm.ip}:${vm.port}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
