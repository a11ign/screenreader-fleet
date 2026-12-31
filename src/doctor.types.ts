export type WithTemporaryDirectoryFunction = (directory: string) => void;

export type WritePackageOptions = { exports: unknown; built: string[]; };

export type ReportedByOptions = { guests: number; of: number; };

export type CallCoverage = { field: string; reported: number; asked: number; };

export type RunsDirectoryForOptions = { argv?: readonly string[]; baseDir?: string; };

/** A recorded verdict has a `note`, possibly `null`; an advisory has none. */
export type Check = {
  name: string; id: string; ok: boolean; detail: string; fix: string | null;
  advisory?: boolean;
} & ({ note: string | null; } | { note?: undefined; });

export type AddCheckRemedy = { fix: string | null; } & ({ note: string | null; } | { note?: string; });

export type AddCheckArguments = [name: string, ok: boolean, detail: string, remedy?: string | null | AddCheckRemedy];

export type CheckoutLayoutResult = { root: string; checkout: boolean; };

export type WithExports = { exports?: unknown; };

export type ScorerWeightsForOptions = { from?: string; };

export type ResolutionFailure = { message: string; };

export type ScorerLookup = { weights: string; } | { failure: string; };

export type DistributionLookup = { baseDirectory: string; from: string; };

export type SpecifierResolution = { path: string; } | { failure: string; };

export type WorkerControlFixResult = { fix: string | null; note: string | null; };

export type ProbeAllWorker = { name: string; url: string; };

/** What a worker's `/health` answers, as far as `doctor` reads it. */
export type WorkerHealth = {
  ready?: boolean; busy?: boolean; vitals?: { captures?: number; recoveries?: number; failures?: number; };
  environment?: Record<string, unknown>;
};

export type ProbedWorker = ProbeAllWorker & { health: WorkerHealth | null; error?: string; };

/** One VM as `worker-ctl.sh pool` reports it. */
export type PoolVm = { name: string; state: string; healthy?: boolean; ip?: string; port?: number; busy?: boolean; };

export type PoolQuery = { pool: PoolVm[]; } | { failure: string; };

export type CommandFailure = { stderr?: unknown; stdout?: unknown; message?: unknown; };

/** `capture-progress.json`, as far as `doctor` reads it. */
export type RunProgress = {
  startedAt?: string; finishedAt?: string; outcome: string | null; cases: Record<string, { status?: string; }> | null;
};

export type FleetAgreementLineOptions = {
  agreeing: number; configured: number;
  fields: {
    compared: string[]; unchecked: string[];
    coverage?: { field: string; reported: number; asked: number; }[];
  };
};

export type Coverage = { field: string; reported: number; asked: number; };

export type RunSteps = (() => unknown)[];

export type RunsDirectory = () => string;

export type WriteLine = (line: string) => void;

export type CheckoutState = { isLinked: boolean; isMarked: boolean; };

export type TextReport = { checks: Check[]; isReady: boolean; out: WriteLine; };

export type DoctorRunDependencies = {
  steps?: RunSteps; json?: boolean; out?: (line: string) => void;
  err?: (line: string) => void; runsDir?: () => string;
};

export type DoctorRunDefaults = { steps: RunSteps; json: boolean; runsDir: () => string; };

export type RunReporting = { json: boolean; out: (line: string) => void; error: (line: string) => void; };

export type RenderDoctorOptions = { json: boolean; out: (line: string) => void; };

export type NextCommandCheckList = { ok: boolean; fix: string | null; };

export type ReadyFromCheckList = { name: string; ok: boolean; };

export type ErrorDocumentResult = { ready: false; error: string; checks: never[]; };
