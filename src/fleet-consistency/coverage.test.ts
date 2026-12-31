/**
 * Which fields the verdict is about (#1997), and how many guests reported each (#2019).
 *
 * Why the cases are what they are:
 * - The pair is the test. Measured 2026-09-22T20:09Z at the merge of #1953: nine fields at 10/10 guests, `displayMode` at 0/10,
 *   and `fleet:status` printed `fleet CONSISTENT across 10 of 10`. Both fleets are `consistent: true` with the same `compared`,
 *   so one assertion on either passes while the defect is present. The two differ in ONE variable, `displayMode` deleted.
 * - One guest reporting a field HAS compared it (the rolling-deploy case); that partial coverage weakens the headline is #2019's.
 * - `fleet:status` and `doctor` pass `policy: undefined`, because `/health` has no policy block: a fact about the probe.
 *   A caller that does collect the block is the positive control.
 * - The count is the only thing `fleet:status` can draw its line from. It is counted, not read off `values` (#2018):
 *   `capture-real-pages.mjs` passes guests with no `worker`, which collapse onto one `undefined` key. The type says every guest
 *   carries a `worker`, so the cast in that test is the point of the case.
 * - `asked` is per field, because the two blocks are collected independently.
 * - The lists and the counts are one measurement thresholded; a field on one and not the other would let them disagree.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fleetConsistency, MUST_MATCH, POLICY_MUST_MATCH } from "../fleet-consistency.ts";
import { compareCodeUnits } from "../lib/compare-code-units.ts";
import { fullyReporting } from "./guests.test.support.ts";

/** The `displayMode` row of the coverage in `verdict`. */
const displayOf = (verdict: ReturnType<typeof fleetConsistency>) =>
  verdict.fields.coverage.find((entry) => entry.field === "displayMode");

test("#1997: A FIELD COMPARED ON NOBODY IS NAMED, and does not look like a field everybody agrees on", () => {
  const everything = fleetConsistency([fullyReporting("http://a:8765"), fullyReporting("http://b:8765")]);
  const reportingAllBut = (worker: string) => {
    const guest = fullyReporting(worker);
    const { displayMode, ...rest } = guest.environment;
    assert.equal(typeof displayMode, "string",
      "the fixture must have HELD displayMode for deleting it to mean anything");
    return { ...guest, environment: rest };
  };
  const blind = fleetConsistency([reportingAllBut("http://a:8765"), reportingAllBut("http://b:8765")]);

  assert.equal(everything.consistent, true);
  assert.equal(blind.consistent, true, "the absent-skip rule is unchanged: nobody reporting it is not a mismatch");
  assert.equal(everything.compared, blind.compared, "and the GUEST count cannot tell these apart either");

  assert.deepEqual(everything.fields.unchecked, [],
    "a fleet reporting every MUST_MATCH field has nothing unchecked -- the positive control for the line below");
  assert.deepEqual(blind.fields.unchecked, ["displayMode"],
    "and the field NO guest reported is named, which is the whole distinction this row exists for");
  const everyField = MUST_MATCH.length + POLICY_MUST_MATCH.length;
  assert.equal(everything.fields.compared.length, everyField,
    "every field this compares drew a value, so every one of them is named as compared");
  assert.equal(blind.fields.compared.length, everyField - 1,
    "and the blind fleet is short by exactly the one field, never by a whole axis");
  assert.ok(!blind.fields.compared.includes("displayMode"),
    "and it is not on both lists: compared and unchecked are a partition, not two views of the same set");
});

test("#1997: ONE guest reporting a field still counts as COMPARED, never as unchecked", () => {
  const { consistent, fields } = fleetConsistency([
    fullyReporting("http://new:8765", { displayMode: "1024x768" }),
    { worker: "http://old:8765", environment: { browserVersion: "same-browserVersion" }, policy: undefined },
  ]);
  assert.equal(consistent, true, "a guest missing a field others report is still not a mismatch");
  assert.ok(fields.compared.includes("displayMode"), "one value is a comparison, not a gap");
  assert.deepEqual(fields.unchecked, [], "nothing here was asked of everybody and answered by nobody");
});

test("#1997: a block the CALLER never collected is not a field the fleet failed to report", () => {
  const { fields } = fleetConsistency([
    { worker: "http://a:8765", environment: fullyReporting("x").environment, policy: undefined },
    { worker: "http://b:8765", environment: fullyReporting("y").environment, policy: undefined },
  ]);
  assert.deepEqual(fields.unchecked, []);
  assert.ok(fields.compared.every((f) => !f.startsWith("edgePolicy.")),
    "and it is not claimed as compared either: not asked is its own answer, on both lists");

  const collected = fleetConsistency([fullyReporting("http://a:8765"), fullyReporting("http://b:8765")]);
  assert.ok(collected.fields.compared.includes("edgePolicy.StartupBoostEnabled"));
  const empty = fleetConsistency([
    { worker: "http://a:8765", environment: fullyReporting("x").environment, policy: {} },
    { worker: "http://b:8765", environment: fullyReporting("y").environment, policy: {} },
  ]);
  assert.deepEqual(empty.fields.unchecked, ["edgePolicy.StartupBoostEnabled", "edgePolicy.BackgroundModeEnabled"],
    "a policy block that was collected and holds neither value IS a field nobody reported");
});

test("#2019: THE PAIR -- a field every guest reports and a field ONE guest reports carry different counts", () => {
  const everybody = fleetConsistency([fullyReporting("http://a:8765"), fullyReporting("http://b:8765"),
    fullyReporting("http://c:8765")]);
  const one = fleetConsistency([
    fullyReporting("http://a:8765", { displayMode: "1024x768" }),
    { worker: "http://b:8765", environment: { browserVersion: "same-browserVersion" }, policy: undefined },
    { worker: "http://c:8765", environment: { browserVersion: "same-browserVersion" }, policy: undefined },
  ]);
  assert.deepEqual(displayOf(everybody), { field: "displayMode", reported: 3, asked: 3 });
  assert.deepEqual(displayOf(one), { field: "displayMode", reported: 1, asked: 3 },
    "one guest of three, said as a count -- the reading `fleet:status` called interchangeable");

  assert.equal(one.consistent, true, "a guest missing a field others report is still not a mismatch");
  assert.deepEqual(one.fields.unchecked, [], "and it is still COMPARED, not unchecked");
  assert.ok(one.fields.compared.includes("displayMode"));
});

/** A fully reporting guest with no `worker` name. */
const anonymous = () => ({ environment: fullyReporting("ignored").environment, policy: undefined });

test("#2019: the reporter count is COUNTED -- guests with no `worker` name cannot collapse it", () => {
  const { fields } = fleetConsistency(
    [anonymous(), anonymous(), anonymous()] as unknown as Parameters<typeof fleetConsistency>[0]);
  const browser = fields.coverage.find(({ field }) => field === "browserVersion");
  assert.deepEqual(browser, { field: "browserVersion", reported: 3, asked: 3 },
    "three nameless guests reported it, and a count read off the values map would say one");
});

test("#2019: coverage counts the guests that carried the BLOCK, never all the guests", () => {
  const { fields } = fleetConsistency([
    fullyReporting("http://a:8765"),
    { worker: "http://b:8765", environment: fullyReporting("x").environment, policy: undefined },
  ]);
  const policy = fields.coverage.find(({ field }) => field === "edgePolicy.StartupBoostEnabled");
  assert.deepEqual(policy, { field: "edgePolicy.StartupBoostEnabled", reported: 1, asked: 1 },
    "one guest carried the policy block and reported it: 1 of 1, not 1 of 2");
  const browser = fields.coverage.find(({ field }) => field === "browserVersion");
  assert.deepEqual(browser, { field: "browserVersion", reported: 2, asked: 2 },
    "while the environment block, which both carried, has both as its denominator");
});

test("#2019: coverage is a row per ASKED field, so nothing on it is absent from the lists", () => {
  const { fields } = fleetConsistency([fullyReporting("http://a:8765"), fullyReporting("http://b:8765")]);
  const named = fields.coverage.map(({ field }) => field).toSorted(compareCodeUnits);
  assert.deepEqual(named, [...fields.compared, ...fields.unchecked].toSorted(compareCodeUnits),
    "every asked field is on the coverage, and the coverage names no field that was not asked");
  assert.ok(fields.coverage.length > 0, "the positive control: a deepEqual of two empty lists passes");
  assert.ok(fields.coverage.every(({ reported, asked }) => reported === asked),
    "and a fully-reporting fleet has every field at N of N -- the control for the partial readings above");
});
