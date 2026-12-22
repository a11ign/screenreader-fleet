// Relocated from control/src/fleet-layer/fleet-env.test.ts by a11ign#5350 (the fleet-owned half).
// The inventory is the one place a machine is added, so this reader is the one place that can silently
// lose one. A short fleet list is invisible — a run with eight workers looks exactly like a run with eight
// workers — which is why every test below is about REFUSING rather than parsing.
//
// `fleet-env.test.ts` (beside this file) pins the module's load-without-install contract and its parity with the
// toolchain's flag guard; this file pins what the inventory reader and the env reader DECIDE, on fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  workersFromInventory, portFromGroupVars, DEFAULT_WORKER_PORT, configuredWorkers, namedInventoryWorkers,
  fleetEnvOutput, hostsOutOfCaptureSet,
  workerNamesFromInventory } from "./fleet-env.ts";

test("hosts become worker URLs on the declared port", () => {
  const workers = workersFromInventory([
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", "          ansible_host: 203.0.113.83",
    "        a11y-worker-2:", "          ansible_host: REDACTED-INTERNAL-ADDRESS",
  ].join("\n"), { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.83:8765", "http://REDACTED-INTERNAL-ADDRESS:8765"]);
});

test("a commented-out machine is not in the fleet", () => {
  // Commenting a box out is how you take it out of rotation for a week. It must not come back because a
  // regex was hungry.
  const workers = workersFromInventory([
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", "          ansible_host: 203.0.113.83",
    "        # a11y-worker-2:", "        #   ansible_host: REDACTED-INTERNAL-ADDRESS",
  ].join("\n"));

  assert.deepEqual(workers, [`http://203.0.113.83:${DEFAULT_WORKER_PORT}`]);
});

test("a host entry this reader does not understand is an ERROR, not a silent omission", () => {
  // The whole point. Losing a machine here means it is provisioned, updated, and never dispatched to —
  // and nothing reports a worker it does not know exists.
  assert.throws(
    () => workersFromInventory("          ansible_host: [203.0.113.83, REDACTED-INTERNAL-ADDRESS]"),
    /looks like a host entry but does not parse/);
});

test("an inventory with no hosts is refused rather than returning an empty fleet", () => {
  // An empty A11Y_WORKERS makes the orchestrator fall back to looking for local UTM VMs, which on the
  // Linux control plane do not exist — so the failure would surface as something unrelated.
  assert.throws(() => workersFromInventory("all:\n  children:\n    a11y_workers:\n      hosts:\n"),
    /no hosts found/);
});

test("quoted addresses are accepted, because YAML allows them", () => {
  assert.deepEqual(workersFromInventory([
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", '          ansible_host: "203.0.113.83"',
  ].join("\n"), { port: 1 }), ["http://203.0.113.83:1"]);
});

test("the port comes from the group vars, not from a second copy in here", () => {
  assert.equal(portFromGroupVars("a11y_port: 9999\n"), 9999);
  assert.equal(portFromGroupVars("nothing here\n"), DEFAULT_WORKER_PORT);
});

// `configuredWorkers` replaced three parsers that disagreed. The precedence test is the one that matters:
// doctor preferred A11Y_WORKERS and check-worker-code preferred A11Y_WORKER, so with both set the two
// commands described DIFFERENT MACHINES — and "doctor is happy" / "a worker is stale" could be true
// statements about disjoint sets, with nothing anywhere to say so.

function withEnv(vars: Record<string, string | undefined>, run: () => void) {
  const saved = { A11Y_WORKER: process.env.A11Y_WORKER, A11Y_WORKERS: process.env.A11Y_WORKERS };
  try {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    run();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
}

test("A11Y_WORKERS wins over A11Y_WORKER, so every command describes the same fleet", () => {
  withEnv({ A11Y_WORKERS: "http://REDACTED-INTERNAL-ADDRESS:8765,http://REDACTED-INTERNAL-ADDRESS:8765", A11Y_WORKER: "http://REDACTED-INTERNAL-ADDRESS:8765" }, () => {
    assert.deepEqual(configuredWorkers().map((w) => w.url),
      ["http://REDACTED-INTERNAL-ADDRESS:8765", "http://REDACTED-INTERNAL-ADDRESS:8765"],
      "the plural names the pool a run dispatches across; a diagnostic about a different set is worse "
      + "than no diagnostic");
  });
});

test("the singular is still honoured when it is the only one set", () => {
  withEnv({ A11Y_WORKERS: undefined, A11Y_WORKER: "http://REDACTED-INTERNAL-ADDRESS:8765" }, () => {
    assert.deepEqual(configuredWorkers().map((w) => w.url), ["http://REDACTED-INTERNAL-ADDRESS:8765"]);
  });
});

test("entries are trimmed and de-slashed", () => {
  // `A11Y_WORKERS=a, b` otherwise yields a URL with a leading space, which fails to parse and reports as
  // an unreachable worker — a configuration typo wearing a dead-machine costume.
  withEnv({ A11Y_WORKERS: "http://REDACTED-INTERNAL-ADDRESS:8765/, http://REDACTED-INTERNAL-ADDRESS:8765 ,", A11Y_WORKER: undefined }, () => {
    assert.deepEqual(configuredWorkers().map((w) => w.url),
      ["http://REDACTED-INTERNAL-ADDRESS:8765", "http://REDACTED-INTERNAL-ADDRESS:8765"]);
  });
});

test("nothing set is an empty list, not null — 'no worker named' is a normal state", () => {
  withEnv({ A11Y_WORKERS: undefined, A11Y_WORKER: undefined }, () => {
    assert.deepEqual(configuredWorkers(), []);
  });
});

test("the name is the host, for a readable per-worker report", () => {
  withEnv({ A11Y_WORKERS: "http://203.0.113.83:8765", A11Y_WORKER: undefined }, () => {
    assert.equal(configuredWorkers()[0].name, "203.0.113.83:8765");
  });
});

// ---------------------------------------------------------------------------------------------------
// Group awareness. This reader was groupless until 2026-08-21, which meant `inventory.yml` could only
// ever describe capture workers: adding the lab container to it would have put `http://<lab>:8765` into
// `A11Y_WORKERS` and a run would have dispatched capture cases to a box with no NVDA on it. Nothing
// would have said so — `fleet:status` would just have shown one unreachable "worker".

test("a host in another group is NOT a capture worker", () => {
  // The whole reason for this change: the lab and control containers belong in the inventory (one source
  // of truth for what exists) without becoming things a run dispatches to.
  const workers = workersFromInventory([
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-2:", "          ansible_host: 203.0.113.107",
    "    a11y_lab:", "      hosts:",
    "        a11y-lab:", "          ansible_host: 203.0.113.79",
  ].join("\n"), { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.107:8765"]);
});

test("group order does not matter — a non-worker group FIRST must not leak", () => {
  // Ordering is exactly the kind of thing a reformat changes, and a reader that only works when the
  // worker group comes first is one that breaks silently on somebody else's tidy-up.
  const workers = workersFromInventory([
    "all:", "  children:", "    a11y_lab:", "      hosts:",
    "        a11y-lab:", "          ansible_host: 203.0.113.79",
    "    a11y_workers:", "      hosts:",
    "        a11y-worker-2:", "          ansible_host: 203.0.113.107",
  ].join("\n"), { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.107:8765"]);
});

test("a host in no group at all is an ERROR, not a guess", () => {
  // Including it recreates the phantom worker; dropping it silently shortens the fleet. Both are
  // invisible, so neither is a safe default.
  assert.throws(
    () => workersFromInventory("        a11y-worker-1:\n          ansible_host: 203.0.113.83"),
    /declares a host outside any group/);
});

test("host vars other than the address do not disturb the group", () => {
  // `mac:` sits at the same indentation as `ansible_host:`, so a path tracker that mishandled leaves
  // would lose the group and reject a perfectly good worker.
  const workers = workersFromInventory([
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-2:", '          mac: "e8:6a:64:e2:3c:8d"',
    "          ansible_host: 203.0.113.107",
  ].join("\n"), { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.107:8765"]);
});

test("indentation width is not assumed", () => {
  // The real file uses two spaces per level; a reader that hardcoded that would break on a reformat and
  // report a short fleet, which is the failure mode this module is built to refuse.
  const workers = workersFromInventory([
    "all:", "    children:", "        a11y_workers:", "            hosts:",
    "                a11y-worker-2:", "                    ansible_host: 203.0.113.107",
  ].join("\n"), { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.107:8765"]);
});

test("asking for a group that has no hosts is refused, naming the group", () => {
  assert.throws(() => workersFromInventory([
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-2:", "          ansible_host: 203.0.113.107",
  ].join("\n"), { group: "a11y_lab" }), /no hosts found under a11y_lab\.hosts/);
});

// ---------------------------------------------------------------------------------------------------
// The ENV route into the same defect the `--worker=` clients now refuse. `A11Y_WORKERS=http://:8765`
// used to pass straight through here into `doctor`, `worker:code`, `fleet:status` and the dataset
// runner — each of which would then report a machine that cannot be addressed as one that is merely
// not answering, which is the single most misleading thing this fleet tooling can say.

test("a malformed entry in A11Y_WORKERS is refused, naming the variable", () => {
  const original = process.env.A11Y_WORKERS;
  try {
    process.env.A11Y_WORKERS = "http://:8765";
    assert.throws(() => configuredWorkers(), /A11Y_WORKERS=http:\/\/:8765/);
  } finally {
    if (original === undefined) delete process.env.A11Y_WORKERS;
    else process.env.A11Y_WORKERS = original;
  }
});

test("one bad entry fails the whole list, rather than silently shortening the fleet", () => {
  // Fail closed. A pool of one where two were named looks exactly like a pool of one, which is this
  // module's founding complaint.
  const original = process.env.A11Y_WORKERS;
  try {
    process.env.A11Y_WORKERS = "http://good:8765,http://:8765";
    assert.throws(() => configuredWorkers(), /is not a URL/);
  } finally {
    if (original === undefined) delete process.env.A11Y_WORKERS;
    else process.env.A11Y_WORKERS = original;
  }
});

test("validation does NOT disturb the empty case, which is a normal state", () => {
  // "No worker was named" means "find the local VMs" and every caller branches on emptiness. Turning
  // that into a throw would break the default path for every developer on a Mac.
  const workers = process.env.A11Y_WORKERS;
  const worker = process.env.A11Y_WORKER;
  try {
    delete process.env.A11Y_WORKERS;
    delete process.env.A11Y_WORKER;
    assert.deepEqual(configuredWorkers(), []);
    process.env.A11Y_WORKERS = "";
    assert.deepEqual(configuredWorkers(), []);
    process.env.A11Y_WORKERS = " , ";
    assert.deepEqual(configuredWorkers(), []);
  } finally {
    if (workers === undefined) delete process.env.A11Y_WORKERS; else process.env.A11Y_WORKERS = workers;
    if (worker === undefined) delete process.env.A11Y_WORKER; else process.env.A11Y_WORKER = worker;
  }
});

test("and it answers EMPTY rather than throwing when no inventory is declared", () => {
  // A checkout with no fleet is supported, and a hint must not fail the command it is advising.
  //
  // The paths are INJECTED. Control's copy called `namedInventoryWorkers()` and asserted only that the answer was an
  // array, which passes whatever the default resolves to; here the default points at a sibling checkout that may or
  // may not exist, so a bare call would test the machine, not the reader.
  const dir = mkdtempSync(join(tmpdir(), "fleet-env-named-"));
  try {
    const missing = { inventoryPath: join(dir, "absent.yml"), groupVarsPath: join(dir, "absent-vars.yml") };
    assert.deepEqual(namedInventoryWorkers(missing), []);

    // The positive control: the same call against files that DO exist is not empty, and carries the host's NAME,
    // so `[]` above is the absence being answered rather than the reader never returning anything.
    const inventoryPath = join(dir, "inventory.yml");
    const groupVarsPath = join(dir, "group.yml");
    writeFileSync(inventoryPath, [
      "all:", "  children:", "    a11y_workers:", "      hosts:",
      "        a11y-worker-1:", "          ansible_host: 192.0.2.1",
      "        a11y-worker-2:", "          ansible_host: 192.0.2.2",
    ].join("\n"));
    writeFileSync(groupVarsPath, "a11y_port: 9999\n");
    assert.deepEqual(namedInventoryWorkers({ inventoryPath, groupVarsPath }), [
      { name: "a11y-worker-1", url: "http://192.0.2.1:9999" },
      { name: "a11y-worker-2", url: "http://192.0.2.2:9999" },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A worker can be ENROLLED and not CAPTURING: five boxes serve with cold browser profiles, so a capture
// guard refuses any run that includes them (#2654). The inventory says which, per host, and the two
// questions -- "the fleet" and "the capture set" -- must not be one answer.
const WITH_A_COLD_HOST = [
  "all:", "  children:", "    a11y_workers:", "      hosts:",
  "        a11y-worker-1:", "          ansible_host: 192.0.2.1", '          mac: "00:00:00:00:00:01"',
  "        a11y-worker-2:", "          ansible_host: 192.0.2.2", "          a11y_capture: false",
  "        a11y-worker-3:", "          a11y_capture: true", "          ansible_host: 192.0.2.3",
  "    a11y_lab:", "      hosts:", "        a11y-lab:", "          ansible_host: 192.0.2.9",
].join("\n");

test("a host that declares a11y_capture: false is out of A11Y_WORKERS and still in the whole fleet", () => {
  const env = fleetEnvOutput(WITH_A_COLD_HOST);
  assert.equal(env.stdout, "export A11Y_WORKERS='http://192.0.2.1:8765,http://192.0.2.3:8765'\n");

  // `--list` is the whole fleet: a reader that means "every enrolled worker" must still name the cold one.
  const list = fleetEnvOutput(WITH_A_COLD_HOST, { mode: "list" });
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
  assert.equal(fleetEnvOutput(inventory).stderr, "", "nobody was left out, so there is nothing to say");
});

test("the excluded host is NAMED on stderr, with its address and why -- never silently dropped", () => {
  const { stderr, stdout } = fleetEnvOutput(WITH_A_COLD_HOST);
  assert.match(stderr, /a11y-worker-2 \(http:\/\/192\.0\.2\.2:8765\) is NOT in A11Y_WORKERS/);
  assert.match(stderr, /a11y_capture: false/);
  assert.doesNotMatch(stderr, /a11y-worker-[13]/, "only the host that was left out is named");
  assert.doesNotMatch(stdout, /a11y-worker-2|192\.0\.2\.2/, "stderr, not stdout: stdout is eval-ed");
  assert.equal(fleetEnvOutput(WITH_A_COLD_HOST, { mode: "list" }).stderr, "", "--list leaves nobody out");
  assert.deepEqual(hostsOutOfCaptureSet(WITH_A_COLD_HOST),
    [{ name: "a11y-worker-2", url: "http://192.0.2.2:8765" }]);
});

test("a declaration this reader cannot honour is an ERROR, not a host left in by accident", () => {
  const under = (line: string) => [
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", "          ansible_host: 192.0.2.1", `          ${line}`,
    "        a11y-worker-2:", "          ansible_host: 192.0.2.2",
  ].join("\n");
  for (const bad of ["a11y_capture: no", 'a11y_capture: "false"', "a11y_capture: [false]", "a11y_capture:"]) {
    assert.throws(() => workersFromInventory(under(bad)), /not as `true` or `false`/, bad);
  }
  // On the group rather than a host: read and dropped would be the silent shape.
  const onGroup = WITH_A_COLD_HOST.replace("      hosts:\n        a11y-worker-1:",
    "      a11y_capture: false\n      hosts:\n        a11y-worker-1:");
  assert.throws(() => workersFromInventory(onGroup), /not a host in a11y_workers/);
});

test("excluding EVERY host is refused, because an empty A11Y_WORKERS means 'find local VMs'", () => {
  const all = [
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", "          ansible_host: 192.0.2.1", "          a11y_capture: false",
  ].join("\n");
  assert.throws(() => fleetEnvOutput(all), /capture set is empty/);
  assert.equal(fleetEnvOutput(all, { mode: "list" }).stdout, "http://192.0.2.1:8765\n");
});

// A PARKED BOX (A11-825). `park.yml` writes the mark between two comment lines, directly under the host's name
// and above `ansible_host` (A11-856).
const MARK = 'a11y_parked: "2026-12-22: no answer to Wake on LAN, needs a physical check"';

const parkedHost = (name: string, address: string, ...vars: string[]) => [
  `        ${name}:`,
  "          # BEGIN parked (ansible/park.yml)", `          ${MARK}`, "          # END parked (ansible/park.yml)",
  `          ansible_host: ${address}`, ...vars,
];

const fleet = (...hosts: string[]) => ["all:", "  children:", "    a11y_workers:", "      hosts:", ...hosts].join("\n");

const WITH_A_PARKED_HOST = fleet(
  "        a11y-worker-1:", "          ansible_host: 192.0.2.1",
  ...parkedHost("a11y-worker-2", "192.0.2.2"),
  "        a11y-worker-3:", "          ansible_host: 192.0.2.3", `          ${MARK} # seen by hand`,
  "        a11y-worker-4:", "          ansible_host: 192.0.2.4");

const URLS = [1, 2, 3, 4].map((n) => `http://192.0.2.${n}:8765`);

test("a parked host is out of the capture set and still in the whole fleet, mark above or below the address", () => {
  assert.equal(fleetEnvOutput(WITH_A_PARKED_HOST).stdout, `export A11Y_WORKERS='${URLS[0]},${URLS[3]}'\n`);
  assert.deepEqual(workersFromInventory(WITH_A_PARKED_HOST, { scope: "capture" }), [URLS[0], URLS[3]]);
  assert.deepEqual(workersFromInventory(WITH_A_PARKED_HOST), URLS);
  assert.equal(fleetEnvOutput(WITH_A_PARKED_HOST, { mode: "list" }).stdout, `${URLS.join("\n")}\n`);
});

test("each parked host is named on stderr with its URL, date and reason, and no kept host is", () => {
  const line = (n: number) => `fleet:env: a11y-worker-${n} (http://192.0.2.${n}:8765) is NOT in A11Y_WORKERS -- `
    + "it is parked since 2026-12-22: no answer to Wake on LAN, needs a physical check. "
    + "It is still enrolled: `--list`, `doctor` and `fleet:status` name it.\n";
  const { stdout, stderr } = fleetEnvOutput(WITH_A_PARKED_HOST);
  assert.equal(stderr, line(2) + line(3));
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
  const { stdout, stderr } = fleetEnvOutput(inventory);
  assert.equal(stdout, `export A11Y_WORKERS='${URLS[0]}'\n`);
  assert.equal(stderr.match(/a11y-worker-2/g)?.length, 1);
  assert.match(stderr, /it is parked since 2026-12-22/);
  assert.doesNotMatch(stderr, /a11y_capture/);
});

test("a mark this reader cannot honour is an ERROR naming the line", () => {
  const under = (line: string) => fleet("        a11y-worker-1:", "          ansible_host: 192.0.2.1", `          ${line}`);
  for (const bad of ["a11y_parked: true", "a11y_parked:", 'a11y_parked: "no answer"', 'a11y_parked: "2026-12-22: "',
    "a11y_parked: 2026-12-22: no answer", "a11y_parked: '2026-12-22: no answer'"]) {
    assert.throws(() => workersFromInventory(under(bad)),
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
  assert.throws(() => fleetEnvOutput(onlyParked),
    { message: "every host under a11y_workers.hosts declares a11y_capture: false or a11y_parked, so the capture set is empty." });
  const onlyCold = fleet("        a11y-worker-1:", "          ansible_host: 192.0.2.1", "          a11y_capture: false");
  assert.throws(() => fleetEnvOutput(onlyCold),
    { message: "every host under a11y_workers.hosts declares a11y_capture: false, so the capture set is empty." });
});

test("a key that carries only an anchor, a tag or a comment still opens its block", () => {
  const inventory = ["all: # the estate", "  children: &groups", "    a11y_workers: !!map", "      hosts: &boxes # ten",
    "        a11y-worker-1: # by the door", "          ansible_host: 192.0.2.1"].join("\n");
  assert.deepEqual(workerNamesFromInventory(inventory), { [URLS[0]]: "a11y-worker-1" });
});

test("a quoted, numeric or colon-carrying host key names its own host and keeps its own flags", () => {
  for (const [key, name] of [['"a11y-worker-2"', "a11y-worker-2"], ["'a11y-worker-2'", "a11y-worker-2"],
    ["192.0.2.2", "192.0.2.2"], ["box-b.lan:22", "box-b.lan:22"]]) {
    const inventory = fleet("        a11y-worker-1:", "          ansible_host: 192.0.2.1", "          a11y_capture: false",
      `        ${key}:`, "          ansible_host: 192.0.2.2");
    assert.equal(workerNamesFromInventory(inventory)[URLS[1]], name, key);
    assert.deepEqual(workersFromInventory(inventory, { scope: "capture" }), [URLS[1]], key);
  }
});

test("a park reason may mention another key, as control's reader allows", () => {
  const inventory = fleet("        a11y-worker-1:", "          ansible_host: 192.0.2.1",
    "        a11y-worker-2:", "          ansible_host: 192.0.2.2",
    '          a11y_parked: "2026-12-22: had a11y_capture: false and ansible_host: wrong"');
  assert.match(fleetEnvOutput(inventory).stderr, /parked since 2026-12-22: had a11y_capture: false and ansible_host: wrong\./);
});
