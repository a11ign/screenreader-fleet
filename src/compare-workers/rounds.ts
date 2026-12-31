import type { CaptureBody, Rounds, Turn } from "../compare-workers.types.ts";
import { CAPTURE_CLIENT_TIMEOUT_MS, requestJson } from "../worker-http.ts";
import { phaseCosts, sweepDetail } from "./capture-costs.ts";
import { MS_PER_S, shortName } from "./worker-names.ts";

/**
 * Captures the page on every worker, `runs` times over.
 *
 * INTERLEAVED, round-robin. Measuring one worker for five minutes and then the next attributes any drift
 * in the host during those ten minutes to the difference between the workers -- which is how a shared
 * Mac running builds and browsers produces a confident wrong answer. Round-robin makes drift common.
 *
 * @param rounds the page, the workers and where their samples are collected
 */
export async function measureRounds(rounds: Rounds) {
  const { page, runs, workers, results } = rounds;
  process.stdout.write(`\nInterleaving ${runs} round(s) across ${workers.length} worker(s)\n`);
  for (let round = 1; round <= runs; round++) {
    for (const worker of workers) await takeTurn({ page, round, worker, into: results[worker] });
  }
}

/** A failed capture costs the `turn` one sample, and says so; the comparison goes on. */
async function takeTurn(turn: Turn) {
  try {
    await sample(turn);
  } catch (error) {
    process.stdout.write(`  round ${turn.round} ${shortName(turn.worker)}: FAILED ${(error as Error).message}\n`);
  }
}

async function sample({ page, round, worker, into }: Turn) {
  const started = Date.now();
  const result = await capture(worker, page);
  const wall = Date.now() - started;
  into.walls.push(wall);
  into.phases.push(phaseCosts(result.diagnostics));
  into.sweeps.push(sweepDetail(result.diagnostics));
  process.stdout.write(`  round ${round} ${shortName(worker)}: ${(wall / MS_PER_S).toFixed(1)}s ` +
    `${result.transcript?.length ?? 0} phrases\n`);
}

/**
 * `requestJson`, not `fetch`: undici stops waiting for response HEADERS at 300 s whatever the
 * AbortSignal says, and the worker writes its status and body together at the END of a capture.
 * See worker-http.mjs -- this budget sits at or above that cap, so it never applied.
 *
 * @param worker the worker's URL
 * @param page the URL it is asked to capture
 */
async function capture(worker: string, page: string): Promise<CaptureBody> {
  const response = await requestJson(`${worker.replace(/\/$/, "")}/capture`, {
    method: "POST",
    body: { url: page, probeForms: true },
    timeoutMs: CAPTURE_CLIENT_TIMEOUT_MS,
  });
  const body = response.json ?? {};
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${JSON.stringify(body).slice(0, 160)}`);
  return body as CaptureBody;
}
