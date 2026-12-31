/**
 * One worker's samples, summarised.
 *
 * Named as a typedef rather than repeated inline because four functions pass it around, and this module's
 * whole purpose is refusing to claim a difference the samples do not support — so `q1`, `q3` and `iqr`
 * travelling together, as one thing with one name, is the point rather than a formality.
 */
export type Summary = { n: number; median: number; q1: number; q3: number; iqr: number; min: number; max: number; };

export type CompareWorkersResult = {
  stats: Record<string, Summary>; slowest: string | null; fastest: string | null;
  distinguishable: boolean; verdict: string;
};

export type Extremes = { slowest: string; fastest: string; };

export type RecoveryRatesDelta = { recoveries: number; captures: number; };
