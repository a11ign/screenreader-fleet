import type { ProbedWorker } from "../doctor.types.ts";
import type { WithNameUrl } from "../fleet-env.types.ts";
import { checkFleetConsistency } from "./fleet-agreement.ts";
import { addCheck as add } from "./recorder.ts";
import { checkDegradedWorkers, probeAll } from "./worker-probe.ts";

/**
 * The fleet named by A11Y_WORKERS or the inventory: probe every one, report per worker, never fail on a
 * single loss.
 *
 * "Ready means a run can proceed" is this command's own rule, and for a fleet that means AT LEAST ONE
 * worker answering -- not all of them. The dispatcher already evicts a worker after three consecutive
 * failures and requeues its cases (capture-decisions.mjs), so one dead machine costs throughput, not
 * the run. Failing the whole check for it would tell an agent the environment is broken when nine
 * workers are sitting idle and ready, which is the exact mistake `checkWorker` describes for a stopped VM.
 *
 * ONE PROBE, PASSED DOWN. The diagnostics re-probed `/health` themselves, so `doctor` made three requests
 * per worker and the three sections could describe three different moments — a box that went busy or
 * unreachable between them was reported ready by one and silently skipped by the next.
 *
 * @param workers the fleet, by name and URL
 */
export async function checkConfiguredFleet(workers: WithNameUrl[]) {
  const probed = await probeAll(workers);
  const reachable = probed.filter((worker) => worker.health);
  if (reachable.length === 0) return reportNoneAnswering(workers, probed);
  reportReadiness(workers, probed);
  reportUnreachable(probed);
  await checkDegradedWorkers(probed);
  await checkFleetConsistency(probed, workers.length);
  checkFleetContention(reachable);
}

function reportNoneAnswering(workers: WithNameUrl[], probed: ProbedWorker[]) {
  add("worker", false, `${workers.length} configured, none answering — ${summaryOf(probed)}`,
    "check those machines are up and their a11ysrv task is running; "
    + `curl ${workers[0]?.url}/health from this host`);
}

/**
 * A worker that answers but is not ready is normal right after a boot and clears on its own -- /health's own
 * note says so -- which is why this reports the count rather than failing on it.
 *
 * @param workers the fleet as configured
 * @param probed what each answered
 */
function reportReadiness(workers: WithNameUrl[], probed: ProbedWorker[]) {
  const ready = probed.filter((worker) => worker.health?.ready);
  add("worker", true, `${ready.length}/${workers.length} ready — ${summaryOf(probed)}`);
}

function summaryOf(probed: ProbedWorker[]): string {
  return probed.map((worker) => `${worker.name}=${stateOf(worker)}`).join(" ");
}

function stateOf({ health }: ProbedWorker): string {
  if (!health) return "unreachable";
  if (health.busy) return "busy";
  return health.ready ? "ready" : "not-ready";
}

function reportUnreachable(probed: ProbedWorker[]) {
  const unreachable = probed.filter((worker) => !worker.health);
  if (unreachable.length > 0) {
    add("fleet reach", true, `${unreachable.length} not answering: ${unreachable.map((worker) => worker.name).join(", ")}`
      + " — the run will dispatch to the rest");
  }
}

/**
 * Contention only matters when there is nowhere left to dispatch. One busy worker in a fleet of ten is a run
 * in progress, not a conflict -- flagging it would make doctor fail during normal use.
 *
 * #1059: no `fix`, because waiting is not a command. The advice is a note and `next_command` is null.
 *
 * @param reachable the workers that answered
 */
function checkFleetContention(reachable: ProbedWorker[]) {
  if (reachable.length > 0 && reachable.every((worker) => worker.health?.busy)) {
    add("contention", false, `all ${reachable.length} reachable worker(s) busy — another run or agent has the fleet`,
      { fix: null, note: "wait for it, or you will both see the other's restarts as breakage" });
  }
}
