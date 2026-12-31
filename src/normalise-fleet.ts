// @ts-check
/**
 * Bring every local guest to the same baseline, elevated, and prove it took.
 *
 *   npm run fleet:normalise
 *
 * Fleet CONSISTENCY is the point, more than any individual setting. Measured today:
 * StartupBoostEnabled was 1 on two guests and 0 on a third, and Edge had auto-updated from 150 to 151
 * on one before the others. Two guests with different browser behaviour producing into one corpus is
 * the same class of problem as a mixed OS image -- the cache key cannot see it, and the evidence is
 * quietly heterogeneous.
 *
 * Runs src/guest/normalise-fleet.cmd on each guest through guest-run.mjs, which is the only
 * channel that can do elevated work on these VMs (see that file for why the obvious ones cannot).
 *
 * It takes no flags: it brings every local guest to one baseline. An unrecognised flag is otherwise IGNORED,
 * so it runs the default and reports success.
 *
 * The entry guard at the end is REALPATH'D, as `check-worker-code.ts`'s is: `import.meta.url` is resolved
 * through symlinks and `process.argv[1]` is not, and npm installs a bin as a `.bin` symlink, so the bare
 * comparison read false for `a11ign-normalise-fleet` and the command did nothing and exited 0.
 */
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { refuseUnknownFlags } from "./cli-flags.ts";
import { warnUtmDeprecated } from "./local-vm/utm-deprecated.ts";
import type { GuestPathsResult, WorkerVm } from "./normalise-fleet.types.ts";

export type { GuestPathsResult } from "./normalise-fleet.types.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "npm run fleet:normalise" });

const THIS_MODULE = fileURLToPath(import.meta.url);

/**
 * A SIBLING in this package, resolved from this module. It was the cwd-relative path `scripts/guest-run.mjs`,
 * which stopped existing when M8 moved the fleet tooling — and was only ever right when the cwd happened to be
 * the repo root. The extension is THIS module's own: `.ts` from `src` (`node src/normalise-fleet.ts`), `.mjs` once built into `dist`,
 * where no `.ts` ships (`a11ign-normalise-fleet` is that built file, so `./guest-run.ts` would name a file the tarball does not hold).
 */
const GUEST_RUN = fileURLToPath(new URL(`guest-run${extname(THIS_MODULE)}`, import.meta.url));

/**
 * Resolved from THIS module, never the cwd. It read `scripts/guest/normalise-fleet.cmd` -- a path the packages/ restructure moved and
 * nothing noticed, so `npm run fleet:normalise` was broken, and doctor printed it as the FIX for a failed consistency check. A path spelled
 * relative to the working directory breaks the moment anyone runs the command from somewhere else.
 *
 * `../src/guest/`, NOT `./guest/`: the `.cmd` is not JavaScript, so the build does not copy it into `dist` and it ships from `src`
 * (`files` names `src/guest`). From `src/normalise-fleet.ts` and from `dist/normalise-fleet.mjs` the two are one level below the package
 * root, which is what makes one spelling right for both; the same reason `fleet-scripts.ts` spells `../src/local-worker/`.
 */
const GUEST_SCRIPT = fileURLToPath(new URL("../src/guest/normalise-fleet.cmd", import.meta.url));

/** The two files this command hands to each guest, absolute: what `bins-published.test.ts` reads from `src` and from `dist`. */
export function guestPaths(): GuestPathsResult {
  return { guestRun: GUEST_RUN, script: GUEST_SCRIPT };
}

const run = promisify(execFile);
const UTMCTL = "/Applications/UTM.app/Contents/MacOS/utmctl";

/**
 * Only when RUN, never on import. Unguarded, importing this file SHELLED OUT to `utmctl list` and then
 * drove DISM across every registered guest -- so `node -e "import('./normalise-fleet.ts')"`, which
 * CLAUDE.md makes the only real check that this file still loads, normalised the fleet as a side effect.
 *
 * This file has already been broken once by a path that nothing exercised: it read
 * `scripts/guest/normalise-fleet.cmd`, which the packages/ restructure moved, and `npm run fleet:normalise`
 * stayed broken while `doctor` printed it as the FIX for a failed consistency check. The import check is
 * what catches that class, so it has to be safe to run.
 */
async function main() {
  warnUtmDeprecated("npm run fleet:normalise");
  const vms = await registeredWorkers();
  if (vms.length === 0) return refuseNoWorkers();
  report(vms.length, await normaliseEach(vms));
}

async function registeredWorkers(): Promise<WorkerVm[]> {
  const { stdout } = await run(UTMCTL, ["list"]);
  return stdout.split("\n").slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((columns) => columns.length >= 3 && columns[2].startsWith("a11y-worker"))
    .map((columns) => ({ uuid: columns[0], state: columns[1], name: columns[2] }));
}

function refuseNoWorkers() {
  process.stderr.write("no a11y-worker VMs registered\n");
  process.exitCode = 2;
}

/**
 * The names of the guests that failed. One at a time: three guests doing DISM and service work
 * simultaneously is exactly the disk contention this project spent a day diagnosing.
 *
 * @param vms every registered worker VM
 */
async function normaliseEach(vms: WorkerVm[]) {
  const failures: string[] = [];
  for (const vm of vms) {
    if (!(await normaliseGuest(vm.name))) failures.push(vm.name);
  }
  return failures;
}

/** Whether the guest `vmName` was normalised; a failure is printed, so the next guest still gets its turn. */
async function normaliseGuest(vmName: string) {
  try {
    process.stdout.write(await guestRunOutput(vmName));
    return true;
  } catch (error) {
    process.stdout.write(`==> ${vmName}: FAILED — ${(error instanceof Error ? error.message : String(error)).split("\n", 1)[0]}\n`);
    return false;
  }
}

async function guestRunOutput(vmName: string) {
  const { stdout } = await run("node", [GUEST_RUN, vmName, GUEST_SCRIPT, "--timeout=900"],
    { maxBuffer: 1 << 24 });
  return stdout;
}

/** How many of the `total` guests took the baseline, and which did not: the `failures`. */
function report(total: number, failures: string[]) {
  process.stdout.write(`\n${total - failures.length}/${total} guest(s) normalised` +
    (failures.length > 0 ? `; failed: ${failures.join(", ")}\n` : "\n"));
  process.stdout.write("Verify with: npm run doctor\n");
  if (failures.length > 0) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
