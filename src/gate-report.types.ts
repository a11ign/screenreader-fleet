export type Diagnostic = Record<string, unknown>;

export type ManifestEntry = { file?: unknown; status?: unknown; };

export type GateReport = {
  captures: number;
  failed: number;
  withStructure: number;
  allSweepsSkipped: number;
  emptyWithStructure: number;
  dialogAtStart: number;
  /** A count per `stop` of the first `focusOrder` diagnostic; `"none"` when a capture has no such diagnostic. */
  walkEndings: Record<string, number>;
  /** The record files counted in `emptyWithStructure`. */
  bad: string[];
  correct: boolean;
};

/** Reads a UTF-8 file; injected so the report is testable without a disk. */
export type ReadText = (path: string) => string;

export type MainOut = (text: string) => void;

export type MainError = (text: string) => void;

export type GateReportOfOptions = { dir: string; read: ReadText; };

/** What the arguments ask for: a refusal to print, or the job to report on. */
export type GateRequest = { complaint: string } | { directory: string; baselineDirectory?: string; json: boolean };

export type ReportTarget = Extract<GateRequest, { directory: string }>;

/** Where a run reads from and writes to. */
export type ReportStreams = { out: MainOut; error: MainError; read: ReadText };

/** The same for `main`, which reads the disk unless it is told otherwise. */
export type MainStreams = Omit<ReportStreams, "read"> & Partial<Pick<ReportStreams, "read">>;

export type Verdict = {
  hasStructure: boolean;
  allSweepsSkipped: boolean;
  emptyWithStructure: boolean;
  dialogAtStart: boolean;
  walkEnding: string;
};

/** One manifest entry after reading: `verdict` is absent when the capture failed. */
export type Outcome = { file: string; verdict?: Verdict };

export type JudgedOutcome = Required<Outcome>;

export type VerdictTest = (verdict: Verdict) => boolean;

export type GateCounts = Pick<GateReport, "captures" | "failed" | "withStructure" | "allSweepsSkipped" | "emptyWithStructure" | "dialogAtStart">;
