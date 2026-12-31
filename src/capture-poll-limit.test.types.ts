import type { ServerResponse } from "node:http";

export type WorkerOptions = { drops: number; hang?: boolean; };

export type WithTranscript = { transcript: string[]; };

export type WithCode = { code?: string; };

export type WorkerUse = (url: string, polls: () => number) => Promise<void>;

export type AnswerPoll = (response: ServerResponse) => void;
