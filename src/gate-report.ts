/**
 * Did the captures of a fleet job find the structure their pages have? A correctness report for a fetched job (A11-711).
 *
 *   fleet job fetch <id> --to <dir>
 *   a11ign-gate-report --dir=<dir>/<id> [--baseline=<dir>/<last good gate's id>] [--json]
 *
 * THE SHAPE THIS CATCHES. The v0.22.5 gate passed with 126 of 130 captures having skipped every structure sweep
 * (`browseModeNotEstablished`): `structure` came back empty, and the release still "agreed" with itself, because two empty captures
 * agree. Agreement measures sameness, not correctness, so a gate needs a second number: did the capture find what the page has?
 *
 * This is the Owner's `gate-report.py`, kept in the package so the gate and the smokes run the same code. It reads only local files and
 * reaches no service; fetching stays `fleet job fetch`'s job. The worker applies the same definition to its own capture and fails it as
 * `structure-sweeps-skipped` (screenreader-worker `src/structure-self-check.ts`). The two cannot share a module (ADR 0045), so each
 * implements the definition and each repository's fixture is the same v0.22.5-shaped capture.
 *
 *   has structure       the FIRST `pageState` diagnostic carries a numeric `heading > 0` or `link > 0`, or a
 *                       `behindModal.heading > 0` or `behindModal.link > 0` (A11-1244: an `[inert]` seal takes what it hides out of
 *                       `heading` and `link`). A census that failed (`{ error: "not counted" }`) or is absent is "unknown", never
 *                       "has structure".
 *   all sweeps skipped  at least one `sweep` diagnostic, and every one has `prevStop === "browseModeNotEstablished"`.
 *   structure empty     the lengths of every array in `capture.structure` add up to 0.
 *
 * The report fails (exit 1) when any capture has all sweeps skipped, or is empty although the census counted structure. The baseline is
 * printed beside each count and never changes the exit code: a baseline that itself had the defect must not excuse a candidate.
 */
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { flagValue, refuseUnknownFlags } from "./cli-flags.ts";
import type {
  Diagnostic, GateCounts, GateReport, GateReportOfOptions, GateRequest, JudgedOutcome, MainOut, MainStreams, ManifestEntry, Outcome, ReadText,
  ReportStreams, ReportTarget, Verdict, VerdictTest,
} from "./gate-report.types.ts";

const SKIPPED_STOP = "browseModeNotEstablished";
const EXAMPLES_SHOWN = 6;
const EXIT = { OK: 0, FAIL: 1, USAGE: 2 } as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

const marks = (diagnostics: Diagnostic[], event: string): Diagnostic[] => diagnostics.filter((entry) => entry.event === event);

const COUNTS = ["captures", "failed", "withStructure", "allSweepsSkipped", "emptyWithStructure", "dialogAtStart"] as const;

const KNOWN_FLAGS = ["--dir=", "--baseline=", "--json"];

const NO_DIRECTORY = "a11ign-gate-report: --dir=<fetched job dir> is required (fleet job fetch <id> --to <dir>, then --dir=<dir>/<id>)\n";

const EMPTY_BASELINE = "a11ign-gate-report: --baseline= is empty. Pass the last good gate's fetched job directory.\n";

const readUtf8: ReadText = (path) => readFileSync(path, "utf8");

/**
 * Runs the command; returns the exit code.
 * @param argv the arguments after the program's name
 * @param streams where it reads and writes
 * @param streams.out takes the report
 * @param streams.error takes refusals
 * @param streams.read is injected for the tests
 */
export function main(argv: string[], { out, error, read = readUtf8 }: MainStreams): number {
  const request = requestOf(argv);
  if ("complaint" in request) {
    error(request.complaint);
    return EXIT.USAGE;
  }
  return runReport(request, { out, error, read });
}

/** The job `argv` asks for, or why it is refused. */
function requestOf(argv: string[]): GateRequest {
  const directory = flagValue(argv, "dir");
  const baselineDirectory = flagValue(argv, "baseline");
  const stray = argv.filter((argument) => !argument.startsWith("-"));
  if (stray.length > 0 || argv.some(isValuelessOrValuedWrongly)) return { complaint: notUnderstood(stray[0]) };
  if (!directory) return { complaint: NO_DIRECTORY };
  if (baselineDirectory === "") return { complaint: EMPTY_BASELINE };
  return { directory, baselineDirectory, json: argv.includes("--json") };
}

function notUnderstood(stray = "a flag"): string {
  return `a11ign-gate-report: ${stray} is not understood. Flags take the form --dir=<dir>, --baseline=<dir> and --json.\n`;
}

function isValuelessOrValuedWrongly(argument: string): boolean {
  return argument === "--dir" || argument === "--baseline" || argument.startsWith("--json=");
}

/** Prints the report on `target` to `out`, or the reason it could not be made to `error`, reading files with `read`. */
function runReport(target: ReportTarget, { out, error, read }: ReportStreams): number {
  try {
    return printReport(target, out, read);
  } catch (error_) {
    error(`a11ign-gate-report: ${(error_ as Error).message}\n`);
    return EXIT.USAGE;
  }
}

function printReport({ directory, baselineDirectory, json }: ReportTarget, out: MainOut, read: ReadText): number {
  const report = gateReportOf({ dir: directory, read });
  const baseline = baselineDirectory === undefined ? undefined : gateReportOf({ dir: baselineDirectory, read });
  out(json ? `${JSON.stringify({ ...report, baseline: baseline ?? null })}\n` : `${formatReport(report, baseline)}\n`);
  return report.correct ? EXIT.OK : EXIT.FAIL;
}

/** The Owner's table of `report` (and `baseline` beside it), then the walk endings and examples, then the verdict line the smokes and gates look for. */
export function formatReport(report: GateReport, baseline?: GateReport): string {
  const lines = COUNTS.map((key) => `${key.padEnd(20)} ${String(report[key]).padStart(5)}${baseline ? `   baseline ${String(baseline[key]).padStart(5)}` : ""}`);
  lines.push(`walk endings         ${JSON.stringify(report.walkEndings)}`);
  if (baseline) lines.push(`baseline endings     ${JSON.stringify(baseline.walkEndings)}`);
  if (report.bad.length > 0) lines.push(`empty-with-structure examples: ${JSON.stringify(report.bad.slice(0, EXAMPLES_SHOWN))}`);
  lines.push(`CORRECTNESS: ${report.correct ? "ok" : "FAIL"}`);
  return lines.join("\n");
}

/**
 * The report for one fetched job directory `dir`, read with `read`. A manifest entry whose status is not `done` is a failed capture, and
 * so is a done one whose record does not parse or holds no `capture`: the Owner's script counted only the latter and missed the
 * failures the manifest names.
 */
export function gateReportOf({ dir, read }: GateReportOfOptions): GateReport {
  return reportOf(readManifestEntries(dir, read).map((entry) => outcomeOf(entry, { dir, read })));
}

function outcomeOf(entry: ManifestEntry, { dir, read }: GateReportOfOptions): Outcome {
  const file = typeof entry.file === "string" ? entry.file : "";
  const capture = file !== "" && entry.status === "done" ? captureOf(join(dir, file), read) : undefined;
  return { file, verdict: capture === undefined ? undefined : judgeCapture(capture) };
}

/**
 * The counts over every one of `outcomes`. A job with no readable capture has found nothing, so it is not "correct": `ok` on an empty or
 * wholly failed job would be the v0.22.5 silence again.
 */
function reportOf(outcomes: Outcome[]): GateReport {
  const judged = outcomes.filter((outcome): outcome is JudgedOutcome => outcome.verdict !== undefined);
  const counts = countsOf(judged, outcomes.length - judged.length);
  const bad = judged.filter(({ verdict }) => verdict.emptyWithStructure).map(({ file }) => file);
  const isCorrect = counts.captures > 0 && counts.allSweepsSkipped === 0 && counts.emptyWithStructure === 0;
  return { ...counts, walkEndings: walkEndingsOf(judged), bad, correct: isCorrect };
}

function countsOf(judged: JudgedOutcome[], failed: number): GateCounts {
  return {
    captures: judged.length,
    failed,
    withStructure: countOf(judged, (verdict) => verdict.hasStructure),
    allSweepsSkipped: countOf(judged, (verdict) => verdict.allSweepsSkipped),
    emptyWithStructure: countOf(judged, (verdict) => verdict.emptyWithStructure),
    dialogAtStart: countOf(judged, (verdict) => verdict.dialogAtStart),
  };
}

function countOf(judged: JudgedOutcome[], isCounted: VerdictTest): number {
  return judged.filter(({ verdict }) => isCounted(verdict)).length;
}

function walkEndingsOf(judged: JudgedOutcome[]): Record<string, number> {
  const endings = Object.create(null) as Record<string, number>;
  for (const { verdict } of judged) endings[verdict.walkEnding] = (endings[verdict.walkEnding] ?? 0) + 1;
  return endings;
}

/** The verdicts on one `capture`, from its own record. */
export function judgeCapture(capture: Record<string, unknown>): Verdict {
  const diagnostics = diagnosticsOf(capture);
  const isStructure = hasStructure(diagnostics);
  const [firstWalk] = marks(diagnostics, "focusOrder");
  return {
    hasStructure: isStructure,
    allSweepsSkipped: allSweepsSkipped(diagnostics),
    emptyWithStructure: isStructure && structureIsEmpty(capture),
    dialogAtStart: marks(diagnostics, "dialogAtStart").some((entry) => entry.open),
    walkEnding: typeof firstWalk?.stop === "string" ? firstWalk.stop : "none",
  };
}

function structureIsEmpty(capture: Record<string, unknown>): boolean {
  if (!isRecord(capture.structure)) return true;
  return Object.values(capture.structure).every((list) => !Array.isArray(list) || list.length === 0);
}

function allSweepsSkipped(diagnostics: Diagnostic[]): boolean {
  const sweeps = marks(diagnostics, "sweep");
  return sweeps.length > 0 && sweeps.every((sweep) => sweep.prevStop === SKIPPED_STOP);
}

function hasStructure(diagnostics: Diagnostic[]): boolean {
  const [census] = marks(diagnostics, "pageState");
  return census !== undefined && (hasHeadingOrLink(census) || hasHeadingOrLink(census.behindModal));
}

/** Whether `counts`, the census itself or what it says an open modal seals off, has a heading or a link. */
function hasHeadingOrLink(counts: unknown): boolean {
  return isRecord(counts) && (count(counts.heading) > 0 || count(counts.link) > 0);
}

/** The diagnostics of `capture` itself, entries that are not objects dropped. */
function diagnosticsOf(capture: Record<string, unknown>): Diagnostic[] {
  return Array.isArray(capture.diagnostics) ? capture.diagnostics.filter(isRecord) : [];
}

/** The capture object of the record file at `path`, read with `read`, or undefined when the file does not parse or holds no `capture` object. */
function captureOf(path: string, read: ReadText): Record<string, unknown> | undefined {
  try {
    const record: unknown = JSON.parse(read(path));
    return isRecord(record) && isRecord(record.capture) ? record.capture : undefined;
  } catch {
    return undefined;
  }
}

/** The entries of the `manifest.json` in `directory`, read with `read`, or a message naming the fix. */
export function readManifestEntries(directory: string, read: ReadText): ManifestEntry[] {
  const manifest = readManifest(directory, read);
  if (!isRecord(manifest) || !Array.isArray(manifest.captures)) {
    throw new Error(`${join(directory, "manifest.json")} has no captures list. Fetch the job again: fleet job fetch <id> --to <dir>.`);
  }
  return manifest.captures.map((entry) => (isRecord(entry) ? entry : {}));
}

function readManifest(directory: string, read: ReadText): unknown {
  try {
    return JSON.parse(read(join(directory, "manifest.json"))) as unknown;
  } catch (error) {
    throw new Error(`no readable manifest.json in ${directory} (${(error as Error).message}). Fetch the job first: fleet job fetch <id> --to <dir>, then pass <dir>/<id>.`, { cause: error });
  }
}

refuseUnknownFlags(KNOWN_FLAGS, { entry: import.meta.url, command: "a11ign-gate-report" });

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  process.exitCode = main(process.argv.slice(2), {
    out: (text) => process.stdout.write(text),
    error: (text) => process.stderr.write(text),
  });
}
