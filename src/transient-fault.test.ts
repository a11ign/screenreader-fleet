/**
 * A worker that could not afford its own retry says so with `retrySkipped`, and the host reissues that case (A11-1248).
 * The fault codes are written out: the pinned `@a11ign/screenreader-worker` is older than the releases that name them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isTransient } from "./transient-fault.ts";

const SKIPPED = { elapsedMs: 400_000, remainingMs: 320_000 };
const failed = (code: string, retrySkipped?: unknown) => Object.assign(new Error(code), { code, retrySkipped });

for (const code of ["browser-lost", "foreign-window", "focus-walk-deadline"]) {
  test(`${code} is transient when the worker skipped its retry, and not otherwise`, () => {
    assert.equal(isTransient(failed(code, SKIPPED)), true);
    assert.equal(isTransient(failed(code)), false);
  });
}

test("a retrySkipped that is no object changes nothing", () => {
  for (const value of [null, true, "yes", 1, [SKIPPED]]) {
    assert.equal(isTransient(failed("browser-lost", value)), false, JSON.stringify(value));
    assert.equal(isTransient(failed("screen-reader-mute", value)), true, JSON.stringify(value));
  }
});

test("a network code heals wherever the client put it, on the error or on its cause", () => {
  assert.equal(isTransient(failed("EHOSTUNREACH")), true);
  const wrapped = new Error("request failed", { cause: { code: "EHOSTUNREACH" } });
  assert.equal(isTransient(wrapped), true);
});

test("a lost capture stays fatal: the worker said nothing about a retry", () => {
  assert.equal(isTransient(failed("CAPTURE_LOST")), false);
});
