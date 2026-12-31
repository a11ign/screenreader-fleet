/** The hosts of one inventory group, and every list derived from them. Pure: it reads text, never a file. */
import type {
CollectHostOptions,   Host, HostsOutOfCaptureSetResult, InventoryReading, ReadInventoryLineOptions, ReadNameLineOptions, RefuseUngroupedHostOptions,
WithPortGroup,
  WorkersFromInventoryOptions, } from "../fleet-env.types.ts";
import { applyDeclarations, CAPTURE_KEY, PARKED_KEY, readDeclaration } from "./declarations.ts";
import { descend, groupOf, HOST_LINE, isBlankOrComment } from "./groups.ts";

export const DEFAULT_WORKER_PORT = 8765;

/** Anything that mentions the key but does not parse — a reformat, a quoted value, a list. */
const SUSPECT = /ansible_host\s*:/;

/**
 * The inventory group whose hosts are capture workers.
 *
 * This reader was GROUPLESS until 2026-08-21, and that was a live hazard rather than an untidiness: every
 * `ansible_host:` in the file became `http://<addr>:8765`, so adding any non-worker host to `inventory.yml`
 * -- the lab container, the control container, a switch -- would have silently added a phantom worker to
 * `A11Y_WORKERS`, and a run would have dispatched capture cases to it. That is the exact failure
 * `fleet-env.ts` says it exists to prevent ("dispatched to but never updated", "both of those are
 * silent"), arriving through the door nobody had shut.
 */
export const WORKER_GROUP = "a11y_workers";

/**
 * Worker URLs from the text of an inventory file.
 *
 * `scope` says which question is asked. `"fleet"` (the default) is every enrolled worker -- what `doctor`,
 * `worker:code`, `fleet:status` and the deploy tooling mean, and they must keep seeing a worker that is
 * serving but not capturing. `"capture"` is the fleet minus every host that declares `a11y_capture: false`
 * or `a11y_parked` -- what `A11Y_WORKERS` means. It is a string and not a flag because a boolean argument does not say
 * which of the two you got.
 *
 * An empty A11Y_WORKERS means "find the local VMs", which do not exist on the control plane -- so an
 * inventory with every host excluded fails HERE, naming the cause, not as something unrelated.
 *
 * Exported and pure so the strictness above is testable: a reader that has never been shown to reject
 * anything is a reader nobody knows the limits of.
 *
 * @param text the inventory
 * @param [options] what to ask of it
 * @param options.port the port each URL carries
 * @param options.group the inventory group to read
 * @param options.scope which of the two lists
 * @returns the worker URLs, never empty
 */
export function workersFromInventory(text: string, { port = DEFAULT_WORKER_PORT, group = WORKER_GROUP, scope = "fleet" }: WorkersFromInventoryOptions = {}): string[] {
  const hosts = hostsInGroup(text, group);
  const chosen = scope === "capture" ? hosts.filter(isInCaptureSet) : hosts;
  if (chosen.length === 0) {
    const orParked = hosts.some((host) => host.parked) ? ` or ${PARKED_KEY}` : "";
    throw new Error(`every host under ${group}.hosts declares ${CAPTURE_KEY}: false${orParked}, so the capture set is empty.`);
  }
  return chosen.map(({ host }) => `http://${host}:${port}`);
}

/**
 * The inventory as `{ url -> name }`, so a report can say which machine a command would act on.
 *
 * Same parser, same group rules — deliberately not a second reader of the same file, which this repo
 * calls its most expensive recurring shape and has already paid for once in `fleet-discover.mjs`.
 *
 * Falls back to the ADDRESS when the inventory nests a host without a name. That cannot happen in a
 * well-formed inventory — Ansible keys hosts by name — but `undefined` reaching a report would print as
 * the string "undefined", which is this repo's worst failure shape: a value that looks like an answer.
 * An address is a worse label than a name and still identifies the machine, which is what this map is for.
 *
 * @param text the inventory
 * @param [options] what to ask of it
 * @param options.port the port each URL carries
 * @param options.group the inventory group to read
 * @returns each worker URL with its host's name
 */
export function workerNamesFromInventory(text: string, { port = DEFAULT_WORKER_PORT, group = WORKER_GROUP }: WithPortGroup = {}): Record<string, string> {
  const hosts: Host[] = [];
  const reading: ReadNameLineOptions = { hosts, stack: [], group };
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!isBlankOrComment(line)) readNameLine(reading, { line, index });
  }
  return Object.fromEntries(hosts.map(({ name, host }) => [`http://${host}:${port}`, name ?? host]));
}

/**
 * Read one line for the host names alone: the capture and parked vars do not matter here.
 *
 * @param reading the hosts and path so far, changed in place
 * @param reading.hosts the hosts found
 * @param reading.stack the keys enclosing the line
 * @param reading.group the inventory group to read
 * @param at the line and its index
 * @param at.line one line that says something
 * @param at.index its position in the file, from 0
 */
function readNameLine({ hosts, stack, group }: ReadNameLineOptions, { line, index }: ReadInventoryLineOptions): void {
  const match = HOST_LINE.exec(line);
  if (match) collectHost(hosts, { match, index, stack, group });
  else descend(stack, line);
}

/**
 * The hosts left OUT of the capture set, so the command that leaves them out can say so.
 *
 * @param text the inventory
 * @param [options] what to ask of it
 * @param options.port the port each URL carries
 * @param options.group the inventory group to read
 * @returns `parked` is present only for a parked host
 */
export function hostsOutOfCaptureSet(text: string, { port = DEFAULT_WORKER_PORT, group = WORKER_GROUP }: WithPortGroup = {}): HostsOutOfCaptureSetResult[] {
  return hostsInGroup(text, group)
    .filter((host) => !isInCaptureSet(host))
    .map(({ name, host, parked }) => ({ name: name ?? host, url: `http://${host}:${port}`, ...(parked && { parked }) }));
}

/**
 * Whether a host is handed corpus cases.
 *
 * @param host one host of the group
 * @returns false for a cold or a parked host
 */
function isInCaptureSet(host: Host): boolean {
  return host.capture && !host.parked;
}

/**
 * The hosts of one inventory group, each with whether it is in the capture set and whether it is parked.
 *
 * ONE reader for both questions ("the whole fleet" and "the capture set"), because a second pass over the
 * file is a second parser, and this repo has paid for that shape already (`fleet-discover.mjs`).
 *
 * @param text the inventory
 * @param group the inventory group to read
 * @returns the group's hosts, never empty
 */
function hostsInGroup(text: string, group: string): Host[] {
  const reading: InventoryReading = { hosts: [], stack: [], declared: new Map(), parked: new Map(), group };
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!isBlankOrComment(line)) readInventoryLine(reading, { line, index });
  }
  const { hosts, declared, parked } = reading;
  if (hosts.length === 0) {
    throw new Error(`no hosts found under ${group}.hosts in inventory.yml. Add one before running.`);
  }
  return applyDeclarations(hosts, { declared, parked, group });
}

/**
 * Read one line as a host address, a capture or parked var, or a key of the path.
 *
 * @param reading what has been read so far, changed in place
 * @param at the line and its index
 * @param at.line one line that says something
 * @param at.index its position in the file, from 0
 */
function readInventoryLine(reading: InventoryReading, { line, index }: ReadInventoryLineOptions): void {
  const { hosts, stack, group } = reading;
  const match = HOST_LINE.exec(line);
  if (match) collectHost(hosts, { match, index, stack, group });
  else if (!readDeclaration(reading, { line, index, stack })) readPathKey(reading, { line, index });
}

/**
 * Follow a key into the path, unless the line is a host entry this reader cannot read.
 *
 * @param reading what has been read so far
 * @param reading.stack the path, changed in place
 * @param at the line and its index
 * @param at.line one line that is neither a host address nor a capture or parked var
 * @param at.index its position in the file, from 0
 */
function readPathKey({ stack }: InventoryReading, { line, index }: ReadInventoryLineOptions): void {
  if (SUSPECT.test(line)) {
    throw new Error(
      `inventory.yml:${index + 1} looks like a host entry but does not parse: ${line.trim()}\n`
      + "This reader understands `ansible_host: <address>` and nothing else, deliberately — a fleet list "
      + "that silently comes up short is invisible, because a run with fewer workers looks normal.");
  }
  descend(stack, line);
}

/**
 * Keep this host if it is in the worker group; refuse it if it is in no group at all.
 *
 * A host outside every group is the ambiguous case, and it gets an error rather than a default. Including
 * it recreates the phantom-worker bug; dropping it silently is how a fleet list comes up short — and this
 * reader exists because both of those are invisible. So it says which line, and which group it expected.
 *
 * The inventory NAME comes along with the address. Ansible nests the host as
 * `...hosts.<name>.ansible_host`, so the name is the innermost frame the stack is still holding. It is carried
 * because every tool that ACTS on a worker takes the name (`-l a11y-worker-4`) while every tool that REPORTS
 * on one printed only the address — and nothing mapped them. On 2026-08-24 that sent `fleet:sleep` at the
 * wrong machine: `fleet:status` named .224 as the Edge-drifted box, and .224 is a11y-worker-FIVE. Two
 * commands, one fleet, no shared vocabulary.
 *
 * @param hosts the hosts found, changed in place
 * @param found the matched line and where it is
 * @param found.match the `ansible_host` match
 * @param found.index its position in the file, from 0
 * @param found.stack the keys enclosing it
 * @param found.group the worker group
 */
function collectHost(hosts: Host[], { match, index, stack, group }: CollectHostOptions): void {
  const found = groupOf(stack.map((frame) => frame.key));
  if (found === group) {
    hosts.push({ name: stack.at(-1)?.key, host: match[1].replaceAll(/^["']|["']$/g, ""), capture: true });
    return;
  }
  if (found === undefined) refuseUngroupedHost({ match, index, group });
}

/**
 * Refuse a host that no group encloses.
 *
 * @param host the line that declares it
 * @param host.match the `ansible_host` match
 * @param host.index its position in the file, from 0
 * @param host.group the group it was expected in
 */
function refuseUngroupedHost({ match, index, group }: RefuseUngroupedHostOptions): never {
  throw new Error(
    `inventory.yml:${index + 1} declares a host outside any group: ${match[0].trim()}\n`
    + `This reader takes workers from \`${group}\` only, so it cannot tell whether an ungrouped host is a `
    + "capture worker or something else on the network. Nest it under `all.children.<group>.hosts`.");
}

/**
 * The port the group vars declare, so it is stated once and not guessed here.
 *
 * @param text the group vars file
 * @returns the declared port, or the default
 */
function portFromGroupVariables(text: string): number {
  const match = /^\s*a11y_port\s*:\s*(\d+)\s*$/m.exec(text);
  return match ? Number(match[1]) : DEFAULT_WORKER_PORT;
}

export { portFromGroupVariables as portFromGroupVars };
