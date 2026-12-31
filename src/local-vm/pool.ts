/** The local UTM VMs leased together: which of them to run, starting them, and putting each one back. */
import { availableHostMemoryMb, capacityReason, workersHostCanRun } from "../host-capacity.ts";
import type { AfterRun, ChooseRunnableWorkersResult, PoolLease, VmStatus } from "../local-vm.types.ts";
import { hostAddressFor } from "./guest-address.ts";
import { warnUtmDeprecated } from "./utm-deprecated.ts";
import { ctl, LIFECYCLE_TIMEOUT_MS, restoreAction, STATUS_TIMEOUT_MS } from "./worker-ctl.ts";

/**
 * Lease every local worker VM: start what is not running, and put each one back afterwards.
 *
 * This exists because the pool path used to hand back a no-op release, so a pooled run left
 * every VM running indefinitely — which is precisely the cost the single-worker lease was
 * written to avoid, reintroduced the moment pooling became the normal way to run.
 *
 * Per-VM restore, not a blanket stop: a VM you had already started stays started, exactly as
 * in the single-worker case. A long dataset run must not shut down a worker somebody else is
 * using, and with a pool that is likelier, not less.
 *
 * @param after what to do with each VM once the run finishes
 * @returns null when there is at most one VM, which is the single-worker path's job
 */
export async function leaseWorkerPool(after: AfterRun): Promise<PoolLease | null> {
  warnUtmDeprecated("the local UTM worker pool");
  const pool = await findLocalPool();
  if (pool.length < 2) return null;

  const chosen = chooseAndAnnounce(pool);
  const before = new Map(pool.map((vm) => [vm.name, vm.state]));
  for (const vm of chosen) await startUnlessUp(vm);
  const ready = await readyAmong(chosen);

  return poolLease(ready, () => releasePool(ready, after, before));
}

/** The lease on the `ready` VMs, which `release` puts back. */
function poolLease(ready: VmStatus[], release: PoolLease["release"]): PoolLease {
  return { workers: ready.map((vm) => `http://${vm.ip}:${vm.port}`), hostAddress: hostAddressFor(ready[0].ip), release };
}

function chooseAndAnnounce(pool: VmStatus[]) {
  const { chosen, note } = chooseRunnableWorkers(pool);
  if (note) process.stderr.write(note + "\n");
  return chosen;
}

/**
 * Which registered VMs should actually be running for this run?
 *
 * The pool used to start all of them. Three guests on a 36 GB host made every capture 1.6x slower
 * than one, and caused mute-NVDA failures, because the guests were swapped out from under NVDA — so
 * "how many VMs exist" was the wrong question and "how much memory is there" is the right one.
 *
 * Already-running VMs are preferred over stopped ones: starting a guest in order to leave a running
 * one idle is pure churn. Note that a VM someone else has already started is never stopped here — it
 * is simply not used — because a run must not shut down a worker it did not start.
 *
 * @param pool every local worker VM
 */
function chooseRunnableWorkers(pool: VmStatus[]): ChooseRunnableWorkersResult {
  const availableMb = availableHostMemoryMb();
  const running = pool.filter((vm) => vm.state === "started");
  const limit = configuredWorkerLimit()
    ?? workersHostCanRun({ availableMb, alreadyRunning: running.length });
  if (limit >= pool.length) return { chosen: pool, note: null };
  const chosen = [...running, ...pool.filter((vm) => vm.state !== "started")].slice(0, limit);
  return { chosen, note: capacityReason({ limit, wanted: pool.length, availableMb }) };
}

/** A11Y_MAX_WORKERS wins over the measurement: the operator may know something we cannot measure. */
function configuredWorkerLimit(): number | null {
  const configured = Number(process.env.A11Y_MAX_WORKERS);
  return Number.isFinite(configured) && configured > 0 ? configured : null;
}

async function startUnlessUp(vm: VmStatus) {
  if (vm.state === "started" && vm.healthy) return;
  process.stderr.write(`Local worker '${vm.name}' is ${vm.state}; bringing it up ...\n`);
  await tryToStart(vm.name);
}

/**
 * One sick VM must not cancel the run. This threw and killed a resume outright while two other
 * workers sat ready: a guest wedged in "stopping" failed `up`, the exception escaped the lease,
 * and 1,000 cases went nowhere. Bringing up a pool is best-effort per member -- the readiness
 * filter is what decides who actually takes work, and it already fails loudly if nobody does.
 *
 * @param vmName the VM to bring up
 */
async function tryToStart(vmName: string) {
  try {
    await ctl(["up"], LIFECYCLE_TIMEOUT_MS, vmName);
  } catch (error) {
    process.stderr.write(
      `Local worker '${vmName}' would not come up (${(error as Error).message.split("\n", 1)[0]}); ` +
      "continuing without it\n",
    );
  }
}

/**
 * Only workers we CHOSE, even if a VM we declined is up and healthy: taking work to a guest the
 * capacity check excluded would defeat the check, and it may belong to somebody else's run.
 *
 * @param chosen the VMs this run set out to use
 */
async function readyAmong(chosen: VmStatus[]) {
  const chosenNames = new Set(chosen.map((vm) => vm.name));
  const pool = await findLocalPool();
  const ready = pool.filter((vm) => vm.healthy && vm.ip && chosenNames.has(vm.name));
  if (ready.length === 0) throw new Error("no local worker became healthy; check: worker-ctl.sh pool");
  announcePool(ready, chosen.length);
  return ready;
}

/**
 * Never silent: a run that quietly used two of three workers looks like an unexplained slowdown.
 *
 * @param ready the VMs taking work
 * @param chosenCount how many this run set out to use
 */
function announcePool(ready: VmStatus[], chosenCount: number) {
  const missing = chosenCount - ready.length;
  if (missing > 0) {
    process.stderr.write(`${missing} of ${chosenCount} local workers are unavailable; running on the rest\n`);
  }
  process.stderr.write(`Pool of ${ready.length}: ${ready.map((v) => v.name).join(", ")}\n`);
}

async function releasePool(ready: VmStatus[], after: AfterRun, before: Map<string, string>) {
  for (const vm of ready) {
    const action = after === "restore" ? restoreAction(before.get(vm.name) ?? "stopped") : after;
    if (action !== "leave") await releaseMember(vm.name, action);
  }
}

/**
 * One VM failing to stop must not strand the others.
 *
 * @param vmName the VM to put back
 * @param action the `worker-ctl.sh` command that does it
 */
async function releaseMember(vmName: string, action: AfterRun) {
  try {
    await stopUnlessBusy(vmName, action);
  } catch (error) {
    process.stderr.write(`WARNING: could not ${action} '${vmName}': ${(error as Error).message}\n`);
  }
}

/**
 * Checked per VM: another run may have picked this one up while ours was finishing.
 *
 * @param vmName the VM to put back
 * @param action the `worker-ctl.sh` command that does it
 */
async function stopUnlessBusy(vmName: string, action: AfterRun) {
  const pool = await findLocalPool();
  const now = pool.find((v) => v.name === vmName);
  if (now?.busy) {
    process.stderr.write(`'${vmName}' is busy with another capture; leaving it ${now.state}\n`);
    return;
  }
  process.stderr.write(`${action === "pause" ? "Pausing" : "Shutting down"} '${vmName}' ...\n`);
  await ctl([action], LIFECYCLE_TIMEOUT_MS, vmName);
}

/** Every local worker VM, whatever state each is in. */
async function findLocalPool(): Promise<VmStatus[]> {
  if (process.platform !== "darwin") return [];
  return askForLocalPool();
}

async function askForLocalPool(): Promise<VmStatus[]> {
  try {
    return JSON.parse(await ctl(["pool"], STATUS_TIMEOUT_MS)) as VmStatus[];
  } catch {
    return [];
  }
}
