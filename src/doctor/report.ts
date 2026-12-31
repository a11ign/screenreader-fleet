import type { Check, DoctorRunDefaults, DoctorRunDependencies, ErrorDocumentResult, NextCommandCheckList, RenderDoctorOptions, RunReporting, RunsDirectory, RunSteps, TextReport, WriteLine } from "../doctor.types.ts";
import { readyFrom, recordedChecks } from "./recorder.ts";

/** The exit code of a run that did not start because a directory it must read was not named. */
const REFUSED = 2;

/**
 * The whole run, as a function of its steps and its streams, returning an exit code.
 *
 * The runs directory is asked for BEFORE any step: a missing one is the caller's to supply, and the checks that
 * probe workers must not run first only for the dataset one to refuse at the end.
 *
 * @param dependencies what a caller or a test injects
 * @param defaults what `doctor` itself runs with, for each dependency left out
 * @returns
 */
export async function runDoctor(dependencies: DoctorRunDependencies, defaults: DoctorRunDefaults): Promise<number> {
  const { steps = defaults.steps, json = defaults.json, out = console.log, err: error_ = console.error, runsDir: runsDirectory = defaults.runsDir } = dependencies;
  const reporting = { json, out, error: error_ };
  if (!canReadRunsDirectory(runsDirectory, reporting)) return REFUSED;
  if (!await didEveryStepRun(steps, reporting)) return 1;
  return renderDoctor({ json, out });
}

function canReadRunsDirectory(runsDirectory: RunsDirectory, { json, out, error: error_ }: RunReporting): boolean {
  try {
    runsDirectory();
    return true;
  } catch (error) {
    if (json) out(JSON.stringify(errorDocument(error), null, 2));
    else error_((error as Error).message);
    return false;
  }
}

/**
 * NOTHING BUT JSON REACHES STDOUT IN `--json` MODE. A `console.log` on a failure would corrupt the document
 * for every consumer, which is the failure this exists to prevent rather than to introduce. The HUMAN path
 * keeps the stack: only the parsed format has to give it up, and it gives it up for a document a consumer can
 * read -- not to make the failure quieter.
 *
 * @param steps the checks, in order
 * @param reporting where a failure is written, and in which form
 */
async function didEveryStepRun(steps: RunSteps, reporting: RunReporting): Promise<boolean> {
  try {
    for (const step of steps) await step();
    return true;
  } catch (error) {
    reportFailedRun(error, reporting);
    return false;
  }
}

function reportFailedRun(error: unknown, { json, out, error: error_ }: RunReporting) {
  if (json) out(JSON.stringify(errorDocument(error), null, 2));
  else error_(error instanceof Error && error.stack ? error.stack : `doctor: ${errorDocument(error).error}`);
}

function renderDoctor({ json, out }: RenderDoctorOptions): number {
  const checks = recordedChecks();
  const isReady = readyFrom(checks);
  if (json) out(JSON.stringify({ ready: isReady, next_command: nextCommand(), checks }, null, 2));
  else renderText({ checks, isReady, out });
  return isReady ? 0 : 1;
}

/**
 * NO COMMAND IS SAID AS SUCH. "next: null" would read as a bug; "no single command" is the answer.
 *
 * @param report what to print
 * @param report.checks every verdict, in the order recorded
 * @param report.isReady the overall verdict
 * @param report.out where each line goes
 */
function renderText({ checks, isReady, out }: TextReport) {
  for (const check of checks) renderCheck(check, out);
  out(`\n${isReady ? "READY" : "NOT READY — see the fixes above"}`);
  const next = nextCommand();
  out(next === null ? "next: no single command — read the fixes and notes above" : `next: ${next}`);
}

/**
 * #1059: the advice a shell cannot run is PRINTED, just not in the field something executes.
 *
 * @param check the verdict to print
 * @param out where each line goes
 */
function renderCheck(check: Check, out: WriteLine) {
  out(`${verdictLabel(check)}  ${check.name.padEnd(11)} ${check.detail}`);
  if (check.ok && !check.advisory) return;
  if (check.fix) out(`        fix: ${check.fix}`);
  if (check.note) out(`        note: ${check.note}`);
}

function verdictLabel({ advisory, ok }: Check): string {
  if (advisory) return "DEBT";
  return ok ? "OK  " : "FAIL";
}

/**
 * Is `line` something a shell can run? The shape `next_command` must have, and prose must not.
 *
 * `null` is not unrunnable: it is absent, and the caller distinguishes them.
 *
 * #1059: the field carried *"unlock the Mac if it is locked, then re-run …"*, and CLAUDE.md tells an agent
 * to read it and do that. A shape check is the only thing that can tell a command from an imperative
 * sentence without running it: **a command begins with an executable token** — a pnpm/npm/node/git invocation,
 * a path, or a `VAR=value` prefix — **and an English sentence begins with a verb or an article.**
 *
 * @param line the candidate command
 * @returns
 */
export function isRunnableCommand(line: string | null): boolean {
  if (line === null) return false;
  const first = line.trim().split(/\s+/, 1)[0] ?? "";
  return /^(?:[A-Z][A-Z0-9_]*=\S*|pnpm|npm|npx|node|git|\.?\.?\/\S+|[a-z0-9_-]+\.(?:sh|mjs|js|ts|py))$/.test(first);
}

/**
 * The single most useful line for anything automated: what to run next. A list of green ticks still leaves a
 * caller deciding, and deciding is where they go wrong.
 *
 * #1059: A COMMAND, OR `null`. Never a sentence.
 *
 * `--json`'s `next_command` is the field CLAUDE.md tells an agent to read and obey, so anything in it that
 * is not runnable makes an automated reader loop -- which is exactly what happened when a failing `worker`
 * check put *"unlock the Mac if it is locked, then re-run …"* here.
 *
 * **`null` and an unrunnable string are different reports**, and a JSON consumer can act on the first: it
 * means read the checks. `contention` has no command because waiting is not one, and it says so with
 * `null` and a `note` rather than with an imperative nobody can execute.
 * THE PARAMETER TYPE IS WHAT THIS FUNCTION READS, not the whole check shape: `ok` and `fix`, and nothing
 * else. A test injecting a two-field object is stating exactly the inputs the verdict depends on, and a
 * wider type would have made it carry an `id` and a `detail` the answer cannot possibly turn on.
 * @param checkList the verdicts to read; this run's own unless a test injects them
 * @returns
 */
export function nextCommand(checkList: NextCommandCheckList[] = recordedChecks()): string | null {
  const broken = checkList.find((check) => !check.ok);
  if (!broken) return "pnpm run training:capture";
  return broken.fix ?? null;
}

/**
 * #1082: A `--json` RUN THAT CANNOT PRODUCE JSON STILL PRODUCES JSON.
 *
 * Measured on `1e74e3d0`: a check threw, `doctor --json` exited 1 with **zero bytes on stdout** and 1,155
 * bytes of stack on stderr — where a `--json` consumer never looks. **"Could not ask" and "no output" are
 * different for a caller**, and only the first is actionable; the second is indistinguishable from a
 * command that was never run.
 *
 * `2>&1` IS NOT THE FIX HERE, which is what makes this different from #1068's watch job. That job's stdout
 * is prose, so merging stderr in was free. This stdout is a PARSED format, and redirecting into it
 * produces invalid JSON — **worse than nothing, because a consumer that parses gets a syntax error rather
 * than a document.** The fix has to be in the tool.
 *
 * `checks` is present and EMPTY rather than absent OR PARTIAL — and the partial list is the one actually
 * worth refusing. A consumer reading `.checks[]` off an absent key crashes; off a partial one it reads a
 * list that looks exactly like a complete verdict, with **no way to tell a check that is missing because
 * it passed from one that is missing because the run died under it.** Empty says "no verdict" and cannot
 * be mistaken for a short one.
 *
 * @param error what stopped the run
 * @returns
 */
export function errorDocument(error: unknown): ErrorDocumentResult {
  const message = error instanceof Error ? error.message : String(error);
  return { ready: false, error: message, checks: [] };
}
