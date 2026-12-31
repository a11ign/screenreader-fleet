/**
 * Relocated from control/src/fleet-layer/fleet-env.test.ts by a11ign#5350 (the fleet-owned half).
 * The inventory is the one place a machine is added, so this reader is the one place that can silently
 * lose one. A short fleet list is invisible — a run with eight workers looks exactly like a run with eight
 * workers — which is why every test below is about REFUSING rather than parsing.
 *
 * `fleet-env.test.ts` (beside this file) pins the module's load-without-install contract and its parity with the
 * toolchain's flag guard; this file pins what the inventory reader and the env reader DECIDE, on fixtures.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
configuredWorkers, DEFAULT_WORKER_PORT,   namedInventoryWorkers,
portFromGroupVars as portFromGroupVariables,   workersFromInventory } from "./fleet-env.ts";
import type { WithEnvironmentRun } from "./fleet-env-inventory.test.types.ts";

test("hosts become worker URLs on the declared port", () => {
  const workers = workersFromInventory([
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", "          ansible_host: 203.0.113.83",
    "        a11y-worker-2:", "          ansible_host: REDACTED-INTERNAL-ADDRESS",
  ].join("\n"), { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.83:8765", "http://REDACTED-INTERNAL-ADDRESS:8765"]);
});

/**
 * Commenting a box out is how you take it out of rotation for a week. It must not come back because a
 * regex was hungry.
 */
const WITH_A_COMMENTED_OUT_HOST = [
  "all:", "  children:", "    a11y_workers:", "      hosts:",
  "        a11y-worker-1:", "          ansible_host: 203.0.113.83",
  "        # a11y-worker-2:", "        #   ansible_host: REDACTED-INTERNAL-ADDRESS",
].join("\n");

test("a commented-out machine is not in the fleet", () => {
  const workers = workersFromInventory(WITH_A_COMMENTED_OUT_HOST);

  assert.deepEqual(workers, [`http://203.0.113.83:${DEFAULT_WORKER_PORT}`]);
});

/**
 * The whole point of the refusal. Losing a machine here means it is provisioned, updated, and never dispatched to —
 * and nothing reports a worker it does not know exists.
 */
const AN_UNREADABLE_HOST = "          ansible_host: [203.0.113.83, REDACTED-INTERNAL-ADDRESS]";

test("a host entry this reader does not understand is an ERROR, not a silent omission", () => {
  assert.throws(
    () => workersFromInventory(AN_UNREADABLE_HOST),
    /looks like a host entry but does not parse/);
});

/**
 * An empty A11Y_WORKERS makes the orchestrator fall back to looking for local UTM VMs, which on the
 * Linux control plane do not exist — so the failure would surface as something unrelated.
 */
const WITH_NO_HOSTS = "all:\n  children:\n    a11y_workers:\n      hosts:\n";

test("an inventory with no hosts is refused rather than returning an empty fleet", () => {
  assert.throws(() => workersFromInventory(WITH_NO_HOSTS),
    /no hosts found/);
});

test("quoted addresses are accepted, because YAML allows them", () => {
  assert.deepEqual(workersFromInventory([
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", '          ansible_host: "203.0.113.83"',
  ].join("\n"), { port: 1 }), ["http://203.0.113.83:1"]);
});

test("the port comes from the group vars, not from a second copy in here", () => {
  assert.equal(portFromGroupVariables("a11y_port: 9999\n"), 9999);
  assert.equal(portFromGroupVariables("nothing here\n"), DEFAULT_WORKER_PORT);
});

/**
 * `configuredWorkers` replaced three parsers that disagreed. The precedence test is the one that matters:
 * doctor preferred A11Y_WORKERS and check-worker-code preferred A11Y_WORKER, so with both set the two
 * commands described DIFFERENT MACHINES — and "doctor is happy" / "a worker is stale" could be true
 * statements about disjoint sets, with nothing anywhere to say so.
 *
 * @param variables what each variable is for the length of the call
 * @param run the assertions made under them
 */
function withEnvironment(variables: Record<string, string | undefined>, run: WithEnvironmentRun) {
  const saved = { A11Y_WORKER: process.env.A11Y_WORKER, A11Y_WORKERS: process.env.A11Y_WORKERS };
  try {
    setEnvironment(variables);
    run();
  } finally {
    setEnvironment(saved);
  }
}

/**
 * Sets each variable, or removes it where the value is undefined.
 *
 * @param variables the values by name
 */
function setEnvironment(variables: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(variables)) setVariable(name, value);
}

function setVariable(name: string, value: string | undefined) {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

test("A11Y_WORKERS wins over A11Y_WORKER, so every command describes the same fleet", () => {
  withEnvironment({ A11Y_WORKERS: "http://REDACTED-INTERNAL-ADDRESS:8765,http://REDACTED-INTERNAL-ADDRESS:8765", A11Y_WORKER: "http://REDACTED-INTERNAL-ADDRESS:8765" }, () => {
    assert.deepEqual(configuredWorkers().map((w) => w.url),
      ["http://REDACTED-INTERNAL-ADDRESS:8765", "http://REDACTED-INTERNAL-ADDRESS:8765"],
      "the plural names the pool a run dispatches across; a diagnostic about a different set is worse "
      + "than no diagnostic");
  });
});

test("the singular is still honoured when it is the only one set", () => {
  withEnvironment({ A11Y_WORKERS: undefined, A11Y_WORKER: "http://REDACTED-INTERNAL-ADDRESS:8765" }, () => {
    assert.deepEqual(configuredWorkers().map((w) => w.url), ["http://REDACTED-INTERNAL-ADDRESS:8765"]);
  });
});

/**
 * `A11Y_WORKERS=a, b` otherwise yields a URL with a leading space, which fails to parse and reports as
 * an unreachable worker — a configuration typo wearing a dead-machine costume.
 */
const UNTIDY_SPELLING = "http://REDACTED-INTERNAL-ADDRESS:8765/, http://REDACTED-INTERNAL-ADDRESS:8765 ,";

test("entries are trimmed and de-slashed", () => {
  withEnvironment({ A11Y_WORKERS: UNTIDY_SPELLING, A11Y_WORKER: undefined }, () => {
    assert.deepEqual(configuredWorkers().map((w) => w.url),
      ["http://REDACTED-INTERNAL-ADDRESS:8765", "http://REDACTED-INTERNAL-ADDRESS:8765"]);
  });
});

test("nothing set is an empty list, not null — 'no worker named' is a normal state", () => {
  withEnvironment({ A11Y_WORKERS: undefined, A11Y_WORKER: undefined }, () => {
    assert.deepEqual(configuredWorkers(), []);
  });
});

test("the name is the host, for a readable per-worker report", () => {
  withEnvironment({ A11Y_WORKERS: "http://203.0.113.83:8765", A11Y_WORKER: undefined }, () => {
    assert.equal(configuredWorkers()[0].name, "203.0.113.83:8765");
  });
});

/**
 * Group awareness. This reader was groupless until 2026-08-21, which meant `inventory.yml` could only
 * ever describe capture workers: adding the lab container to it would have put `http://<lab>:8765` into
 * `A11Y_WORKERS` and a run would have dispatched capture cases to a box with no NVDA on it. Nothing
 * would have said so — `fleet:status` would just have shown one unreachable "worker". So the lab and
 * control containers belong in the inventory (one source of truth for what exists) without becoming
 * things a run dispatches to.
 */
const WITH_A_LAB_AFTER = [
  "all:", "  children:", "    a11y_workers:", "      hosts:",
  "        a11y-worker-2:", "          ansible_host: 203.0.113.107",
  "    a11y_lab:", "      hosts:",
  "        a11y-lab:", "          ansible_host: 203.0.113.79",
].join("\n");

test("a host in another group is NOT a capture worker", () => {
  const workers = workersFromInventory(WITH_A_LAB_AFTER, { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.107:8765"]);
});

/**
 * Ordering is exactly the kind of thing a reformat changes, and a reader that only works when the
 * worker group comes first is one that breaks silently on somebody else's tidy-up.
 */
const WITH_A_LAB_BEFORE = [
  "all:", "  children:", "    a11y_lab:", "      hosts:",
  "        a11y-lab:", "          ansible_host: 203.0.113.79",
  "    a11y_workers:", "      hosts:",
  "        a11y-worker-2:", "          ansible_host: 203.0.113.107",
].join("\n");

test("group order does not matter — a non-worker group FIRST must not leak", () => {
  const workers = workersFromInventory(WITH_A_LAB_BEFORE, { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.107:8765"]);
});

/**
 * Including it recreates the phantom worker; dropping it silently shortens the fleet. Both are
 * invisible, so neither is a safe default.
 */
const AN_UNGROUPED_HOST = "        a11y-worker-1:\n          ansible_host: 203.0.113.83";

test("a host in no group at all is an ERROR, not a guess", () => {
  assert.throws(
    () => workersFromInventory(AN_UNGROUPED_HOST),
    /declares a host outside any group/);
});

/**
 * `mac:` sits at the same indentation as `ansible_host:`, so a path tracker that mishandled leaves
 * would lose the group and reject a perfectly good worker.
 */
const WITH_A_MAC_ADDRESS = [
  "all:", "  children:", "    a11y_workers:", "      hosts:",
  "        a11y-worker-2:", '          mac: "e8:6a:64:e2:3c:8d"',
  "          ansible_host: 203.0.113.107",
].join("\n");

test("host vars other than the address do not disturb the group", () => {
  const workers = workersFromInventory(WITH_A_MAC_ADDRESS, { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.107:8765"]);
});

/**
 * The real file uses two spaces per level; a reader that hardcoded that would break on a reformat and
 * report a short fleet, which is the failure mode this module is built to refuse.
 */
const WITH_WIDER_INDENTATION = [
  "all:", "    children:", "        a11y_workers:", "            hosts:",
  "                a11y-worker-2:", "                    ansible_host: 203.0.113.107",
].join("\n");

test("indentation width is not assumed", () => {
  const workers = workersFromInventory(WITH_WIDER_INDENTATION, { port: 8765 });

  assert.deepEqual(workers, ["http://203.0.113.107:8765"]);
});

test("asking for a group that has no hosts is refused, naming the group", () => {
  assert.throws(() => workersFromInventory([
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-2:", "          ansible_host: 203.0.113.107",
  ].join("\n"), { group: "a11y_lab" }), /no hosts found under a11y_lab\.hosts/);
});

/**
 * The ENV route into the same defect the `--worker=` clients now refuse. `A11Y_WORKERS=http://:8765`
 * used to pass straight through here into `doctor`, `worker:code`, `fleet:status` and the dataset
 * runner — each of which would then report a machine that cannot be addressed as one that is merely
 * not answering, which is the single most misleading thing this fleet tooling can say.
 */
const UNADDRESSABLE = "http://:8765";

test("a malformed entry in A11Y_WORKERS is refused, naming the variable", () => {
  const original = process.env.A11Y_WORKERS;
  try {
    process.env.A11Y_WORKERS = UNADDRESSABLE;
    assert.throws(() => configuredWorkers(), /A11Y_WORKERS=http:\/\/:8765/);
  } finally {
    if (original === undefined) delete process.env.A11Y_WORKERS;
    else process.env.A11Y_WORKERS = original;
  }
});

/**
 * Fail closed. A pool of one where two were named looks exactly like a pool of one, which is this
 * module's founding complaint.
 */
const ONE_GOOD_ONE_BAD = "http://good:8765,http://:8765";

test("one bad entry fails the whole list, rather than silently shortening the fleet", () => {
  const original = process.env.A11Y_WORKERS;
  try {
    process.env.A11Y_WORKERS = ONE_GOOD_ONE_BAD;
    assert.throws(() => configuredWorkers(), /is not a URL/);
  } finally {
    if (original === undefined) delete process.env.A11Y_WORKERS;
    else process.env.A11Y_WORKERS = original;
  }
});

test("validation does NOT disturb the empty case, which is a normal state", () => {
  const workers = process.env.A11Y_WORKERS;
  const worker = process.env.A11Y_WORKER;
  try {
    assertNothingNamedIsEmpty();
  } finally {
    if (workers === undefined) delete process.env.A11Y_WORKERS; else process.env.A11Y_WORKERS = workers;
    if (worker === undefined) delete process.env.A11Y_WORKER; else process.env.A11Y_WORKER = worker;
  }
});

/**
 * "No worker was named" means "find the local VMs" and every caller branches on emptiness. Turning
 * that into a throw would break the default path for every developer on a Mac.
 */
function assertNothingNamedIsEmpty() {
  delete process.env.A11Y_WORKERS;
  delete process.env.A11Y_WORKER;
  assert.deepEqual(configuredWorkers(), []);
  process.env.A11Y_WORKERS = "";
  assert.deepEqual(configuredWorkers(), []);
  process.env.A11Y_WORKERS = " , ";
  assert.deepEqual(configuredWorkers(), []);
}

test("and it answers EMPTY rather than throwing when no inventory is declared", () => {
  const directory = mkdtempSync(join(tmpdir(), "fleet-env-named-"));
  try {
    assertEmptyOnlyWithoutFiles(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * A checkout with no fleet is supported, and a hint must not fail the command it is advising.
 *
 * The paths are INJECTED. Control's copy called `namedInventoryWorkers()` and asserted only that the answer was an
 * array, which passes whatever the default resolves to; here the default points at a sibling checkout that may or
 * may not exist, so a bare call would test the machine, not the reader.
 *
 * The second half is the positive control: the same call against files that DO exist is not empty, and carries the
 * host's NAME, so `[]` is the absence being answered rather than the reader never returning anything.
 *
 * @param directory an empty scratch directory
 */
function assertEmptyOnlyWithoutFiles(directory: string) {
  const missing = { inventoryPath: join(directory, "absent.yml"), groupVarsPath: join(directory, "absent-vars.yml") };
  assert.deepEqual(namedInventoryWorkers(missing), []);

  const inventoryPath = join(directory, "inventory.yml");
  const groupVariablesPath = join(directory, "group.yml");
  writeFileSync(inventoryPath, [
    "all:", "  children:", "    a11y_workers:", "      hosts:",
    "        a11y-worker-1:", "          ansible_host: 192.0.2.1",
    "        a11y-worker-2:", "          ansible_host: 192.0.2.2",
  ].join("\n"));
  writeFileSync(groupVariablesPath, "a11y_port: 9999\n");
  assert.deepEqual(namedInventoryWorkers({ inventoryPath, groupVarsPath: groupVariablesPath }), [
    { name: "a11y-worker-1", url: "http://192.0.2.1:9999" },
    { name: "a11y-worker-2", url: "http://192.0.2.2:9999" },
  ]);
}
