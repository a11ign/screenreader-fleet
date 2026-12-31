/**
 * Calls into `local-worker/worker-ctl.sh`, which holds everything UTM-specific, and the one rule about
 * which of its actions puts a VM back.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { fleetScriptPaths } from "../fleet-scripts.ts";
import type { AfterRun } from "../local-vm.types.ts";

const execFileAsync = promisify(execFile);

/**
 * Relative to the package's modules, not the process cwd: `npm run` happens to start in the repo
 * root, but a direct `tsx src/cli.ts` from elsewhere would not.
 */
export const CTL = fleetScriptPaths().workerCtl;

export const STATUS_TIMEOUT_MS = 30_000;
/**
 * Generous on purpose: `up` boots Windows, waits for auto-logon and then polls /health,
 * and worker-ctl gives that 180s of its own before giving up.
 */
export const LIFECYCLE_TIMEOUT_MS = 300_000;

/**
 * Runs one `worker-ctl.sh` command and returns what it printed.
 *
 * @param arguments_ the command and its arguments
 * @param timeoutMs how long it may take
 * @param [vmName] the VM it is about, where that is not the script's default
 */
export async function ctl(arguments_: string[], timeoutMs: number, vmName?: string): Promise<string> {
  const environment = vmName ? { ...process.env, A11Y_VM_NAME: vmName } : process.env;
  const { stdout } = await execFileAsync(CTL, arguments_, { timeout: timeoutMs, encoding: "utf8", env: environment });
  return stdout;
}

/** Which lifecycle action returns the VM to `stateBefore`. */
export function restoreAction(stateBefore: string): AfterRun {
  if (stateBefore === "started") return "leave";
  if (stateBefore === "paused") return "pause";
  return "stop";
}
