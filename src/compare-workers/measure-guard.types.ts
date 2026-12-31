import type { ProbeRequest } from "../probe-outcome.types.ts";

export type RefuseIfBusyOptions = { what: string; timeoutMs?: number; request?: ProbeRequest; };

export type SampleVitalsOptions = { timeoutMs?: number; request?: ProbeRequest; warn?: (line: string) => void; };

/** The `vitals` of a worker's `/health`: counters since the worker started. */
export type WorkerVitals = { recoveries?: number; captures?: number; [field: string]: unknown; };

/** How one probe is made. */
export type ProbeOptions = { timeoutMs: number; request?: ProbeRequest; };
