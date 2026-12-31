/** The workers named by the environment. */
import type { WithNameUrl } from "../fleet-env.types.ts";
import { assertWorkerUrl } from "../worker-http.ts";

/**
 * The fleet named by the environment — ONE parser, because there were three that did not agree.
 *
 * `doctor.mjs` preferred `A11Y_WORKERS`, `check-worker-code.mjs` preferred `A11Y_WORKER`, and the
 * dataset runner read only `A11Y_WORKERS`. With both variables set, `doctor` and `worker:code` reported
 * on **different machines** — so "doctor says the fleet is fine" and "worker:code says a worker is
 * stale" could be statements about two disjoint sets, with nothing to say so.
 *
 * `A11Y_WORKERS` wins, matching the dataset runner: the plural names the pool a run dispatches across,
 * and a diagnostic that describes a different set from the one that will do the work is worse than no
 * diagnostic. Each entry is trimmed and de-slashed, because `A11Y_WORKERS=a, b` otherwise yields a URL
 * with a leading space — a configuration typo wearing a dead-machine costume.
 *
 * Each entry is validated, because this is the ENV route into the same defect the `--worker=` clients now
 * refuse. `A11Y_WORKERS=http://:8765` used to pass straight through to every consumer of this function --
 * `doctor`, `worker:code`, `fleet:status`, the dataset runner -- each of which would then report a
 * machine that cannot be addressed as one that is not answering. The empty case is untouched.
 *
 * Returns `[]` rather than null when neither is set: "no worker was named" is a normal state that means
 * "find the local VMs", and every caller already branches on emptiness.
 *
 * @returns the named workers, possibly none
 */
export function configuredWorkers(): Array<WithNameUrl> {
  const raw = process.env.A11Y_WORKERS ?? process.env.A11Y_WORKER ?? "";
  const named = process.env.A11Y_WORKERS === undefined ? "A11Y_WORKER" : "A11Y_WORKERS";
  return raw.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((url) => assertWorkerUrl(url, { source: named }))
    .map((url) => ({ name: url.replace(/^https?:\/\//, ""), url }));
}
