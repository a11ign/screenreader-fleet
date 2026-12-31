// @ts-check
/**
 * Run by `packages/guards/src/isolation-gate.mjs` from a throwaway directory OUTSIDE this repository, against the
 * installed tarball.
 *
 * It cannot start a VM — that needs UTM, a built Windows guest and ~8 GB. What it CAN prove is the thing that
 * actually broke during this extraction: that the provisioning scripts are IN the tarball and are found
 * relative to the MODULE. `doctor.mjs` resolved them as `../scripts/local-worker/...`, which was right while it
 * lived in `scripts/` and silently wrong afterwards — it then reported "no local VM tooling here" on a host
 * with three registered VMs, which reads as a broken environment rather than a broken path.
 *
 * The `.sh` payload is checked for its executable bit: it is exactly what a `files` allow-list drops, and a
 * shipped-but-not-executable script fails in a confusing way — the caller sees EACCES, not "we forgot the
 * mode bit".
 */
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { chdir } from "node:process";

import { DEFAULT_WORKER, fleetScriptPaths,isAfterRun, leaseWorker, leaseWorkerPool } from "@a11ign/screenreader-fleet";
import { availableHostMemoryMb, workersHostCanRun } from "@a11ign/screenreader-fleet/capacity";
import { assessWorker } from "@a11ign/screenreader-fleet/health";

const exported = { leaseWorker, leaseWorkerPool, isAfterRun, fleetScriptPaths, assessWorker, availableHostMemoryMb, workersHostCanRun };
for (const [name, value] of Object.entries(exported)) {
  assert.equal(typeof value, "function", `${name} should be callable`);
}
assert.match(DEFAULT_WORKER, /^https?:\/\//, `DEFAULT_WORKER should be a URL, got ${DEFAULT_WORKER}`);
assert.equal(isAfterRun("stop"), true);
assert.equal(isAfterRun("nonsense"), false, "isAfterRun must reject as well as accept");

const scripts = scriptsFoundFromElsewhere();
assert.ok(statSync(scripts.workerCtl).mode & 0o111, "worker-ctl.sh shipped without an executable bit");

if (process.platform === "darwin") {
  checkCapacityRead();
} else {
  declineCapacityRead();
}

/** Resolved from a different cwd than the one we started in, because that is the failure mode. */
function scriptsFoundFromElsewhere() {
  chdir("/");
  const found = fleetScriptPaths();
  for (const [name, path] of Object.entries(found)) assertShipped(name, path);
  return found;
}

function assertShipped(name: string, path: string) {
  assert.ok(isAbsolute(path), `${name} must be absolute, got ${path}`);
  assert.ok(existsSync(path), `${name} is missing from the tarball: ${path}`);
}

/**
 * LAST, and only on macOS. The capacity read is real and macOS-specific by design: the fleet drives UTM, and
 * it must never be `os.freemem()` — that reported 402 MB on a host with ~12 GB to give, because macOS counts
 * compressed and inactive pages as used, and a cap built on it would refuse to start any worker at all.
 *
 * `assert.ok` NARROWS and `assert.equal(typeof ...)` does not, which is why this read as a type error the
 * moment the file entered the program. The two failures stay separate: null means `vm_stat` gave nothing
 * readable, zero means it answered and the host has nothing -- different faults, different messages.
 */
function checkCapacityRead() {
  const availableMb = availableHostMemoryMb();
  assert.ok(availableMb !== null, "availableHostMemoryMb() returned null — vm_stat produced nothing readable");
  assert.ok(availableMb > 0, `expected a positive memory reading, got ${availableMb}`);

  console.log(`@a11ign/screenreader-fleet works when installed: ${Object.keys(scripts).length - 1} provisioning `
    + `scripts present, ${availableMb} MB readable`);
}

/**
 * Reported as a platform limit rather than asserted, matching `nvda-worker`'s smoke test, which declines the
 * same way when there is no screen reader. Asserting here failed on the Linux control plane with a bare
 * `AssertionError` — and because `gate:isolation` is the FIRST leg of `release:gate`, that stopped the chain
 * and every model-quality gate behind it silently never ran. A check that cannot run somewhere should say so.
 */
function declineCapacityRead() {
  console.error(`cannot verify the host-capacity read on ${process.platform}: it is macOS-specific by design, `
    + "because the fleet drives UTM. Every tarball and resolution check above passed. Run the gate on macOS.");
  process.exitCode = 3;
}
