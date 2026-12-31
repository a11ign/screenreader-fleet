/** What a set of readings means: what gates a run, and what is only to be said. */
import type { GateOnResult, JudgedReading, Reading, ReportedDrift } from "../fleet-consistency.types.ts";

/**
 * The gating consequence of a set of readings: what disagrees, and what nobody was asked.
 *
 * A field no guest reported is "cannot ask", not "all agree". One value from one guest still counts as compared (the
 * rolling-deploy case), which is a different claim from nobody having been asked. How many reported it is a third claim, and it
 * goes on `coverage` rather than into this partition: the lists answer the remedy, the count answers the verdict (#2019).
 *
 * @param readings one per gated field
 */
export function gateOn(readings: Reading[]): GateOnResult {
  const asked = readings.filter((reading) => reading.asked > 0);
  return {
    mismatches: readings.filter((reading) => distinctValues(reading) > 1)
      .map(({ field, why, values }) => ({ field, why, values })),
    fields: {
      compared: asked.filter((reading) => reading.reported > 0).map((reading) => reading.field),
      unchecked: asked.filter((reading) => !(reading.reported > 0)).map((reading) => reading.field),
      coverage: asked.map((reading) => ({ field: reading.field, reported: reading.reported, asked: reading.asked })),
    },
  };
}

/**
 * The reported-only consequence: the same readings, as something to say rather than something to refuse.
 *
 * A field the guests agree on yields nothing, and that is the half a test can most easily lose: returning every reported-only
 * field would satisfy "the drift is named" while naming a fleet that has none. `asked === 0` yields nothing either, for the
 * reason `gateOn` skips it: a block this caller never collected is a fact about the probe.
 *
 * @param readings one per reported-only field
 */
export function driftOf(readings: Reading[]): ReportedDrift[] {
  return readings.map((reading) => ({ ...reading, state: driftState(reading) })).filter(isDrift);
}

function isDrift(reading: JudgedReading): reading is ReportedDrift {
  return reading.state !== null;
}

/**
 * "Not reported by everybody who was asked" covers both nobody (#1997) and some (#2019) in one line: for a gating field those
 * are two refusals with different remedies, and here they are one sentence with the counts in it, because nothing is refused.
 *
 * @param reading the field as read across the fleet
 */
function driftState(reading: Reading): ReportedDrift["state"] | null {
  if (distinctValues(reading) > 1) return "drifted";
  if (reading.asked > 0 && reading.reported < reading.asked) return "unreported";
  return null;
}

/** How many distinct `values` the guests actually gave for one field. */
function distinctValues({ values }: Reading) {
  return new Set(Object.values(values)).size;
}
