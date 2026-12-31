import type { AnsweredProbe, DescribeProbeOptions, Probe, ProbeAnswer, ProbeHealthOptions } from "./probe-outcome.types.ts";
import { requestJson } from "./worker-http.ts";
import type { WorkerBody } from "./worker-http.types.ts";

export type { Probe, ProbeRequest } from "./probe-outcome.types.ts";

/**
 * THE PER-PROBE TIMEOUT, WITH ITS READING. A probe that outlives it is UNKNOWN, never "down", so this number
 * decides how much slowness a healthy box is allowed.
 *
 * All of it READ by others on the real fleet (`orchestrator`, #2671) and none measured by this row, whose
 * engineer is barred from probing it:
 *   - the slowest HEALTHY box: 2.80 to 3.09 s on a11y-worker-13, -14 and -16, twelve others 0.53 to 0.76 s;
 *   - that is the FIRST answer after the box has been quiet more than 5 s, because the worker rebuilds its
 *     environment block with two synchronous `powershell.exe` calls when it is older than that, so a probe made
 *     by hand is nearly always the slow case;
 *   - a LOADED box (one that has just stopped a capture) can take up to about 10 s: each of the two calls is
 *     bounded at 5 s and they stop the worker's event loop for the whole time.
 * 12 s is that loaded ceiling plus 2 s, the number `fleet-wake.mjs` `HEALTH_TIMEOUT_MS` states for the same
 * reading. Before #2683 these entries used 5 s (`witness`, 1.91 s over the 3.09 s box and none over a loaded
 * one), 8 s (`auth:leak-check`) and 10 s (`worker:compare`'s busy guard), read at `d119fb0f2`. Cost of the
 * generosity: a box that really is off costs one 12 s wait before the message. A refusal costs nothing, it comes
 * back at once.
 */
export const WORKER_PROBE_TIMEOUT_MS = 12_000;

/**
 * Ask a worker for `/health` once, and say which of the five outcomes it was.
 *
 * @param worker the worker's base URL
 * @param [options] how to ask
 * @param options.timeoutMs how long the box has to answer
 * @param options.request the HTTP client, replaced by tests
 * @returns
 */
export async function probeHealth(worker: string, { timeoutMs = WORKER_PROBE_TIMEOUT_MS, request = requestJson }: ProbeHealthOptions = {}): Promise<Probe> {
  try {
    return answeredProbe(await request(`${worker.replace(/\/$/, "")}/health`, { timeoutMs }));
  } catch (error) {
    return unansweredProbe(error as NodeJS.ErrnoException);
  }
}

/**
 * The outcome of a request that got no answer. `message` is EMPTY for a raw ECONNREFUSED on this Node
 * version, so it falls back to the code.
 *
 * @param error what the request threw
 */
function unansweredProbe(error: NodeJS.ErrnoException): Probe {
  const { code, message } = error;
  if (code === "ECONNREFUSED") return { outcome: "refused", message: message || code };
  return { outcome: "no-answer", timedOut: code === "ETIMEDOUT",
    message: `${code ? `${code}: ` : ""}${message}` };
}

/**
 * The outcome of a `response` the box sent.
 *
 * @param response what `/health` answered
 */
function answeredProbe(response: ProbeAnswer): Probe {
  const health = response.json as WorkerBody | undefined;
  if (!response.ok) return { outcome: "not-ready", reason: `/health answered HTTP ${response.status}`, health };
  if (health?.busy === true) return { outcome: "busy", health };
  if (health?.ready === true) return { outcome: "ready", health };
  return { outcome: "not-ready", health,
    reason: health?.reason ?? "/health answered without `ready: true` and without a reason" };
}

/** How to wake a box from a checkout of control, which holds `fleet:wake`. The published entries do not do it themselves. */
export const WAKE_HINT = "If it is a fleet box that has gone to sleep, wake it from a checkout of `a11ign/control` with "
  + "`pnpm run fleet:wake -- <name>` (<name> is its entry in control's `ansible/inventory.yml`).";

/**
 * One sentence per outcome, in the words of what was OBSERVED. Only `refused`, `not-ready` and `busy` say the box is
 * up, because only those are things the box itself said; a silent probe says "did not answer" and never "down".
 *
 * @param probe what `probeHealth` returned
 * @param options how to word it
 * @param options.worker the worker the sentence is about
 * @param options.timeoutMs the wait named when the box did not answer in it
 * @returns
 */
export function describeProbe(probe: Probe, { worker, timeoutMs = WORKER_PROBE_TIMEOUT_MS }: DescribeProbeOptions): string {
  if (probe.outcome === "refused") {
    return `${worker} refused the connection (${probe.message}): the machine is up and the worker `
      + "is not listening. Waking it will not help; start the worker on it.";
  }
  if (probe.outcome === "no-answer") {
    return `${worker} did not answer${probe.timedOut ? ` within ${timeoutMs / 1000} s` : ""} `
      + `(${probe.message}). That does not say it is off: it may be asleep, slow, or not reachable from here. ${WAKE_HINT}`;
  }
  return describeAnswer(probe, worker);
}

/**
 * The sentence for a box that answered.
 *
 * @param probe one of the three outcomes with a body
 * @param worker the worker the sentence is about
 */
function describeAnswer(probe: AnsweredProbe, worker: string): string {
  switch (probe.outcome) {
    case "ready": { return `${worker} answered and is ready.`;
    }
    case "busy": { return `${worker} is up and busy with a capture.`;
    }
    case "not-ready": { return `${worker} is up and answered, but it says it is not ready: ${probe.reason}.`;
    }
    default: { throw new Error(`unknown probe outcome: ${JSON.stringify(probe)}`);
    }
  }
}
