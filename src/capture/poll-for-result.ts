/** The asynchronous protocol: the capture is dispatched, and its result is then polled for by id. */
import { randomUUID } from "node:crypto";

import type { AnsweredPoll, AwaitCompletionOptions, CaptureResult, Poll, PollForResultOptions, PollTally, ReconcileLostAcceptanceResult, UnfinishedPoll, WithState, WithStateResponse } from "../capture-client.types.ts";
import { isTransient } from "../transient-fault.ts";
import type { RequestJsonResult } from "../worker-http.types.ts";
import { pollOnce, postCapture, PROGRESS_TIMEOUT_MS, readProgress, RECOVERY_TIMEOUT_MS } from "./worker-exchange.ts";

/** Accepting a capture is a handshake, not the work: it either answers in seconds or the box is unwell. */
const ACCEPT_TIMEOUT_MS = 30_000;
/** Between polls. Short enough that a 12 s capture is not padded, long enough not to hammer a busy box. */
const POLL_MS = 2000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What is left of the OPERATION'S budget before `deadline`, never negative — architecture-audit.md §14.5.
 *
 * Every wait inside the poll loop used its own fixed constant regardless of how little of `timeoutMs`
 * remained: a two-second sleep, a ten-second progress read and a thirty-second result read, none clipped
 * to what was actually left. A caller asking for `timeoutMs: 20` measured 2,012 ms before an answer,
 * because the unconditional sleep ran to completion first regardless of the deadline it was about to blow
 * past. This is the one place that number is computed, so every wait below shares one clock.
 */
const remaining = (deadline: number) => Math.max(0, deadline - Date.now());

/**
 * DISPATCH, THEN POLL — the async path, and the reason the capture client exists.
 *
 * `POST {async:true}` returns 202 in milliseconds, so no connection is held while NVDA reads a page. The
 * result is collected from the store with `GET /capture/<id>`, which is the endpoint that has existed for
 * this shape all along and was only ever reached after a failure. **The recovery path is now the normal
 * path**, which is what stops it rotting: a route that runs only when something breaks is one nobody
 * notices has broken.
 *
 * A dropped poll costs one round trip and is simply retried; the capture is unaffected because nothing is
 * riding on that socket. That is the whole difference from the synchronous form, where the answer existed
 * only in the connection that was carrying it.
 *
 * @param options the capture to run
 * @param options.worker the worker's base URL
 * @param options.body the capture request
 * @param options.captureId the id the worker stores the result under
 * @param options.timeoutMs the budget for the whole operation
 * @param options.onProgress told the worker's progress between polls
 * @param options.pollFailureLimit consecutive failed polls that end the wait
 */
export async function pollForResult(options: PollForResultOptions): Promise<CaptureResult> {
  const deadline = Date.now() + options.timeoutMs;
  const settled = await dispatchCapture(options, deadline);
  return settled ?? awaitCompletion({ ...options, deadline });
}

/**
 * POST the capture. Answers the result when there is nothing to poll for, and undefined when the worker is
 * running it.
 *
 * @param options the capture to run
 * @param deadline when the operation's budget ends
 */
async function dispatchCapture(options: PollForResultOptions, deadline: number): Promise<CaptureResult | undefined> {
  const { worker, body, captureId } = options;
  try {
    return synchronousAnswer(await postCapture(worker, { ...body, captureId, async: true }, ACCEPT_TIMEOUT_MS));
  } catch (error) {
    return afterLostAcceptance(error, options, deadline);
  }
}

/**
 * A worker too old to know `async` runs the capture SYNCHRONOUSLY and answers 200 with the result. That is
 * not an error and must not be retried -- it is the additive-field contract this project uses for every wire
 * change, and it means a host can be deployed before the fleet.
 *
 * @param accepted the worker's answer to the POST
 */
function synchronousAnswer(accepted: RequestJsonResult): CaptureResult | undefined {
  return accepted.status === 202 ? undefined : { ...accepted, recovered: false, pollsSurvived: 0 };
}

/**
 * The POST failed: ask under the same id what became of it before doing anything else.
 *
 * A fresh id is minted only once it is CONFIRMED nothing is running under this one, exactly as the
 * synchronous escape hatch already does for the identical failure. Minting one on the first sign of trouble,
 * before asking, is what the audit's remedy forbids: it would risk a second real capture running under a
 * worker that already accepted the first. When the worker says it IS running, the 202 was lost, not the
 * acceptance, so the ordinary poll loop follows (undefined) exactly as a received 202 would have.
 *
 * @param error why the POST failed
 * @param options the capture that was posted
 * @param deadline when the operation's budget ends
 */
async function afterLostAcceptance(error: unknown, options: PollForResultOptions, deadline: number): Promise<CaptureResult | undefined> {
  if (!isTransient(error)) throw error;
  const reconciled = await reconcileLostAcceptance(options.worker, options.captureId, deadline);
  if (reconciled.state === "done") return { ...reconciled.response, recovered: true, pollsSurvived: 0 };
  if (reconciled.state === "unknown") {
    return pollForResult({ ...options, captureId: randomUUID(), timeoutMs: remaining(deadline) });
  }
  return undefined;
}

/**
 * ASKING ABOUT A CAPTURE WE MAY OR MAY NOT HAVE STARTED, using the SAME three-way discrimination a
 * dropped poll already relies on (`pollOnce`) rather than `recoverCapture`, which collapses "running"
 * and "unknown" into one null and cannot tell them apart -- the exact distinction this exists to make.
 *
 * A 404 here is not quite `pollOnce`'s documented "worker restarted mid-capture": no 202 was ever
 * received, so there is nothing to have restarted AWAY FROM. It means the POST itself never reached the
 * worker, which is what makes minting a fresh id safe once this returns "unknown" and not before.
 *
 * The audit's own caveat applies in principle: "unknown does not prove execution never occurred" if the
 * result were evicted (§14.4) before this ever asks — but that needs seven OTHER captures to finish on
 * this worker in the seconds between the lost 202 and this reconciliation, which the worker's own `busy`
 * gate (one capture at a time) makes impossible while nothing else is running under this id.
 *
 * When the budget ends with neither confirmed running nor confirmed absent, the failure that actually
 * occurred is what surfaces -- not a generic timeout that would hide which of the two things went wrong.
 *
 * @param worker the worker's base URL
 * @param captureId the id the lost POST carried
 * @param deadline when the operation's budget ends
 */
async function reconcileLostAcceptance(worker: string, captureId: string, deadline: number): Promise<ReconcileLostAcceptanceResult | WithState | WithStateResponse> {
  let lastError;
  while (Date.now() < deadline) {
    const poll = await pollThenPauseIfUnreachable(worker, captureId, deadline);
    if (poll.answer === "unreachable") lastError = poll.error;
    else return acceptanceState(poll);
  }
  throw lastError ?? Object.assign(
    new Error(`could not confirm capture ${captureId} was accepted, within its remaining budget`),
    { code: "ETIMEDOUT" });
}

/**
 * One poll, followed by the pause between polls when the worker could not be asked.
 *
 * @param worker the worker's base URL
 * @param captureId the id to ask about
 * @param deadline clips both the read and the pause
 */
async function pollThenPauseIfUnreachable(worker: string, captureId: string, deadline: number) {
  const poll = await pollOnce(worker, captureId, Math.min(RECOVERY_TIMEOUT_MS, remaining(deadline)));
  if (poll.answer === "unreachable") await sleep(Math.min(POLL_MS, remaining(deadline)));
  return poll;
}

/**
 * What an answered `poll` says about the lost acceptance.
 *
 * @param poll an answer the worker actually gave
 */
function acceptanceState(poll: AnsweredPoll): ReconcileLostAcceptanceResult | WithState | WithStateResponse {
  if (poll.answer === "running") return { state: "running" };
  if (poll.answer === "done") return { state: "done", response: poll.response };
  return { state: "unknown" };
}

/**
 * Poll an accepted capture until it finishes, is lost, or the budget ends.
 *
 * @param options the accepted capture
 * @param options.worker the worker's base URL
 * @param options.captureId the id it was accepted under
 * @param options.deadline when the operation's budget ends
 * @param options.timeoutMs that budget, named in the error
 * @param options.onProgress told the worker's progress between polls
 * @param options.pollFailureLimit consecutive failed polls that end the wait
 */
async function awaitCompletion(options: AwaitCompletionOptions): Promise<CaptureResult> {
  let tally = { failuresInARow: 0, survived: 0 };
  while (Date.now() < options.deadline) {
    const weighed = weighPoll(await nextPoll(options), tally, options);
    if ("failuresInARow" in weighed) tally = weighed;
    else return weighed;
  }
  throw Object.assign(new Error(`capture ${options.captureId} did not finish within ${options.timeoutMs} ms`),
    { code: "ETIMEDOUT" });
}

/**
 * Pause, report progress, poll. Every wait is CLIPPED, EACH TIME, TO WHAT IS LEFT — architecture-audit.md
 * §14.5. A budget of 20 ms must not spend a full 2 s sleeping before it is even allowed to check the clock
 * again.
 *
 * @param options the accepted capture
 * @param options.worker the worker's base URL
 * @param options.captureId the id to ask about
 * @param options.deadline when the operation's budget ends
 * @param options.onProgress told the worker's progress before the poll
 */
async function nextPoll({ worker, captureId, deadline, onProgress }: AwaitCompletionOptions) {
  await sleep(Math.min(POLL_MS, remaining(deadline)));
  if (onProgress) await readProgress(worker, onProgress, Math.min(PROGRESS_TIMEOUT_MS, remaining(deadline)));
  return pollOnce(worker, captureId, Math.min(RECOVERY_TIMEOUT_MS, remaining(deadline)));
}

/**
 * The result when `poll` finished the capture, else the tally to keep waiting with; throws when the wait is
 * over.
 *
 * WHAT THE TRANSPORT DID is carried out with the result. Under the synchronous protocol a dropped response
 * destroyed the capture; here it costs one poll -- but "harmless" and "not happening" are different facts,
 * and only one of them means the network is healthy. Reporting it keeps the question answerable after the
 * fix that stopped it mattering.
 *
 * @param poll the latest answer
 * @param tally the failed polls so far
 * @param options the accepted capture
 */
function weighPoll(poll: Poll, tally: PollTally, options: AwaitCompletionOptions): CaptureResult | PollTally {
  if (poll.answer === "done") return { ...poll.response, recovered: false, pollsSurvived: tally.survived };
  if (poll.answer === "lost") {
    throw Object.assign(new Error(`worker forgot capture ${options.captureId} after accepting it — it restarted `
      + "mid-capture, so the work is gone and the case must be re-issued"), { code: "CAPTURE_LOST" });
  }
  return countPoll(poll, tally, options.pollFailureLimit);
}

/**
 * A FAILED POLL IS NOT A FAILED CAPTURE, and conflating them would give back the defect this design removes:
 * the worker is still working, we merely could not ask. Retried until a RUN of them says the box has gone,
 * rather than on the first one -- a single dropped request is the exact fault this exists to survive.
 *
 * @param poll an answer that did not end the capture
 * @param tally the failed polls so far
 * @param pollFailureLimit how long a run of failures is thrown
 */
function countPoll(poll: UnfinishedPoll, tally: PollTally, pollFailureLimit: number): PollTally {
  if (poll.answer === "running") return { failuresInARow: 0, survived: tally.survived };
  const counted = { failuresInARow: tally.failuresInARow + 1, survived: tally.survived + 1 };
  if (counted.failuresInARow >= pollFailureLimit) throw poll.error;
  return counted;
}
