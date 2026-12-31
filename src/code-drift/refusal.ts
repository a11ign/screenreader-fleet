/**
 * The refusal texts, as values, so they can be tested without exiting: a function that calls `process.exit` cannot be asserted
 * on without stubbing the runtime out from under it. Pure.
 */
import type { DescribeCodeDrift, DescribeCodeDriftOptions, StaleFleetContext } from "../code-drift.types.ts";
import { remedyLines } from "./remedy.ts";

/**
 * An empty pool is not a clean fleet.
 *
 * `assertFleetRunsThisCheckout([])` used to print "Fleet runs this checkout (worker code …, 0 worker(s) checked)" and return:
 * an affirmative claim about a fleet it had not looked at, which is how "verified" comes to mean "unexamined".
 *
 * Refused, not reported-and-continued. The pre-push hook's loud skip is right for `runs/`, whose absence is legitimate; an empty
 * pool at a capture boundary never is. Both callers pass a pool a capture is about to dispatch to, so failing here with a named
 * cause beats failing later as "0 captured".
 *
 * @param workers the pool about to be dispatched to
 * @param expected the hash nothing would be compared against
 * @returns the refusal, or null when there is a pool to check
 */
export function describeEmptyPool(workers: string[] | undefined, expected: string): string | null {
  if (workers?.length) return null;
  return "REFUSING to vouch for the fleet: no workers were given, so nothing was compared against this "
    + `checkout (${expected}). A capture dispatches to workers, so an empty pool is a broken invocation `
    + "rather than a clean fleet — check A11Y_WORKER(S), the local pool, or inventory.yml.\n";
}

/**
 * The refusal text, or `null` when the fleet is running this checkout. Pure.
 *
 * Every number it reports carries what it was computed from: the hash, which side is dirty, and how many boxes were silent
 * rather than merely absent from the count.
 *
 * A fleet nobody could reach is not a clean fleet either. With a full pool and every box silent, `stale` is empty because
 * nothing was compared, so this returned null and the caller printed "Fleet runs this checkout (… 0 of 5 worker(s) checked)".
 * Silence is not a per-worker finding (a box asleep contributes no mismatch); the judgement is about the whole reading: if some
 * answered, the silent ones are context, and if none did there is no reading at all.
 *
 * @param drift the comparison, from `codeDrift`
 * @param [options] what the message is written from
 * @param options.when the moment in the run, for the first line
 * @param options.bareMetalUrls the workers listed in `inventory.yml`, which decides the remedy
 * @param options.sourceDirty the modified files of this checkout's worker source, empty when clean
 */
export function describeCodeDrift(drift: DescribeCodeDrift, { when = "before the run", bareMetalUrls = [], sourceDirty = "" }: DescribeCodeDriftOptions = {}): string | null {
  if (drift?.answered === 0 && drift?.unreachable?.length) return nobodyAnswered(drift, when);
  if (!drift?.stale?.length) return null;
  return `${staleFleetLines(drift, { when, bareMetalUrls, sourceDirty }).join("\n")}\n`;
}

/** The last lines of the refusal for a fleet that did not answer at all. */
const SILENCE_ADVICE = [
  "",
  "This is not a clean fleet, it is an unexamined one. A capture is about to dispatch to these boxes,",
  "so silence here is a broken invocation rather than a pass. Common causes: the fleet is powered",
  "down (npm run fleet:status), or a deploy just rebooted it and nothing waited.",
  "",
  "Or pass --allow-stale-workers if you know something this check does not.",
  "",
];

/** Why a stale worker's evidence cannot be told apart afterwards. */
const LASTING_DAMAGE = [
  "",
  "A capture stamps the commit the LAB is at, and nothing downstream keys on the worker's code —",
  "`workerCode` is outside the cache key on purpose — so evidence taken by a stale worker is",
  "indistinguishable from current evidence for ever after.",
];

/** How to go ahead anyway. */
const ESCAPE_HATCH = [
  "",
  "Or pass --allow-stale-workers if you know something this check does not; it will say so in",
  "the output rather than passing quietly.",
];

function nobodyAnswered(drift: DescribeCodeDrift, when: string) {
  return [
    "",
    `REFUSING to vouch for the fleet ${when}: ${drift.unreachable.length} worker(s) were asked and NONE`,
    `answered, so nothing was compared against this checkout (${drift.expected}).`,
    ...drift.unreachable.map((w) => `  ${w}`),
    ...SILENCE_ADVICE,
  ].join("\n");
}

function staleFleetLines(drift: DescribeCodeDrift, { when, bareMetalUrls, sourceDirty }: StaleFleetContext) {
  return [
    ...servedInstead(drift, when),
    ...unjudgedLines(drift.unreachable),
    ...LASTING_DAMAGE,
    ...dirtySideLines(sourceDirty),
    ...remedyLines(drift.stale.map((s) => s.worker), bareMetalUrls),
    ...ESCAPE_HATCH,
  ];
}

function servedInstead(drift: DescribeCodeDrift, when: string) {
  return [
    `\nFLEET IS NOT RUNNING THIS CHECKOUT ${when}.`,
    `This checkout expects worker code ${drift.expected}; ${drift.stale.length} worker(s) serve something else:`,
    ...drift.stale.map(({ worker, serving }) => `  ${worker}  ${serving}`),
  ];
}

/**
 * The `unreachable` workers are counted and named, because "3 of 4 agreed" and "3 of 4 answered" differ and only one
 * reassures.
 */
function unjudgedLines(unreachable: string[]) {
  if (unreachable.length === 0) return [];
  return [`  (${unreachable.length} worker(s) did not answer and were not judged: ${unreachable.join(", ")})`];
}

/**
 * When the odd one out is this checkout, the remedy is the opposite one. Getting it backwards ships uncommitted work to twelve
 * machines, and a `CAPTURE_PROTOCOL_VERSION` bump among it would invalidate every cached capture.
 *
 * @param sourceDirty the modified files, empty when clean
 */
function dirtySideLines(sourceDirty: string) {
  if (!sourceDirty) return [];
  return ["", "But the drift is on THIS side: the worker source in this checkout is modified against HEAD —",
    `  ${sourceDirty}`,
    "so the fleet may be perfectly current and deploying would ship uncommitted work. Commit or revert",
    "first, then re-check. Do not reach for the remedy below until this is clean."];
}
