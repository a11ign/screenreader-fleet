import type { PoolVm } from "../doctor.types.ts";
import { availableHostMemoryMb, workersHostCanRun } from "../host-capacity.ts";
import { addCheck as add } from "./recorder.ts";

/**
 * Can this host actually hold the pool it has registered?
 *
 * Not a fault, and never a FAIL: a capped pool runs fine, just narrower. It is reported because the
 * alternative is invisible. Three guests on this 36 GB Mac made every capture 1.6x slower than one
 * and produced mute-NVDA failures, and from outside that reads as "the workers are degrading" rather
 * than "the host is out of memory" — which is exactly how it was misread for a day.
 *
 * Guests already up have paid for their memory and are not counted in the available figure, so they are
 * added back — otherwise a running worker makes the host look smaller than it is.
 *
 * @param pool every registered VM
 */
export function checkHostCapacity(pool: PoolVm[]) {
  const availableMb = availableHostMemoryMb();
  if (availableMb === null || pool.length === 0) return;
  const running = pool.filter((vm) => vm.state === "started").length;
  const poolSize = pool.length;
  const limit = workersHostCanRun({ availableMb, alreadyRunning: running });
  const detail = `~${availableMb} MB available — room for ${Math.min(limit, poolSize)} of ${poolSize} worker(s)`;
  add("host memory", true, limit >= poolSize
    ? detail
    : `${detail}; the rest stay stopped so the run does not swap (override: A11Y_MAX_WORKERS)`);
}
