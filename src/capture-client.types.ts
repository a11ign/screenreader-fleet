import type { ServerResponse } from "node:http";

import type { RequestJsonResult } from "./worker-http.types.ts";

export type WorkerHandler = (url: string, response: ServerResponse, body: string) => void;

export type BodyResult = { json: unknown; };

export type CaptureTolerantlyOptions = {
  worker: string; body: object; timeoutMs?: number;
  beforeRecovery?: (error: unknown) => Promise<void>;
  onProgress?: (progress: object) => void; sync?: boolean; pollFailureLimit?: number;
};

export type PollForResultOptions = {
  worker: string; body: object; captureId: string; timeoutMs: number;
  onProgress?: (progress: object) => void; pollFailureLimit: number;
};

export type ReconcileLostAcceptanceResult = { state: "running"; };

export type WithState = { state: "unknown"; };

export type WithStateResponse = { state: "done"; response: RequestJsonResult; };

export type AwaitCompletionOptions = {
  worker: string; captureId: string; deadline: number; timeoutMs: number;
  onProgress?: (progress: object) => void; pollFailureLimit: number;
};

export type ReadProgressOnProgress = (progress: object) => void;

/** What a capture comes back with: the worker's own response, and what the transport did to get it. */
export type CaptureResult = RequestJsonResult & { recovered: boolean; pollsSurvived: number; };

/** The four answers one poll can give, see `pollOnce`. */
export type Poll =
  | { answer: "done"; response: RequestJsonResult; }
  | { answer: "lost"; }
  | { answer: "running"; }
  | { answer: "unreachable"; error: unknown; };

/** A poll the worker answered, and one that did not end the capture. */
export type AnsweredPoll = Exclude<Poll, { answer: "unreachable"; }>;
export type UnfinishedPoll = Extract<Poll, { answer: "running" | "unreachable"; }>;

export type PollTally = { failuresInARow: number; survived: number; };

export type SyncCaptureOptions = Pick<CaptureTolerantlyOptions, "worker" | "body" | "beforeRecovery"> & {
  captureId: string; timeoutMs: number;
};

export type WorkerUse = (url: string) => Promise<void>;

export type AnswerResponse = (response: ServerResponse) => void;
