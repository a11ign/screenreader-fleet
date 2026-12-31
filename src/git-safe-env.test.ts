/**
 * Relocated from control/src/fleet-layer/git-safe-env.test.ts by a11ign#5350 (the fleet-owned half).
 *
 * `git-safe-env.ts` is a DELIBERATE duplicate of `@a11ign/toolchain/lib/git-env`, forced by a publish boundary
 * this package's own header explains: `check-worker-code.mjs`/`deploy-worker.mjs` ship as `bin` entries, so
 * nothing they import can reach outside `@a11ign/screenreader-fleet`.
 *
 * This is CLAUDE.md's remedy #3 ("pin them equal with a test") applied to the one case remedy #1
 * ("delete a copy") cannot reach: the two files cross a package-publishing boundary neither side can
 * import through. Behavioural parity, not textual diffing — a textually different implementation that
 * still strips every GIT_* key and nothing else is just as safe as a byte-identical one. The toolchain
 * ships compiled output, so its TypeScript source cannot be compared to this file byte for byte; the
 * test pins behaviour instead.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { KNOWN_GIT_REDIRECT_VARS as toolchainKnown,sandboxGitEnv as toolchainSandboxGitEnvironment }
  from "@a11ign/toolchain/lib/git-env";

import { KNOWN_GIT_REDIRECT_VARS as localKnown,sandboxGitEnv as localSandboxGitEnvironment } from "./git-safe-env.ts";
import { compareCodeUnits } from "./lib/compare-code-units.ts";

test("KNOWN_GIT_REDIRECT_VARS matches the toolchain copy, so the documentation cannot drift silently", () => {
  assert.deepEqual([...localKnown].toSorted(compareCodeUnits), [...toolchainKnown].toSorted(compareCodeUnits));
});

test("sandboxGitEnv behaves identically on a clean environment", () => {
  assert.deepEqual(localSandboxGitEnvironment(), toolchainSandboxGitEnvironment());
});

test("sandboxGitEnv behaves identically when GIT_* variables are present, including an unlisted one", () => {
  const originalEnvironment = process.env;
  try {
    process.env = { ...originalEnvironment, GIT_DIR: "/somewhere/.git", GIT_A_FUTURE_VAR: "x", PATH: originalEnvironment.PATH ?? "" };
    assertBothScrubAlike();
  } finally {
    process.env = originalEnvironment;
  }
});

/** The two copies answer the same for the current environment, and neither answer holds a `GIT_*` key. */
function assertBothScrubAlike() {
  assert.deepEqual(localSandboxGitEnvironment(), toolchainSandboxGitEnvironment());
  for (const scrubbed of [localSandboxGitEnvironment(), toolchainSandboxGitEnvironment()]) assertNoGitKeys(scrubbed);
}

function assertNoGitKeys(scrubbed: Record<string, string | undefined>) {
  for (const key of Object.keys(scrubbed)) assert.ok(!key.startsWith("GIT_"), `leaked ${key}`);
}

test("sandboxGitEnv's `extra` argument behaves identically on both copies", () => {
  const extra = { A11Y_TEST: "1" };
  assert.deepEqual(localSandboxGitEnvironment(extra), toolchainSandboxGitEnvironment(extra));
});
