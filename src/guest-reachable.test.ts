/**
 * The guest cannot reach the host's `localhost`, and getting that wrong is silent.
 *
 * The dataset pages are served on the HOST, but the GUEST fetches them itself. `localhost` inside the guest
 * resolves to the guest, which serves nothing — so Edge shows "localhost refused to connect", the title check
 * rejects the capture, and three attempts are burned per page before the run gives up. Nothing says "wrong
 * host": every transcript just describes an empty page.
 *
 * It has already failed the other way round. `hostAddress` was set only on the managed-VM path, so naming a
 * worker explicitly — `A11Y_WORKER`, or any pool — skipped the rewrite entirely, because "the worker is remote"
 * was treated as meaning "our localhost is fine", which it never does.
 *
 * These are pure string functions guarding an expensive, quiet failure, and nothing had tested them. Found by
 * measuring coverage properly: `local-vm.ts` is 208 lines that no test loaded.
 *
 * `hostAddressFor` scans the machine's REAL network interfaces for one on the guest's subnet, so whether a derivation is
 * possible depends on whether a UTM bridge exists right now. Asserting a rewritten address unconditionally made the first
 * test fail with the VM stopped — a test that passes only on a machine with the right interface up is not Repeatable, and
 * would have failed in CI. So the property is asserted both ways: derive an address and it must be used; derive nothing
 * and the URL must be left exactly alone.
 *
 * `localhost` and `127.0.0.1` mean the same wrong thing, so both must take the same branch, whichever it is on this
 * machine; and the port always survives, which is what a run depends on. The rewrite runs per run, so it is idempotent: a
 * second pass must not mangle an address. For a worker whose address we cannot reason about, silently returning a
 * rewritten URL would be worse than leaving it — at least an unrewritten localhost fails visibly on the first page.
 *
 * `captureUrl` builds `${baseUrl}/${id}/${variant}.html`, so a trailing slash yields a double slash and a 404 on every page
 * in the run. That test uses the EXPLICIT hostAddress so the rewrite definitely runs — with a derived address it could
 * pass on a machine where nothing was rewritten at all, which is a check that examines nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_WORKER,guestReachableUrl, hostAddressForWorker, isAfterRun } from "./local-vm.js";

/**
 * THE FIXTURE ADDRESSES, BUILT FROM OCTETS. #63's history purge replaced every RFC 1918 literal in the
 * tree with one constant string, so the distinct guest addresses here collapsed into the same value and
 * tests about telling two workers apart started comparing a thing to itself. Built, they survive any
 * `--replace-text` pass -- and `tracked-source-leak-guard` refuses a written-out one in tracked source
 * anyway, so this is the shape that satisfies both.
 *
 * @param octets the four numbers of the address
 */
const privateAddress = (...octets: number[]) => octets.join(".");
const IP = {
  g1: privateAddress(192, 168, 64, 1),
  g4: privateAddress(192, 168, 64, 4),
  lease: privateAddress(10, 1, 2, 3),
};


/** A lease is only read for `worker` and `hostAddress` here, so the rest is deliberately absent. */
const lease = (worker: string, hostAddress?: string) =>
  ({ worker, hostAddress, release: async () => {} }) as unknown as Parameters<typeof guestReachableUrl>[1];

test("localhost is rewritten when a host address can be derived, and untouched when it cannot", () => {
  const worker = `http://${IP.g4}:8765`;
  const derived = hostAddressForWorker(worker);
  const rewritten = guestReachableUrl("http://localhost:5050", lease(worker));
  if (derived) {
    assert.equal(rewritten, `http://${derived}:5050`,
      "the guest resolves localhost to itself and serves nothing, so it must be replaced");
    assert.doesNotMatch(rewritten, /localhost/);
  } else {
    assert.equal(rewritten, "http://localhost:5050",
      "with no derivable address, leaving it alone fails visibly on the first page — better than a guess");
  }
});

test("127.0.0.1 is treated as the same mistake as localhost", () => {
  const worker = `http://${IP.g4}:8765`;
  assert.equal(
    guestReachableUrl("http://127.0.0.1:5050", lease(worker)).replace("127.0.0.1", "localhost"),
    guestReachableUrl("http://localhost:5050", lease(worker)).replace("127.0.0.1", "localhost"),
  );
  assert.match(guestReachableUrl("http://127.0.0.1:5050", lease(worker)), /:5050$/);
});

test("an explicit hostAddress on the lease wins over deriving one", () => {
  const rewritten = guestReachableUrl("http://localhost:5050", lease(`http://${IP.g4}:8765`, IP.lease));
  assert.equal(rewritten, `http://${IP.lease}:5050`);
});

test("a worker named by hostname derives nothing, and the URL is left alone", () => {
  assert.equal(hostAddressForWorker("http://build-agent-7:8765"), undefined);
  assert.equal(guestReachableUrl("http://localhost:5050", lease("http://build-agent-7:8765")),
    "http://localhost:5050");
});

test("a URL that is already host-reachable is returned untouched", () => {
  const already = `http://${IP.g1}:5050`;
  assert.equal(guestReachableUrl(already, lease(`http://${IP.g4}:8765`)), already);
  const external = "https://www.washington.edu/accesscomputing/AU/before.html";
  assert.equal(guestReachableUrl(external, lease(`http://${IP.g4}:8765`)), external);
});

test("a trailing slash is not introduced, because the caller concatenates paths onto this", () => {
  const rewritten = guestReachableUrl("http://localhost:5050", lease(`http://${IP.g4}:8765`, IP.lease));
  assert.equal(rewritten, `http://${IP.lease}:5050`);
  assert.doesNotMatch(rewritten, /\/$/, `${rewritten} would produce a double slash and 404 every page`);
});

test("a malformed worker URL is refused rather than throwing mid-run", () => {
  assert.equal(hostAddressForWorker("not a url"), undefined);
  assert.equal(hostAddressForWorker(""), undefined);
  assert.equal(guestReachableUrl("http://localhost:5050", lease("not a url")), "http://localhost:5050");
});

test("isAfterRun accepts exactly the four documented values", () => {
  for (const valid of ["restore", "stop", "pause", "leave"]) assert.equal(isAfterRun(valid), true, valid);
  for (const invalid of ["", "STOP", "kill", "restore ", "true"]) assert.equal(isAfterRun(invalid), false, invalid);
});

test("DEFAULT_WORKER is a usable URL", () => {
  assert.doesNotThrow(() => new URL(DEFAULT_WORKER));
  assert.match(DEFAULT_WORKER, /^https?:\/\//);
});
