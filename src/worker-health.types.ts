export type WorkerIsUsableHealth = { busy?: boolean; ready?: boolean; };

export type AssessWorkerVitals = { captures?: number; recoveries?: number; failures?: number; };

export type AssessWorkerResult = { degraded: boolean; reason: string | null; recoveryShare: number | null; };
