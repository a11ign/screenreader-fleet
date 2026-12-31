// @ts-check
/**
 * Are the guests actually interchangeable?
 *
 * The pool assumes they are. `captureAcrossPool` dispatches a case to whichever worker is free, the
 * cache lets any guest reuse another's evidence, and a good/bad pair is only comparable because both
 * halves came from equivalent machines. Every one of those assumptions is silently false the moment
 * two guests differ.
 *
 * They did differ, twice in one day, and neither was caught by tooling:
 *
 *   - Edge auto-updated to 151 on one guest while the others stayed on 150, despite the updater being
 *     policy-disabled. The cache key covers `browserVersion`, so evidence was not corrupted — but hit
 *     rates halved and the corpus became heterogeneous.
 *   - `StartupBoostEnabled` read 1 on two guests and 0 on a third. Nothing keys on that at all.
 *
 * The first was noticed by reading a boot log by eye; the second by a human looking at a screenshot of
 * a guest console. Neither is a detection mechanism. This is.
 *
 * Deliberately NOT fatal. A run on slightly mismatched guests is worse than one on matched guests and
 * far better than no run, and this project's rule is that a diagnostic must never be the thing that
 * takes the pool offline. It reports; the operator decides.
 */

import type { FleetConsistencyResult, Guest } from "./fleet-consistency.types.ts";
import { MUST_MATCH, POLICY_MUST_MATCH } from "./fleet-consistency/must-match.ts";
import { readField } from "./fleet-consistency/read-field.ts";
import { REPORTED_ONLY } from "./fleet-consistency/reported-only.ts";
import { driftOf, gateOn } from "./fleet-consistency/verdict.ts";

export type { FieldCoverage, FieldReporters, Guest, Mismatch, Reading, ReportedDrift } from "./fleet-consistency.types.ts";
export { describeMismatches, describeReportedOnly } from "./fleet-consistency/describe.ts";
export { MUST_MATCH, POLICY_MUST_MATCH } from "./fleet-consistency/must-match.ts";
export { REPORTED_ONLY } from "./fleet-consistency/reported-only.ts";

/**
 * Compare guests field by field.
 *
 * One guest is trivially consistent with itself, and zero is not a fleet: with nobody to compare against, coverage is not a
 * question yet, so neither is a finding.
 *
 * @param guests what each worker reported about itself; one with no `environment` and no `policy` is left out
 * @returns `compared` is how many guests the verdict is actually about (#920): it is not the length of what was passed in, and a
 *   caller that reports `consistent` without it is stating agreement over a set it cannot name. `fields` is the same question
 *   one axis over: which fields the verdict is about (#1997). `reportedOnly` is the third channel (#2063): compared, named, and
 *   part of neither of the two above, which is what makes it something to report rather than to refuse.
 */
export function fleetConsistency(guests: Guest[]): FleetConsistencyResult {
  const present = guests?.filter((g) => g && (g.environment || g.policy)) ?? [];
  if (present.length < 2) return nothingToCompare(present.length);
  const { mismatches, fields } = gateOn(gatedReadings(present));
  const reportedOnly = driftOf(REPORTED_ONLY.map(({ path, why }) =>
    readField(present, { field: path, why, source: environmentOf, key: path })));
  return { consistent: mismatches.length === 0, mismatches, compared: present.length, fields, reportedOnly };
}

/**
 * The verdict with `compared` guests, too few to compare. A fresh object rather than a shared constant: one shared literal is one
 * `push` away from a list that grows across readings.
 */
function nothingToCompare(compared: number): FleetConsistencyResult {
  return { consistent: true, mismatches: [], compared, fields: { compared: [], unchecked: [], coverage: [] }, reportedOnly: [] };
}

function gatedReadings(present: Guest[]) {
  return [
    ...MUST_MATCH.map(({ path, why }) => readField(present, { field: path, why, source: environmentOf, key: path })),
    ...POLICY_MUST_MATCH.map((name) => readField(present, { field: `edgePolicy.${name}`,
      why: "guests with different browser behaviour are not interchangeable",
      source: (guest) => guest.policy, key: name })),
  ];
}

function environmentOf(guest: Guest) {
  return guest.environment;
}
