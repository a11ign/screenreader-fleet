import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Comparison } from "../compare-workers.types.ts";
import { reportFoundations } from "./foundations.ts";
import { reportPhases } from "./phases.ts";
import { reportWallTime } from "./wall-time.ts";

/**
 * The comparison, and the verdict. Split from the MEASUREMENT half because they are genuinely different
 * jobs: one drives the workers, the other decides what the numbers mean. `compare-workers` exists because
 * reading two `bench-capture` printouts side by side attributed a 2x difference to the wrong phase for hours.
 *
 * @param comparison the measured run
 * @param outDirectory where `compare.json` is written
 */
export function report(comparison: Comparison, outDirectory: string) {
  const { page, runs, results, hostBefore } = comparison;
  const { verdict, deltas } = reportWallTime(comparison);
  reportPhases(comparison);
  const { foundations, hostAfter } = reportFoundations(hostBefore);

  mkdirSync(outDirectory, { recursive: true });
  writeFileSync(resolve(outDirectory, "compare.json"),
    JSON.stringify({ page, rounds: runs, results, verdict, recoveryDeltas: deltas,
                     foundations, hostBefore, hostAfter }, null, 2) + "\n", "utf8");
  process.stdout.write(`\nReport: ${resolve(outDirectory, "compare.json")}\n`);
}
