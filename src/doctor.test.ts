/**
 * `doctor` never asked WHOSE dist a cross-package import resolves to (#256). Measured 2026-09-07: 5
 * of 26 live worktrees resolved `@a11ign/*` to the PRIMARY checkout's `dist` via a shared
 * `node_modules` symlink. Two agents running the identical command in adjacent worktrees could get
 * answers built from different code, and nothing anywhere said so.
 *
 * The remedy recorded and nothing automated: "Verify WHOSE, by resolving the exact specifier you import" --
 * not the package name, since a package can export subpaths from elsewhere and resolving `@a11ign/judge`
 * does not prove `@a11ign/judge/rules` came from the same tree.
 *
 * FRESHNESS IS NOT READ, AND NEVER AS A RAW MTIME COMPARISON. What is read is what Rslib's output IS: the
 * files `judge`'s `exports` promise (`missingExportTargets`, pinned in `distribution-exports.test.ts`). The mtime
 * comparison stays rejected: `git checkout` moves source mtimes with no content change, so it would flag
 * every worktree as stale the moment it switched branches (#256), the "readiness command that cries wolf".
 *
 * Relocated from control/src/fleet-layer/doctor.test.ts by a11ign#5350 (the fleet-owned half).
 *
 * WHY SOME CASES ARE SHAPED AS THEY ARE:
 *
 * - Prefix matching: a naive match would call `/Users/x/wt-ab` a match for root `/Users/x/wt-a`; the trailing `/`
 *   in the comparison is what a bare `startsWith(root)` misses. The MUTATION case catches a resolution check that
 *   always reports own-tree.
 * - #1997, every field named: the line used to type FOUR field names by hand beside a `MUST_MATCH` that has ten, a
 *   positive, false claim about its own scope. The assertion is derived from `MUST_MATCH` too, so it grows with the
 *   list, and a case one field short is its positive control.
 * - #1997, a field nobody reported: `displayMode` read 0 of 10 guests while the fleet read CONSISTENT (2026-09-22).
 *   A fully-reporting fleet must carry no caveat, or the line cries wolf and gets skipped.
 * - #920: unreachable guests are skipped by the caller, so without "of N configured" three agreeing guests read as
 *   a whole fleet of five.
 * - #2034: measured with one of three guests reporting `displayMode`, the line named it inside "guests agree on".
 *   The fixture keeps `displayMode` in `compared`, because `compared` is TRUE-IF-ANYBODY in `fleetConsistency`.
 *   Only the agreement list is read, since the field is expected LATER in the sentence with its count. A field
 *   missing from the line reads as not compared at all, which is #1997's clause and a different fact.
 * - #2034, three sentences: `N of N` is agreement, `k of N` sends a reader to the BOXES, `0 of N` to the FIELD.
 *   Three distinct strings are not enough, so the whole case must also be the RIGHT string.
 * - #2034, no coverage: the pre-#2019 `fields` shape says whether anybody reported a field, not how many, so
 *   falling back to `compared` would restore the removed sentence.
 * - The CALL SITE: `checkFleetConsistency` needs probed workers, so it is asserted on the source (the narrow
 *   exception `fleet-consistency.test.ts` states for `server.mjs`). Comment lines are stripped, because explaining
 *   a defect must not read as committing it. The line must stay a PASS: `doctor` must not take the fleet offline.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
checkoutRootFor, fleetAgreementLine,
missingExportTargets,   resolvesToThisCheckout, } from "./doctor.ts";
import type { CallCoverage,ReportedByOptions, WithTemporaryDirectoryFunction, WritePackageOptions } from "./doctor.types.ts";
import { MUST_MATCH } from "./fleet-consistency.ts";

test("resolvesToThisCheckout: a path under the checkout's own root is this checkout", () => {
  assert.equal(
    resolvesToThisCheckout("/Users/x/wt-a/packages/judge/dist/rules.js", "/Users/x/wt-a"),
    true,
  );
});

test("resolvesToThisCheckout: a path under a DIFFERENT checkout is not, even a sibling with a shared prefix", () => {
  assert.equal(
    resolvesToThisCheckout("/Users/x/wt-ab/packages/judge/dist/rules.js", "/Users/x/wt-a"),
    false,
  );
});

test("resolvesToThisCheckout: the root itself, with no trailing content, is still this checkout", () => {
  assert.equal(resolvesToThisCheckout("/Users/x/wt-a", "/Users/x/wt-a"), true);
});

test("MUTATION target: a resolution genuinely OUTSIDE the checkout is genuinely false, not vacuously true", () => {
  assert.equal(
    resolvesToThisCheckout("/Users/x/a11ign/packages/judge/dist/rules.js", "/Users/x/wt-a"),
    false,
  );
});

test("checkoutRootFor: everything before the first /packages/ segment", () => {
  assert.equal(
    checkoutRootFor("/Users/x/a11ign/packages/judge/dist/rules.js"),
    "/Users/x/a11ign",
  );
});

test("checkoutRootFor: null for a path that does not look like this repo's own layout", () => {
  assert.equal(checkoutRootFor("/usr/local/lib/node_modules/something/index.js"), null);
});

function withTemporaryDirectory(function_: WithTemporaryDirectoryFunction): void {
  const directory = mkdtempSync(join(tmpdir(), "doctor-dist-fixture-"));
  try {
    function_(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * A package directory with `package.json` carrying `exports`, and only the `built` files under it.
 *
 * @param directory the package directory to fill
 * @param options what the package promises and what was built
 * @param options.exports the manifest's `exports`
 * @param options.built the files that exist under it
 */
function writePackage(directory: string, { exports, built }: WritePackageOptions): void {
  writeFileSync(join(directory, "package.json"), JSON.stringify({ name: "fixture", exports }));
  mkdirSync(join(directory, "dist"), { recursive: true });
  for (const file of built) writeFileSync(join(directory, file), "");
}

const FIXTURE_EXPORTS = { ".": { types: "./dist/index.d.ts", default: "./dist/index.mjs" } };

test("THE #256 SHAPE: a foreign checkout's dist is detected as foreign, and whether it is built is asked independently", () => {
  withTemporaryDirectory((directory) => {
    const foreignRoot = join(directory, "a11ign");
    mkdirSync(join(foreignRoot, "packages", "judge"), { recursive: true });
    const resolvedRealPath = join(foreignRoot, "packages", "judge", "dist", "rules.js");
    const thisCheckoutRoot = join(directory, "wt-mine");

    assert.equal(resolvesToThisCheckout(resolvedRealPath, thisCheckoutRoot), false,
      "the whole incident starts here -- a worktree reading a DIFFERENT checkout's compiled output");
    assert.equal(checkoutRootFor(resolvedRealPath), foreignRoot);

    writePackage(join(foreignRoot, "packages", "judge"), { exports: FIXTURE_EXPORTS, built: [] });
    assert.deepEqual(missingExportTargets(join(foreignRoot, "packages", "judge")), ["./dist/index.d.ts", "./dist/index.mjs"],
      "the half a resolution check ALONE misses -- the foreign dist is also not built");
  });
});

/**
 * The coverage `fleetConsistency` returns for a whole fleet: every MUST_MATCH field, reported by all of
 * them. DERIVED from `MUST_MATCH` for the reason the first test below gives about its own assertion --
 * a hand-typed list here is the same staleness one file over.
 *
 * @param guests how many guests there are, all of whom report
 */
const wholeCoverage = (guests: number) =>
  MUST_MATCH.map(({ path }) => ({ field: path, reported: guests, asked: guests }));

/**
 * ...and the whole-fleet `fields`, the shape every one of these cases starts from.
 *
 * @param guests how many guests there are, all of whom report
 */
const wholeFields = (guests: number) => ({
  compared: MUST_MATCH.map(({ path }) => path), unchecked: [], coverage: wholeCoverage(guests),
});

/**
 * The whole fleet with `displayMode` lowered to `guests` of `of` reporters -- the fixture this family turns
 * on. At `guests: 0` it is #1997's zero case and at `guests: 1` it is #2034's partial one, and the point
 * of building both from one helper is that the two differ by that number and by nothing else.
 *
 * @param options the two counts
 * @param options.guests how many reported the field
 * @param options.of how many were asked
 */
const displayModeReportedBy = ({ guests, of }: ReportedByOptions) =>
  wholeCoverage(of).map((entry) => (entry.field === "displayMode" ? { ...entry, reported: guests } : entry));

/**
 * THE FIELD DENOMINATORS, DERIVED -- #1561 is why this is not three literals.
 *
 * The `#1997` test one screen down already argues the case and applies it to its own name loop: *"a test
 * that listed the ten names here would be the same defect in a second place: adding a field would need
 * this line edited, and an editor who forgot would get green."* The `k of N` denominators beside it were
 * still typed out as `9 of 10` and `10 of 10`, so the file made the argument and then broke it — and
 * adding an eleventh `MUST_MATCH` field turned three green assertions red for a reason that has nothing
 * to do with what any of them is about.
 *
 * Green-on-a-stale-list was never the risk here; the risk is the editor who makes it green again by
 * typing `11`, which restores the same trap one field later.
 */
const EVERY_FIELD = new RegExp(String.raw`agree on ${MUST_MATCH.length} of ${MUST_MATCH.length} field\(s\)`);
const ALL_BUT_ONE_FIELD = new RegExp(String.raw`agree on ${MUST_MATCH.length - 1} of ${MUST_MATCH.length} field\(s\)`);

/**
 * `fleetConsistency`'s own TRUE-IF-ANYBODY lists, so the fixtures carry what the real caller passes.
 *
 * @param field the one path left out
 */
const namesExcept = (field: string) => MUST_MATCH.map(({ path }) => path).filter((p) => p !== field);

test("#1997: every MUST_MATCH field reaches doctor's agreement line, so a new one cannot leave it stale", () => {
  const line = fleetAgreementLine({ agreeing: 10, configured: 10, fields: wholeFields(10) });
  for (const { path } of MUST_MATCH) {
    assert.ok(line.includes(path), `doctor's agreement line does not name ${path}, which it compared: ${line}`);
  }
  assert.match(line, new RegExp(String.raw`10 of 10 guests agree on ${MUST_MATCH.length} of ${MUST_MATCH.length} field\(s\)`),
    "with both denominators -- the guests (#920) and the fields (#1997)");

  const short = fleetAgreementLine({ agreeing: 10, configured: 10,
    fields: { compared: MUST_MATCH.slice(1).map(({ path }) => path), unchecked: [],
      coverage: wholeCoverage(10).slice(1) } });
  assert.ok(!short.includes(MUST_MATCH[0].path),
    "the loop above cannot fail if every line names every field whatever it was given");
});

test("#1997: a field NO guest reported is named as not compared, never folded into the agreement", () => {
  const line = fleetAgreementLine({ agreeing: 10, configured: 10,
    fields: { compared: namesExcept("displayMode"), unchecked: ["displayMode"],
      coverage: displayModeReportedBy({ guests: 0, of: 10 }) } });
  assert.match(line, /NOT compared on any guest[^:]*: displayMode/,
    "named, so a reader knows which deploy would close it");
  assert.match(line, ALL_BUT_ONE_FIELD, "and the agreement is stated over one field fewer than the list");

  const clean = fleetAgreementLine({ agreeing: 10, configured: 10, fields: wholeFields(10) });
  assert.ok(!clean.includes("NOT compared"), clean);
});

test("#1997: the subset denominator survives -- agreement among the reachable is not agreement", () => {
  const fields = wholeFields(3);
  assert.match(fleetAgreementLine({ agreeing: 3, configured: 5, fields }),
    /3 of 5 guests agree .* — the rest could not be asked/);
  assert.ok(!fleetAgreementLine({ agreeing: 5, configured: 5, fields }).includes("could not be asked"));
});

test("#2034: a partly-reported field is OUT of the agreement list and reported with its k of N", () => {
  const line = fleetAgreementLine({ agreeing: 3, configured: 3,
    fields: { compared: MUST_MATCH.map(({ path }) => path), unchecked: [],
      coverage: displayModeReportedBy({ guests: 1, of: 3 }) } });

  const agreed = /field\(s\) \(([^)]*)\)/.exec(line)?.[1];
  assert.ok(agreed !== undefined, `no agreement list to read in: ${line}`);
  assert.ok(!agreed.includes("displayMode"),
    `a field 1 of 3 guests reported is named inside the agreement list: ${line}`);
  assert.match(line, ALL_BUT_ONE_FIELD, "and the agreement is stated over one field fewer than the list");
  assert.match(line, /reported by only SOME of the compared guests[^:]*: displayMode \(1 of 3 reported it\)/,
    "REPORTED with its count, not silently dropped -- a field missing from the list reads as one that was "
    + "not compared at all, which is #1997's clause and a different fact");
});

test("#2034: every guest reporting it and ONE guest reporting it produce different output", () => {
  const compared = MUST_MATCH.map(({ path }) => path);
  const call = (coverage: CallCoverage[]) =>
    fleetAgreementLine({ agreeing: 3, configured: 3, fields: { compared, unchecked: [], coverage } });

  const whole = call(wholeCoverage(3));
  const partial = call(displayModeReportedBy({ guests: 1, of: 3 }));
  const none = call(displayModeReportedBy({ guests: 0, of: 3 }));

  assert.notEqual(partial, whole, "1 of 3 reporting reads exactly like 3 of 3 -- the defect #2034 is about");
  assert.notEqual(partial, none, "1 of 3 reporting reads like nobody reporting -- #1997's clause, not this one");
  assert.notEqual(whole, none, "#1997's own distinction, which this row must not cost");

  assert.ok(whole.includes("displayMode"), whole);
  assert.match(whole, EVERY_FIELD,
    "the healthy reading must not acquire a caveat, or the line cries wolf and gets skipped");
  assert.ok(!whole.includes("reported by only SOME"), whole);
});

test("#2034: a caller with no coverage counts is a cannot-ask, never a pass", () => {
  const line = fleetAgreementLine({ agreeing: 3, configured: 3,
    fields: { compared: MUST_MATCH.map(({ path }) => path), unchecked: [] } });
  assert.match(line, /no field coverage was supplied/, line);
  assert.doesNotMatch(line, /agree on \d+ of \d+ field/,
    "a count nobody supplied must not be stated as one that was");
});

test("#1997: the CALL SITE uses the derived line -- an extracted helper leaves its only caller unpinned", () => {
  const source = readFileSync(new URL("doctor/fleet-agreement.ts", import.meta.url), "utf8");
  const start = source.indexOf("function checkFleetConsistency(");
  const end = source.indexOf("export function fleetAgreementLine(");
  assert.ok(start !== -1 && end > start, "doctor.mjs no longer has a checkFleetConsistency block to read");
  const block = source.slice(start, end).split("\n").filter((sourceLine) => !isComment(sourceLine)).join("\n");

  assert.match(block, /fleetAgreementLine\(\{/, "the agreement line must be DERIVED, never retyped here");
  assert.match(block, /add\("fleet", true, fleetAgreementLine\(/,
    "the agreement line must stay a PASS -- a coverage gap is reported, never failed");
  assert.doesNotMatch(block, /screen reader, OS/,
    "the hand-typed four-field claim is what #1997 removed -- a fifth field made it false and no test could see it");

  assert.match(block, /fleetConsistency\(guests\)/,
    "the slice above matched nothing recognisable, so neither assertion proves anything");
});

function isComment(line: string): boolean {
  return /^\s*(\/\/|\/?\*)/.test(line);
}
