// @ts-check
/**
 * Is a worker healthy, degraded, or unusable — from the vitals it reports.
 *
 * This exists because a guest whose NVDA was broken on **every single capture** sat in the pool at four
 * times the cost of its neighbours and nothing noticed. Measured, same page, same code, same moment:
 *
 *   worker 1   4 captures, 4 recoveries, 0 failures   nvdaStart 19.1s/capture   WALL 122.9s
 *   worker 2   9 captures, 0 recoveries, 0 failures   nvdaStart  0.0s/capture   WALL  40.6s
 *
 * Two things conspired to hide it. The worker's own retry absorbed every fault, so `failures` stayed 0
 * and the run's eviction rule — three consecutive FAILURES — could never fire. And wall-clock time only
 * said "slower", which I twice misattributed to Edge.
 *
 * So degradation is defined on the recovery RATE, not on failures. `recoveries` counts faults the worker
 * papered over for the caller, which makes it the one number that rises while everything still appears
 * to work.
 *
 * **Degraded workers keep taking work.** They are slow, not broken, and pulling one from a three-VM pool
 * costs more throughput than it saves. This mirrors the standard health-check split — a degraded service
 * returns 200 and is *surfaced* rather than restarted, because declaring degraded things unhealthy is how
 * you end up with nothing left to serve (Distributed Systems with Node.js, ch. 4).
 */

import type { AssessWorkerResult,AssessWorkerVitals, WorkerIsUsableHealth } from "./worker-health.types.ts";

/**
 * Can this worker take a capture right now? ONE definition, because there were four that disagreed.
 *
 * `ready` is about the ENVIRONMENT — Edge resolvable, ForegroundLockTimeout 0, the worker free — and a
 * worker reports `ready: false` while NVDA warms up after a boot, which is normal and self-correcting.
 *
 * The subtlety, and the reason this is `!== false` rather than `=== true`: **a worker predating the
 * field reports neither.** Treating absent as ready keeps an un-redeployed guest working instead of
 * stalling a run against it forever; staleness has its own detector in `npm run worker:code`. The
 * dataset runner got this right and said so. `repeat-capture.mjs` tested `health.ready` for truthiness
 * and `capture-real-pages.mjs` tested `=== true`, so both would have waited out their whole readiness
 * budget against a perfectly good older worker and then blamed the page.
 *
 * @param health the worker's `/health` body, or nothing when none was heard
 * @returns
 */
export function workerIsUsable(health: WorkerIsUsableHealth | null = null): boolean {
  if (!health) return false;
  return !health.busy && health.ready !== false;
}

/** Below this many captures the rate is noise: one recovery out of one capture is not a pattern. */
const MIN_CAPTURES_TO_JUDGE = 4;

/** Above this share of captures needing a recovery, the guest is not merely unlucky. */
const DEGRADED_RECOVERY_SHARE = 0.5;

/**
 * The verdict on one worker, from the share of its captures that needed a recovery. Recoveries are counted
 * per capture served, so the share can exceed nothing sensible above 1.
 *
 * @param vitals the counts the worker reports, or nothing from a worker that reports none
 * @returns
 */
export function assessWorker(vitals: AssessWorkerVitals | null = null): AssessWorkerResult {
  const recoveries = vitals?.recoveries ?? 0;
  const attempted = (vitals?.captures ?? 0) + (vitals?.failures ?? 0);
  if (attempted < MIN_CAPTURES_TO_JUDGE) {
    return { degraded: false, reason: null, recoveryShare: null };
  }
  const recoveryShare = recoveries / attempted;
  if (recoveryShare <= DEGRADED_RECOVERY_SHARE) {
    return { degraded: false, reason: null, recoveryShare };
  }
  return { degraded: true, recoveryShare, reason: degradedReason(recoveries, attempted) };
}

/**
 * What an operator is told about a degraded guest.
 *
 * @param recoveries how many captures needed one
 * @param attempted how many captures there were
 */
function degradedReason(recoveries: number, attempted: number): string {
  return `${recoveries} of ${attempted} captures needed a screen-reader recovery ` +
    `(${Math.round((recoveries / attempted) * 100)}%) — this guest's NVDA is failing and every capture pays for it. ` +
    "Reinstall NVDA or re-provision it (docs/nvda-worker-runbook.md); it is still serving, just slowly.";
}
