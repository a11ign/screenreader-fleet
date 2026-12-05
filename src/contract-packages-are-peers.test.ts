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
// - in `peerDependencies`, a caret range whose floor is the version `devDependencies` pins exactly, which is the version the tests run against;
// - required, since the doctor treats a missing judge as a failed check (`judge: true` in `doctor.ts`).

const CONTRACT_PACKAGES = ["@a11ign/evidence", "@a11ign/judge", "@a11ign/scorer"];

type Manifest = {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  devDependencies?: Record<string, string>;
};

function peerRefusals(name: string, manifest: Manifest): string[] {
  const peerRange = manifest.peerDependencies?.[name];
  if (peerRange === undefined) return [];
  const testedVersion = manifest.devDependencies?.[name];
  const refusals: string[] = [];
  if (peerRange !== `^${testedVersion}`) {
    refusals.push(`${name}: peer range ${peerRange} is not ^ of the version devDependencies pins (${testedVersion ?? "none"})`);
  }
  if (manifest.peerDependenciesMeta?.[name]?.optional === true) {
    refusals.push(`${name}: the peer is optional, so an install without it succeeds and the doctor fails later`);
  }
  return refusals;
}

function contractEdgeRefusals(manifest: Manifest): string[] {
  return CONTRACT_PACKAGES.flatMap((name) => [
    ...(manifest.dependencies?.[name] === undefined ? [] : [`${name}: in dependencies, so a consumer on another version installs a second copy`]),
    ...peerRefusals(name, manifest),
  ]);
}

test("no contract package is a dependency, and each peer's floor is the version the tests pin", () => {
  const manifest = JSON.parse(readFileSync(join(resolve(import.meta.dirname, ".."), "package.json"), "utf8")) as Manifest;
  assert.deepEqual(contractEdgeRefusals(manifest), []);
  assert.ok(manifest.peerDependencies?.["@a11ign/judge"] !== undefined, "positive control: judge is declared as a peer, so the peer rules had something to read");
});

test("control: a contract package in dependencies is refused, the way judge 0.5.11 was declared", () => {
  assert.deepEqual(contractEdgeRefusals({ dependencies: { "@a11ign/judge": "0.5.11", "@a11ign/toolchain": "0.15.0" } }), [
    "@a11ign/judge: in dependencies, so a consumer on another version installs a second copy",
  ]);
});

test("control: a peer whose floor is not the tested version, or that is optional, is refused", () => {
  assert.deepEqual(contractEdgeRefusals({
    peerDependencies: { "@a11ign/judge": "^0.5.1", "@a11ign/scorer": "^0.3.9" },
    peerDependenciesMeta: { "@a11ign/scorer": { optional: true } },
    devDependencies: { "@a11ign/judge": "0.5.12", "@a11ign/scorer": "0.3.9" },
  }), [
    "@a11ign/judge: peer range ^0.5.1 is not ^ of the version devDependencies pins (0.5.12)",
    "@a11ign/scorer: the peer is optional, so an install without it succeeds and the doctor fails later",
  ]);
});

test("control: a required peer at the tested version's caret, beside a non-contract dependency, is accepted", () => {
  assert.deepEqual(contractEdgeRefusals({
    dependencies: { "@a11ign/toolchain": "0.15.0" },
    peerDependencies: { "@a11ign/judge": "^0.5.12" },
    devDependencies: { "@a11ign/evidence": "0.5.0", "@a11ign/judge": "0.5.12" },
  }), []);
});
