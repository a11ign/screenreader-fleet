import type { Server } from "node:http";

export type RunCheckResult = { status: number; out: string; };

export type WithCode = { code?: number; };

export type WorkerServingResult = { url: string; server: Server; };

export type WithPort = { port: number; };

export type PreflightResult = { exitCode: number | null; out: string; };

export type WithExitCode = { exitCode?: number; };

export type Shape = { exitCode: number; };

/** An assertion made on one checkout root. */
export type RootCheck = (root: string) => Promise<void>;
