// @ts-check
/**
 * ONE CAPTURE, TOLERANT OF THE SOCKET DYING UNDER IT — and the only place that knows how.
 *
 * The worker has stored completed captures under a caller-chosen id since the `captureId` work landed:
 * `POST /capture {captureId}` then `GET /capture/<id>` returns the original response verbatim, so a lost
 * socket costs a round trip instead of 12-720 s of real screen-reader work. That is the idempotency-key
 * shape, for the reason payment APIs use it.
 *
 * TEN CLIENTS POST TO `/capture`. ONE USED THE RECOVERY. This repo's most expensive recurring shape is a
 * remedy applied at one call site when the behaviour reaches several — `anchorToTop`, `ensureSpeechChannel`,
 * `waitForAnnouncement`, `refreshBrowseBuffer` — and this is that shape at its largest here.
 *
 * MEASURED COST, 2026-08-28: `gate:stability` lost THREE canaries to `FAILED read ETIMEDOUT` across two
 * runs — `filter-status-silent-solar/bad` on one box, then `form-error-silent/bad` and
 * `disclosure-state-silent/good` on two others. Different pages, different machines, so it is the transport
 * and not either. Each one turned the determinism gate INCONCLUSIVE while the capture it lost had already
 * COMPLETED and was sitting in the worker's store, which is precisely what the store exists to serve back.
 *
 * The worker is bare metal on real Ethernet with real power management, which is why this arrived now: on
 * three VMs sharing one Mac the socket was a virtual bridge and effectively lossless.
 *
 * MOVED HERE from `packages/lab/src/capture/capture-client.mjs` — architecture-audit.md §5, item 6: the
 * product CLI sent no `captureId` at all, so this recovery path was unavailable to the one caller that is
 * a user. `packages/cli` can depend on `@a11ign/screenreader-fleet` (it already does, for `requestJson`)
 * but must never depend on `@a11ign/lab`, which is private and never published — so this is the
 * seventh capture client and the last one, not an eighth copy of the recovery logic beside it.
 */
import { randomUUID } from "node:crypto";

import { pollForResult } from "./capture/poll-for-result.ts";
import { postCapture, recoverCapture } from "./capture/worker-exchange.ts";
import type { CaptureResult, CaptureTolerantlyOptions, SyncCaptureOptions } from "./capture-client.types.ts";
import { isTransient } from "./transient-fault.ts";
import { CAPTURE_CLIENT_TIMEOUT_MS } from "./worker-http.ts";

export { recoverCapture } from "./capture/worker-exchange.ts";

/**
 * THE ESCAPE HATCH BACK TO THE SYNCHRONOUS PATH, and it says so when used.
 *
 * Kept because a protocol change wants a way back that does not need a deploy, and removed only once a
 * corpus run has gone through the async path end to end.
 *
 * READ PER CALL, NOT AT MODULE LOAD, and the difference is not stylistic. A value fixed at import is one
 * no test can vary and no process can change -- `fileProductVersion` memoised Edge's version that way and
 * stamped five days of captures with a build they were not taken under. So it is a PARAMETER with an env
 * default, which also lets both paths be driven from one test file.
 */
const isSyncByEnvironment = () => process.env.A11Y_SYNC_CAPTURE === "1";

/**
 * Consecutive failed POLLS before giving up.
 *
 * Not one: a single dropped poll is precisely the transport fault this design exists to survive, and
 * treating it as a failed capture would reintroduce the defect through the new door. Not unbounded either,
 * or a box that has genuinely gone would be waited on for the whole capture budget.
 */
const MAX_POLL_FAILURES = 5;

/**
 * POST a capture, and on a TRANSIENT failure ask whether it actually finished before paying again.
 *
 * Returns what `requestJson` returns — `{status, ok, text, json}` — plus `recovered`, so this is a
 * drop-in at the call sites that already POST `/capture` and read `response.ok` / `body.error`. Keeping
 * their own classification is deliberate: a shared client that also decided what counts as a failure would
 * be changing ten behaviours at once while claiming to change one.
 *
 * `requestJson` RESOLVES on an HTTP error and REJECTS only on a transport one, so recovery is reached
 * exactly by the case this exists for — `ETIMEDOUT`, `ECONNRESET`, a socket dying mid-answer.
 *
 * `waitForWorker` is deliberately NOT called here. The dataset runner has one, tuned to a corpus run's
 * tolerance for a box gone for minutes; a gate wants an answer quickly. So this asks once, immediately,
 * and a caller that wants to wait first passes `beforeRecovery`.
 *
 * `pollFailureLimit` is how many consecutive failed polls end the wait (default `MAX_POLL_FAILURES`, 5).
 * `Infinity` retries a failed poll until `timeoutMs`, so the operation's own deadline is the only way the
 * poll loop gives up: for a caller that owns the box and would rather wait than abandon a capture the
 * worker is still running. It applies to the async (poll) path only.
 * With `Infinity` a worker answer the poll does not understand is retried too, and the last cause is
 * replaced by the deadline's `ETIMEDOUT` if it never recovers.
 *
 * @param options what to capture, where, and how patiently
 * @param options.worker the worker's base URL
 * @param options.body the capture request
 * @param options.timeoutMs the budget for the capture
 * @param options.beforeRecovery awaited with the failure before the lost capture is asked for
 * @param options.onProgress told the worker's progress while polling
 * @param options.sync hold one connection open instead of polling
 * @param options.pollFailureLimit consecutive failed polls that end the wait
 */
export async function captureTolerantly({ worker, body, timeoutMs = CAPTURE_CLIENT_TIMEOUT_MS, beforeRecovery,
  onProgress, sync = isSyncByEnvironment(), pollFailureLimit = MAX_POLL_FAILURES }: CaptureTolerantlyOptions): Promise<CaptureResult> {
  assertPollFailureLimit(pollFailureLimit);
  const captureId = randomUUID();
  if (!sync) return pollForResult({ worker, body, captureId, timeoutMs, onProgress, pollFailureLimit });
  announceSynchronousCapture();
  return captureSynchronously({ worker, body, captureId, timeoutMs, beforeRecovery });
}

/**
 * Refused up front: 0, a negative or NaN would make the poll loop throw `undefined` (or never stop).
 *
 * @param pollFailureLimit the caller's value
 */
function assertPollFailureLimit(pollFailureLimit: number) {
  if (typeof pollFailureLimit !== "number" || Number.isNaN(pollFailureLimit) || pollFailureLimit < 1) {
    throw new RangeError(`pollFailureLimit must be a number of at least 1 (or Infinity), got ${String(pollFailureLimit)}`);
  }
}

/**
 * Said once, at the moment it applies, rather than at import: the synchronous form holds a connection open
 * and silent for the whole capture, which is the shape that lost 9 of 40 responses on this fleet.
 */
function announceSynchronousCapture() {
  process.stderr.write("A11Y_SYNC_CAPTURE — holding one connection open for this capture\n");
}

/**
 * POST and wait on the same connection, recovering the capture if that connection dies.
 *
 * @param options the capture to run
 */
async function captureSynchronously(options: SyncCaptureOptions): Promise<CaptureResult> {
  try {
    return await captureOnce(options, options.captureId);
  } catch (error) {
    return recoverOrRepeat(error, options);
  }
}

/**
 * One synchronous POST under `captureId`.
 *
 * @param options the capture to run
 * @param options.worker the worker's base URL
 * @param options.body the capture request
 * @param options.timeoutMs how long the POST may take
 * @param captureId the id the worker stores the result under
 */
async function captureOnce({ worker, body, timeoutMs }: SyncCaptureOptions, captureId: string): Promise<CaptureResult> {
  return { ...(await postCapture(worker, { ...body, captureId }, timeoutMs)), recovered: false, pollsSurvived: 0 };
}

/**
 * The synchronous POST failed: fetch the stored capture, or capture again under a new id.
 *
 * `beforeRecovery` is handed the error so a caller can SAY why it is waiting. The dataset runner prints
 * "worker unreachable (<message>)" before a multi-minute wait, and a wait with no stated cause is one an
 * operator kills. A recovered capture is the ORIGINAL response, returned rather than re-requested, and
 * `recovered` travels with it because a caller measuring the transport needs to know this one cost a round
 * trip and not a capture -- reporting it as a clean first attempt would hide the very fault this exists for.
 *
 * @param error why the POST failed
 * @param options the capture that was posted
 */
async function recoverOrRepeat(error: unknown, options: SyncCaptureOptions): Promise<CaptureResult> {
  const { worker, captureId, beforeRecovery } = options;
  if (!isTransient(error)) throw error;
  if (beforeRecovery) await beforeRecovery(error);
  const recovered = await recoverCapture(worker, captureId);
  if (recovered) return { ...recovered, recovered: true, pollsSurvived: 0 };
  return captureOnce(options, randomUUID());
}
