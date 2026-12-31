import type { Comparison, WallRow, WallTime } from "../compare-workers.types.ts";
import { MS_PER_S, shortName } from "./worker-names.ts";
import { compareWorkers, describe as summarise, recoveryRates } from "./worker-stats.ts";
import type { RecoveryRatesDelta } from "./worker-stats.types.ts";

/**
 * Wall time and the verdict, first, because that is the question being asked.
 *
 * The verdict and the recovery deltas are returned rather than written here: the JSON report is assembled
 * once, by the caller, so one place decides what a comparison record contains.
 *
 * @param comparison the measured run
 */
export function reportWallTime(comparison: Comparison): WallTime {
  const { workers, results, runs } = comparison;
  const wallSeconds = Object.fromEntries(workers.map((worker) => [shortName(worker), results[worker].walls.map((ms) => ms / MS_PER_S)]));
  const verdict = compareWorkers(wallSeconds);
  writeHeading(runs);
  const deltas = recoveryDeltas(comparison);
  writeRows(workers, wallSeconds, deltas);
  process.stdout.write(`\n  ${verdict.verdict}\n`);
  return { verdict, deltas };
}

function writeHeading(runs: number) {
  process.stdout.write(`\n\nWALL TIME (seconds), ${runs} interleaved round(s)\n`);
  process.stdout.write(`  ${"worker".padEnd(10)}${"n".padStart(4)}${"median".padStart(9)}${"IQR".padStart(9)}` +
    `${"min".padStart(8)}${"max".padStart(8)}   recoveries\n`);
}

function recoveryDeltas({ workers, vitalsBefore, vitalsAfter }: Comparison) {
  return Object.fromEntries(workers.map((worker) => [shortName(worker), {
    recoveries: (vitalsAfter[worker]?.recoveries ?? 0) - (vitalsBefore[worker]?.recoveries ?? 0),
    captures: (vitalsAfter[worker]?.captures ?? 0) - (vitalsBefore[worker]?.captures ?? 0),
  }]));
}

function writeRows(workers: string[], wallSeconds: Record<string, number[]>, deltas: Record<string, RecoveryRatesDelta>) {
  const rates = recoveryRates(deltas);
  const names = workers.map((worker) => shortName(worker));
  for (const name of names) {
    const summary = summarise(wallSeconds[name]);
    if (summary) writeRow({ name, summary, rate: rates[name], delta: deltas[name] });
  }
}

function writeRow({ name, summary, rate, delta }: WallRow) {
  const shown = rate === null ? "n/a" : `${delta.recoveries}/${delta.captures}`;
  process.stdout.write(`  ${name.padEnd(10)}${String(summary.n).padStart(4)}${summary.median.toFixed(1).padStart(9)}` +
    `${summary.iqr.toFixed(1).padStart(9)}${summary.min.toFixed(1).padStart(8)}${summary.max.toFixed(1).padStart(8)}   ${shown}\n`);
}
