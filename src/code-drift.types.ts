export type AssertWorkersServeOptions = { when?: string; allow?: boolean; read?: (url: string) => Promise<string | null>; bareMetalUrls?: string[]; sourceDir: string; };

export type DescribeCodeDrift = {
  expected: string; stale: Array<{ worker: string; serving: string; }>; unreachable: string[];
  answered?: number;
};

export type DescribeCodeDriftOptions = { when?: string; bareMetalUrls?: string[]; sourceDirty?: string; };

/** A worker that was asked: its code, or `null` when it did not answer. */
export type AnsweredReading = { worker: string; code: string | null; };

/** A reading that carries no code at all, which counts as no answer too. */
export type UnreadReading = { worker: string; code: undefined; };

export type CodeDriftReading = AnsweredReading | UnreadReading;

export type CodeDriftResult = {
  expected: string; stale: Array<{ worker: string; serving: string; }>; unreachable: string[];
  answered: number;
};

export type StaleFleetContext = { when: string; bareMetalUrls: string[]; sourceDirty: string; };
