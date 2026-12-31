/**
 * Relocated from control/src/fleet-layer/fleet-consistency.test.ts by a11ign#5350 (the fleet-owned half).
 * The pool assumes guests are interchangeable: cases are dispatched to whichever is free, the cache
 * lets any guest reuse another's evidence, and a good/bad pair is only comparable because both halves
 * came from equivalent machines. Two real divergences happened in one day and BOTH were caught by a
 * human reading a console by eye. These tests are the replacement for that.
 *
 * These files hold the PURE half: `fleetConsistency`, `MUST_MATCH`, `REPORTED_ONLY` and the two `describe*` printers, driven with
 * fixtures. The guards that read the WORKER's own source text (that every `MUST_MATCH`/`REPORTED_ONLY` path is a field the worker
 * actually sends) belong to the worker's layer, which owns that text, and are not here. This file holds what gates a run;
 * `fleet-consistency/coverage.test.ts` holds which fields were compared and `fleet-consistency/reported-only.test.ts` the channel
 * that gates nothing.
 *
 * The measured cases behind the tests:
 * - Edge auto-updated to 151 on one guest while others stayed on 150, despite the updater being policy-disabled.
 *   `StartupBoostEnabled` read 1 on two guests and 0 on a third: nothing keys on it, so only a check like this can see it.
 * - A guest on an older capture protocol is the worst case: its evidence means something different and the cache would mix them.
 * - An older worker that does not report a field must not be flagged against newer ones: missing data is missing data.
 * - A report that says "these differ" without saying what breaks is one an operator will learn to skip.
 * - guidepup 0.29.2 emitted an intermittent U+FFFC where 0.31.0 emits a consistent empty segment: same NVDA, same page,
 *   different evidence. During the upgrade the fleet was deliberately split and nothing would have noticed.
 * - `provisionRevision` was a cache key without being a consistency field: the only symptom was the cache quietly ceasing to hit.
 *   A uniformly unstamped pool is imprecise but not a split, and reporting it would cry wolf on every run.
 * - The display split (#1953, measured 2026-09-22; #1955): workers 2-6 at 1024x768 on the Intel adapter, 7-11 at 640x480 on the
 *   Basic Display Adapter, and `fleet:status` called them interchangeable. Without this positive control the field passes by
 *   being empty. Two guests holding the SAME mode must not be flagged, or the diagnostic gets switched off; the pool is pinned
 *   to 1024x768 (#1561).
 * - The rolling deploy of `windowSize` (#1561): pinned guests ask Edge for `--window-size=1024,768` while the rest report
 *   nothing on `--start-maximized`, with the same `captureProtocol`. One shared pin is the normal state after the deploy.
 * - `displayMode` (what the screen holds) and `windowSize` (what the worker asks Edge for) are equal only because provisioning
 *   made them so (#1567); a 1024x768 pin on a 1280x1024 desktop is how a wider pin would be measured.
 * - A display that cannot be read answers "unknown", not nothing, so that it is not skipped into looking like agreement (#1953).
 * - `.4` stops being a label when two workers share a last octet; the short form survives where it is unambiguous.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { describeMismatches, fleetConsistency } from "./fleet-consistency.ts";
import type { WithField } from "./fleet-consistency.types.ts";
import { guest, IP } from "./fleet-consistency/guests.test.support.ts";

test("a matched fleet is consistent", () => {
  const verdict = fleetConsistency([guest(`http://${IP.g4}:8765`), guest(`http://${IP.g5}:8765`)]);
  assert.equal(verdict.consistent, true);
  assert.deepEqual(verdict.mismatches, []);
});

test("the real Edge version split is caught", () => {
  const verdict = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { browserVersion: "151.0.4129.59" }),
    guest(`http://${IP.g5}:8765`, { browserVersion: "150.0.4078.105" }),
  ]);
  assert.equal(verdict.consistent, false);
  assert.equal(verdict.mismatches[0].field, "browserVersion");
  assert.match(describeMismatches(verdict.mismatches)[0], /\.4=151\.0\.4129\.59 \.5=150\.0\.4078\.105/);
});

test("the real StartupBoost policy split is caught", () => {
  const boosted = guest(`http://${IP.g4}:8765`);
  const verdict = fleetConsistency([
    { ...boosted, policy: { StartupBoostEnabled: 1, BackgroundModeEnabled: 0 } },
    guest(`http://${IP.g6}:8765`),
  ]);
  assert.equal(verdict.consistent, false);
  assert.ok(verdict.mismatches.some((m) => m.field === "edgePolicy.StartupBoostEnabled"));
});

test("a guest on an older capture protocol is caught", () => {
  const verdict = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { captureProtocol: 2 }),
    guest(`http://${IP.g5}:8765`, { captureProtocol: 1 }),
  ]);
  assert.ok(verdict.mismatches.some((m) => m.field === "captureProtocol"));
});

test("a mixed-architecture fleet is caught", () => {
  const verdict = fleetConsistency([
    guest("http://a:8765", { architecture: "arm64" }),
    guest("http://b:8765", { architecture: "x64" }),
  ]);
  assert.ok(verdict.mismatches.some((m) => m.field === "architecture"));
});

test("an absent field is not a mismatch", () => {
  const partial = { worker: "http://old:8765", environment: { browserVersion: "151.0.4129.59" }, policy: {} };
  assert.equal(fleetConsistency([guest("http://new:8765"), partial]).consistent, true);
});

test("one guest, or none, is not a finding", () => {
  assert.equal(fleetConsistency([guest("http://a:8765")]).consistent, true);
  assert.equal(fleetConsistency([]).consistent, true);
  assert.equal(fleetConsistency(undefined as never).consistent, true);
});

test("every mismatch explains why it matters", () => {
  const verdict = fleetConsistency([
    guest("http://a:8765", { browserVersion: "151.0.4129.59" }),
    guest("http://b:8765", { browserVersion: "150.0.4078.105" }),
  ]);
  for (const line of describeMismatches(verdict.mismatches)) {
    assert.match(line, / — .{10,}/, `no explanation in: ${line}`);
  }
});

test("a guidepup version split is caught", () => {
  const verdict = fleetConsistency([
    guest("http://a:8765", { guidepupVersion: "0.31.0" }),
    guest("http://b:8765", { guidepupVersion: "0.29.2" }),
  ]);
  assert.equal(verdict.consistent, false);
  assert.ok(verdict.mismatches.some((m) => m.field === "guidepupVersion"));
});

test("a fleet split by provisioning is reported", () => {
  const { consistent, mismatches } = fleetConsistency([
    { worker: `http://${IP.g4}:8765`, environment: { provisionRevision: "unstamped" } },
    { worker: `http://${IP.g5}:8765`, environment: { provisionRevision: "a1b2c3d-0f1e2d3c4b5a6978" } },
  ]);
  assert.equal(consistent, false);
  assert.equal(mismatches.length, 1);
  assert.equal(mismatches[0].field, "provisionRevision");
});

test("a uniformly unstamped fleet is consistent", () => {
  const { consistent } = fleetConsistency([
    { worker: "a", environment: { provisionRevision: "unstamped" } },
    { worker: "b", environment: { provisionRevision: "unstamped" } },
  ]);
  assert.equal(consistent, true);
});

test("THE REAL DISPLAY SPLIT IS CAUGHT -- 1024x768 against 640x480", () => {
  const { consistent, mismatches } = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { displayMode: "1024x768" }),
    guest(`http://${IP.g5}:8765`, { displayMode: "640x480" }),
  ]);
  assert.equal(consistent, false);
  assert.equal(mismatches.length, 1);
  assert.equal(mismatches[0].field, "displayMode");
  assert.match(describeMismatches(mismatches)[0], /\.4=1024x768 \.5=640x480/);
});

test("a fleet on one display mode is consistent", () => {
  const { consistent, mismatches } = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { displayMode: "1024x768" }),
    guest(`http://${IP.g5}:8765`, { displayMode: "1024x768" }),
  ]);
  assert.equal(consistent, true);
  assert.deepEqual(mismatches, []);
});

test("THE ROLLING DEPLOY IS CAUGHT -- a pinned guest against a still-maximized one", () => {
  const { consistent, mismatches } = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { windowSize: "1024x768" }),
    guest(`http://${IP.g5}:8765`, { windowSize: "maximized" }),
  ]);
  assert.equal(consistent, false);
  assert.equal(mismatches.length, 1);
  assert.equal(mismatches[0].field, "windowSize");
  assert.match(describeMismatches(mismatches)[0], /\.4=1024x768 \.5=maximized/);
});

test("a fleet pinned to one window size is consistent", () => {
  const { consistent, mismatches } = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { windowSize: "1024x768" }),
    guest(`http://${IP.g5}:8765`, { windowSize: "1024x768" }),
  ]);
  assert.equal(consistent, true);
  assert.deepEqual(mismatches, []);
});

test("#1561: the PIN and the DESKTOP are two fields, and a guest can differ on either", () => {
  const { mismatches } = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { displayMode: "1024x768", windowSize: "1024x768" }),
    guest(`http://${IP.g5}:8765`, { displayMode: "1280x1024", windowSize: "1024x768" }),
  ]);
  assert.deepEqual(mismatches.map((m: WithField) => m.field), ["displayMode"],
    "the desktops differ and the pins agree, so exactly one of the two fields may fire");
});

test("a guest whose display could not be read is reported, not skipped", () => {
  const { consistent, mismatches } = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { displayMode: "1024x768" }),
    guest(`http://${IP.g5}:8765`, { displayMode: "unknown" }),
  ]);
  assert.equal(consistent, false);
  assert.ok(mismatches.some((m) => m.field === "displayMode"));
});

test("a shortened worker label must still distinguish the workers", () => {
  const collide = describeMismatches([{
    field: "browserVersion",
    why: "Edge announces differently across releases",
    values: { "http://127.0.0.1:9201": "151.0.1", "http://127.0.0.1:9202": "150.0.9" },
  }])[0];
  assert.match(collide, /127\.0\.0\.1:9201=151\.0\.1/);
  assert.match(collide, /127\.0\.0\.1:9202=150\.0\.9/);

  const distinct = describeMismatches([{
    field: "browserVersion",
    why: "Edge announces differently across releases",
    values: { "http://203.0.113.83:8765": "151.0.1", [`http://${IP.h84}:8765`]: "150.0.9" },
  }])[0];
  assert.match(distinct, /\.83=151\.0\.1 \.84=150\.0\.9/);
});
