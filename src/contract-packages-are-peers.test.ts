import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// A CONTRACT PACKAGE FROM ANOTHER REPOSITORY IS A PEER, NEVER A DEPENDENCY (a11ign/a11ign ADR 0048, A11-537). Two installed copies of
// `@a11ign/evidence`, `@a11ign/judge` or `@a11ign/scorer` are two contracts. This package pinned judge exactly in `dependencies`, and each
// time a11ign moved on, `npx a11ign` installed a second judge, and through it a second evidence, nested under this package
// (registry-consumer-gate run 47532079446). A peer is installed once, beside the consumer's own copy; drift outside its range is an
// `ERESOLVE`, not a silent second copy.
//
// The rule for each contract package this manifest names:
// - never in `dependencies`;
// - in `peerDependencies`, a caret range that admits the version `devDependencies` pins exactly, which is the version the tests run against.
//   The floor starts at that version (the ADR). Dependabot moves the `devDependencies` pin and never the peer, so a later pin inside the
//   range passes, and one that leaves the range (a judge minor bump) fails until a person widens the peer;
// - required, since the doctor treats a missing judge as a failed check (`judge: true` in `doctor.ts`).

const CONTRACT_PACKAGES = ["@a11ign/evidence", "@a11ign/judge", "@a11ign/scorer"];

type Manifest = {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  devDependencies?: Record<string, string>;
};

function dependencyRefusals(name: string, manifest: Manifest): string[] {
  if (manifest.dependencies?.[name] === undefined) return [];
  return [`${name}: in dependencies, so a consumer on another version installs a second copy`];
}

const parts = (version: string): number[] => version.split(".").map(Number);

/**
 * Whether `version` is inside the caret range `range`, for the one shape this rule accepts: `^major.minor.patch`. On 0.x a caret keeps the
 * minor (`^0.5.12` is `>=0.5.12 <0.6.0`), above it the major. Any other shape is outside, never a pass.
 */
function caretAdmits(range: string, version: string | undefined): boolean {
  const floor = /^\^(\d+\.\d+\.\d+)$/.exec(range)?.[1];
  if (floor === undefined || version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) return false;
  const [floorMajor, floorMinor, floorPatch] = parts(floor);
  const [major, minor, patch] = parts(version);
  if (major !== floorMajor || (floorMajor === 0 && minor !== floorMinor)) return false;
  return minor > floorMinor || (minor === floorMinor && patch >= floorPatch);
}

function peerRefusals(name: string, manifest: Manifest): string[] {
  const peerRange = manifest.peerDependencies?.[name];
  if (peerRange === undefined) return [];
  const testedVersion = manifest.devDependencies?.[name];
  const refusals: string[] = [];
  if (!caretAdmits(peerRange, testedVersion)) {
    refusals.push(`${name}: peer range ${peerRange} does not admit the version devDependencies pins (${testedVersion ?? "none"})`);
  }
  if (manifest.peerDependenciesMeta?.[name]?.optional === true) {
    refusals.push(`${name}: the peer is optional, so an install without it succeeds and the doctor fails later`);
  }
  return refusals;
}

function contractEdgeRefusals(manifest: Manifest): string[] {
  return CONTRACT_PACKAGES.flatMap((name) => [
    ...dependencyRefusals(name, manifest),
    ...peerRefusals(name, manifest),
  ]);
}

test("no contract package is a dependency, and each peer's range admits the version the tests pin", () => {
  const manifest = JSON.parse(readFileSync(join(resolve(import.meta.dirname, ".."), "package.json"), "utf8")) as Manifest;
  assert.deepEqual(contractEdgeRefusals(manifest), []);
  assert.ok(manifest.peerDependencies?.["@a11ign/judge"] !== undefined, "positive control: judge is declared as a peer, so the peer rules had something to read");
});

test("control: a contract package in dependencies is refused, the way judge 0.5.11 was declared", () => {
  assert.deepEqual(contractEdgeRefusals({ dependencies: { "@a11ign/judge": "0.5.11", "@a11ign/toolchain": "0.15.0" } }), [
    "@a11ign/judge: in dependencies, so a consumer on another version installs a second copy",
  ]);
});

test("control: a peer that does not admit the tested version, or that is optional, is refused", () => {
  assert.deepEqual(contractEdgeRefusals({
    peerDependencies: { "@a11ign/judge": "^0.5.12", "@a11ign/evidence": ">=0.5.0", "@a11ign/scorer": "^0.3.9" },
    peerDependenciesMeta: { "@a11ign/scorer": { optional: true } },
    devDependencies: { "@a11ign/judge": "0.6.0", "@a11ign/evidence": "0.5.0", "@a11ign/scorer": "0.3.9" },
  }), [
    "@a11ign/evidence: peer range >=0.5.0 does not admit the version devDependencies pins (0.5.0)",
    "@a11ign/judge: peer range ^0.5.12 does not admit the version devDependencies pins (0.6.0)",
    "@a11ign/scorer: the peer is optional, so an install without it succeeds and the doctor fails later",
  ]);
});

test("control: a tested version below the peer's floor, or with no devDependencies pin, is refused", () => {
  assert.deepEqual(contractEdgeRefusals({
    peerDependencies: { "@a11ign/judge": "^0.5.12", "@a11ign/scorer": "^0.3.9" },
    devDependencies: { "@a11ign/judge": "0.5.11" },
  }), [
    "@a11ign/judge: peer range ^0.5.12 does not admit the version devDependencies pins (0.5.11)",
    "@a11ign/scorer: peer range ^0.3.9 does not admit the version devDependencies pins (none)",
  ]);
});

test("control: a Dependabot bump of the devDependencies pin inside the peer range is accepted", () => {
  assert.deepEqual(contractEdgeRefusals({
    peerDependencies: { "@a11ign/judge": "^0.5.12" },
    devDependencies: { "@a11ign/judge": "0.5.13" },
  }), []);
});

test("control: a required peer at the tested version's caret, beside a non-contract dependency, is accepted", () => {
  assert.deepEqual(contractEdgeRefusals({
    dependencies: { "@a11ign/toolchain": "0.15.0" },
    peerDependencies: { "@a11ign/judge": "^0.5.12" },
    devDependencies: { "@a11ign/evidence": "0.5.0", "@a11ign/judge": "0.5.12" },
  }), []);
});
