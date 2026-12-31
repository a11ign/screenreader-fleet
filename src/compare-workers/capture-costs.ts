import type { DiagnosticEntry, DiagnosticMark, Sweep } from "../compare-workers.types.ts";

const NO_SWEEPS: Sweep = { found: 0, ms: 0, trips: 0, n: 0 };

/**
 * Per-sweep detail, keyed by sweep type, which the aggregate throws away.
 *
 * @param entries one capture's diagnostics
 */
export function sweepDetail(entries: DiagnosticEntry[] | undefined) {
  const byType: Record<string, Sweep> = {};
  const sweeps = listed(entries).filter((entry) => entry.event === "sweep");
  for (const entry of sweeps) {
    if (entry.type) byType[entry.type] = withSweep(entry, byType[entry.type]);
  }
  return byType;
}

function withSweep(entry: DiagnosticEntry, total: Sweep = NO_SWEEPS): Sweep {
  return {
    found: total.found + (entry.found ?? 0),
    ms: total.ms + ((entry.prevMs ?? 0) + (entry.nextMs ?? 0)),
    trips: total.trips + ((entry.prevTrips ?? 0) + (entry.nextTrips ?? 0)),
    n: total.n + 1,
  };
}

/**
 * Phase costs from one capture's diagnostics.
 *
 * Diagnostics carry a cumulative `atMs`, so a phase's own cost is the gap from the previous mark — the
 * same arithmetic bench-capture does. Repeated events (there are six `sweep` marks) accumulate, which is
 * what makes `sweep` look like one large phase.
 *
 * @param entries one capture's diagnostics
 */
export function phaseCosts(entries: DiagnosticEntry[] | undefined) {
  const costs: Record<string, number> = {};
  const marks = listed(entries).filter((entry) => isMark(entry));
  let previous = 0;
  for (const mark of marks) {
    costs[mark.event] = (costs[mark.event] ?? 0) + (mark.atMs - previous);
    previous = mark.atMs;
  }
  return costs;
}

function isMark(entry: DiagnosticEntry): entry is DiagnosticMark {
  return typeof entry.atMs === "number";
}

/** An answer whose `entries` are absent, or JSON `null`, has none. */
function listed(entries: DiagnosticEntry[] | undefined): DiagnosticEntry[] {
  if (!entries) return [];
  return entries;
}
