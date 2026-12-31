/** The lines an operator reads: which field differs, and on which guest. */
import type { Mismatch, ReportedDrift } from "../fleet-consistency.types.ts";

/**
 * One line per reported-only field that has something to say, in `describeMismatches`'s own shape.
 *
 * Separate from `describeMismatches` rather than a flag on it, because the two make different claims: that one says the fleet is
 * not usable for a capture run, this one says it is not identical and the run may proceed anyway.
 *
 * @param drifts what `fleetConsistency` put in `reportedOnly`
 */
export function describeReportedOnly(drifts: ReportedDrift[]): string[] {
  return drifts?.map((drift) => `${drift.field}: ${reportedDetail(drift)} — ${drift.why}`) ?? [];
}

/**
 * Named with each guest's value where there is one, and with the count where there is not. A reader acts differently on each:
 * "not reported by any" sends them to the worker code, differing values to the boxes, "k of n reported it" to the unfinished
 * deploy.
 *
 * @param drift the field to put into words
 * @param drift.values the value each reporting guest gave
 * @param drift.reported how many guests gave one
 * @param drift.asked how many guests could have
 * @param drift.state whether the guests differ or some are silent
 */
function reportedDetail({ values, reported, asked, state }: ReportedDrift) {
  if (state === "drifted") return namedValues(values);
  if (reported === 0) return `not reported by any of ${asked} guests`;
  return `${namedValues(values)} (${reported} of ${asked} guests reported it)`;
}

/**
 * One line per mismatch, naming the guests, so the report is actionable rather than just alarming.
 *
 * @param mismatches what `fleetConsistency` put in `mismatches`
 */
export function describeMismatches(mismatches: Mismatch[]): string[] {
  return mismatches?.map(({ field, values, why }) => `${field}: ${namedValues(values)} — ${why}`) ?? [];
}

function namedValues(values: Record<string, unknown>) {
  const label = labelWorkers(Object.keys(values));
  return Object.entries(values).map(([worker, value]) => `${label.get(worker)}=${value}`).join(" ");
}

/**
 * A short, unambiguous name per worker.
 *
 * `.4` is the right label for a guest's full `http://<address>:8765` in a table, and the wrong one once two workers share a last
 * octet (two boxes on one host with different ports, or two subnets that meet): the report would give two identically named
 * values, which is drift detected and not located. So the short form is used only while it distinguishes, and host:port
 * otherwise. Shortening is for readability and must never cost what the line exists to convey.
 *
 * `short.get(worker)` cannot miss, but TypeScript cannot know that; an unlabelled worker printed as its own URL is still a
 * located mismatch.
 *
 * @param workers the worker URLs that appear on one line
 */
function labelWorkers(workers: string[]): Map<string, string> {
  const short = new Map(workers.map((worker) => [worker, shortWorker(worker)]));
  const counts = countEach(short.values());
  return new Map(workers.map((worker) => {
    const name = short.get(worker) ?? worker;
    return [worker, (counts.get(name) ?? 0) > 1 ? hostAndPort(worker) : name];
  }));
}

function countEach(names: Iterable<string>) {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return counts;
}

/** The last octet of the address in `worker`: a guest's full `http://<address>:8765` is noise in a table, `.4` is not. */
function shortWorker(worker: string) {
  const host = /\/\/([^:/]+)/.exec(worker)?.[1] ?? worker;
  return host.includes(".") ? `.${host.split(".").pop()}` : host;
}

function hostAndPort(worker: string) {
  return /\/\/(.+?)\/?$/.exec(worker)?.[1] ?? worker;
}
