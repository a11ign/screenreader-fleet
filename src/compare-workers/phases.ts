import type { Comparison, GuestDiagnostics, Sweep } from "../compare-workers.types.ts";
import { MS_PER_S, shortName } from "./worker-names.ts";
import { describe as summarise } from "./worker-stats.ts";

/**
 * Where a real difference actually LIVES: per-phase medians, then the per-sweep detail.
 *
 * @param comparison the measured run
 */
export function reportPhases(comparison: Comparison) {
  writePhaseMedians(comparison);
  writeSweepDetail(comparison);
  writeGuests(comparison);
}

/** Per-phase medians of the `comparison`, so a real difference can be located rather than guessed at. */
function writePhaseMedians(comparison: Comparison) {
  const { workers } = comparison;
  process.stdout.write(`\nPHASE MEDIANS (seconds)\n`);
  process.stdout.write(`  ${"phase".padEnd(20)}${workers.map((worker) => shortName(worker).padStart(9)).join("")}    spread\n`);
  for (const { phase, medians, spread } of phaseRows(comparison)) {
    process.stdout.write(`  ${phase.padEnd(20)}${medians.map((median) => median.toFixed(1).padStart(9)).join("")}` +
      `${spread.toFixed(1).padStart(10)}${spread >= 1 ? "  <-- diverges" : ""}\n`);
  }
}

function phaseRows({ workers, results }: Comparison) {
  const allPhases = [...new Set(Object.values(results).flatMap((result) => result.phases.flatMap(Object.keys)))];
  const samples = (worker: string, phase: string) => results[worker].phases.map((costs) => (costs[phase] ?? 0) / MS_PER_S);
  return allPhases
    .map((phase) => {
      const medians = workers.map((worker) => summarise(samples(worker, phase))?.median ?? 0);
      return { phase, medians, spread: Math.max(...medians) - Math.min(...medians) };
    })
    .filter((row) => row.medians.some((median) => median >= 0.05))
    .toSorted((a, b) => b.spread - a.spread);
}

/**
 * The per-sweep view. `found` and `trips` separate "doing more work" from "doing work more slowly",
 * which is the distinction the aggregate destroys and the one that identifies a cause.
 *
 * @param comparison the measured run
 */
function writeSweepDetail(comparison: Comparison) {
  const sweepTypes = [...new Set(Object.values(comparison.results).flatMap((result) => result.sweeps.flatMap(Object.keys)))];
  if (sweepTypes.length > 0) writeSweepTable(sweepTypes, comparison);
}

function writeSweepTable(sweepTypes: string[], comparison: Comparison) {
  process.stdout.write("\nSWEEP DETAIL (mean ms / round trips / elements found)\n");
  for (const type of sweepTypes) writeSweepRow(type, comparison);
  process.stdout.write("\n  ms up but trips flat => each round trip is slower (the guest or NVDA is the cause).\n");
  process.stdout.write("  trips up            => the sweep is genuinely walking more (the page or dedupe differs).\n");
}

function writeSweepRow(type: string, comparison: Comparison) {
  process.stdout.write(`  ${type.padEnd(14)}`);
  for (const worker of comparison.workers) writeSweepCell(worker, comparison.results[worker].sweeps.map((sweeps) => sweeps[type]));
  process.stdout.write("\n");
}

function writeSweepCell(worker: string, sweeps: (Sweep | undefined)[]) {
  const runsWith = sweeps.filter((sweep) => sweep !== undefined);
  process.stdout.write(`${shortName(worker)}: ${sweepCell(runsWith)}   `);
}

/** Medians of `runsWith`, here too: one mute recovery inside a sweep skews a mean the same way it skews wall time. */
function sweepCell(runsWith: Sweep[]) {
  const ms = (summarise(runsWith.map((sweep) => sweep.ms))?.median ?? 0).toFixed(0);
  const trips = (summarise(runsWith.map((sweep) => sweep.trips))?.median ?? 0).toFixed(1);
  const found = (summarise(runsWith.map((sweep) => sweep.found))?.median ?? 0).toFixed(1);
  return `${ms}ms/${trips}t/${found}f`;
}

function writeGuests({ workers, results }: Comparison) {
  for (const worker of workers) writeGuest(worker, results[worker].diagnostics);
}

function writeGuest(worker: string, guest: GuestDiagnostics | null) {
  if (!guest) return;
  process.stdout.write(`\n  ${shortName(worker)} guest: profile=${guest.edgeProfile?.megabytes}MB ` +
    `policy=${JSON.stringify(guest.edgePolicy)} procs=${JSON.stringify(guest.processes)}\n`);
}
