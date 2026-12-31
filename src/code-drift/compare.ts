/** The comparison of `/health.code` readings with the expected hash. Pure. */
import type { CodeDriftReading, CodeDriftResult } from "../code-drift.types.ts";

/**
 * Split a set of `/health.code` readings into stale and unreachable. Pure.
 *
 * `null` is unreachable and is not a finding, matching `assertOneBrowserAcross`: a box that is asleep contributes no evidence
 * and no mismatch, and treating silence as a fault is how a check earns a reputation for crying wolf. `"absent"` is a finding:
 * a worker predating `/health.code` is itself a stale deploy.
 *
 * `answered` is returned rather than left to be inferred from the two lists, because "nothing was wrong" and "nothing was
 * examined" produce the same empty `stale`: with only the lists a caller cannot tell 3 clean workers from 3 silent ones.
 *
 * @param expected the hash this checkout computed
 * @param readings what each worker answered
 */
export function codeDrift(expected: string, readings: Array<CodeDriftReading>): CodeDriftResult {
  const unreachable = readings?.filter((reading) => isSilent(reading)).map((reading) => reading?.worker) ?? [];
  const answered = readings?.filter((reading) => !isSilent(reading)) ?? [];
  const stale = answered.filter((reading) => reading.code !== expected)
    .map((reading) => ({ worker: reading.worker, serving: reading.code as string }));
  return { expected, stale, unreachable, answered: answered.length };
}

function isSilent(reading: CodeDriftReading) {
  const code = reading?.code;
  return code === null || code === undefined;
}
