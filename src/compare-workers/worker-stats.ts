// @ts-check
/**
 * Robust statistics for comparing workers, and an explicit refusal to call a difference real when the
 * samples do not support it.
 *
 * This module exists because of a specific, repeated mistake: concluding from one measurement. Over one
 * session a 2x difference between two guests was attributed, in turn, to the display being blanked, to
 * in-memory accumulation, to background CPU, to Edge's launch, to the Edge profile, to the sweep, and to
 * Edge's startup boost. Every one of those was a single measurement, and every one was wrong.
 *
 * Two things caused that, and both are fixed here rather than in a comment.
 *
 * **Means lied.** One 63 s outlier in an eight-run sample moved the mean by 5 s and made a healthy
 * worker look broken. Capture time has a long right tail by nature — a mute screen reader costs ~86 s
 * against a normal ~12 s — so the mean measures how often the tail was hit, not what a capture costs.
 * The median and the interquartile range do not move when one run goes bad.
 *
 * **Sequential sampling confounded.** Measuring worker A for five minutes and then worker B for five
 * minutes attributes any drift in the host during those ten minutes to the difference between the
 * workers. Interleaving round-robin makes drift common to all of them.
 */

import type { CompareWorkersResult, Extremes, RecoveryRatesDelta, Summary } from "./worker-stats.types.ts";

/** Below this many rounds, report the numbers but never claim a difference. */
const MIN_ROUNDS_FOR_A_VERDICT = 5;

const sorted = (values: number[]): number[] => [...values].toSorted((a, b) => a - b);

/**
 * Compare workers and say, conservatively, whether a difference is supported.
 *
 * The bar is deliberately crude and deliberately strict: medians must differ by more than the wider
 * worker's IQR, and the two IQRs must not overlap. That is a weaker claim than a significance test and a
 * much stronger one than "the mean was higher", which is what produced every wrong conclusion this
 * module was written after. When the samples do not clear it, the verdict is "not distinguishable" —
 * which is a real answer, not a failure to find one.
 *
 * @param samplesByWorker the timings measured on each worker
 * @returns
 */
export function compareWorkers(samplesByWorker: Record<string, number[]>): CompareWorkersResult {
  const stats = summariesOf(samplesByWorker);
  const names = Object.keys(stats);
  if (names.length < 2) {
    return { stats, slowest: null, fastest: null, distinguishable: false, verdict: "need at least two workers with samples" };
  }
  return { stats, ...compareExtremes(stats, names) };
}

/**
 * The shape of every worker that has samples.
 *
 * @param samplesByWorker the timings measured on each worker
 */
function summariesOf(samplesByWorker: Record<string, number[]>): Record<string, Summary> {
  const stats: Record<string, Summary> = {};
  for (const [worker, values] of Object.entries(samplesByWorker)) {
    const description = describe(values);
    if (description) stats[worker] = description;
  }
  return stats;
}

/**
 * Judge the fastest worker against the slowest.
 *
 * @param stats each worker's summary
 * @param names at least two workers to rank
 */
function compareExtremes(stats: Record<string, Summary>, names: string[]) {
  const rounds = Math.min(...names.map((n) => stats[n].n));
  const byMedian = [...names].toSorted((a, b) => stats[a].median - stats[b].median);
  const [fastest] = byMedian;
  const [slowest] = byMedian.toReversed();
  return { slowest, fastest, ...judge(stats, { slowest, fastest }, rounds) };
}

/**
 * Whether there are samples enough to claim anything, and if so what they support.
 *
 * @param stats each worker's summary
 * @param pair the two workers being compared
 * @param rounds the fewest samples any worker has
 */
function judge(stats: Record<string, Summary>, pair: Extremes, rounds: number) {
  if (rounds < MIN_ROUNDS_FOR_A_VERDICT) {
    return { distinguishable: false,
      verdict: `only ${rounds} round(s) — too few to claim anything. Run at least ${MIN_ROUNDS_FOR_A_VERDICT}.` };
  }
  return judgeSpread(stats, pair, rounds);
}

/**
 * Whether the gap between the medians stands clear of the spread.
 *
 * @param stats each worker's summary
 * @param pair the two workers being compared
 * @param pair.slowest the higher median
 * @param pair.fastest the lower median
 * @param rounds named in the verdict
 */
function judgeSpread(stats: Record<string, Summary>, { slowest, fastest }: Extremes, rounds: number) {
  const gap = stats[slowest].median - stats[fastest].median;
  const widest = Math.max(stats[fastest].iqr, stats[slowest].iqr);
  if (gap <= widest || overlaps(stats[fastest], stats[slowest])) {
    return { distinguishable: false, verdict: notDistinguishable(gap, widest) };
  }
  return { distinguishable: true,
    verdict: `${slowest} is slower than ${fastest} by ${gap.toFixed(1)} (medians), ` +
      `with non-overlapping interquartile ranges over ${rounds} interleaved rounds.` };
}

/**
 * The verdict when the spread swallows the gap.
 *
 * @param gap between the two medians
 * @param widest the larger of the two IQRs
 */
function notDistinguishable(gap: number, widest: number): string {
  return `NOT DISTINGUISHABLE: medians differ by ${gap.toFixed(1)} but the spread is ${widest.toFixed(1)} ` +
    "and the interquartile ranges overlap. These samples do not support a difference between the workers.";
}

/**
 * Do two interquartile ranges overlap at all?
 *
 * @param a one summary
 * @param b the other
 */
function overlaps(a: Summary, b: Summary) {
  return a.q1 <= b.q3 && b.q1 <= a.q3;
}

/**
 * The shape of one worker's samples.
 *
 * `iqr` is the spread that matters: half the runs fall inside it, so two workers whose IQRs overlap are
 * not distinguishable by these samples however different their medians look.
 *
 * The quartiles are cast to numbers because `quantile` returns null only for an empty list, and the guard on
 * entry has already excluded that.
 *
 * @param values one worker's timings
 * @returns
 */
export function describe(values: number[]): Summary | null {
  if (values.length === 0) return null;
  const q1 = (quantile(values, 0.25) as number);
  const q3 = (quantile(values, 0.75) as number);
  return {
    n: values.length,
    median: (quantile(values, 0.5) as number),
    q1, q3, iqr: q3 - q1,
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

/**
 * Linear-interpolated quantile. Fine for the sample sizes here and has no dependencies.
 *
 * @param values in any order
 * @param fraction which quantile, from 0 to 1
 * @returns
 */
export function quantile(values: number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const ordered = sorted(values);
  const position = (ordered.length - 1) * fraction;
  const low = Math.floor(position), high = Math.ceil(position);
  return low === high ? ordered[low] : ordered[low] + (ordered[high] - ordered[low]) * (position - low);
}

/**
 * Recovery rate per worker — the reliability statistic, as opposed to the speed one.
 *
 * Counted from the worker's own `vitals.recoveries` across the run, because a guest whose screen reader
 * keeps dying still returns evidence and still records zero failures. Speed and reliability are separate
 * questions and a fast worker can be the unreliable one.
 *
 * @param deltas each worker's counts over the run
 * @returns null where the worker captured nothing — "no idea", which
 *   must not be confused with a rate of zero ("perfectly reliable").
 */
export function recoveryRates(deltas: Record<string, RecoveryRatesDelta>): Record<string, number | null> {
  const rates: Record<string, number | null> = {};
  for (const [worker, d] of Object.entries(deltas)) {
    rates[worker] = d.captures > 0 ? d.recoveries / d.captures : null;
  }
  return rates;
}
