/**
 * Which hosts of the inventory are handed corpus cases: `a11y_capture` and `a11y_parked`. Split out of
 * `fleet-env-inventory.test.ts`, whose header says why every test is about refusing rather than parsing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  fleetEnvOutput as fleetEnvironmentOutput, hostsOutOfCaptureSet, workerNamesFromInventory, workersFromInventory,
} from "../fleet-env.ts";

/**
 * A worker can be ENROLLED and not CAPTURING: five boxes serve with cold browser profiles, so a capture
 * guard refuses any run that includes them (#2654). The inventory says which, per host, and the two
 * questions -- "the fleet" and "the capture set" -- must not be one answer. `--list` is the whole fleet: a
 * reader that means "every enrolled worker" must still name the cold one.
 */
const WITH_A_COLD_HOST = [
  "all:", "  children:", "    a11y_workers:", "      hosts:",
  "        a11y-worker-1:", "          ansible_host: 192.0.2.1", '          mac: "00:00:00:00:00:01"',
  "        a11y-worker-2:", "          ansible_host: 192.0.2.2", "          a11y_capture: false",
  "        a11y-worker-3:", "          a11y_capture: true", "          ansible_host: 192.0.2.3",
  "    a11y_lab:", "      hosts:", "        a11y-lab:", "          ansible_host: 192.0.2.9",
].join("\n");

test("a host that declares a11y_capture: false is out of A11Y_WORKERS and still in the whole fleet", () => {
  const environment = fleetEnvironmentOutput(WITH_A_COLD_HOST);
  assert.equal(environment.stdout, "export A11Y_WORKERS='http://192.0.2.1:8765,http://192.0.2.3:8765'\n");

  const list = fleetEnvironmentOutput(WITH_A_COLD_HOST, { mode: "list" });
  assert.deepEqual(list.stdout.trim().split("\n"),
    ["http://192.0.2.1:8765", "http://192.0.2.2:8765", "http://192.0.2.3:8765"]);

  assert.deepEqual(workersFromInventory(WITH_A_COLD_HOST, { scope: "capture" }),
    ["http://192.0.2.1:8765", "http://192.0.2.3:8765"]);
  assert.equal(workersFromInventory(WITH_A_COLD_HOST).length, 3, "the default scope is the whole fleet");
});

test("the default is IN: a host that declares nothing is in the capture set, so the ten need no edit", () => {
  const inventory = [
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", "          ansible_host: 192.0.2.1",
    "        a11y-worker-2:", "          ansible_host: 192.0.2.2",
  ].join("\n");
  assert.deepEqual(workersFromInventory(inventory, { scope: "capture" }), workersFromInventory(inventory));
  assert.deepEqual(hostsOutOfCaptureSet(inventory), []);
  assert.equal(fleetEnvironmentOutput(inventory).stderr, "", "nobody was left out, so there is nothing to say");
});

test("the excluded host is NAMED on stderr, with its address and why -- never silently dropped", () => {
  const { stderr, stdout } = fleetEnvironmentOutput(WITH_A_COLD_HOST);
  assert.match(stderr, /a11y-worker-2 \(http:\/\/192\.0\.2\.2:8765\) is NOT in A11Y_WORKERS/);
  assert.match(stderr, /a11y_capture: false/);
  assert.doesNotMatch(stderr, /a11y-worker-[13]/, "only the host that was left out is named");
  assert.doesNotMatch(stdout, /a11y-worker-2|192\.0\.2\.2/, "stderr, not stdout: stdout is eval-ed");
  assert.equal(fleetEnvironmentOutput(WITH_A_COLD_HOST, { mode: "list" }).stderr, "", "--list leaves nobody out");
  assert.deepEqual(hostsOutOfCaptureSet(WITH_A_COLD_HOST),
    [{ name: "a11y-worker-2", url: "http://192.0.2.2:8765" }]);
});

const withHostLine = (line: string) => [
  "all:", "  children:", "    a11y_workers:", "      hosts:",
  "        a11y-worker-1:", "          ansible_host: 192.0.2.1", `          ${line}`,
  "        a11y-worker-2:", "          ansible_host: 192.0.2.2",
].join("\n");

/** A declaration on the group rather than a host: read and dropped would be the silent shape. */
const DECLARED_ON_THE_GROUP = WITH_A_COLD_HOST.replace("      hosts:\n        a11y-worker-1:",
  "      a11y_capture: false\n      hosts:\n        a11y-worker-1:");

test("a declaration this reader cannot honour is an ERROR, not a host left in by accident", () => {
  for (const bad of ["a11y_capture: no", 'a11y_capture: "false"', "a11y_capture: [false]", "a11y_capture:"]) {
    assert.throws(() => workersFromInventory(withHostLine(bad)), /not as `true` or `false`/, bad);
  }
  assert.throws(() => workersFromInventory(DECLARED_ON_THE_GROUP), /not a host in a11y_workers/);
});

test("excluding EVERY host is refused, because an empty A11Y_WORKERS means 'find local VMs'", () => {
  const all = [
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", "          ansible_host: 192.0.2.1", "          a11y_capture: false",
  ].join("\n");
  assert.throws(() => fleetEnvironmentOutput(all), /capture set is empty/);
  assert.equal(fleetEnvironmentOutput(all, { mode: "list" }).stdout, "http://192.0.2.1:8765\n");
});

/**
 * A PARKED BOX (A11-825). `park.yml` writes the mark between two comment lines, directly under the host's name
 * and above `ansible_host` (A11-856).
 */
const MARK = 'a11y_parked: "2026-12-22: no answer to Wake on LAN, needs a physical check"';

const parkedHost = (name: string, address: string, ...variables: string[]) => [
  `        ${name}:`,
  "          # BEGIN parked (ansible/park.yml)", `          ${MARK}`, "          # END parked (ansible/park.yml)",
  `          ansible_host: ${address}`, ...variables,
];

const fleet = (...hosts: string[]) => ["all:", "  children:", "    a11y_workers:", "      hosts:", ...hosts].join("\n");

const WITH_A_PARKED_HOST = fleet(
  "        a11y-worker-1:", "          ansible_host: 192.0.2.1",
  ...parkedHost("a11y-worker-2", "192.0.2.2"),
  "        a11y-worker-3:", "          ansible_host: 192.0.2.3", `          ${MARK} # seen by hand`,
  "        a11y-worker-4:", "          ansible_host: 192.0.2.4");

const URLS = [1, 2, 3, 4].map((n) => `http://192.0.2.${n}:8765`);

test("a parked host is out of the capture set and still in the whole fleet, mark above or below the address", () => {
  assert.equal(fleetEnvironmentOutput(WITH_A_PARKED_HOST).stdout, `export A11Y_WORKERS='${URLS[0]},${URLS[3]}'\n`);
  assert.deepEqual(workersFromInventory(WITH_A_PARKED_HOST, { scope: "capture" }), [URLS[0], URLS[3]]);
  assert.deepEqual(workersFromInventory(WITH_A_PARKED_HOST), URLS);
  assert.equal(fleetEnvironmentOutput(WITH_A_PARKED_HOST, { mode: "list" }).stdout, `${URLS.join("\n")}\n`);
});

const parkedStderrLine = (n: number) => `fleet:env: a11y-worker-${n} (http://192.0.2.${n}:8765) is NOT in A11Y_WORKERS -- `
  + "it is parked since 2026-12-22: no answer to Wake on LAN, needs a physical check. "
  + "It is still enrolled: `--list`, `doctor` and `fleet:status` name it.\n";

test("each parked host is named on stderr with its URL, date and reason, and no kept host is", () => {
  const { stdout, stderr } = fleetEnvironmentOutput(WITH_A_PARKED_HOST);
  assert.equal(stderr, parkedStderrLine(2) + parkedStderrLine(3));
  assert.doesNotMatch(stdout, /192\.0\.2\.[23]/);
  const mark = { since: "2026-12-22", reason: "no answer to Wake on LAN, needs a physical check" };
  assert.deepEqual(hostsOutOfCaptureSet(WITH_A_PARKED_HOST), [
    { name: "a11y-worker-2", url: URLS[1], parked: mark },
    { name: "a11y-worker-3", url: URLS[2], parked: mark },
  ]);
});

test("a parked box keeps its own inventory name", () => {
  assert.equal(workerNamesFromInventory(WITH_A_PARKED_HOST)[URLS[1]], "a11y-worker-2");
});

test("a host both parked and a11y_capture: false is read and named once, as parked", () => {
  const inventory = fleet(
    "        a11y-worker-1:", "          ansible_host: 192.0.2.1",
    ...parkedHost("a11y-worker-2", "192.0.2.2", "          a11y_capture: false"));
  const { stdout, stderr } = fleetEnvironmentOutput(inventory);
  assert.equal(stdout, `export A11Y_WORKERS='${URLS[0]}'\n`);
  assert.equal(stderr.match(/a11y-worker-2/g)?.length, 1);
  assert.match(stderr, /it is parked since 2026-12-22/);
  assert.doesNotMatch(stderr, /a11y_capture/);
});

const withMarkLine = (line: string) => fleet("        a11y-worker-1:", "          ansible_host: 192.0.2.1", `          ${line}`);

test("a mark this reader cannot honour is an ERROR naming the line", () => {
  for (const bad of ["a11y_parked: true", "a11y_parked:", 'a11y_parked: "no answer"', 'a11y_parked: "2026-12-22: "',
    "a11y_parked: 2026-12-22: no answer", "a11y_parked: '2026-12-22: no answer'"]) {
    assert.throws(() => workersFromInventory(withMarkLine(bad)),
      /inventory\.yml:7 [\s\S]*a11y_parked of a11y-worker-1 must be "<YYYY-MM-DD>: <reason>" in double quotes/, bad);
  }
});

test("a mark on the group, or on a host of another group, is refused", () => {
  const onGroup = ["all:", "  children:", "    a11y_workers:", `      ${MARK}`, "      hosts:",
    "        a11y-worker-1:", "          ansible_host: 192.0.2.1"].join("\n");
  assert.throws(() => workersFromInventory(onGroup), /inventory\.yml:4 declares a11y_parked on .* not a host in a11y_workers/);
  const elsewhere = [fleet("        a11y-worker-1:", "          ansible_host: 192.0.2.1"),
    "    a11y_lab:", "      hosts:", ...parkedHost("a11y-lab", "192.0.2.9")].join("\n");
  assert.throws(() => workersFromInventory(elsewhere), /declares a11y_parked on `a11y-lab`/);
});

test("an inventory whose only hosts are parked or not capturing is refused, naming both keys", () => {
  const onlyParked = fleet(...parkedHost("a11y-worker-1", "192.0.2.1"),
    "        a11y-worker-2:", "          ansible_host: 192.0.2.2", "          a11y_capture: false");
  assert.throws(() => fleetEnvironmentOutput(onlyParked),
    { message: "every host under a11y_workers.hosts declares a11y_capture: false or a11y_parked, so the capture set is empty." });
  const onlyCold = fleet("        a11y-worker-1:", "          ansible_host: 192.0.2.1", "          a11y_capture: false");
  assert.throws(() => fleetEnvironmentOutput(onlyCold),
    { message: "every host under a11y_workers.hosts declares a11y_capture: false, so the capture set is empty." });
});

test("a key that carries only an anchor, a tag or a comment still opens its block", () => {
  const inventory = ["all: # the estate", "  children: &groups", "    a11y_workers: !!map", "      hosts: &boxes # ten",
    "        a11y-worker-1: # by the door", "          ansible_host: 192.0.2.1"].join("\n");
  assert.deepEqual(workerNamesFromInventory(inventory), { [URLS[0]]: "a11y-worker-1" });
});

function assertKeyNamesItsHost(key: string, name: string) {
  const inventory = fleet("        a11y-worker-1:", "          ansible_host: 192.0.2.1", "          a11y_capture: false",
    `        ${key}:`, "          ansible_host: 192.0.2.2");
  assert.equal(workerNamesFromInventory(inventory)[URLS[1]], name, key);
  assert.deepEqual(workersFromInventory(inventory, { scope: "capture" }), [URLS[1]], key);
}

test("a quoted, numeric or colon-carrying host key names its own host and keeps its own flags", () => {
  for (const [key, name] of [['"a11y-worker-2"', "a11y-worker-2"], ["'a11y-worker-2'", "a11y-worker-2"],
    ["192.0.2.2", "192.0.2.2"], ["box-b.lan:22", "box-b.lan:22"]]) {
    assertKeyNamesItsHost(key, name);
  }
});

test("a park reason may mention another key, as control's reader allows", () => {
  const inventory = fleet("        a11y-worker-1:", "          ansible_host: 192.0.2.1",
    "        a11y-worker-2:", "          ansible_host: 192.0.2.2",
    '          a11y_parked: "2026-12-22: had a11y_capture: false and ansible_host: wrong"');
  assert.match(fleetEnvironmentOutput(inventory).stderr, /parked since 2026-12-22: had a11y_capture: false and ansible_host: wrong\./);
});
