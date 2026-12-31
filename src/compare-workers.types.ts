import type { diffHost, sampleHost } from "./compare-workers/host-metrics.ts";
import type { WorkerVitals } from "./compare-workers/measure-guard.types.ts";
import type { CompareWorkersResult, RecoveryRatesDelta, Summary } from "./compare-workers/worker-stats.types.ts";

/** One step of a capture, as the worker's diagnostics record it. */
export type DiagnosticEntry = {
  event: string; type?: string; atMs?: unknown; found?: number;
  prevMs?: number; nextMs?: number; prevTrips?: number; nextTrips?: number;
};

/** A diagnostics entry that carries the time it was made at. */
export type DiagnosticMark = DiagnosticEntry & { atMs: number; };

/** The part of a `/capture` answer this comparison reads. */
export type CaptureBody = { diagnostics?: DiagnosticEntry[]; transcript?: { length?: number; }; };

/** The part of a worker's `/diagnostics` answer the report prints. */
export type GuestDiagnostics = { edgeProfile?: { megabytes?: number; }; edgePolicy?: unknown; processes?: unknown; };

/** What one capture's sweeps of one type added up to. */
export type Sweep = { found: number; ms: number; trips: number; n: number; };

export type WithPhasesSweeps = {
  phases: Record<string, number>[]; sweeps: Record<string, Sweep>[]; walls: number[]; diagnostics: GuestDiagnostics | null;
};

/** One comparison, as measured: what the report is written from. */
export type Comparison = {
  page: string; runs: number; workers: string[]; results: Record<string, WithPhasesSweeps>;
  vitalsBefore: Record<string, WorkerVitals | null>; vitalsAfter: Record<string, WorkerVitals | null>;
  hostBefore: ReturnType<typeof sampleHost>;
};

/** The host after the run, and what changed during it. */
export type Foundations = { foundations: ReturnType<typeof diffHost>; hostAfter: ReturnType<typeof sampleHost>; };

/** The page, the workers, and where their samples are collected. */
export type Rounds = { page: string; runs: number; workers: string[]; results: Record<string, WithPhasesSweeps>; };

/** One worker's capture in one round. */
export type Turn = { page: string; round: number; worker: string; into: WithPhasesSweeps; };

/** One line of the wall-time table. */
export type WallRow = { name: string; summary: Summary; rate: number | null; delta: RecoveryRatesDelta; };

/** What the wall-time table concluded, for the JSON report. */
export type WallTime = { verdict: CompareWorkersResult; deltas: Record<string, RecoveryRatesDelta>; };

export type OutDirectoryForOptions = { argv: readonly string[]; baseDirectory: string; };
