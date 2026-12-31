/** The single HTTP exchanges with a capture worker: post a capture, ask for one by id, read its progress. */
import type { Poll, ReadProgressOnProgress } from "../capture-client.types.ts";
import { requestJson } from "../worker-http.ts";
import type { RequestJsonResult } from "../worker-http.types.ts";

/** Long enough to survive a worker that is briefly busy, short enough not to double a capture's cost. */
export const RECOVERY_TIMEOUT_MS = 30_000;
/** A read of an array already in memory; if this cannot answer, the guest's event loop is blocked. */
export const PROGRESS_TIMEOUT_MS = 10_000;

const base = (worker: string) => worker.replace(/\/$/, "");

/**
 * POST `body` to the worker's `/capture`, waiting at most `timeoutMs` for the answer.
 *
 * `requestJson` serialises the body and sets the headers; passing a string here would double-encode it.
 *
 * @param worker the worker's base URL
 * @param body the capture request, before serialisation
 * @param timeoutMs how long this one request may take
 */
export function postCapture(worker: string, body: object, timeoutMs: number) {
  return requestJson(`${base(worker)}/capture`, { method: "POST", body, timeoutMs });
}

/**
 * Ask the worker for a capture we already paid for but may not have received.
 *
 * Returns null when there is nothing to recover — a worker predating the endpoint (404 from the router's
 * fallback), one that restarted and lost its memory, or a capture still running. Null means "capture
 * again", which is what every client did before the endpoint existed.
 *
 * A recovered FAILURE is RETURNED rather than swallowed, so a replay is indistinguishable from the original
 * response. That keeps the worker's `fault` code — the thing it worked out, and which we would otherwise
 * replace with "no answer" — and lets the caller's own classification decide, as it would have all along.
 * (The dataset runner's version THREW here, because it wrapped a `fetchJson` that rejects on non-2xx;
 * `requestJson` resolves instead, so the same intent is expressed by returning the response.)
 *
 * @param worker the worker's base URL
 * @param captureId the id the capture was posted under
 */
export async function recoverCapture(worker: string, captureId: string) {
  const response = await askForStored(worker, captureId);
  return response && isRecoverable(response) ? response : null;
}

/**
 * The worker's answer about `captureId`, or null when the worker went away again mid-question: not worth a
 * second round trip, since the caller falls back to capturing, which it would have done anyway.
 *
 * @param worker the worker's base URL
 * @param captureId the id the capture was posted under
 */
async function askForStored(worker: string, captureId: string): Promise<RequestJsonResult | null> {
  try {
    return await requestJson(`${base(worker)}/capture/${captureId}`, { timeoutMs: RECOVERY_TIMEOUT_MS });
  } catch {
    return null;
  }
}

/**
 * Whether a stored `response` is the finished capture.
 *
 * 500 IS AN ANSWER, NOT AN OBSTACLE: it is the worker's own account of a failed capture, carrying the
 * `fault` code it worked out. Returning it lets the caller's existing classification decide, exactly as it
 * would have on the original response -- and losing it replaces a diagnosis with "no answer", which this
 * project has repeatedly misread as a dead machine.
 *
 * A 404 (from the endpoint, or from an older worker's router fallback) means nothing was kept, so capture
 * again. "Still running" and "never heard of it" are DIFFERENT ANSWERS and must stay that way. Neither is
 * recoverable here, but only one means the work is still being done.
 *
 * @param response what `GET /capture/<id>` answered
 */
function isRecoverable(response: RequestJsonResult): boolean {
  if (response.status === 500) return true;
  return response.ok && response.json?.state !== "running";
}

/**
 * ONE POLL, WITH FOUR DISTINCT ANSWERS — and keeping them apart is the whole job.
 *
 *   done        the capture finished (200 or 500); the 500 carries the worker's own fault code
 *   lost        404 AFTER a 202 acceptance: the worker restarted, the work is gone, re-issue
 *   running     202; keep waiting
 *   unreachable we could not ask; the capture is unaffected
 *
 * NOT `recoverCapture`, and that is the correction. It SWALLOWS a transport error and returns null, which
 * is right for its own job — "we already failed, is the result there?" — and wrong here, because it makes
 * "could not ask" indistinguishable from "still running". Written that way first, and the retry counter
 * built on it was unreachable: found by mutation, since deleting the retry changed nothing.
 *
 * @param worker the worker's base URL
 * @param captureId the id the capture was posted under
 * @param timeoutMs clipped to the operation's remaining budget by the caller, so this read cannot outlive
 *   the deadline it is answering to on its own
 */
export async function pollOnce(worker: string, captureId: string, timeoutMs: number): Promise<Poll> {
  try {
    return readPoll(await requestJson(`${base(worker)}/capture/${captureId}`, { timeoutMs }), captureId);
  } catch (error) {
    return { answer: "unreachable", error };
  }
}

/**
 * What the worker's `response` to a poll means. 200 and 500 are both ANSWERS: the second is the worker's
 * diagnosis, and losing it would replace a fault code with silence -- which this project has repeatedly
 * misread as a dead machine. Anything else is a worker speaking a protocol we do not know; it is treated as
 * unreachable rather than as an answer, so it is retried and then surfaces with its own status rather than
 * being read as a capture.
 *
 * @param response what `GET /capture/<id>` answered
 * @param captureId named in the error for an unknown status
 */
function readPoll(response: RequestJsonResult, captureId: string): Poll {
  if (response.status === 404) return { answer: "lost" };
  if (response.status === 202) return { answer: "running" };
  if (response.ok || response.status === 500) return { answer: "done", response };
  return { answer: "unreachable", error: new Error(`unexpected ${response.status} polling ${captureId}`) };
}

/**
 * Report the phase the worker is IN, so a caller can tell a slow capture from a wedged one.
 *
 * Progress is a convenience; failing to read it must never fail a capture that is going fine.
 *
 * @param worker the worker's base URL
 * @param onProgress receives the body of `/progress`
 * @param timeoutMs how long the read may take
 */
export async function readProgress(worker: string, onProgress: ReadProgressOnProgress, timeoutMs: number) {
  try {
    const { json } = await requestJson(`${base(worker)}/progress`, { timeoutMs });
    if (json && typeof json === "object") onProgress(json);
  } catch {
    // nothing to report
  }
}
