// @ts-check
/**
 * Refuse a flag this command does not read.
 *
 * Every CLI here parses argv the same way — `process.argv.find((a) => a.startsWith("--only="))` or
 * `process.argv.includes("--resume")` — and every one of them therefore IGNORES anything it does not
 * recognise. A mistyped, renamed or hallucinated flag runs the default and reports success, and the
 * operator believes their value was applied. That is the same defect as an Ansible extra var a job does
 * not read, one layer out, and this repo has paid for it twice:
 *
 *   - a blocker's own message told the reader to run `--write-baseline`; the flag is `--update-baseline`
 *   - `--only=route-title-stale` covered 1 of the 7 cases in that family, because the match was exact-id
 *
 * Neither produced an error. Both produced a plausible wrong answer, which this file's governing rule
 * says to replace with a refusal that names the cause.
 *
 * ## Why the known list is passed in rather than read from the caller's source
 *
 * Deriving it at runtime — reading the calling module and regexing out its `--flags` — needs no
 * maintenance, and is wrong for one reason that matters: a CLI whose flags are consumed by a HELPER in
 * another module would refuse them, so the guard would break exactly the commands with the most moving
 * parts. The list is explicit here and `cli-flags.test.ts` derives the same set from source and pins the
 * two equal, which is this repo's remedy when a duplication is forced.
 *
 * ## Why this is a copy of `@a11ign/toolchain/lib/cli-flags` (#4686)
 *
 * THIS FILE IMPORTS NO PACKAGE. `control` imports it by relative path from a raw checkout with no `npm install` (ADR 0012): eight of its
 * modules reach it (`fleet-auto-off`, `fleet-discover`, `fleet-playbook`, `fleet-status`, `fleet-wake`, `lab-failed-units`,
 * `lab-pipeline`, `post-qualification-status`). 0.5.0 made it a re-export of the toolchain's copy (#4592) and 0.7.0 only fixed
 * `fleet-env.ts` (#4680), so those eight died loading with ERR_MODULE_NOT_FOUND. The toolchain copy stays THE copy for every consumer
 * that has an install; `fleet-env.test.ts` pins that the two reach the same verdict on every flag shape, so the duplication cannot drift
 * unseen. It imports `node:` built-ins only. Keep it that way: `fleet-env.test.ts` loads it from a directory with no `node_modules` above it.
 */
import { realpathSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

import type { RefuseUnknownFlagsOptions } from "./cli-flags.types.ts";
import { compareCodeUnits } from "./lib/compare-code-units.ts";

/** How far apart two flags may be and still be worth suggesting. One typo, or one word. */
const NEAR = 4;

/**
 * `--name=value`'s value, or `undefined` if `--name=` was never passed. audit §9's "argv parsing" row:
 * VALIDATION is owned here (`refuseUnknownFlags`), but 15+ files each hand-rolled this exact three-line
 * idiom for EXTRACTION, and one of them had already drifted from the rest.
 *
 * MEASURED before writing this, across all fifteen, against five vectors (a normal value, a missing flag,
 * an empty value, a repeated flag, and a value containing its own `=`): fourteen agreed on all five —
 * `argv.find((a) => a.startsWith("--name=")).slice("--name=".length)`, verbatim or with `name` templated
 * in. `fleet-discover.mjs`'s `arg()` used `.split("=")[1]` instead, which is identical on four vectors and
 * silently WRONG on the fifth: `--url=http://host?a=b` came back as `"http://host?a"`, truncated at the
 * value's own `=`. Dormant today — that helper is only ever asked for `--cidr=` and `--port=`, neither of
 * which can contain one — but a live discrepancy the day it is asked for a URL or a `key=value` pair.
 *
 * Kept as `.slice`, matching the fourteen rather than the one, and `fleet-discover.mjs` converted to it.
 *
 * @param argv the arguments a command was given
 * @param name the flag's name without its dashes
 */
export function flagValue(argv: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit === undefined ? undefined : hit.slice(prefix.length);
}

/**
 * Refuse, naming the flag and what this command does take. Exits 2; does not return on failure.
 *
 * ONLY WHEN THIS MODULE IS THE COMMAND, never when it is imported. These calls sit at module top level, so they run on IMPORT and would
 * then inspect the IMPORTING process's argv. Measured 2026-08-27, an hour after the guards went in: `capture-real-pages
 * --role=calibration` imports `fleet-env.mjs`, whose guard woke up, saw `--role`, decided it did not know it, and killed a 50-page capture
 * with "unknown flag --role — did you mean --list?". The guard was right about its own flags and asking the wrong process.
 *
 * `entry` is REQUIRED rather than defaulted, for the reason `createHostThrottle`'s `minGapMs` is: a default would silently restore that
 * behaviour for any caller who forgot it, and the failure mode is a guard that fires on somebody else's command line. So there is NO `= {}`
 * DEFAULT either: omitting the whole options object would give `entry === undefined`. Types found the contradiction the moment this file
 * entered the program. Every one of the 60 real call sites passes it.
 *
 * @param known every flag this command reads, `--name` or `--name=`
 * @param options who is asking, and about which arguments
 * @param options.entry the caller's `import.meta.url`, and it is REQUIRED
 * @param options.argv the arguments to inspect; the process's own when left out
 * @param options.command what a HUMAN typed (the npm script, not the file), because that is what they will retype; defaults to the
 *   script's basename, which is right for the ones invoked directly
 */
export function refuseUnknownFlags(known: string[], { entry, argv = process.argv.slice(2), command }: RefuseUnknownFlagsOptions) {
  if (!entry) {
    throw new TypeError("refuseUnknownFlags needs { entry: import.meta.url } — without it the guard runs "
      + "on import and inspects the importing process's flags");
  }
  if (entry !== invokedUrl()) return;
  const unknown = unknownFlags(argv, known);
  if (unknown.length > 0) refuse(unknown, known, command ?? basename(process.argv[1] ?? "this command"));
}

/**
 * The invoking script's REAL path as a URL, so a symlinked `argv[1]` still matches `entry`.
 *
 * Without the `realpathSync` this guard silently does not fire through a symlink (#237), and npm's own `.bin` links are symlinks: the
 * caller's own entry guard is true, `main()` runs, and the flag guard returns early having inspected nothing, so a mistyped flag runs the
 * default and reports success. Measured on `piped-exit-status-guard.mjs`, same file, same flag:
 *
 *   node scripts/tmp-symlink-probe.mjs --bogus 'echo hi'   -> ran, exit 0, flag IGNORED
 *   node packages/guards/src/piped-exit-status-guard.mjs --bogus '...'  -> refused, exit 2
 *
 * NOT EVERY CALL SITE HAS THAT FORM (#1248). Some still compare the plain, symlink-blind `pathToFileURL(process.argv[1] ?? "")`, which
 * fails the other way: the outer condition is false, `main()` never runs, and the tool exits 0. Which files still do is
 * `KNOWN_PLAIN_ENTRY_GUARDS` in `entry-points.test.ts` (#1086), a ratchet that may shrink and may not grow. It is the list of record.
 * The census (`cli-flags.test.ts`) cannot see either failure: it asserts a file CONTAINS `refuseUnknownFlags(`, not that the call can FIRE.
 *
 * `realpathSync` THROWS on a path that does not exist, and `process.argv[1]` is absent for `node -e` and `node --eval`. Absent stays
 * absent rather than becoming a throw: the guard must be inert when there is no script, never fatal. An unresolvable path is compared as
 * it was given.
 */
function invokedUrl(): string {
  try {
    return process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
  } catch {
    return pathToFileURL(process.argv[1] ?? "").href;
  }
}

/**
 * Print the refusal and exit 2. `process.exit` is read here, at the moment of the call.
 *
 * @param unknown the flags nobody reads, each to be named
 * @param known every flag the command reads
 * @param name what the person typed to run the command
 */
function refuse(unknown: string[], known: string[], name: string): never {
  for (const flag of unknown) console.error(unknownFlagLine(name, flag, known));
  console.error(takenLine(known));
  console.error("  Refusing rather than ignoring it: an ignored flag runs the default and reports success.");
  process.exit(2);
}

/**
 * One refused flag, with the likely intended one.
 *
 * @param name what the person typed to run the command
 * @param flag the flag nobody reads
 * @param known every flag the command reads
 */
function unknownFlagLine(name: string, flag: string, known: string[]): string {
  const near = closestFlag(flag, known);
  return `  ${name}: unknown flag ${flag}${near ? ` — did you mean ${near}?` : ""}`;
}

/**
 * What the command does take. A command with NO flags says so: "It takes: " with nothing after it reads like the guard failed to find its
 * own list. First hit by `release:provenance`, the first zero-flag CLI here.
 *
 * @param known every flag the command reads
 */
function takenLine(known: string[]): string {
  const accepted = [...known].map(nameOf).toSorted(compareCodeUnits);
  return accepted.length === 0 ? "  It takes no flags at all." : `  It takes: ${accepted.join(" ")}`;
}

/**
 * The flag name alone: `--shard=0/4` and `--shard` both name `--shard`.
 *
 * @param argument one argument as typed
 */
export function nameOf(argument: string): string {
  const equals = argument.indexOf("=");
  return equals === -1 ? argument : argument.slice(0, equals);
}

/**
 * The closest known flag, when there is one close enough to be a likely typo rather than a guess. Exported as `didYouMean`.
 *
 * @param flag what the person typed
 * @param known every flag the command reads
 */
function closestFlag(flag: string, known: string[]): string | undefined {
  const ranked = known.map(nameOf)
    .map((candidate) => ({ candidate, gap: distance(flag, candidate) }))
    .toSorted((left, right) => left.gap - right.gap);
  return ranked[0] && ranked[0].gap <= NEAR ? ranked[0].candidate : undefined;
}

export { closestFlag as didYouMean };

/**
 * Levenshtein, small and iterative: the inputs are flag names, never long strings.
 *
 * @param from the flag typed
 * @param to the flag it is compared with
 */
function distance(from: string, to: string): number {
  let previous = Array.from({ length: to.length + 1 }, (_unused, index) => index);
  for (let row = 1; row <= from.length; row += 1) {
    previous = nextRow(previous, from[row - 1], to);
  }
  return previous[to.length];
}

/**
 * The Levenshtein row after `previous`.
 *
 * @param previous the row for one character fewer of the typed flag
 * @param letter the typed flag's character this row adds
 * @param to the flag compared with
 */
function nextRow(previous: number[], letter: string, to: string): number[] {
  const row = [previous[0] + 1];
  for (let column = 1; column <= to.length; column += 1) {
    const substitution = previous[column - 1] + (letter === to[column - 1] ? 0 : 1);
    row[column] = Math.min(row[column - 1] + 1, previous[column] + 1, substitution);
  }
  return row;
}

/**
 * Which of `argv` are flags this command does not know. PURE, so it is testable without a process.
 *
 * A bare `--` is npm's separator and never a flag. Anything not starting with `-` is positional — a URL,
 * a worker address, a page path — and is not this guard's business.
 *
 * SINGLE-DASH FLAGS ARE INSPECTED TOO, AND THE OMISSION COST A 14-MINUTE FLEET OPERATION.
 *
 * This read `startsWith("--")`, on the reasoning that only long flags are ever this repo's own. But an
 * ANSIBLE-shaped argument is single-dash, and several of these commands wrap `ansible-playbook` — so
 * `npm run fleet:provision -- -e worker_edge_allow_downgrade=true` passed straight through the guard,
 * was never forwarded by the wrapper, and the whole fleet was provisioned WITHOUT the authorisation the
 * operator believed they had given. Measured 2026-09-05. The role then refused, correctly, with a message
 * telling the operator to pass the very flag they had just passed.
 *
 * That is precisely the defect this file exists to prevent — "an ignored flag runs the default and reports
 * success" — surviving inside its own remedy, because the remedy was written to match one flag SHAPE
 * rather than the idea of a flag. `-e` is not a URL and not a page path; nothing positional here begins
 * with a dash followed by a letter, which is what makes this safe to refuse rather than merely warn on.
 *
 * @param argv the arguments a command was given
 * @param known every flag the command reads
 */
export function unknownFlags(argv: string[], known: string[]): string[] {
  const accepted = new Set(known.map(nameOf));
  return argv
    .filter((argument) => argument !== "--" && (argument.startsWith("--") || /^-[A-Za-z]/.test(argument)))
    .map(nameOf)
    .filter((flag) => !accepted.has(flag));
}
