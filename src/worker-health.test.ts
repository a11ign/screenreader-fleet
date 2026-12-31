/**
 * The signal that a guest is quietly costing 4x. It has to fire on a rate, not on failures, because the
 * worker's own retry keeps failures at zero — which is exactly how a 100%-broken NVDA hid in the pool.
 *
 * On "no health at all is not usable":
 * Distinct from the case above: absent FIELD means an old worker, absent HEALTH means we never heard.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assessWorker, workerIsUsable } from "./worker-health.ts";

/** Measured: 4 captures, 4 recoveries, nvdaStart 19.1s each, and the run saw no failures at all. */
const MEASURED_DEGRADED = { captures: 4, recoveries: 4, failures: 0 };

test("the real degraded worker is caught: every capture needed a recovery, zero failures", () => {
  const assessment = assessWorker(MEASURED_DEGRADED);
  assert.equal(assessment.degraded, true);
  assert.match(assessment.reason ?? "", /4 of 4 captures needed a screen-reader recovery \(100%\)/);
  assert.match(assessment.reason ?? "", /still serving, just slowly/);
});

test("the healthy worker beside it is not flagged", () => {
  assert.equal(assessWorker({ captures: 9, recoveries: 0, failures: 0 }).degraded, false);
});

/** NVDA dies occasionally on every guest; the retry exists for that. Only a RATE is a signal. */
const ONE_IN_THIRTY = { captures: 30, recoveries: 1, failures: 0 };

test("one recovery in a long healthy run is not degradation", () => {
  assert.equal(assessWorker(ONE_IN_THIRTY).degraded, false);
});

/** The first capture after a boot very often needs a recovery. Judging on it would evict every guest. */
const FIRST_AFTER_BOOT = { captures: 1, recoveries: 1, failures: 0 };

test("a fresh worker is never judged — too few captures to tell", () => {
  const assessment = assessWorker(FIRST_AFTER_BOOT);
  assert.equal(assessment.degraded, false);
  assert.equal(assessment.recoveryShare, null, "no rate should be claimed from one capture");
});

/** A worker that both fails and recovers is not thereby healthier. */
const FAILING_AND_RECOVERING = { captures: 2, recoveries: 3, failures: 2 };

test("failures count towards the denominator, not against the signal", () => {
  assert.equal(assessWorker(FAILING_AND_RECOVERING).degraded, true);
});

test("absent vitals are not degradation — an older worker reports none", () => {
  assert.equal(assessWorker(null).degraded, false);
  assert.equal(assessWorker(undefined).degraded, false);
  assert.equal(assessWorker({}).degraded, false);
});


/**
 * `workerIsUsable` exists because four call sites answered this question four different ways. The one that
 * matters is a worker predating the `ready` field: it reports neither, and two harnesses tested for truthiness
 * or `=== true`, so both would wait out their entire readiness budget against a healthy guest and then blame
 * the page.
 */
const FREE_AND_READY = { busy: false, ready: true };

test("a free, ready worker is usable", () => {
  assert.equal(workerIsUsable(FREE_AND_READY), true);
});

/** Firing a capture at a busy worker collects a 429, which the run then has to classify and retry. */
const BUSY = { busy: true, ready: true };

test("a busy worker is not usable, however ready it says it is", () => {
  assert.equal(workerIsUsable(BUSY), false);
});

/**
 * The whole point. `ready` is newer than some deployed guests; `!== false` keeps an un-redeployed worker in
 * service, and staleness has its own detector in `npm run worker:code`.
 */
const BEFORE_THE_READY_FIELD = { busy: false };

test("a worker with NO ready field is treated as usable, not as broken", () => {
  assert.equal(workerIsUsable(BEFORE_THE_READY_FIELD), true,
    "an older worker that does not report `ready` must not stall a run forever");
  assert.equal(workerIsUsable({}), true);
});

test("ready:false is respected — that is NVDA still warming up", () => {
  assert.equal(workerIsUsable({ busy: false, ready: false }), false);
});

test("no health at all is not usable", () => {
  assert.equal(workerIsUsable(null), false);
  assert.equal(workerIsUsable(undefined), false);
});
