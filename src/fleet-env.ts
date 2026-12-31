// @ts-check
/**
 * `A11Y_WORKERS`, derived from the Ansible inventory — so a machine is added in ONE place.
 *
 *     eval "$(npm run --silent fleet:env)"
 *     npm run fleet:env -- --list        # just the URLs, one per line
 *
 * ## Why derive rather than maintain both
 *
 * The fleet was a comma-separated string in an environment variable, which was fine for two VMs and is the
 * wrong shape for twelve boxes. Ansible needs an inventory regardless, so the choice is not "one format or
 * two" but "one source of truth or two" — and two is how a box comes to be provisioned but never dispatched
 * to, or dispatched to but never updated. Both of those are silent: the run simply never sends that box a
 * case, and nothing reports a machine it does not know about.
 *
 * ## Why this reads the file rather than shelling out to `ansible-inventory`
 *
 * `ansible-inventory --list` is authoritative and would be the better answer if Ansible were always
 * present. It is not: the control plane runs captures, and requiring an Ansible install before a capture
 * run could start would make the fleet tooling a dependency of the thing it exists to serve.
 *
 * ## Strict on purpose
 *
 * A hand-rolled reader for a subset of YAML is exactly the sort of thing that quietly returns four hosts
 * out of twelve after somebody reformats the file — and a SHORT fleet list is invisible, because a run with
 * eight workers looks like a run with eight workers. So this refuses rather than guesses: anything that
 * looks like a host entry but does not parse is an error naming the line, and finding no hosts at all is an
 * error too.
 *
 * ## No package is imported here, and that is why it has a flag reader and a flag check of its own (#4680)
 *
 * `control` imports this file from a raw checkout with no `npm install` (ADR 0012), so every import reachable from here
 * must be a `node:` builtin or a relative path. It reached `./cli-flags.ts` for `flagValue` and `refuseUnknownFlags`, and
 * 0.7.0 made that file a re-export of `@a11ign/toolchain/lib/cli-flags` (#4592): the control plane then died loading the
 * fleet with ERR_MODULE_NOT_FOUND. The toolchain copy stays THE copy for every other command and for the published
 * `./cli-flags` subpath; `fleet-env.test.ts` pins that the two reach the same verdict on every flag shape.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { existingPath } from "./fleet-command/existing-path.ts";
import { flagValue, refuseUnknownFlags } from "./fleet-command/flags.ts";
import { fleetEnvOutput as fleetEnvironmentOutput } from "./fleet-command/output.ts";
import type {
  InventoryPathsForOptions, InventoryPathsForResult, ResolveWorkerPoolOptions, ResolveWorkerPoolResult,
  WithInventoryPathGroupVariablesPath, WithNameUrl,
} from "./fleet-env.types.ts";
import { readNamedWorkers, readWorkerUrls } from "./inventory/files.ts";
import { portFromGroupVars as portFromGroupVariables } from "./inventory/hosts.ts";
import { configuredWorkers } from "./inventory/named-workers.ts";

export { unknownFlagsOf } from "./fleet-command/flags.ts";
export { fleetEnvOutput } from "./fleet-command/output.ts";
export type { Frame, Host, Parked } from "./fleet-env.types.ts";
export { groupPerLine } from "./inventory/groups.ts";
export {
  DEFAULT_WORKER_PORT, hostsOutOfCaptureSet, portFromGroupVars, WORKER_GROUP, workerNamesFromInventory, workersFromInventory,
} from "./inventory/hosts.ts";
export { configuredWorkers } from "./inventory/named-workers.ts";

/**
 * THE INVENTORY LIVES IN `packages/control`, because it describes the machines the CONTROL PLANE drives
 * and it is read by the ansible that runs there. this package is PUBLISHED, and `control` is
 * never published (ADR 0012), so this constant is a real cycle -- audit §3.2 -- and NOT the sanctioned
 * direction: `control` reaching this package by relative import is fine (control has no
 * `node_modules`); this file, reaching back into a package that will not exist in an installed
 * `node_modules/@a11ign/screenreader-fleet`, is what the audit calls "ships code whose data file lives in
 * a package that is never published".
 *
 * FIXED 2026-09-06 by injection, not by moving this module: `doctor.mjs` and `check-worker-code.mjs` are
 * PUBLISHED bins that must keep resolving a bare-metal fleet correctly when run as `npm run doctor` from
 * this checkout, so the functions below take the path as an optional PARAMETER, defaulting to this
 * constant. The default is not a fix in itself -- an installed tarball still ships one that points at a
 * package it will never find -- but `inventoryWorkerUrls`/`namedInventoryWorkers` already catch that and
 * return `[]`, which is this project's own supported "no bare-metal fleet declared here" answer (see their
 * own comments). What injection buys is that the assumption is now a NAMED, overridable default rather
 * than a hidden module constant -- a caller outside this monorepo (or a test) can supply its own path
 * instead of silently inheriting one that can only ever resolve here.
 */
const MODULE_DIR = fileURLToPath(new URL(".", import.meta.url));
const monorepoAnsibleFile = (relative: string, baseDirectory: string = MODULE_DIR) =>
  resolve(baseDirectory, "..", "..", "control", "ansible", relative);
const INVENTORY = monorepoAnsibleFile("inventory.yml");
const GROUP_VARS = monorepoAnsibleFile("group_vars/a11y_workers.yml");

/**
 * The bare-metal fleet as `{name, url}` — the shape a REPORT needs.
 *
 * `fleet-status.mjs` already pairs the two, and its comment records what the address alone cost: "this
 * table named .224 as the box whose Edge had drifted, and .224 is a11y-worker-FIVE — so
 * `fleet:sleep --limit=a11y-worker-4` put a healthy machine to sleep and left the drifted one serving. A
 * report and a command that cannot be matched up is a report you have to translate, and translation is
 * where the mistake goes."
 *
 * Here rather than in each reporter, because that is the same pairing and a second copy would drift.
 *
 * `inventoryPath`/`groupVarsPath` are INJECTED, same reason and same default as `inventoryWorkerUrls`.
 *
 * @param [paths] the two files to read
 * @param paths.inventoryPath the inventory
 * @param paths.groupVarsPath the group vars that declare the port
 * @returns empty when no inventory is declared, like `inventoryWorkerUrls`
 */
export function namedInventoryWorkers({ inventoryPath = INVENTORY, groupVarsPath: groupVariablesPath = GROUP_VARS }: WithInventoryPathGroupVariablesPath = {}): WithNameUrl[] {
  try {
    return readNamedWorkers(inventoryPath, groupVariablesPath);
  } catch {
    return [];
  }
}

/**
 * WHICH WORKERS TO USE, AND WHERE THAT LIST CAME FROM — the one precedence, in one place.
 *
 * THREE MODULES HELD THREE DIFFERENT ANSWERS, and one of them carried a comment saying they had been
 * unified. Measured 2026-08-29:
 *
 *   doctor.mjs                        named -> inventory
 *   check-worker-code.mjs             named -> LOCAL UTM POOL -> inventory
 *   capture-screenreader-dataset.mjs  named -> LOCAL UTM POOL -> single-VM lease   (never reads inventory)
 *
 * The corpus capture path's own comment reads "One parser, in fleet-env.mjs. This copy and doctor's and
 * check-worker-code's had drifted apart on precedence, which meant a diagnostic could describe a different
 * fleet from the one about to run." That unification covered the NAMED half only; the fallback order below
 * it stayed three separate answers, so the sentence describes a fix that was half applied.
 *
 * The consequence is the one the comment predicted: on a Mac with any registered UTM guest, `worker:code`
 * reports the local VM while `doctor` reports the five bare-metal boxes, and a capture dispatches to
 * whichever the entry point happened to prefer.
 *
 * ## THE LOCAL UTM POOL IS LAST, and that is a deprecation, not a preference
 *
 * The local guests were a testing arrangement and are deprecated; `inventory.yml` is the fleet, and ADR
 * 0012 already calls it the single source of truth. So the pool is a fallback for a checkout with NO
 * inventory — a supported setup for an outside contributor with one Mac and no hardware — and never a
 * contender with one. Any other order reproduces the divergence above on every Mac that still has a bundle
 * registered.
 *
 * `local` is injected rather than imported: reading the UTM pool means shelling out to `utmctl`, and this
 * module is imported by everything that needs a worker list, including on Linux. A caller that has no
 * local-pool reader simply omits it.
 *
 * Naming workers means you are managing them — nothing is started or stopped for you — so an explicit
 * list always wins. That half was already consistent everywhere; it is the fallback below that was not.
 *
 * The empty answer names what it LOOKED IN, never a bare "nothing found". `lab:inventory`'s rule: "'none here'
 * and 'none anywhere' are different answers, and it now refuses to turn the first into the second."
 *
 * @param [options] the three readers, each replaceable
 * @param options.named the workers the environment names
 * @param options.inventory the workers `inventory.yml` declares
 * @param options.local the local UTM pool
 * @returns the URLs and where they came from
 */
export function resolveWorkerPool({
  named = configuredWorkers, inventory = inventoryWorkerUrls, local = () => [],
}: ResolveWorkerPoolOptions = {}): ResolveWorkerPoolResult {
  const configured = named();
  if (configured.length > 0) return { urls: configured.map((worker) => worker.url), source: "A11Y_WORKER(S)" };

  const fleet = inventory();
  if (fleet.length > 0) return { urls: fleet, source: "inventory.yml" };

  const pool = local();
  if (pool.length > 0) return { urls: pool, source: "the local UTM pool (DEPRECATED — see inventory.yml)" };

  return { urls: [], source: "A11Y_WORKER(S), inventory.yml and the local UTM pool — all empty" };
}

/**
 * The workers declared in `inventory.yml` — i.e. the BARE-METAL fleet.
 *
 * Exists so a caller can tell a physical box from a local UTM VM, which decides how it is deployed to and
 * therefore what remedy to print. `worker:code` used to tell every stale worker to run `utmctl` and
 * `npm run worker:deploy` (since removed, #3765), which CANNOT reach a bare-metal box — it was a `utmctl file push` keyed on a VM
 * UUID and fails immediately off macOS. Following that advice on this fleet wastes the time it takes to
 * discover the tool was describing a different kind of machine.
 *
 * Reads the same file through the same parser as `main()`, rather than a second copy of the knowledge.
 *
 * `inventoryPath`/`groupVarsPath` are INJECTED, defaulting to this monorepo's own control-plane files —
 * see the comment above `INVENTORY` for why the default exists and what it does not fix on its own.
 *
 * No inventory, or one that does not parse, means "no bare-metal fleet declared here" — a local-VM-only
 * checkout is a supported setup. Rethrowing would make a hint fail the command it is only advising.
 *
 * @param [paths] the two files to read
 * @param paths.inventoryPath the inventory
 * @param paths.groupVarsPath the group vars that declare the port
 * @returns the worker URLs, or none
 */
export function inventoryWorkerUrls({ inventoryPath = INVENTORY, groupVarsPath: groupVariablesPath = GROUP_VARS }: WithInventoryPathGroupVariablesPath = {}) {
  try {
    return readWorkerUrls(inventoryPath, groupVariablesPath);
  } catch {
    return [];
  }
}

/** The command: refuse a bad flag or a missing file with exit 2, else print. */
function main(): void {
  if (refuseUnknownFlags(process.argv.slice(2))) {
    process.exitCode = 2;
    return;
  }
  const paths = inventoryPathsOrRefuse();
  if (paths) printFleet(paths);
}

/**
 * The command's two files, or the refusal on stderr and exit code 2.
 *
 * @returns undefined when refused
 */
function inventoryPathsOrRefuse(): InventoryPathsForResult | undefined {
  try {
    return inventoryPathsFor();
  } catch (error) {
    return refusePaths(error as Error);
  }
}

/**
 * Say why the command cannot run.
 *
 * @param error what `inventoryPathsFor` threw
 */
function refusePaths(error: Error): undefined {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}

/**
 * Read the two files and print what `fleet:env` prints.
 *
 * @param paths where they are
 */
function printFleet(paths: InventoryPathsForResult): void {
  const port = portFromGroupVariables(readFileSync(paths.groupVarsPath, "utf8"));
  const { stdout, stderr } = fleetEnvironmentOutput(readFileSync(paths.inventoryPath, "utf8"),
    { port, mode: process.argv.includes("--list") ? "list" : "env" });
  process.stderr.write(stderr);
  process.stdout.write(stdout);
}

/**
 * The two files the COMMAND reads, from the caller or else from the monorepo layout, and a refusal naming the path
 * and the flag when the one it would read is not there (a11ign/a11ign#3767).
 *
 * `INVENTORY` above points into `packages/control`, which an installed `@a11ign/screenreader-fleet` does not have, so
 * `fleet-env --list` there died on an ENOENT for a path nobody could have guessed. The library functions keep their
 * default because their answer for "no inventory here" is `[]`, which is supported; a command that prints
 * `export A11Y_WORKERS=''` for a missing file would be the same silent wrong answer, so it refuses.
 *
 * `baseDir` is INJECTED so a test can stand in for either layout without moving a file.
 *
 * @param [options] what stands in for the process
 * @param options.argv the command's arguments
 * @param options.baseDir the directory the monorepo defaults are resolved from
 * @returns both paths, each of an existing file
 */
export function inventoryPathsFor({ argv = process.argv.slice(2), baseDir: baseDirectory = MODULE_DIR }: InventoryPathsForOptions = {}): InventoryPathsForResult {
  const inventoryPath = existingPath({
    flag: "inventory", supplied: flagValue(argv, "inventory"), fallback: monorepoAnsibleFile("inventory.yml", baseDirectory),
  });
  const groupVariablesPath = existingPath({
    flag: "group-vars", supplied: flagValue(argv, "group-vars"),
    fallback: monorepoAnsibleFile("group_vars/a11y_workers.yml", baseDirectory),
  });
  return { inventoryPath, groupVarsPath: groupVariablesPath };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
