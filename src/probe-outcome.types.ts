import type { requestJson } from "./worker-http.ts";
import type { RequestJsonResult, WorkerBody } from "./worker-http.types.ts";

// @ts-check

/**
 * WHAT ONE `/health` PROBE CAN SAY, for the entries that reach a worker from the PUBLISHED side and by hand
 * (`witness`, `worker:compare`, `auth:leak-check`, #2683 of #2655).
 *
 * Imports `worker-http` and nothing else: no `control` (this package is published and `@a11ign/control` never
 * is, `worker-fleet-does-not-read-control.test.ts`) and no corpus reader, so a test may import it without
 * pulling the corpus closure in. These entries do NOT wake a box (ADR 0012, product-manager 2026-09-26): they
 * say it did not answer, and name the command that wakes one. `packages/control/src/fleet-wake.mjs` keeps its
 * own `probeWorker` with the same five outcomes because it is the unpublished side of that line.
 *
 * The outcomes, and the one distinction that matters (an unanswered probe is UNKNOWN, never "down"):
 *
 *   ready       the box's own report, `ready: true`
 *   busy        the box's own report, `busy: true`: a capture is running. Up, and not free
 *   not-ready   it answered and its own `ready:false` says why, or it answered a non-2xx status. UP
 *   refused     the connection was refused, so something answered the TCP handshake with a reset: the BOX IS UP
 *               and the worker is not listening. UP
 *   no-answer   nothing came back inside the timeout (`timedOut`), or the transport failed some other way
 *               (unreachable, reset). One silent probe cannot separate "off" from "slow" from "the path dropped
 *               it", so it is never called down
 *
 * `health` is the body the box sent, on the three outcomes where one arrived, because "usable" is a different
 * question in different entries (`workerIsUsable` counts a worker predating the `ready` field as usable; the
 * measurement guard wants `ready: true`) and this module does not choose for them.
 */
export type Probe = { outcome: "ready"; health: WorkerBody; } | { outcome: "busy"; health: WorkerBody; } | { outcome: "not-ready"; reason: string; health: WorkerBody | undefined; } | { outcome: "refused"; message: string; } | { outcome: "no-answer"; message: string; timedOut: boolean; };

/** The outcomes in which the box sent an answer. */
export type AnsweredProbe = Extract<Probe, { outcome: "ready" | "busy" | "not-ready"; }>;

/** What a request brings back: `requestJson`'s result, or a stand-in's, whose JSON may be anything. */
export type ProbeAnswer = Omit<RequestJsonResult, "json"> & { json: unknown; };

export type ProbeRequest = (...sent: Parameters<typeof requestJson>) => Promise<ProbeAnswer>;

export type ProbeHealthOptions = { timeoutMs?: number; request?: ProbeRequest; };

export type DescribeProbeOptions = { worker: string; timeoutMs?: number; };
