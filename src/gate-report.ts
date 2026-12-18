#!/usr/bin/env node
// Did the captures of a fleet job find the structure their pages have? A correctness report for a fetched job (A11-711).
//
//   fleet job fetch <id> --to <dir>
//   a11ign-gate-report --dir=<dir>/<id> [--baseline=<dir>/<last good gate's id>] [--json]
//
// THE SHAPE THIS CATCHES. The v0.22.5 gate passed with 126 of 130 captures having skipped every structure sweep
// (`browseModeNotEstablished`): `structure` came back empty, and the release still "agreed" with itself, because two empty captures
// agree. Agreement measures sameness, not correctness, so a gate needs a second number: did the capture find what the page has?
//
// This is the Owner's `gate-report.py`, kept in the package so the gate and the smokes run the same code. It reads only local files and
// reaches no service; fetching stays `fleet job fetch`'s job. The worker applies the same definition to its own capture and fails it as
// `structure-sweeps-skipped` (screenreader-worker `src/structure-self-check.ts`). The two cannot share a module (ADR 0045), so each
// implements the definition and each repository's fixture is the same v0.22.5-shaped capture.
//
//   has structure       the FIRST `pageState` diagnostic carries a numeric `heading > 0` or `link > 0`. A census that failed
//                       (`{ error: "not counted" }`) or is absent is "unknown", never "has structure".
//   all sweeps skipped  at least one `sweep` diagnostic, and every one has `prevStop === "browseModeNotEstablished"`.
//   structure empty     the lengths of every array in `capture.structure` add up to 0.
//
// The report fails (exit 1) when any capture has all sweeps skipped, or is empty although the census counted structure. The baseline is
// printed beside each count and never changes the exit code: a baseline that itself had the defect must not excuse a candidate.
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { flagValue, refuseUnknownFlags } from "./cli-flags.ts";

const SKIPPED_STOP = "browseModeNotEstablished";
const EXAMPLES_SHOWN = 6;
const EXIT = { OK: 0, FAIL: 1, USAGE: 2 } as const;

type Diagnostic = Record<string, unknown>;
type ManifestEntry = { file?: unknown; status?: unknown };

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

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** The capture's own diagnostics, entries that are not objects dropped. */
function diagnosticsOf(capture: Record<string, unknown>): Diagnostic[] {
  return Array.isArray(capture.diagnostics) ? capture.diagnostics.filter(isRecord) : [];
}

const marks = (diagnostics: Diagnostic[], event: string): Diagnostic[] => diagnostics.filter((entry) => entry.event === event);

function hasStructure(diagnostics: Diagnostic[]): boolean {
  const [census] = marks(diagnostics, "pageState");
  return census !== undefined && (count(census.heading) > 0 || count(census.link) > 0);
}

function allSweepsSkipped(diagnostics: Diagnostic[]): boolean {
  const sweeps = marks(diagnostics, "sweep");
  return sweeps.length > 0 && sweeps.every((sweep) => sweep.prevStop === SKIPPED_STOP);
}

function structureIsEmpty(capture: Record<string, unknown>): boolean {
  if (!isRecord(capture.structure)) return true;
  return Object.values(capture.structure).every((list) => !Array.isArray(list) || list.length === 0);
}

/** One capture's verdicts, from its own record. */
export function judgeCapture(capture: Record<string, unknown>) {
  const diagnostics = diagnosticsOf(capture);
  const structure = hasStructure(diagnostics);
  const [firstWalk] = marks(diagnostics, "focusOrder");
  return {
    hasStructure: structure,
    allSweepsSkipped: allSweepsSkipped(diagnostics),
    emptyWithStructure: structure && structureIsEmpty(capture),
    dialogAtStart: marks(diagnostics, "dialogAtStart").some((entry) => Boolean(entry.open)),
    walkEnding: typeof firstWalk?.stop === "string" ? firstWalk.stop : "none",
  };
}

/** The capture object of a record file, or undefined when the file does not parse or holds no `capture` object. */
function captureOf(path: string, read: ReadText): Record<string, unknown> | undefined {
  try {
    const record: unknown = JSON.parse(read(path));
    return isRecord(record) && isRecord(record.capture) ? record.capture : undefined;
  } catch {
    return undefined;
  }
}

/** The manifest of a fetched job directory (`<dir>/manifest.json`), or a message naming the fix. */
export function readManifestEntries(dir: string, read: ReadText): ManifestEntry[] {
  let manifest: unknown;
  try {
    manifest = JSON.parse(read(join(dir, "manifest.json")));
  } catch (cause) {
    throw new Error(`no readable manifest.json in ${dir} (${(cause as Error).message}). Fetch the job first: fleet job fetch <id> --to <dir>, then pass <dir>/<id>.`, { cause });
  }
  if (!isRecord(manifest) || !Array.isArray(manifest.captures)) {
    throw new Error(`${join(dir, "manifest.json")} has no captures list. Fetch the job again: fleet job fetch <id> --to <dir>.`);
  }
  return manifest.captures.map((entry) => (isRecord(entry) ? entry : {}));
}

/**
 * The report for one fetched job directory. A manifest entry whose status is not `done` is a failed capture, and so is a done one whose
 * record does not parse or holds no `capture`: the Owner's script counted only the latter and missed the failures the manifest names.
 */
export function gateReportOf({ dir, read }: { dir: string; read: ReadText }): GateReport {
  const report: GateReport = { captures: 0, failed: 0, withStructure: 0, allSweepsSkipped: 0, emptyWithStructure: 0, dialogAtStart: 0, walkEndings: Object.create(null) as Record<string, number>, bad: [], correct: true };
  for (const entry of readManifestEntries(dir, read)) {
    const file = typeof entry.file === "string" ? entry.file : "";
    const capture = entry.status === "done" && file !== "" ? captureOf(join(dir, file), read) : undefined;
    if (capture === undefined) {
      report.failed += 1;
      continue;
    }
    const verdict = judgeCapture(capture);
    report.captures += 1;
    if (verdict.hasStructure) report.withStructure += 1;
    if (verdict.allSweepsSkipped) report.allSweepsSkipped += 1;
    if (verdict.emptyWithStructure) {
      report.emptyWithStructure += 1;
      report.bad.push(file);
    }
    if (verdict.dialogAtStart) report.dialogAtStart += 1;
    report.walkEndings[verdict.walkEnding] = (report.walkEndings[verdict.walkEnding] ?? 0) + 1;
  }
  // A job with no readable capture has found nothing, so it is not "correct": `ok` on an empty or wholly failed job would be the v0.22.5 silence again.
  report.correct = report.captures > 0 && report.allSweepsSkipped === 0 && report.emptyWithStructure === 0;
  return report;
}

const COUNTS = ["captures", "failed", "withStructure", "allSweepsSkipped", "emptyWithStructure", "dialogAtStart"] as const;

/** The Owner's table, then the walk endings and examples, then the verdict line the smokes and gates look for. */
export function formatReport(report: GateReport, baseline?: GateReport): string {
  const lines = COUNTS.map((key) => `${key.padEnd(20)} ${String(report[key]).padStart(5)}${baseline ? `   baseline ${String(baseline[key]).padStart(5)}` : ""}`);
  lines.push(`walk endings         ${JSON.stringify(report.walkEndings)}`);
  if (baseline) lines.push(`baseline endings     ${JSON.stringify(baseline.walkEndings)}`);
  if (report.bad.length > 0) lines.push(`empty-with-structure examples: ${JSON.stringify(report.bad.slice(0, EXAMPLES_SHOWN))}`);
  lines.push(`CORRECTNESS: ${report.correct ? "ok" : "FAIL"}`);
  return lines.join("\n");
}

const KNOWN_FLAGS = ["--dir=", "--baseline=", "--json"];

/** Runs the command; returns the exit code. `read` is injected for the tests. */
export function main(argv: string[], out: (text: string) => void, err: (text: string) => void, read: ReadText = (path) => readFileSync(path, "utf8")): number {
  const dir = flagValue(argv, "dir");
  const baselineDir = flagValue(argv, "baseline");
  const stray = argv.filter((argument) => !argument.startsWith("-"));
  if (stray.length > 0 || argv.some((argument) => argument === "--dir" || argument === "--baseline" || argument.startsWith("--json="))) {
    err(`a11ign-gate-report: ${stray[0] ?? "a flag"} is not understood. Flags take the form --dir=<dir>, --baseline=<dir> and --json.\n`);
    return EXIT.USAGE;
  }
  if (!dir) {
    err("a11ign-gate-report: --dir=<fetched job dir> is required (fleet job fetch <id> --to <dir>, then --dir=<dir>/<id>)\n");
    return EXIT.USAGE;
  }
  if (baselineDir === "") {
    err("a11ign-gate-report: --baseline= is empty. Pass the last good gate's fetched job directory.\n");
    return EXIT.USAGE;
  }
  try {
    const report = gateReportOf({ dir, read });
    const baseline = baselineDir === undefined ? undefined : gateReportOf({ dir: baselineDir, read });
    out(argv.includes("--json") ? `${JSON.stringify({ ...report, baseline: baseline ?? null })}\n` : `${formatReport(report, baseline)}\n`);
    return report.correct ? EXIT.OK : EXIT.FAIL;
  } catch (cause) {
    err(`a11ign-gate-report: ${(cause as Error).message}\n`);
    return EXIT.USAGE;
  }
}

refuseUnknownFlags(KNOWN_FLAGS, { entry: import.meta.url, command: "a11ign-gate-report" });

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  process.exitCode = main(process.argv.slice(2), (text) => process.stdout.write(text), (text) => process.stderr.write(text));
}
