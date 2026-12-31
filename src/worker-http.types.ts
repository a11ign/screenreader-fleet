import type { IncomingMessage } from "node:http";

export type AssertWorkerUrlOptions = { source?: string; };

export type RequestJsonOptions = { method?: string; body?: unknown; timeoutMs?: number; };

/**
 * The JSON a capture worker answers with: the fields this package reads, as the worker's contract sends them. Nothing
 * checks them on arrival, so every one is optional, and any other field reads as `unknown`.
 */
export type WorkerBody = {
  busy?: boolean; ready?: boolean; reason?: string; code?: string; error?: string; fault?: string; state?: string;
  transcript?: unknown[]; diagnostics?: unknown[];
  vitals?: { captures?: number; recoveries?: number; failures?: number; };
  environment?: { captureProtocol?: number | string; [field: string]: unknown; };
  [field: string]: unknown;
};

/** `json` is `undefined` when the answer was not JSON. */
export type RequestJsonResult = { status: number; ok: boolean; text: string; json: WorkerBody | undefined; };

/** What one exchange sends, and how patiently. */
export type Exchange = {
  url: string; target: URL; method: string; payload: string | null; timeoutMs: number; keepAliveDelayMs: number;
};

export type OnResponse = (response: IncomingMessage) => void;

export type Settle = { resolve: (result: RequestJsonResult) => void; reject: (error: unknown) => void; };
