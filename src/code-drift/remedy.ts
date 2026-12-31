/** The deploy advice printed under a drift. Pure. */

/**
 * Name the deploy route that can actually reach these workers.
 *
 * Only bare-metal workers have one: they are git-cloned and deploy by pulling, through Ansible. The UTM route
 * (`a11ign-worker-deploy`, `utmctl file push` plus a `utmctl` reboot, keyed on a VM UUID) is gone: it pushed from the worker
 * package's `src`, which a built install does not have (#3765), and no fleet box was ever reachable by it.
 *
 * The utmctl advice was once printed unconditionally, including to a fleet of four mini PCs where none of it applies. Which
 * kind a worker is is not a guess: `inventory.yml` is the single source of truth for the bare-metal fleet (ADR 0012).
 *
 * Pure, and the bare-metal list is a parameter rather than a read, because a remedy that only appears when something is already
 * broken is one nobody sees until it matters: returning lines makes both branches assertable with nothing stale and no fleet.
 *
 * @param staleUrls the workers serving something else
 * @param bareMetalUrls the workers listed in `inventory.yml`
 */
export function remedyLines(staleUrls: string[], bareMetalUrls: string[]): string[] {
  const bareMetal = new Set(bareMetalUrls);
  const physical = staleUrls.filter((u) => bareMetal.has(u));
  const vms = staleUrls.filter((u) => !bareMetal.has(u));
  return [`\n${staleUrls.length} stale worker(s).`, ...bareMetalLines(physical.length), ...localVmLines(vms.length)];
}

function bareMetalLines(count: number) {
  if (count === 0) return [];
  return [`\n  ${count} in inventory.yml — bare metal, so they deploy by PULLING:`,
    "    npm run fleet:deploy",
    "  The UTM push (`a11ign-worker-deploy`) was removed and never reached these."];
}

function localVmLines(count: number) {
  if (count === 0) return [];
  return [`\n  ${count} not in inventory.yml — local VM(s). No command deploys to them any more`,
    "  (`a11ign-worker-deploy` was removed, #3765): re-provision the VM, or declare it in inventory.yml",
    "  so `npm run fleet:deploy` reaches it."];
}
