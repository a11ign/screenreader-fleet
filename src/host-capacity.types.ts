export type WorkersHostCanRunOptions = { availableMb: number | null; alreadyRunning: number; totalMb?: number; };

export type CapacityReasonOptions = { limit: number; wanted: number; availableMb: number | null; };
