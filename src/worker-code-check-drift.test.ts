/**
 * Does a capture run refuse a fleet that is not running this checkout?
 *
 * The fault being reproduced is measured, not hypothetical. On 2026-08-25 `MAX_TAB_STOPS` went 12 -> 150
 * and `collectByType` began recording `prevCount`; the real-page corpus then held captures from both
 * versions at once, and reading it required bucketing by whether a capture carried the new diagnostic mark.
 * Every gate was green. The run reported success. `npm run worker:code` would have said so and was not run,
 * because it is a separate command a human has to remember — this repo's own definition of a check that
 * does not happen.
 *
 * Note what these tests deliberately do NOT do: call `assertFleetRunsThisCheckout` and let it
 * `process.exit(3)`. The classification and the message are pure and are driven directly; the exit is four
 * lines around them. Anything that needs a fleet is asserted structurally at the bottom.
 *
 * Why the cases are what they are:
 * - Uniform drift is the dangerous one: `fleetConsistency` reports the guests as perfectly interchangeable, because they are with
 *   each other and not with the commit being stamped. The refusal gives a NUMBER, because "the fleet is stale" cannot tell
 *   whether one box is behind or all of them.
 * - Silence is not staleness (`assertOneBrowserAcross` settled that): an asleep box contributes no evidence and no mismatch.
 *   But when something else is stale, how many machines went unjudged is part of reading the number.
 * - Deploying from a dirty checkout ships uncommitted work to twelve machines, and an uncommitted `CAPTURE_PROTOCOL_VERSION`
 *   bump among it invalidates every cached capture, so the advice inverts.
 * - The shared-hasher test asks the reading which hasher answered (the layer clone's or the installed package's) rather than
 *   assume it, because that depends on whether this tree holds a clone. The worker package owns the "one hasher" claim; this
 *   only checks that no module here grew its own. The matcher is shown to HIT, or an absence would prove nothing.
 * - An empty pool is refused rather than reported-and-continued, unlike the pre-push hook's loud skip: `runs/` being absent is
 *   legitimate, an empty pool at a capture boundary never is. The healthy case must pass: a refusal that fires on it gets
 *   bypassed, and `A11Y_SKIP_VERIFY=1` was reached for six times in one evening after exactly that.
 * - A full pool where every box is silent is the same claim by a second path: measured before the fix, five silent workers gave
 *   `describeCodeDrift` -> null and "Fleet runs this checkout (worker code abc123, 0 of 5 worker(s) checked)".
 * - `answered` separates "nothing was wrong" from "nothing was examined", so a STALE worker still counts as answered.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { codeDrift, describeCodeDrift, describeEmptyPool, resolveExpectedWorkerCode } from "./worker-code-check.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const FLEET = ["http://203.0.113.107:8765", "http://203.0.113.59:8765", "http://203.0.113.175:8765"];
const CURRENT = "d1c98aa032198754";
const BEHIND = "22822b7a3a08969c";

const reading = (worker: string, code: string | null) => ({ worker, code });

/** The refusal for `drift` under `options`, which the test calling this expects there to be. */
function refusalFor(drift: Parameters<typeof describeCodeDrift>[0], options: Parameters<typeof describeCodeDrift>[1]): string {
  const refusal = describeCodeDrift(drift, options);
  assert.ok(refusal, "expected a refusal");
  return refusal;
}

/**
 * The files that hold the comparison, or that a second hasher could grow in: `worker-code-check.ts` re-exports `code-drift.ts`,
 * which re-exports the modules under `code-drift/`.
 */
const COMPARISON_FILES = ["worker-code-check.ts", "code-drift.ts", "code-drift/compare.ts", "code-drift/refusal.ts", "code-drift/remedy.ts"];

test("a fleet uniformly one deploy behind is REFUSED, and the hashes are named", () => {
  const drift = codeDrift(CURRENT, FLEET.map((w) => reading(w, BEHIND)));
  assert.equal(drift.stale.length, 3);

  const refusal = describeCodeDrift(drift, { bareMetalUrls: FLEET });
  assert.ok(refusal, "a fleet three deploys behind must not pass");
  assert.match(refusal, new RegExp(CURRENT), "the refusal must name what this checkout expects");
  assert.match(refusal, new RegExp(BEHIND), "and what the fleet is actually serving");
  assert.match(refusal, /3 worker\(s\) serve something else/);
});

test("a fleet that matches this checkout passes, and passing is not an empty result", () => {
  const drift = codeDrift(CURRENT, FLEET.map((w) => reading(w, CURRENT)));
  assert.deepEqual(drift.stale, []);
  assert.equal(describeCodeDrift(drift, { bareMetalUrls: FLEET }), null);
});

test("a worker that did not answer is not a finding, but IS counted in the refusal", () => {
  const quiet = codeDrift(CURRENT, [reading(FLEET[0], null), reading(FLEET[1], CURRENT)]);
  assert.deepEqual(quiet.stale, []);
  assert.deepEqual(quiet.unreachable, [FLEET[0]]);
  assert.equal(describeCodeDrift(quiet, { bareMetalUrls: FLEET }), null);

  const mixed = codeDrift(CURRENT, [reading(FLEET[0], null), reading(FLEET[1], BEHIND)]);
  const refusal = refusalFor(mixed, { bareMetalUrls: FLEET });
  assert.match(refusal, /1 worker\(s\) did not answer and were not judged/);
  assert.match(refusal, new RegExp(FLEET[0].replaceAll('.', "\\.")));
});

test("a worker predating /health.code reports `absent`, which is a stale deploy and not silence", () => {
  const drift = codeDrift(CURRENT, [reading(FLEET[0], "absent")]);
  assert.deepEqual(drift.unreachable, []);
  assert.equal(drift.stale.length, 1);
  assert.equal(drift.stale[0].serving, "absent");
});

test("when THIS checkout is the dirty one, the advice inverts and says not to deploy", () => {
  const drift = codeDrift(CURRENT, [reading(FLEET[0], BEHIND)]);
  const clean = refusalFor(drift, { bareMetalUrls: FLEET });
  assert.doesNotMatch(clean, /modified against HEAD/);
  assert.match(clean, /npm run fleet:deploy/);

  const dirty = refusalFor(drift,
    { bareMetalUrls: FLEET, sourceDirty: " M packages/nvda-worker/src/capture-core.mjs" });
  assert.match(dirty, /the drift is on THIS side/);
  assert.match(dirty, /capture-core\.mjs/);
  assert.match(dirty, /Do not reach for the remedy below until this is clean/);
});

test("the refusal names the escape hatch, so it is a decision rather than a wall", () => {
  const refusal = refusalFor(codeDrift(CURRENT, [reading(FLEET[0], BEHIND)]), {});
  assert.match(refusal, /--allow-stale-workers/);
});

test("`when` is carried into the message, so a start-of-run and end-of-run refusal read differently", () => {
  const drift = codeDrift(CURRENT, [reading(FLEET[0], BEHIND)]);
  assert.match(refusalFor(drift, { when: "by the END of the run" }), /by the END of the run/);
});

test("the expected hash is the SHARED hasher, not a second implementation", async () => {
  const expected = await resolveExpectedWorkerCode({ checkoutRoot: REPO });
  assert.match(expected.code, /^[0-9a-f]{16}$/);
  assert.ok(["clone", "installed"].includes(expected.source), `the reading must say where it came from, not "${expected.source}"`);
  for (const file of COMPARISON_FILES) {
    const source = readFileSync(`${REPO}src/${file}`, "utf8");
    assert.ok(!/createHash\s*\(/.test(source),
      `${file} must call codeVersion() rather than hashing itself — a second implementation `
      + "of the comparison is a second chance for the two sides to disagree.");
  }
  assert.ok(/createHash\s*\(/.test('const hash = createHash("sha256");'), "the matcher does not recognise a hasher when it sees one");
});

test("an EMPTY pool is refused, not vouched for", () => {
  const refusal = describeEmptyPool([], CURRENT);
  assert.ok(refusal);
  assert.match(refusal, /REFUSING to vouch/);
  assert.match(refusal, /broken invocation/);
  assert.ok(refusal.includes(CURRENT), "name the checkout nothing was compared against");
});

test("a pool with workers in it is NOT refused, so the guard cannot block a real run", () => {
  assert.equal(describeEmptyPool(FLEET, CURRENT), null);
  assert.equal(describeEmptyPool([FLEET[0]], CURRENT), null);
});

test("a fleet where NOTHING answered is refused, not vouched for", () => {
  const drift = codeDrift("abc123", FLEET.map((worker) => ({ worker, code: null })));
  assert.equal(drift.answered, 0);
  const refusal = describeCodeDrift(drift, {});
  assert.ok(refusal, "a fleet nobody could reach must not read as clean");
  assert.match(refusal ?? "", /NONE\s*\n?answered/, "it must say nothing answered");
  assert.match(refusal ?? "", /unexamined one/);
  for (const worker of FLEET) assert.ok(refusal?.includes(worker), `must name ${worker}`);
});

test("SOME silent workers are context, never a refusal on their own", () => {
  const drift = codeDrift("abc123", [
    { worker: FLEET[0], code: null },
    { worker: FLEET[1], code: "abc123" },
  ]);
  assert.equal(drift.answered, 1);
  assert.equal(describeCodeDrift(drift, {}), null);
});

test("answered counts boxes that were read, not boxes that agreed", () => {
  const drift = codeDrift("abc123", [{ worker: FLEET[0], code: "old999" }]);
  assert.equal(drift.answered, 1);
  assert.equal(drift.stale.length, 1);
});
