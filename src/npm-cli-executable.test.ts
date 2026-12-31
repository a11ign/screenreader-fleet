/**
 * `npm-cli-executable.ts` is a DELIBERATE duplicate of `@a11ign/toolchain/lib/npm-cli-executable`,
 * forced by the identical publish boundary `git-safe-env.test.ts` (beside this file) already explains:
 * `check-worker-code.mjs`/`deploy-worker.mjs` ship as `bin` entries, so nothing they import can reach
 * outside `@a11ign/screenreader-fleet`.
 *
 * This is CLAUDE.md's remedy #3 ("pin them equal with a test") applied to the one case remedy #1
 * ("delete a copy") cannot reach: the two files cross a package-publishing boundary neither side can
 * import through. Behavioural parity, not textual diffing.
 *
 * REWRITTEN FOR #492's REOPENING. The old version of this file pinned `npmCliExecutable(name)` — the
 * `.cmd`-suffix approach — equal across both copies under a `process.platform` override. That premise
 * (Node auto-routes a bare `.cmd` through `cmd.exe`) stopped being true in April 2024 (CVE-2024-27980,
 * "BatBadBut"), and the win32 branch was verified only by overriding `process.platform` in a unit test —
 * never against a real Windows platform, which is exactly the gap that let the regression through (see
 * `npm-cli-executable.ts`'s header for the incident). The replacement API has NO platform branching: both
 * candidate layouts (Windows-shaped, POSIX-shaped) are tried unconditionally on every platform, so there
 * is nothing here for a `process.platform` override to exercise — `process.execPath` is the only input,
 * and it is overridden directly below instead.
 *
 * Relocated from control/src/fleet-layer/npm-cli-executable.test.ts by a11ign#5350 (the fleet-owned half).
 *
 * The candidate-order test empties PATH: with nothing named npx on it, #1268's third candidate is absent and
 * the two fixed layouts are the whole list, in their measured order. `join()` normalises the `bin/..` away, so
 * the POSIX-shaped candidate lands at .../lib/..., not .../bin/../lib/... -- the SEMANTIC layout (node in
 * bin/, npm one level up in lib/) still holds.
 *
 * The test that resolves the real npm overrides nothing: this Node install genuinely has npm beside it, so it
 * exercises the real existsSync check rather than a fake candidate list -- the one thing a unit guard CAN
 * prove (it cannot prove a real spawn succeeds; only a real windows-2022 dispatch can).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync,rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  npmCliInvocation as toolchainInvocation,
  npmCliScriptCandidates as toolchainCandidates,
  pnpmCliInvocation as toolchainPnpm,
  resolveNpmCliScript as toolchainResolve,
} from "@a11ign/toolchain/lib/npm-cli-executable";

import {
  npmCliInvocation as localInvocation,
  npmCliScriptCandidates as localCandidates,
  pnpmCliInvocation as localPnpm,
  resolveNpmCliScript as localResolve,
} from "./npm-cli-executable.ts";
import type { AgreeExpected, InDirectoryFunction, ResolveNpmScript, WithExecPathFunction, WithNpmExecpathFunction, WithPathFunction } from "./npm-cli-executable.types.ts";

/**
 * realpath'd: macOS's tmpdir is itself a symlink (/var -> /private/var), and the candidates compared with it are
 * real.
 *
 * @param prefix how the directory's name starts
 * @param function_ what runs in it, before it is removed
 */
function inTemporaryDirectory(prefix: string, function_: InDirectoryFunction): void {
  const made = mkdtempSync(join(tmpdir(), prefix));
  const root = realpathSync(made);
  try {
    function_(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("both copies agree on the candidate list, in order, for both npx and npm", () => {
  for (const name of ["npx", "npm"] as const) {
    assert.deepEqual(localCandidates(name), toolchainCandidates(name));
  }
});

test("both copies build the Windows-shaped candidate first and the POSIX-shaped one second", () => {
  withPath("", () => withExecPath("/fake/node-install/bin/node", () => {
    const candidates = toolchainCandidates("npx");
    assert.equal(candidates.length, 2);
    assert.match(candidates[0], /\/fake\/node-install\/bin\/node_modules\/npm\/bin\/npx-cli\.js$/);
    assert.match(candidates[1], /\/fake\/node-install\/lib\/node_modules\/npm\/bin\/npx-cli\.js$/);
    assert.deepEqual(localCandidates("npx"), candidates);
  }));
});

test("#1268: the Debian layout -- npx on PATH is a symlink to the CLI script, and that script is the third candidate", () => {
  inTemporaryDirectory("npm-cli-debian-", (root) => assertDebianLayoutResolves(root));
});

/**
 * Ubuntu's `nodejs`/`npm` packages: /usr/bin/npx -> ../share/nodejs/npm/bin/npx-cli.js, with node at
 * /usr/bin/node, so neither fixed layout exists. Reproduced under `root`, PATH pointed at it.
 */
function assertDebianLayoutResolves(root: string): void {
  mkdirSync(join(root, "bin"));
  mkdirSync(join(root, "share", "nodejs", "npm", "bin"), { recursive: true });
  const script = join(root, "share", "nodejs", "npm", "bin", "npx-cli.js");
  writeFileSync(script, "// fake npx-cli.js\n");
  symlinkSync(join("..", "share", "nodejs", "npm", "bin", "npx-cli.js"), join(root, "bin", "npx"));
  withPath(join(root, "bin"), () => withExecPath(join(root, "bin", "node"), () => assertThirdCandidateIs(script)));
}

/**
 * Runs `function_` with `PATH` overridden (#1268's third candidate reads it), restored afterwards.
 *
 * @param path what `PATH` is made to be
 * @param function_ what runs meanwhile
 */
function withPath(path: string, function_: WithPathFunction): void {
  const original = process.env.PATH;
  try {
    process.env.PATH = path;
    function_();
  } finally {
    process.env.PATH = original;
  }
}

/**
 * Runs `function_` with `process.execPath` overridden, and restores it afterwards even if it throws.
 *
 * @param execPath the path Node is made to report
 * @param function_ what runs meanwhile
 */
function withExecPath(execPath: string, function_: WithExecPathFunction): void {
  const original = Object.getOwnPropertyDescriptor(process, "execPath");
  try {
    Object.defineProperty(process, "execPath", { value: execPath, configurable: true });
    function_();
  } finally {
    if (original) Object.defineProperty(process, "execPath", original);
  }
}

/** Both copies list `script` third and resolve to it. */
function assertThirdCandidateIs(script: string): void {
  const candidates = toolchainCandidates("npx");
  assert.equal(candidates.length, 3, "two fixed layouts plus the PATH-derived one");
  assert.equal(candidates[2], script, "the symlink's target IS the script on Debian");
  assert.deepEqual(localCandidates("npx"), candidates);
  assert.equal(toolchainResolve("npx"), script, "and it resolves, where the fixed layouts do not exist");
  assert.equal(localResolve("npx"), script);
}

test("#1268: an npx wrapper on PATH that is not itself the script yields the script beside it", () => {
  inTemporaryDirectory("npm-cli-wrapper-", (root) => assertWrapperYieldsScript(root));
});

/**
 * The upstream tarball shape seen from PATH: <prefix>/bin/npx -> ../lib/node_modules/npm/bin/npx (a
 * wrapper), and npx-cli.js sits beside the wrapper's real location. `root` is the prefix.
 */
function assertWrapperYieldsScript(root: string): void {
  mkdirSync(join(root, "bin"));
  mkdirSync(join(root, "lib", "node_modules", "npm", "bin"), { recursive: true });
  writeFileSync(join(root, "lib", "node_modules", "npm", "bin", "npx"), "#!/bin/sh\n");
  writeFileSync(join(root, "lib", "node_modules", "npm", "bin", "npx-cli.js"), "// fake\n");
  symlinkSync(join("..", "lib", "node_modules", "npm", "bin", "npx"), join(root, "bin", "npx"));
  withPath(join(root, "bin"), () => withExecPath("/fake/node-install/bin/node", () => {
    assert.equal(toolchainCandidates("npx")[2], join(root, "lib", "node_modules", "npm", "bin", "npx-cli.js"));
  }));
}

test("both copies resolve the real, currently-running npm CLI script to the same path", () => {
  for (const name of ["npx", "npm"] as const) {
    assert.equal(localResolve(name), toolchainResolve(name));
  }
});

test("both copies throw, naming every candidate tried, when neither layout exists", () => {
  withPath("", () => withExecPath("/nonexistent/node-install/bin/node", () => {
    for (const name of ["npx", "npm"] as const) assertBothNameEveryCandidate(name);
  }));
});

/** Each copy's refusal to resolve `name` lists what it tried. */
function assertBothNameEveryCandidate(name: "npx" | "npm"): void {
  assertRefusalNames(() => toolchainResolve(name), toolchainCandidates(name));
  assertRefusalNames(() => localResolve(name), localCandidates(name));
}

/** `resolve` throws, saying what it could not find and naming all of `candidates`. */
function assertRefusalNames(resolve: ResolveNpmScript, candidates: string[]): void {
  assert.throws(resolve, (error: Error) => {
    assert.match(error.message, /could not find npm's own/);
    for (const candidate of candidates) assert.ok(error.message.includes(candidate));
    return true;
  });
}

test("both copies build the identical argv shape: process.execPath, the resolved script, then the caller's args unchanged", () => {
  for (const name of ["npx", "npm"] as const) assertSameArgvShape(name);
});

function assertSameArgvShape(name: "npx" | "npm"): void {
  const arguments_ = ["tsc", "--build", "--force"];
  const toolchainResult = toolchainInvocation(name, arguments_);
  const localResult = localInvocation(name, arguments_);
  assert.deepEqual(localResult, toolchainResult);
  assert.equal(toolchainResult.command, process.execPath);
  assert.deepEqual(toolchainResult.args, [toolchainResolve(name), ...arguments_]);
}

test("#2890: both copies reach pnpm the same three ways, in the same order, and say what was tried when none exists", () => {
  inTemporaryDirectory("pnpm-cli-parity-", (root) => assertSamePnpmInvocations(root));
});

/**
 * The three ways, laid under `root`: started BY pnpm, npm_execpath wins over everything on PATH; with no pnpm
 * anywhere but corepack on PATH it is `corepack pnpm ...`; a pnpm on PATH outranks corepack; and with nothing
 * at all both throw the same words.
 */
function assertSamePnpmInvocations(root: string): void {
  const arguments_ = ["exec", "tsc", "--build"];
  const parentScript = join(root, "pnpm.cjs");
  writeFileSync(parentScript, "// fake pnpm.cjs\n");
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "corepack"), "#!/bin/sh\n");
  const agree = (expected: AgreeExpected) => assertBothInvoke(arguments_, expected);
  withNpmExecpath(parentScript, () => withPath(bin, () => agree({ command: process.execPath, args: [parentScript, ...arguments_] })));
  withNpmExecpath(undefined, () => withPath(bin, () => agree({ command: join(bin, "corepack"), args: ["pnpm", ...arguments_] })));
  writeFileSync(join(bin, "pnpm"), "#!/bin/sh\n");
  withNpmExecpath(undefined, () => withPath(bin, () => agree({ command: join(bin, "pnpm"), args: arguments_ })));
  withNpmExecpath(undefined, () => withPath("", () => assertBothFindNoPnpm(arguments_)));
}

/**
 * Runs `function_` with `npm_execpath` set (or removed), restored afterwards.
 *
 * @param value what it is made to be, or undefined to remove it
 * @param function_ what runs meanwhile
 */
function withNpmExecpath(value: string | undefined, function_: WithNpmExecpathFunction): void {
  const original = process.env.npm_execpath;
  try {
    setNpmExecpath(value);
    function_();
  } finally {
    setNpmExecpath(original);
  }
}

function setNpmExecpath(value: string | undefined): void {
  if (value === undefined) delete process.env.npm_execpath;
  else process.env.npm_execpath = value;
}

/** Both copies turn `arguments_` into the `expected` command. */
function assertBothInvoke(arguments_: string[], expected: AgreeExpected): void {
  assert.deepEqual(toolchainPnpm(arguments_), expected);
  assert.deepEqual(localPnpm(arguments_), expected);
}

/** Both copies refuse `arguments_` in the same words. */
function assertBothFindNoPnpm(arguments_: string[]): void {
  assert.throws(() => toolchainPnpm(arguments_), /could not find pnpm/);
  assert.throws(() => localPnpm(arguments_), /could not find pnpm/);
}
