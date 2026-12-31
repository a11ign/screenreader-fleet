/**
 * NO RUNTIME DEPENDENCY NEEDS A NEWER NODE THAN THIS PACKAGE SAYS IT RUNS ON (a11ign/a11ign#5507). `@a11ign/toolchain` moved from
 * `devDependencies` to `dependencies` at 0.5.0, and its lockfile entry says `>=22.15.0` while `engines.node` said `>=20`: a Node 20
 * consumer could install a production dependency whose declared engine it does not satisfy. Nothing else reads the lockfile's
 * `engines`, so the next toolchain bump would reopen it silently.
 *
 * The lockfile is read rather than `node_modules`: it records each locked version's floor whether or not the package is installed, and
 * its importer entry names the version this package's own dependencies resolve to.
 *
 * A peer is counted even when it is optional: a consumer that judges runs it beside this package, so its floor binds that install. A contract
 * package such as `@a11ign/judge` is an optional peer (a11ign/a11ign ADR 0048, A11-537, A11-776); the version the lockfile holds for it is the exact pin in `devDependencies`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import type { EngineFloorViolationsOptions, Lockfile,Manifest } from "./engines-floor.test.types.ts";

const LOCKED_NODE = ">=22.15.0";

/**
 * One line for each runtime dependency or peer of `manifest` whose floor in `lockfile` is above `engines.node`. A package that declares
 * no engines sets no floor for this package to exceed. The `(…)` peer suffix on an importer's version is not part of the `packages` key.
 *
 * @param options the two files read
 * @param options.manifest this package's `package.json`
 * @param options.lockfile the pnpm lockfile
 */
function engineFloorViolations({ manifest, lockfile }: EngineFloorViolationsOptions): string[] {
  const declared = manifest.engines.node;
  const root = lockfile.importers["."];
  const runtime = [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})];
  return runtime.flatMap((name) => {
    const version = (root.dependencies[name] ?? root.devDependencies?.[name])?.version;
    if (version === undefined) throw new Error(`${name} is not in the lockfile's root importer`);
    const id = `${name}@${version.split("(", 1)[0]}`;
    const entry = lockfile.packages[id];
    if (!entry) throw new Error(`${id} is not in the lockfile's packages`);
    if (!entry.engines) return [];
    const locked = entry.engines.node;
    return isAbove(floorOf(locked), floorOf(declared)) ? `${id} needs ${locked}, package says ${declared}` : [];
  });
}

function isAbove(floor: number[], ceiling: number[]): boolean {
  const firstDifference = floor.map((part, i) => part - ceiling[i]).find((difference) => difference !== 0);
  return firstDifference !== undefined && firstDifference > 0;
}

/**
 * The lowest version `range` admits, read as the first `major[.minor[.patch]]` it names: `>=22.15.0` is 22.15.0 and `>=20` is 20.0.0.
 * A range with no version in it is an error, never a pass.
 */
function floorOf(range: string): number[] {
  const match = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(range);
  if (!match) throw new Error(`no version floor in engines range "${range}"`);
  return [match[1], match[2], match[3]].map((part) => Number(part ?? 0));
}

/**
 * The positive control for the real tree is the first test below, which fails on the base naming the offending dependency. The fixture
 * tests are the function's own controls: one must name the violation, and one with agreeing floors must stay silent, so a check that
 * always reports (or never does) cannot pass both.
 *
 * @param packageNode the floor this package declares; the dependency's locked floor is always `LOCKED_NODE`
 */
function fixture(packageNode: string) {
  return {
    manifest: { engines: { node: packageNode }, dependencies: { "@a11ign/toolchain": "0.9.0" } },
    lockfile: {
      importers: { ".": { dependencies: { "@a11ign/toolchain": { version: "0.9.0(@rslib/core@1.0.3)" } } } },
      packages: { "@a11ign/toolchain@0.9.0": { engines: { node: LOCKED_NODE } } },
    },
  };
}

test("no runtime dependency's engine floor is above this package's engines.node", () => {
  const packageDirectory = resolve(import.meta.dirname, "..");
  const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8")) as Manifest;
  const lockfile = parse(readFileSync(join(packageDirectory, "pnpm-lock.yaml"), "utf8")) as Lockfile;
  assert.deepEqual(engineFloorViolations({ manifest, lockfile }), []);
});

test("a dependency whose floor is above the package's is named", () => {
  assert.deepEqual(engineFloorViolations(fixture(">=20")), [
    "@a11ign/toolchain@0.9.0 needs >=22.15.0, package says >=20",
  ]);
});

test("a dependency whose floor agrees with the package's is not named", () => {
  assert.deepEqual(engineFloorViolations(fixture(">=22.15.0")), []);
});

test("a peer, locked through its devDependencies pin, whose floor is above the package's is named", () => {
  const peer = {
    manifest: { engines: { node: ">=22.15.0" }, peerDependencies: { "@a11ign/judge": "^0.5.12" } },
    lockfile: {
      importers: { ".": { dependencies: {}, devDependencies: { "@a11ign/judge": { version: "0.5.12(@a11ign/scorer@0.3.9)" } } } },
      packages: { "@a11ign/judge@0.5.12": { engines: { node: ">=24" } } },
    },
  };
  assert.deepEqual(engineFloorViolations(peer), ["@a11ign/judge@0.5.12 needs >=24, package says >=22.15.0"]);
});
