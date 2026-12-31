// @ts-check
/**
 * Can I run right now? One command, one answer.
 *
 *   pnpm run doctor           human-readable, with the fix for anything broken
 *   pnpm run doctor -- --json machine-readable, for an agent
 *
 * This exists because "is the environment ready" took five commands and some inference, and
 * the inference went wrong: a healthy VM was reported as a corrupted one because `utmctl`
 * answers `unknown` when the UTM app is closed. Every check below therefore reports what it
 * observed AND the exact command that fixes it, so nothing has to be deduced.
 *
 * Exit codes: 0 ready, 1 something is broken (details in the report), 2 refused: a directory it must read is missing
 * and no `--runs-dir=` names one (a11ign/a11ign#3767).
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { refuseUnknownFlags } from "./cli-flags.ts";
import type { DoctorRunDependencies, RunsDirectoryForOptions, ScorerWeightsForOptions } from "./doctor.types.ts";
import { checkDistribution } from "./doctor/cross-package-distribution.ts";
import { checkDatasetPages, checkRunState } from "./doctor/dataset.ts";
import { checkIsolation } from "./doctor/isolation.ts";
import { checkJudgeBackend, scorerWeightsFrom } from "./doctor/judge.ts";
import { checkPrimaryCheckout } from "./doctor/primary-checkout.ts";
import { runDoctor } from "./doctor/report.ts";
import { resolveRunsDirectory } from "./doctor/runs-directory.ts";
import { checkWorker } from "./doctor/worker-pool.ts";
import { configuredWorkers } from "./fleet-env.ts";

/**
 * Named so that anything else is refused: a mistyped `--json` prints for a human where a script expected a
 * machine-readable answer, and the caller parses the prose. An unrecognised flag is otherwise IGNORED, so it runs
 * the default and reports success.
 */
const KNOWN_FLAGS = ["--json", "--runs-dir="];
refuseUnknownFlags(KNOWN_FLAGS, { entry: import.meta.url, command: "pnpm run doctor" });

const IS_JSON_OUT = process.argv.includes("--json");
/**
 * A11Y_WORKERS (plural) is how a bare-metal fleet is configured -- bootstrap-control-plane.sh tells you
 * to set exactly that -- and this read only A11Y_WORKER. So doctor reported "no A11Y_WORKER set and no
 * local VM tooling here" against a healthy fleet of ten machines, and doctor is the FIRST command
 * CLAUDE.md tells an agent to run. The environment was fine and the entry point said it was broken.
 *
 * Parsed by fleet-env.mjs, which is the ONE place that answers "what is the fleet" -- see there for why
 * the precedence had to be settled: doctor and worker:code disagreed, so they could report on two
 * different sets of machines with nothing to say so.
 */
const WORKERS_ENV = configuredWorkers();
const MODULE_DIR = fileURLToPath(new URL(".", import.meta.url));

const datasetDirectory = () => resolve(runsDirectoryFor(), "screenreader-dataset");

/**
 * `runs/`, from `--runs-dir=` or the checkout: see `resolveRunsDirectory`. `baseDir` is INJECTED so a test can
 * stand in for either layout.
 *
 * @param [options] what to read instead of this process's own
 * @param options.argv the command's arguments
 * @param options.baseDir the directory this module is in
 * @returns
 */
function runsDirectoryFor({ argv = process.argv.slice(2), baseDir: baseDirectory = MODULE_DIR }: RunsDirectoryForOptions = {}): string {
  return resolveRunsDirectory(argv, baseDirectory);
}

function checkPrimaryCheckoutMark({ baseDir: baseDirectory = MODULE_DIR } = {}) {
  return checkPrimaryCheckout(baseDirectory);
}

function checkControlPlaneIsolation({ baseDir: baseDirectory = MODULE_DIR } = {}) {
  return checkIsolation(baseDirectory);
}

function checkCrossPackageDistribution({ baseDir: baseDirectory = MODULE_DIR } = {}) {
  return checkDistribution({ baseDirectory, from: import.meta.url });
}

async function checkJudge({ from = import.meta.url } = {}) {
  return checkJudgeBackend(from);
}

/**
 * Where the trained scorer's weights are: see `scorerWeightsFrom`. `from` is INJECTED so a test can stand in
 * for either layout.
 *
 * @param [options] what to read instead of this module's own
 * @param options.from a path or file URL to resolve `@a11ign/judge` from
 * @returns
 */
async function scorerWeightsFor({ from = import.meta.url }: ScorerWeightsForOptions = {}): Promise<string> {
  return scorerWeightsFrom(from);
}

/** The checks `doctor` runs, in order. Injectable so a throwing one can be driven without breaking a tree. */
const DEFAULT_STEPS = [checkPrimaryCheckoutMark, checkControlPlaneIsolation, checkCrossPackageDistribution,
  checkJudge, () => checkWorker(WORKERS_ENV), () => checkDatasetPages(datasetDirectory()),
  () => checkRunState(datasetDirectory())];

/**
 * Only when RUN, never on import.
 *
 * Every check here probes something real -- it spawns the Python scorer, polls each worker's `/health`,
 * looks for strays on the pages port and reads the run's progress file -- and then calls `process.exit`.
 * So importing this file ran the whole diagnostic against the fleet and then terminated the IMPORTING
 * process with doctor's verdict.
 *
 * A brace-depth scan for dangerous calls at module scope reports this file CLEAN, because the work is one
 * call deeper inside `checkJudge`/`checkWorker`/`checkDatasetPages`. Indirection is that check's blind
 * spot, which is why these guards were placed by reading each file rather than by running a tool over them.
 *
 * REALPATH'D: `import.meta.url` is resolved through symlinks by Node's ESM loader and `process.argv[1]`
 * is not, so a bin reached via its `.bin` symlink (which is how npm always installs one) mismatched here
 * and this guard silently read false — the tool loaded, did nothing, and exited 0. `/var` and `/tmp` are
 * themselves symlinks on macOS, so this fired every time. Same defect, same fix, as `cli.ts`'s `isProgram`.
 */
async function main() {
  process.exit(await doctorRun());
}

/**
 * The whole run, as a function of its steps and its streams, returning an exit code.
 *
 * @param [dependencies] what to use instead of this command's own steps, streams and directory
 * @returns
 */
async function doctorRun(dependencies: DoctorRunDependencies = {}): Promise<number> {
  return runDoctor(dependencies, { steps: DEFAULT_STEPS, json: IS_JSON_OUT, runsDir: runsDirectoryFor });
}

export {
  checkControlPlaneIsolation, checkCrossPackageDistribution as checkCrossPackageDist, checkJudge, checkPrimaryCheckoutMark,
  doctorRun, runsDirectoryFor as runsDirFor, scorerWeightsFor,
};
export { checkoutRootFor, missingExportTargets, resolvesToThisCheckout } from "./doctor/distribution-targets.ts";
export { fleetAgreementLine } from "./doctor/fleet-agreement.ts";
export { workerControlFix } from "./doctor/local-pool.ts";
export { addCheck, allChecks, gatingChecks, readyFrom, recordedChecks } from "./doctor/recorder.ts";
export { errorDocument, isRunnableCommand, nextCommand } from "./doctor/report.ts";

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
