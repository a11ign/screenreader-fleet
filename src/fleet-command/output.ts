/** What `fleet:env` prints, built as strings. */
import type { FleetEnvironmentOutputOptions, FleetEnvironmentOutputResult, HostsOutOfCaptureSetResult } from "../fleet-env.types.ts";
import { CAPTURE_KEY } from "../inventory/declarations.ts";
import { DEFAULT_WORKER_PORT, hostsOutOfCaptureSet, workersFromInventory } from "../inventory/hosts.ts";

/**
 * What `fleet:env` prints, as data: `stdout` is what a shell reads, `stderr` is what the operator reads.
 *
 * `mode: "list"` is the WHOLE fleet, one URL per line, and leaves nobody out. The default is the capture
 * set as an `export`, and it NAMES every host it left out on stderr -- an omission with no line is a
 * machine nothing reports, which is the failure `fleet-env.ts` is about. stderr, because stdout is
 * `eval`-ed. It is shell-quoted, so `eval "$(npm run --silent fleet:env)"` is safe even if a hostname ever
 * contains something the shell would otherwise split on.
 *
 * @param text the inventory
 * @param [options] what to print
 * @param options.port the port each URL carries
 * @param options.mode the list, or the export
 * @returns the text for each stream
 */
function fleetEnvironmentOutput(text: string, { port = DEFAULT_WORKER_PORT, mode = "env" }: FleetEnvironmentOutputOptions = {}): FleetEnvironmentOutputResult {
  if (mode === "list") {
    return { stdout: `${workersFromInventory(text, { port }).join("\n")}\n`, stderr: "" };
  }
  const workers = workersFromInventory(text, { port, scope: "capture" });
  const stderr = hostsOutOfCaptureSet(text, { port }).map(leftOutLine).join("");
  return { stdout: `export A11Y_WORKERS='${workers.join(",")}'\n`, stderr };
}

/**
 * The line that names one host the capture set leaves out, and why.
 *
 * @param left the host left out
 * @param left.name its inventory name
 * @param left.url its worker URL
 * @param left.parked the park mark, if it is parked
 * @returns one line for stderr
 */
function leftOutLine({ name, url, parked }: HostsOutOfCaptureSetResult): string {
  return `fleet:env: ${name} (${url}) is NOT in A11Y_WORKERS -- `
    + (parked ? `it is parked since ${parked.since}: ${parked.reason}. ` : `its inventory entry declares ${CAPTURE_KEY}: false. `)
    + "It is still enrolled: `--list`, `doctor` and `fleet:status` name it.\n";
}

export { fleetEnvironmentOutput as fleetEnvOutput };
