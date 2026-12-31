/**
 * On-demand lifecycle for the local UTM worker VM.
 *
 * A Windows guest is never really idle -- Defender, Update and the search indexer keep it
 * busy -- so leaving one running between captures costs the host real CPU. Cold start is
 * cheap enough (12-15s to /health, measured) that starting it per run and shutting it down
 * afterwards is the better trade.
 *
 * The default is to LEAVE THE VM AS FOUND, which needs no configuration to do the right
 * thing: a VM that was stopped gets stopped again, a paused one gets re-paused, and one you
 * had already started yourself is left alone. That last case matters -- a run must never
 * shut down a VM somebody else is using.
 *
 * Everything UTM-specific lives in `local-worker/worker-ctl.sh` in this package (`json` emits the
 * state this module reads). Nothing here knows about utmctl, bundles or bookmarks.
 */
import { inventoryWorkerUrls } from "./fleet-env.ts";
import { hostAddressFor } from "./host-address.ts";
import type { AfterRun, LeaseRequest, LeaseWorkerDependencies, VmStatus, WorkerLease } from "./local-vm.types.ts";
import { warnUtmDeprecated } from "./local-vm/utm-deprecated.ts";
import { CTL, ctl, LIFECYCLE_TIMEOUT_MS, restoreAction, STATUS_TIMEOUT_MS } from "./local-vm/worker-ctl.ts";

export { hostAddressForWorker } from "./host-address.ts";
export { guestReachableUrl } from "./local-vm/guest-address.ts";
export { leaseWorkerPool } from "./local-vm/pool.ts";

/** Where a hand-started worker on this machine has always lived. */
export const DEFAULT_WORKER = "http://localhost:8765";

const AFTER_RUN_VALUES: AfterRun[] = ["restore", "stop", "pause", "leave"];

export function isAfterRun(v: string): v is AfterRun {
  return (AFTER_RUN_VALUES as string[]).includes(v);
}

/**
 * Decide what to capture against, in priority order:
 *
 *   1. A worker the caller named is used as-is. Naming one is a statement that you are
 *      managing it yourself, so the VM lifecycle is never touched.
 *   2. Otherwise, `inventory.yml`'s bare-metal fleet — always-on boxes, so there is no VM
 *      lifecycle to run: the first declared worker is leased with a no-op release.
 *   3. Otherwise, a registered local UTM VM is started on demand and released afterwards.
 *   4. Otherwise, the historical default, so a hand-run worker on this machine still works.
 *
 * FOUND 2026-09-06 (`docs/backlog.md` §8): this used to go straight from (1) to (3), never
 * reading the inventory at all -- so a checkout WITH a bare-metal fleet declared and a UTM guest
 * still registered (the ordinary state of a Mac that used to run the deprecated pool) leased the
 * VM by default, exactly the wrong turn CLAUDE.md already records costing a capture-path change:
 * "a deprecated path that is still the first one documented is not deprecated". `resolveWorkerPool`
 * (`fleet-env.mjs`) already had the corrected order for the POOL case; this brings the single-worker
 * case into line, and `worker-precedence.test.ts` is what is supposed to keep them there.
 *
 * Step 2 costs nothing and throws nothing for anyone without an `inventory.yml` -- a public
 * consumer who installs this package -- because `inventoryWorkerUrls()` already treats an absent
 * or unparsable file as "no fleet declared here" and returns `[]`. So the fall-through to (3) and
 * (4) is byte-for-byte what it was before this change for that consumer; only a checkout that
 * DECLARES a fleet sees new behaviour, and it sees the behaviour `doctor` and `worker:code`
 * already assumed it had.
 *
 * A11Y_LOCAL_VM=0 skips step 3 for anyone who wants the pre-inventory local-VM behaviour back --
 * unchanged in what it does, moved because inventory now sits ahead of it.
 *
 * Shared by every entry point that needs a worker, so the priority order cannot drift
 * between them.
 *
 * `deps` is the injection seam: real callers get the real inventory reader and the real (shells
 * out to `utmctl`) VM lookup, and a test supplies fakes for both, so the precedence can be proven
 * without a filesystem `inventory.yml` or a UTM install. Called as `deps.inventory?.() ?? inventoryWorkerUrls()`
 * rather than resolved into a local first — deliberately, so `inventoryWorkerUrls(` and `findLocalVm(`
 * both appear as real CALLS at the exact decision point, which is what lets `worker-precedence.test.ts`
 * read this function's actual order rather than only the shape of its signature.
 *
 * The trailing slash is stripped here, once, so no caller has to remember that `${worker}/capture` would
 * otherwise produce a double slash. The local VM is reached only with no explicit worker and no
 * inventory.yml entry — architecture-audit.md §8's own finding: that fallback IS the deprecated path being
 * the CLI's default. Warned, not refused, because deleting it is a separate proposal and some machines
 * still only have a UTM guest to reach. Warned only once a VM exists: the notice says this run "manages a
 * local UTM worker VM", which is false on a machine with none, and the stranger running the published
 * `npx a11ign` is that machine (#3219).
 *
 * @param request what the caller asked for
 * @param request.worker a worker the caller named, or null
 * @param request.after what to do with a local VM once the run finishes
 * @param [dependencies] stand-ins for the two places a worker is looked for
 */
export async function leaseWorker(request: LeaseRequest, dependencies: LeaseWorkerDependencies = {}): Promise<WorkerLease> {
  const { worker, after } = request;
  if (worker) return standingLease(worker.replace(/\/$/, ""), "explicit");
  const fleet = dependencies.inventory ? dependencies.inventory() : inventoryWorkerUrls();
  if (fleet.length > 0) return standingLease(fleet[0].replace(/\/$/, ""), "inventory.yml");
  if (process.env.A11Y_LOCAL_VM === "0") return standingLease(DEFAULT_WORKER, "default");
  const vm = dependencies.findLocalVm ? await dependencies.findLocalVm() : await findLocalVm();
  if (!vm) return standingLease(DEFAULT_WORKER, "default");
  warnUtmDeprecated("this run (no worker named, no fleet configured)");
  return acquireLocalWorker(vm, after);
}

/** A lease on a `worker` that nothing here started, found by `source`, so there is nothing to put back. */
function standingLease(worker: string, source: WorkerLease["source"]): WorkerLease {
  return { worker, source, release: async () => {} };
}

/**
 * The registered local VM, or null when there is nothing to manage: not macOS, no UTM, no
 * VM registered under that name, or duplicate registrations (worker-ctl refuses to guess
 * between those rather than risk acting on the wrong one).
 */
export async function findLocalVm(): Promise<VmStatus | null> {
  if (process.platform !== "darwin") return null;
  return askForLocalVm();
}

/**
 * Absence is the normal case for anyone without a local VM, so a failed lookup leaves a debug
 * breadcrumb rather than a warning -- but never a silent catch.
 */
async function askForLocalVm(): Promise<VmStatus | null> {
  try {
    return JSON.parse(await ctl(["json"], STATUS_TIMEOUT_MS)) as VmStatus;
  } catch (error) {
    if (process.env.A11Y_DEBUG_VM) {
      process.stderr.write(`local VM lookup failed (continuing without one): ${(error as Error).message}\n`);
    }
    return null;
  }
}

/**
 * Start (or resume) the local VM, returning its worker URL and the matching cleanup.
 * Throws if the VM never becomes healthy -- there is no point judging a capture that could
 * not happen.
 *
 * @param vm the VM as it was found
 * @param after what to do with it once the run finishes
 */
export async function acquireLocalWorker(vm: VmStatus, after: AfterRun): Promise<WorkerLease> {
  const stateBefore = vm.state;
  await bringUp(vm);
  const ready = await findLocalVm();
  if (!ready?.healthy || !ready.ip) {
    throw new Error(`Local worker VM '${vm.name}' did not become healthy. Check it directly: ${CTL} status`);
  }
  return localLease(ready, () => releaseOrWarn(after, stateBefore));
}

/** The lease on a VM that answered as healthy, at the address `ready` reports; `release` puts it back. */
function localLease(ready: VmStatus, release: WorkerLease["release"]): WorkerLease {
  return { worker: `http://${ready.ip}:${ready.port}`, source: "local-vm", hostAddress: hostAddressFor(ready.ip), release };
}

async function bringUp(vm: VmStatus) {
  if (vm.state === "started" && vm.healthy) {
    process.stderr.write(`Using the running local worker VM '${vm.name}' at ${vm.ip}\n`);
    return;
  }
  process.stderr.write(`Local worker VM '${vm.name}' is ${vm.state}; bringing it up ...\n`);
  process.stderr.write(await ctl(["up"], LIFECYCLE_TIMEOUT_MS));
}

/**
 * Report and move on. The run's verdict is the product; a VM left running is a resource leak the user can
 * fix with one command, not a reason to fail the run.
 *
 * @param after what was asked for once the run finishes
 * @param stateBefore the state the VM was found in
 */
async function releaseOrWarn(after: AfterRun, stateBefore: string) {
  try {
    await releaseVm(after, stateBefore);
  } catch (error) {
    process.stderr.write(`WARNING: could not release the local worker VM: ${(error as Error).message}\n`);
  }
}

/**
 * Another run may have started a capture while ours was finishing. Shutting the guest down underneath it
 * would look exactly like a worker crash, so this stands down instead.
 *
 * @param action what was asked for once the run finishes
 * @param stateBefore the state the VM was found in
 */
async function releaseVm(action: AfterRun, stateBefore: string): Promise<void> {
  const resolved = action === "restore" ? restoreAction(stateBefore) : action;
  if (resolved === "leave") return;
  const now = await findLocalVm();
  if (now?.busy) {
    process.stderr.write(`worker is busy with another capture; leaving the VM ${now.state}\n`);
    return;
  }
  process.stderr.write(`${resolved === "pause" ? "Pausing" : "Shutting down"} the local worker VM ...\n`);
  await ctl([resolved], LIFECYCLE_TIMEOUT_MS);
}
