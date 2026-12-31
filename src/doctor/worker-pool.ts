import { existsSync } from "node:fs";

import { namedInventoryWorkers } from "../fleet-env.ts";
import type { WithNameUrl } from "../fleet-env.types.ts";
import { checkConfiguredFleet } from "./configured-fleet.ts";
import { checkLocalPool, WORKER_CTL } from "./local-pool.ts";
import { addCheck as add } from "./recorder.ts";

/**
 * Workers, as a POOL, and with the right idea of what "ready" means.
 *
 * This check used to look at one VM and fail if it was not started. That was true before runs
 * managed the VM themselves; now a stopped worker is the correct resting state -- a run starts
 * what it needs and puts it back afterwards -- so reporting it as FAIL told an agent the
 * environment was broken when it was idle. One did exactly that: it went hunting for a
 * decommissioned worker on another host and then reached for the UTM GUI.
 *
 * Ready means "a run can proceed", not "everything is already running".
 *
 * THE INVENTORY IS A FLEET, and `doctor` could not see one. It resolved A11Y_WORKERS, then the local UTM
 * pool, then gave up — so on a Mac with any registered VM it reported the DEPRECATED local guests and never
 * `inventory.yml`, which every other fleet command treats as the source of truth. Measured 2026-08-29 on
 * one machine, at one moment: `doctor` said "2 worker(s), all stopped — READY" while `worker:code` said
 * "checking 5 worker(s) from inventory.yml" and `fleet:status` showed those five busy with a corpus run.
 * Its `next_command` said `training:capture`, which would have captured on the wrong machines.
 *
 * THE INVENTORY WINS OUTRIGHT. The local UTM pool is deprecated — it was a testing arrangement — so it
 * is a fallback for a machine with no inventory, never a contender with one. Anything else reproduces
 * the divergence above on any developer Mac that still has a bundle registered.
 *
 * @param configured the workers A11Y_WORKERS or A11Y_WORKER name
 */
export async function checkWorker(configured: WithNameUrl[]) {
  if (configured.length > 0) return checkConfiguredFleet(configured);
  const inventory = namedInventoryWorkers();
  if (inventory.length > 0) return checkConfiguredFleet(inventory);
  if (process.platform !== "darwin" || !existsSync(WORKER_CTL)) {
    return add("worker", false, "no A11Y_WORKERS set, no inventory.yml fleet, and no local VM tooling here",
      "set A11Y_WORKERS=http://host:8765[,http://host2:8765], or see docs/getting-started.md");
  }
  await checkLocalPool();
}
