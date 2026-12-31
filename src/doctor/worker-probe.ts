import { join } from "node:path";

import type { ProbeAllWorker, ProbedWorker, WorkerHealth } from "../doctor.types.ts";
import { fleetScriptPaths } from "../fleet-scripts.ts";
import { assessWorker } from "../worker-health.ts";
import { requestJson } from "../worker-http.ts";
import { addCheck as add } from "./recorder.ts";

const PROBE_TIMEOUT_MS = 8000;

/**
 * Ask every worker once, and keep the failures as data.
 *
 * Shared because both fleet branches feed the same two diagnostics, and because `doctor` used to probe
 * `/health` THREE times per worker — once here, once for degradation, once for consistency — so the three
 * sections could describe three different moments. A box that went busy between them was reported ready by
 * one and silently skipped by the next.
 *
 * @param workers who to ask
 */
export async function probeAll(workers: ProbeAllWorker[]) {
  const probed: ProbedWorker[] = [];
  for (const worker of workers) probed.push(await probe(worker));
  return probed;
}

async function probe(worker: ProbeAllWorker): Promise<ProbedWorker> {
  try {
    return { ...worker, health: await httpJson(`${worker.url}/health`) as WorkerHealth | null };
  } catch (error) {
    return { ...worker, health: null, error: (error as Error).message };
  }
}

/**
 * `requestJson`, not `fetch` -- audit §9's "the HTTP client" row: a second hand-rolled probe of the same
 * worker JSON API, with its own timeout mechanism, buys nothing and cost this project a silent-truncation
 * bug once already (worker-http.mjs's own header). `requestJson` also carries the failure's CODE
 * (`ECONNREFUSED`, `EHOSTUNREACH`) rather than fetch's undifferentiated `TypeError: fetch failed`.
 *
 * `requestJson` returns `undefined` for unparseable JSON rather than throwing (a cache miss is a normal
 * outcome for its usual callers) -- `fetch`'s `.json()` throws, and this function's callers rely on that to
 * distinguish "answered with garbage" from "answered correctly". Restored here.
 *
 * @param url the worker endpoint to read
 */
async function httpJson(url: string) {
  const response = await requestJson(url, { timeoutMs: PROBE_TIMEOUT_MS });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (response.json === undefined) throw new Error(`invalid JSON from ${url}`);
  return response.json;
}

/**
 * A guest whose NVDA fails on every capture keeps serving and keeps passing — it just costs 4x.
 *
 * The run's eviction rule needs three consecutive FAILURES, and the worker's own retry means there are
 * none, so this never surfaced anywhere. Measured on this pool: one worker needed a recovery on 4 of 4
 * captures (nvdaStart 19.1s each, WALL 122.9s) beside one that needed none (WALL 40.6s). Reported, not
 * failed: a degraded worker is slow, not broken, and pulling it costs more throughput than it saves.
 * An unreachable one is already the worker check's business.
 *
 * @param probed every worker asked, with what it answered
 */
export async function checkDegradedWorkers(probed: ProbedWorker[]) {
  for (const worker of probed) {
    if (worker.health) reportDegradation(worker.name, worker.health);
  }
}

function reportDegradation(name: string, health: WorkerHealth) {
  const { degraded, reason } = assessWorker(health.vitals);
  if (degraded) {
    add(`worker ${name}`, true, `DEGRADED — ${reason}`,
      `re-provision ${name}: ${join(fleetScriptPaths().provisioning, "provision-nvda-worker.ps1")}, elevated,`
      + " in the interactive session");
  }
}
