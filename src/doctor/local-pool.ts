import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

import type { CommandFailure, PoolQuery, PoolVm, WorkerControlFixResult } from "../doctor.types.ts";
import { fleetScriptPaths } from "../fleet-scripts.ts";
import { checkFleetConsistency } from "./fleet-agreement.ts";
import { checkHostCapacity } from "./host-memory.ts";
import { addCheck as add } from "./recorder.ts";
import { checkDegradedWorkers, probeAll } from "./worker-probe.ts";

const run = promisify(execFile);

/**
 * The lifecycle script ships beside `doctor` in the fleet package. It was `../scripts/local-worker/...`,
 * resolved from the command's module — correct while doctor lived in `scripts/`, and silently wrong the
 * moment it moved: doctor then reported "no local VM tooling here" on a host with three registered VMs,
 * which reads as a broken environment rather than a broken path.
 */
export const WORKER_CTL = fleetScriptPaths().workerCtl;

/** The deprecated local UTM pool: what `worker-ctl.sh pool` reports, then the same diagnostics a fleet gets. */
export async function checkLocalPool() {
  const query = await queryPool();
  if ("failure" in query) {
    return add("worker", false, `could not query the local pool (${query.failure})`,
      workerControlFix(query.failure));
  }
  await checkRegisteredPool(query.pool);
}

async function checkRegisteredPool(pool: PoolVm[]) {
  if (pool.length === 0) {
    return add("worker", false, "no worker VM registered",
      "UTM has no registered worker VM; re-register an existing a11y-worker*.utm bundle, or build one from docs/getting-started.md");
  }
  reportPoolState(pool);
  await diagnosePool(pool);
}

async function queryPool(): Promise<PoolQuery> {
  try {
    return { pool: JSON.parse(await shell(WORKER_CTL, ["pool"], 90_000)) as PoolVm[] };
  } catch (error) {
    return { failure: commandError(error) };
  }
}

async function shell(command: string, arguments_: string[], timeout = 30_000) {
  const { stdout } = await run(command, arguments_, { timeout, encoding: "utf8" });
  return stdout.trim();
}

function commandError(error: unknown) {
  const failure = (error ?? {}) as CommandFailure;
  const observed = [failure.stderr, failure.stdout, failure.message]
    .map((value) => String(value ?? "").trim())
    .find(Boolean) || "unknown command failure";
  return observed.replaceAll(/\s+/g, " ").slice(0, 400);
}

/**
 * A VM that is RUNNING but not answering is a genuine fault. One that is stopped is not.
 *
 * @param pool every registered VM
 */
function reportPoolState(pool: PoolVm[]) {
  const healthy = pool.filter((vm) => vm.healthy);
  const brokenlyRunning = pool.filter((vm) => vm.state === "started" && !vm.healthy);
  const summary = summaryOf(pool);
  if (brokenlyRunning.length > 0) {
    reportSilentVms(summary, brokenlyRunning);
  } else if (healthy.length > 0) {
    add("worker", true, `${healthy.length}/${pool.length} ready — ${summary}`);
  } else {
    add("worker", true, `${pool.length} worker(s), all stopped — a run starts them automatically (${summary})`);
  }
}

function summaryOf(pool: PoolVm[]): string {
  return pool.map((vm) => `${vm.name}=${vm.healthy ? vm.ip : vm.state}`).join(" ");
}

function reportSilentVms(summary: string, silent: PoolVm[]) {
  add("worker", false, `${summary} — ${silent.map((vm) => vm.name).join(", ")} running but not answering`,
    `Start-ScheduledTask -TaskName a11ysrv on that guest, or ${WORKER_CTL} stop && ${WORKER_CTL} up`);
}

/**
 * Same shape as a configured fleet, so the diagnostics have ONE implementation. They were pure functions over
 * /health JSON that only the UTM branch could reach, which meant a bare-metal fleet -- the direction this
 * project is going -- got neither.
 *
 * @param pool every registered VM
 */
async function diagnosePool(pool: PoolVm[]) {
  const reachable = pool.filter((vm) => vm.healthy && vm.ip)
    .map((vm) => ({ name: vm.name, url: `http://${vm.ip}:${vm.port}` }));
  const probed = await probeAll(reachable);
  await checkDegradedWorkers(probed);
  checkFleetConsistency(probed, pool.length);
  checkHostCapacity(pool);
  checkPoolContention(pool);
}

/**
 * #1059: no `fix`, because waiting is not a command. The advice is a note and `next_command` is null.
 *
 * @param pool every registered VM
 */
function checkPoolContention(pool: PoolVm[]) {
  const busy = pool.filter((vm) => vm.busy);
  if (busy.length > 0) {
    add("contention", false, `${busy.map((vm) => vm.name).join(", ")} busy with a capture — another shell or agent is using the pool`,
      { fix: null, note: "wait for it, or you will both see the other's restarts as breakage" });
  }
}

/**
 * The remedy for a failed local-pool query, as a runnable command plus the advice that is not one.
 *
 * #1059: THE DEPRECATION REFUSAL GETS THE FLEET, NOT THE SCRIPT THAT JUST REFUSED. `worker-ctl.sh` refuses
 * on a machine the deprecation is aimed at and says so -- *"Capture on the bare-metal fleet instead:
 * npm run fleet:status"* -- and the `fix:` line beside it said to re-run the script. **Following it
 * exactly reproduces the refusal**, which is the one thing a refusal must never do, and it contradicted
 * the message printed directly above it.
 *
 * The deprecation is matched by its REFUSAL rather than the script's name, because the same script
 * succeeds under `A11Y_LOCAL_VM=1` and that is a different situation with a different remedy.
 *
 * @param observed what the failed command said
 * @returns
 */
export function workerControlFix(observed: string): WorkerControlFixResult {
  if (/DEPRECATED|refusing: set A11Y_LOCAL_VM/i.test(observed)) return fleetInstead();
  if (/no VM named|no worker VM registered/i.test(observed)) {
    return { fix: `${WORKER_CTL} pool`,
      note: "UTM has no registered worker VM; re-register the existing a11y-worker*.utm bundles in UTM first" };
  }
  return localPoolRetry();
}

function fleetInstead(): WorkerControlFixResult {
  return {
    fix: "pnpm run fleet:status",
    note: "the local UTM VM path is deprecated and refused to run; capture on the bare-metal fleet. "
      + `To use the deprecated local VM anyway: A11Y_LOCAL_VM=1 ${WORKER_CTL} pool`,
  };
}

function localPoolRetry(): WorkerControlFixResult {
  return existsSync("/Applications/UTM.app")
    ? { fix: `${WORKER_CTL} pool`, note: "unlock the Mac first if it is locked" }
    : { fix: `${WORKER_CTL} pool`, note: "this launches UTM if it is installed" };
}
