/**
 * The third channel (#2063): fields that are compared and named, and gate nothing.
 *
 * Why the cases are what they are:
 * - The subject is `displayAdapter` because `nodeVersion` left the channel at #2170, once all ten guests read v24.20.0 off their
 *   own `/health` (against a 5/5 split that morning, 2026-09-23). The adapter split is live hardware
 *   (`Intel(R) UHD Graphics 630` on nine guests, `Intel(R) HD Graphics 630` on `.224`), so it can never graduate.
 * - Both directions every time: an exclusion alone passes on a comparison that compares nothing, and the agreeing fleet shows
 *   the naming is a reading rather than a constant. A gate that refused the CONVERGED fleet is the harm the ruling's order
 *   (report, converge, gate) exists to prevent.
 * - There are two gating channels since #2047: `capture-fleet-guard` exits 3 on `mismatches` AND on a `fields.coverage` row where
 *   `reported < asked`.
 * - Silence is named as `unreported`, because skipping it would look like agreement (#1997) and refusing would stop every
 *   capture. A partial report must not read as agreement either (#2019), nor refuse a deploy that is mid-flight.
 * - The two channels compare the same way, or "reported by 1 of 10" would mean two things.
 * - #2211: the tests pin what an operator is TOLD, not only what the field does. "No deployed worker reports it yet" was
 *   corrected once (#2246) with nothing keeping it corrected, and printed beneath ten reported values. The positive control
 *   quotes the removed sentence. The worker's own `displayAdapter` comment gets the same checks in control.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { describeMismatches, describeReportedOnly, fleetConsistency, REPORTED_ONLY } from "../fleet-consistency.ts";
import { guest, IP } from "./guests.test.support.ts";

test("#2063: THE PAIR — a fleet split on a reported-only field is NAMED, and one agreeing on it is not", () => {
  const split = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { displayAdapter: "Intel(R) UHD Graphics 630" }),
    guest(`http://${IP.g5}:8765`, { displayAdapter: "Intel(R) HD Graphics 630" }),
  ]);
  const agreed = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { displayAdapter: "Intel(R) UHD Graphics 630" }),
    guest(`http://${IP.g5}:8765`, { displayAdapter: "Intel(R) UHD Graphics 630" }),
  ]);

  assert.deepEqual(split.reportedOnly.map((d) => [d.field, d.state]), [["displayAdapter", "drifted"]],
    "the split is named, and only the field that actually split");
  assert.deepEqual(agreed.reportedOnly, [],
    "and a fleet that agrees on it reports nothing — a channel that always names its fields would pass "
    + "the assertion above while reading nothing off the guests");

  const [line] = describeReportedOnly(split.reportedOnly);
  assert.match(line, /displayAdapter: \.4=Intel\(R\) UHD Graphics 630 \.5=Intel\(R\) HD Graphics 630/);
});

test("#2170: THE PAIR — a fleet split on nodeVersion is a MISMATCH, and a converged one is consistent", () => {
  const split = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { nodeVersion: "v24.19.0" }),
    guest(`http://${IP.g5}:8765`, { nodeVersion: "v24.20.0" }),
  ]);
  assert.equal(split.consistent, false, "two runtimes in one fleet write two populations into one corpus");
  assert.deepEqual(split.mismatches.map((m) => m.field), ["nodeVersion"],
    "and it is the gating channel it enters — the one `capture-fleet-guard` exits 3 on");
  assert.ok(split.reportedOnly.every((d) => d.field !== "nodeVersion"),
    "and NOT the reported-only channel as well: a field in both would be refused and exempted at once");
  assert.match(describeMismatches(split.mismatches)[0], /nodeVersion: \.4=v24\.19\.0 \.5=v24\.20\.0/,
    "located, not merely detected");

  const converged = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { nodeVersion: "v24.20.0" }),
    guest(`http://${IP.g5}:8765`, { nodeVersion: "v24.20.0" }),
  ]);
  assert.equal(converged.consistent, true,
    "and the fleet as it stands since 18:02Z still runs — a gate that refused the CONVERGED fleet is the "
    + "harm the ruling's ordering exists to prevent, arriving one step late instead of early");
  assert.deepEqual(converged.mismatches, []);
  assert.deepEqual(converged.fields.coverage.find((c) => c.field === "nodeVersion"),
    { field: "nodeVersion", reported: 2, asked: 2 },
    "and it is on the COVERAGE channel now too, which is #2047's second refusal: a guest that stops "
    + "reporting it refuses the run. `capture-fleet-guard.test.ts` pins that consequence.");
});

test("#2063: THE RULING — a reported-only split is `consistent: true` and reaches NO gate", () => {
  const { consistent, mismatches, fields } = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { displayAdapter: "Intel(R) UHD Graphics 630" }),
    guest(`http://${IP.g5}:8765`, { displayAdapter: "Intel(R) HD Graphics 630" }),
  ]);
  assert.equal(consistent, true, "a reported-only split must not read as an inconsistent fleet");
  assert.deepEqual(mismatches, [], "and must not enter the channel that exits 3");
  assert.ok(fields.coverage.every(({ field }) => field !== "displayAdapter"),
    "nor the coverage channel, which #2047 made a refusal as well — a field there gates at ANY count");
  assert.ok(!fields.compared.includes("displayAdapter") && !fields.unchecked.includes("displayAdapter"),
    "and not on the lists those are derived from either");

  assert.ok(fields.coverage.some(({ field }) => field === "browserVersion"));
});

test("#2063: a reported-only field NOBODY reports is `unreported`, not silence", () => {
  const { consistent, reportedOnly } = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { nodeVersion: "v24.20.0" }),
    guest(`http://${IP.g5}:8765`, { nodeVersion: "v24.20.0" }),
  ]);
  assert.equal(consistent, true, "an unreported field refuses nothing");
  assert.deepEqual(reportedOnly.map((d) => [d.field, d.state, d.reported, d.asked]),
    [["displayAdapter", "unreported", 0, 2]],
    "named with its count, so a reader can tell 0 of 2 from a field that agreed");
  assert.match(describeReportedOnly(reportedOnly)[0], /not reported by any of 2 guests/);
});

test("#2063: a reported-only field only SOME guests report is named with its count", () => {
  const { consistent, reportedOnly } = fleetConsistency([
    guest(`http://${IP.g4}:8765`, { displayAdapter: "Intel(R) UHD Graphics 630" }),
    guest(`http://${IP.g5}:8765`),
  ]);
  assert.equal(consistent, true);
  const adapter = reportedOnly.find((d) => d.field === "displayAdapter");
  assert.deepEqual([adapter?.state, adapter?.reported, adapter?.asked], ["unreported", 1, 2]);
  assert.ok(adapter);
  assert.match(describeReportedOnly([adapter])[0], /\.4=Intel\(R\) UHD Graphics 630 \(1 of 2 guests reported it\)/);
});

/** A pair where one guest carries `over` and the other reports nothing. */
const oneOfTwo = (over: Record<string, unknown>) => [
  guest(`http://${IP.g4}:8765`, over), { worker: `http://${IP.g5}:8765`, environment: {}, policy: undefined },
];

test("#2063: the two channels compare the same way — a reported-only field is not a second rule", () => {
  const gating = fleetConsistency(oneOfTwo({ displayMode: "1024x768" }));
  const noted = fleetConsistency(oneOfTwo({ displayAdapter: "Intel(R) UHD Graphics 630" }));
  assert.deepEqual(gating.fields.coverage.find((c) => c.field === "displayMode"),
    { field: "displayMode", reported: 1, asked: 2 });
  const same = noted.reportedOnly.find((d) => d.field === "displayAdapter");
  assert.deepEqual([same?.reported, same?.asked], [1, 2],
    "the same one-of-two reading, counted identically — only what is DONE with it differs");
});

/** Sentences that assert the field is unreported. Each is a spelling the old text used or would reword to. */
const CLAIMS_UNREPORTED = [
  /\bno (deployed )?(worker|guest)s? (reports?|sends?) it\b/i,
  /\breads? (as )?`?unknown`? (across|on every|on all)\b/i,
  /\buntil (this code|the worker|it) (is|has been|was) deployed\b/i,
  /\bwhich it will until\b/i,
];
const isClaimingUnreported = (text: string) => CLAIMS_UNREPORTED.some((claim) => claim.test(text));

/** How near a reading a calendar date has to be, in characters either side. */
const DATE_REACH = 160;

/** How many occurrences of `reading` in `text` have no calendar date within `DATE_REACH`. */
function readingsWithoutADate(text: string, reading: RegExp) {
  const isDated = (at: number) => /\d{4}-\d{2}-\d{2}/.test(text.slice(Math.max(0, at - DATE_REACH), at + DATE_REACH));
  return Array.from(text.matchAll(new RegExp(reading.source, "g")), (m) => m.index).filter((at) => !isDated(at)).length;
}
const HARDWARE_READINGS = [/640x480/, /Intel\(R\) (UHD|HD) Graphics 630/];

/** The exemption text of `displayAdapter`, as an operator reads it. */
function displayAdapterEntry() {
  const entry = REPORTED_ONLY.find((f) => f.path === "displayAdapter");
  assert.ok(entry, "displayAdapter is no longer in REPORTED_ONLY");
  return entry.why;
}

test("#2211: displayAdapter's exemption text does not claim the field is unreported, and says it is reported", () => {
  const why = displayAdapterEntry();
  assert.equal(isClaimingUnreported(why), false,
    "the exemption tells operators no guest reports displayAdapter, on the line that prints ten values");
  assert.match(why, /10 of 10 guests report it/, "and states the reading that is true instead of merely omitting the false one");

  assert.equal(isClaimingUnreported("NOT a gate: no deployed worker reports it yet, so it reads unknown across the fleet"),
    true, "the matcher does not recognise the very sentence it exists to keep out");
});

test("#2211: every hardware reading in displayAdapter's exemption text is attributable to a moment", () => {
  const exemption = displayAdapterEntry();
  for (const reading of HARDWARE_READINGS) {
    if (!reading.test(exemption)) continue;
    assert.equal(readingsWithoutADate(exemption, reading), 0,
      `exemption: ${reading} appears with no date beside it, so a reader cannot tell June from an hour ago`);
  }
  assert.equal(readingsWithoutADate("workers 7-11 fell back to the Basic Display Adapter and captured at 640x480", /640x480/), 1,
    "the date matcher accepts an undated reading");
  assert.ok(/640x480/.test(exemption), "the exemption no longer carries the reading this test dates");
});
