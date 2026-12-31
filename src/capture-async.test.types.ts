import type { ServerResponse } from "node:http";

export type WorkerHandler = (url: string, response: ServerResponse, body: string) => void;

export type BodyResult = { json: unknown; };

export type WithCode = { code?: string; };

export type WithLastPhase = { lastPhase?: string; };

export type Recorded = { state: "running"; };

export type WithStateStatus = { state: "done"; status: number; body: unknown; };

export type WorkerUse = (url: string) => Promise<void>;
