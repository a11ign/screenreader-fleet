// @ts-check
/**
 * Why is one worker slower than another? Run the same page on each and diff every phase.
 *
 *   npm run worker:compare -- <page-url> <worker-url> <worker-url> [...] [--rounds=6]
 *
 * This exists because I spent hours attributing a 2x difference between two guests to the wrong phase.
 * `bench-capture.mjs` gives a phase table for ONE worker, so comparing two meant eyeballing two
 * printouts, and I compared wall times instead — which said "worker 1 is faster" without saying where.
 * The moment the phases were put side by side the answer was immediate: `windowsActivate` was identical
 * (7.4s vs 7.3s, so Edge launch was never the difference) and the entire gap was in `sweep`.
 *
 * It also surfaces the per-sweep detail that capture-core already records and nothing displayed.
 * `collectByType` marks every sweep with its type, elapsed ms and round-trip count in each direction,
 * and the aggregate hid all of it. Six sweeps collapsed into one number cannot tell you whether a worker
 * is doing MORE round trips or SLOWER ones — and those have different causes.
 *
 * Samples are INTERLEAVED round-robin and reported as medians with an interquartile range, never as
 * means. Both choices are corrections to how this went wrong before:
 *
 *   - Sequential sampling (all of worker A, then all of worker B) charges any drift in the host during
 *     those minutes to the difference between the workers. Round-robin makes drift common to all of them.
 *   - A single mute-recovery outlier (~86s against a normal ~12s) moves a mean by 5s and makes a healthy
 *     worker look broken. The median and IQR do not move.
 *
 * It also refuses to declare a difference the samples do not support -- see `./worker-stats.ts`.
 * "Not distinguishable" is a real answer, and it is the one that was missing.
 *
 * It takes a page and two workers POSITIONALLY. `--runs=` is a documented alias of `--rounds=`, so both
 * are accepted — a guard listing only one would refuse a spelling the code deliberately supports. An
 * unrecognised flag is otherwise IGNORED, so it runs the default and reports success.
 *
 * The entry guard at the end REALPATHs `process.argv[1]`: `import.meta.url` is resolved through symlinks by
 * Node's ESM loader and `argv[1]` is not, so a bin reached via its `.bin` symlink (which is how npm installs
 * one) did nothing and exited 0. `/var` and `/tmp` are themselves symlinks on macOS, so it fired every time.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath,pathToFileURL } from "node:url";

import { refuseUnknownFlags } from "./cli-flags.ts";
import type { GuestDiagnostics, WithPhasesSweeps } from "./compare-workers.types.ts";
import { sampleHost } from "./compare-workers/host-metrics.ts";
import { refuseIfBusy, sampleVitals } from "./compare-workers/measure-guard.ts";
import type { WorkerVitals } from "./compare-workers/measure-guard.types.ts";
import { outDirectoryFor } from "./compare-workers/out-directory.ts";
import { report } from "./compare-workers/report.ts";
import { measureRounds } from "./compare-workers/rounds.ts";
import { requestJson } from "./worker-http.ts";

refuseUnknownFlags(["--rounds=", "--runs=", "--runs-dir="], { entry: import.meta.url, command: "npm run worker:compare" });

const MODULE_DIR = fileURLToPath(new URL(".", import.meta.url));

const arguments_ = process.argv.slice(2);
const runs = Number(arguments_.find((a) => a.startsWith("--rounds="))?.slice("--rounds=".length)
  ?? arguments_.find((a) => a.startsWith("--runs="))?.slice("--runs=".length) ?? 6);
const [page, ...workers] = arguments_.filter((a) => !a.startsWith("--"));

/**
 * Only when RUN, never on import.
 *
 * This drove REAL captures against two workers at module scope -- so importing it to check the file still
 * loads issued `runs * workers` captures, each up to `CAPTURE_CLIENT_TIMEOUT_MS`, and wrote a report under `runs/worker-compare`.
 * The usage guard moved in with it: a missing page argument is a mistake made by a CALLER, and there is no
 * caller when a file is merely imported.
 */
async function main() {
  if (!page || workers.length < 2) {
    process.stderr.write("usage: npm run worker:compare -- <page-url> <worker> <worker> [--rounds=6]\n");
    process.exit(2);
  }
  const outDirectory = await refuseUnlessMeasurable(page);
  await measureAndReport(page, outDirectory);
}

/**
 * Where the report will go, once nothing stands in the way of measuring.
 *
 * REFUSE A BUSY BOX BEFORE MEASURING IT. This whole tool exists to answer "which worker is the
 * problem", and four separate measurement errors came from sampling a box that was doing something
 * else — including 12 straight 429s read as timings. `refuseIfBusy` was written for exactly this and
 * was wired to nothing, which is the `scorer:verify` shape: a guard that exists and never runs.
 *
 * @param url the page about to be measured
 */
async function refuseUnlessMeasurable(url: string) {
  const outDirectory = refuseUnlessOutDirectory();
  refuseIfRunsReadonly();
  await refuseIfBusy(workers, { what: `worker:compare against ${url}` });
  return outDirectory;
}

/**
 * The host's foundations are sampled around the run. Timings alone say something got slower; they never say
 * which resource ran out. Not sampling disk I/O is why three guests contending on one SSD was
 * misdiagnosed as a memory problem, then as a guest problem, before anyone looked at the disk.
 *
 * @param url the page to capture
 * @param outDirectory where the report is written
 */
async function measureAndReport(url: string, outDirectory: string) {
  const results = emptyResults();
  const vitalsBefore = await vitalsOfAll();
  const hostBefore = sampleHost();
  await measureRounds({ page: url, runs, workers, results });
  const { vitalsAfter, guests } = await afterTheRounds();
  for (const worker of workers) results[worker].diagnostics = guests[worker];
  report({ page: url, runs, workers, results, vitalsBefore, vitalsAfter, hostBefore }, outDirectory);
}

/** Per worker: the three series this comparison exists to print, plus the last run's diagnostics. */
function emptyResults(): Record<string, WithPhasesSweeps> {
  return Object.fromEntries(workers.map((worker) => [worker, { phases: [], sweeps: [], walls: [], diagnostics: null }]));
}

async function vitalsOfAll() {
  const sampled: Record<string, WorkerVitals | null> = {};
  for (const worker of workers) sampled[worker] = await vitals(worker);
  return sampled;
}

/** The second reading of the vitals, and each worker's diagnostics, taken one worker at a time. */
async function afterTheRounds() {
  const vitalsAfter: Record<string, WorkerVitals | null> = {};
  const guests: Record<string, GuestDiagnostics | null> = {};
  for (const worker of workers) {
    vitalsAfter[worker] = await vitals(worker);
    guests[worker] = await diagnostics(worker);
  }
  return { vitalsAfter, guests };
}

/** `sampleVitals` says on stderr why a `worker` has none, so a blank column in the report has a reason. */
async function vitals(worker: string) {
  return sampleVitals(worker, { warn: (line) => process.stderr.write(line) });
}

/**
 * The worker's `/diagnostics`, or `null`: an older worker has none, and the phase comparison still works.
 *
 * `requestJson`, not `fetch`: the same worker JSON client every other probe here uses, rather than a second
 * hand-rolled timeout mechanism for this one endpoint. `response.json` is `undefined` on unparseable JSON
 * (requestJson's own contract) rather than a throw, so `?? null` folds that into the same outcome.
 *
 * @param worker the worker's URL
 */
async function diagnostics(worker: string): Promise<GuestDiagnostics | null> {
  try {
    const response = await requestJson(`${worker.replace(/\/$/, "")}/diagnostics`, { timeoutMs: 180_000 });
    return response.ok ? (response.json as GuestDiagnostics | undefined) ?? null : null;
  } catch {
    return null;
  }
}

/** The report directory, or the refusal printed and the process ended: a config mistake is a usage error (2), like a missing page. */
function refuseUnlessOutDirectory() {
  try {
    return outDirectoryFor({ argv: process.argv.slice(2), baseDirectory: MODULE_DIR });
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return process.exit(2);
  }
}

/**
 * `dataset-paths.mjs`'s `refuseIfRunsReadonly`, duplicated rather than imported -- same reason `outDirectoryFor`
 * resolves from this package's own location instead of importing `runsRoot()`: this package cannot
 * import `@a11ign/lab` without a dependency cycle (see `dataset-paths.test.ts`'s own EXEMPT entry
 * for this file). `A11Y_RUNS_READONLY=1 npm run worker:compare ...` must refuse and name the report exactly
 * like every other runs/ writer, so a peer asking "is this safe to run" gets one answer regardless of
 * which package the script happens to live in.
 */
function refuseIfRunsReadonly() {
  if (process.env.A11Y_RUNS_READONLY !== "1") return;
  console.error("REFUSING to write runs/worker-compare/compare.json — A11Y_RUNS_READONLY=1 is set.");
  console.error("  Unset A11Y_RUNS_READONLY to run this for real.");
  process.exit(3);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
