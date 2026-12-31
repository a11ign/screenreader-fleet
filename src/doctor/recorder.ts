import type { AddCheckArguments, Check, ReadyFromCheckList } from "../doctor.types.ts";

const checks: Check[] = [];

/** What the checks have recorded so far, for a test that drives one check through the real recorder. */
export const recordedChecks = () => checks;

/**
 * DOES THIS CHECK DECIDE `ready`? -- #1073, product-manager's ruling: **the dataset check must REPORT and
 * not gate.**
 *
 * `const ready = checks.every((c) => c.ok)` made every check a gate, so a freshly cloned checkout with a
 * worker configured read **NOT READY** — because the stranger had not generated a TRAINING CORPUS they
 * have no reason to want. `doctor` is the first command the README names and CLAUDE.md tells an agent to
 * obey its `next_command`; a verdict of NOT READY on a machine that is ready for the documented purpose
 * **teaches the reader that the verdict is not about them**, which is #1059's defect one level up.
 *
 * DECLARED HERE AND ENFORCED BY `add`, WHICH THROWS ON AN UNDECLARED NAME. A list that merely sat beside
 * the checks would drift from them silently; a list a new check cannot bypass cannot. **The author of the
 * next check has to say which kind it is**, which is the property the row asked for — not the location.
 *
 * THE GATE NARROWS, IT DOES NOT VANISH. Everything a capture run actually needs still decides: a
 * readiness command that is always ready is worse than one that is never ready, because it is believed.
 * `dataset` is the single entry that reports without deciding (#1073: lab work, never a reason a capture
 * cannot happen), and its absence is real information on the lab path -- which is why it is still PRINTED
 * with its fix.
 *
 * THE THREE LAST ENTRIES ALWAYS PASS `ok: true` TODAY, so their gating value is not currently observable --
 * stated so nobody reads these as decisions that were tested. They are declared because the throw demands
 * it, and the reasons are what make the table a decision rather than a list:
 *
 * - `primary checkout`: a capture runs fine in a linked worktree; this guards the SHARED tree's read-only
 *   rule, which is a different kind of cannot-proceed and not one that stops a run. It reports, loudly, via
 *   `advise` on the unmarked case.
 * - `fleet reach`: it fires only when SOME box is unreachable and says "the run will dispatch to the rest" --
 *   a partial fleet is a smaller fleet, not no fleet. `fleet` is the check that decides whether there is a
 *   fleet at all.
 * - `host memory`: reports how many workers the host has room for; the run starts fewer rather than
 *   failing, which is the whole point of the number.
 */
const GATES: Readonly<Record<string, boolean>> = Object.freeze({
  worker: true,
  fleet: true,
  judge: true,
  pages: true,
  run: true,
  contention: true,
  isolation: true,
  "dist-freshness": true,
  "dist-resolution": true,
  dataset: false,
  "primary checkout": false,
  "fleet reach": false,
  "host memory": false,
});

/**
 * One check's verdict, and its REMEDY. The arguments are `name`, `ok`, `detail` and `remedy`, in that order:
 * `remedy` is a runnable command, `null` when none can be constructed, or `{ fix, note }` when there is
 * advice a shell cannot run.
 *
 * `id` is always `name` -- #256 is the first check queried individually by `--json`
 * (`.checks[] | select(.id=="dist-freshness")`), and every check already has a unique `name`, so a
 * separate parameter here would be a second spelling of the same fact rather than a new one.
 *
 * #1059: `fix` IS A COMMAND OR IT IS `null`, and human advice goes in `note`.
 *
 * CLAUDE.md tells an agent to read `next_command` and do that, and `next_command` is `fix`. A sentence
 * there ("unlock the Mac if it is locked, then re-run …") is not something anything can run, so an
 * automated reader loops. The advice is not lost -- it moves to the field nothing executes.
 * ONE `remedy` ARGUMENT, not two: a bare string stays a command (which is what every existing call site
 * passes), and the object form carries the advice beside it.
 *
 * @param entry the check's name, verdict, finding and remedy
 */
export const addCheck = (...entry: AddCheckArguments) => {
  const [name, isOk, detail, remedy = null] = entry;
  if (!Object.hasOwn(GATES, name)) {
    throw new Error(`doctor: check "${name}" declares no entry in GATES -- say whether it decides `
      + "`ready` (a capture cannot happen without it) or only reports (true/false in GATES).");
  }
  const { fix, note } = typeof remedy === "string" || remedy === null
    ? { fix: remedy, note: null }
    : { note: null, ...remedy };
  checks.push({ name, id: name, ok: isOk, detail, fix, note });
};

/**
 * A finding that is REAL and does not stop a run — reported every time, never blocking.
 *
 * `doctor` exits 0 when a run can PROCEED, and that contract is load-bearing: agents are told to read
 * `next_command` and act on it. An architectural debt is not a reason a capture cannot happen, so filing
 * one as a failure would make `doctor` say NOT READY on a machine that is fine — and a readiness command
 * that cries wolf is one people stop running, which is how the checks it does own stop being read.
 *
 * Distinct from `ok: true` for the opposite reason: silence is how ADR 0012 went years describing a system
 * that did not exist. It is stated on every run and excluded from the verdict.
 *
 * @param name which check found it, `detail` what it found and `fix` the command that would clear it
 */
export const advise = (name: string, detail: string, fix: string | null = null) => {
  checks.push({ name, id: name, ok: true, advisory: true, detail, fix });
};

/** Every DECLARED check name, gating or not -- so a test can compare the two sets without a literal. */
export const allChecks = () => Object.keys(GATES);

/** Which checks decide `ready`, for a test that must not retype the list. */
export const gatingChecks = () => Object.entries(GATES).filter(([, gates]) => gates).map(([name]) => name);

/**
 * `ready` over the checks that GATE. Exported so the case nobody runs -- a clean clone whose only failing
 * check is `dataset` -- is drivable without a clean clone.
 *
 * @param checkList the verdicts to judge, by name
 * @returns
 */
export function readyFrom(checkList: ReadyFromCheckList[]): boolean {
  return checkList.every((check) => check.ok || GATES[check.name] === false);
}
