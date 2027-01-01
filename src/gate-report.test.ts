import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { formatReport, gateReportOf, judgeCapture, main } from "./gate-report.ts";

/**
 * THE v0.22.5 SHAPE (A11-711): 126 of 130 captures skipped every structure sweep, came back with an empty `structure`, and still "agreed".
 * `good` is the baseline and `v0225` the candidate; both are small fetched-job directories laid out as `fleet job fetch <id> --to <dir>`
 * writes them. screenreader-worker's `structure-self-check` fixture is the same capture, so the two repositories can be read side by side.
 */
const FIXTURES = join(import.meta.dirname, "fixtures", "gate-report");
const GOOD = join(FIXTURES, "good", "fj-good");
const V0225 = join(FIXTURES, "v0225", "fj-v0225");
const read = (path: string) => readFileSync(path, "utf8");

test("the baseline job is correct, and its failed manifest entry is counted", () => {
  const report = gateReportOf({ dir: GOOD, read });
  assert.deepEqual({ ...report, walkEndings: { ...report.walkEndings } }, {
    captures: 3, failed: 1, withStructure: 3, allSweepsSkipped: 0, emptyWithStructure: 0, dialogAtStart: 1,
    walkEndings: { end: 2, cycle: 1 }, bad: [], correct: true,
  });
  assert.equal(run([`--dir=${GOOD}`]).code, 0);
});

test("the v0.22.5 candidate fails: skipped sweeps, and empty structure although the census counted some", () => {
  const report = gateReportOf({ dir: V0225, read });
  assert.equal(report.allSweepsSkipped, 1);
  assert.equal(report.emptyWithStructure, 2, "the skipped capture and the one whose sweeps ran but found nothing");
  assert.deepEqual(report.bad, ["page-a.json", "page-b.json"]);
  assert.equal(report.correct, false);
  const { code, out } = run([`--dir=${V0225}`]);
  assert.equal(code, 1);
  assert.match(out, /empty-with-structure examples: \["page-a\.json","page-b\.json"\]/);
  assert.equal(out.trimEnd().split("\n").at(-1), "CORRECTNESS: FAIL");
});

test("a capture whose census failed is not counted as having structure, so an empty structure is not a failure there", () => {
  const report = gateReportOf({ dir: V0225, read });
  assert.equal(report.withStructure, 3, "page-d's census is { error: \"not counted\" }, and it has an empty structure");
  assert.equal(report.captures, 4);
  assert.equal(judgeCapture({ structure: {}, diagnostics: [{ event: "pageState", error: "not counted" }] }).emptyWithStructure, false);
  assert.equal(judgeCapture({ structure: {} }).emptyWithStructure, false, "no census at all is unknown too");
});

/**
 * A baseline that itself has the defect must not excuse a good candidate.
 */
function printsBothColumns() {
  const { code, out } = run([`--dir=${V0225}`, `--baseline=${GOOD}`]);
  assert.equal(code, 1);
  assert.match(out, /allSweepsSkipped\s+1\s+baseline\s+0/);
  assert.match(out, /emptyWithStructure\s+2\s+baseline\s+0/);
  assert.match(out, /baseline endings/);
  const flipped = run([`--dir=${GOOD}`, `--baseline=${V0225}`]);
  assert.equal(flipped.code, 0);
  assert.equal(flipped.out.trimEnd().split("\n").at(-1), "CORRECTNESS: ok");
}

function run(argv: string[]) {
  let out = "";
  let error = "";
  const code = main(argv, { out: (text) => { out += text; }, error: (text) => { error += text; }, read });
  return { code, out, err: error };
}

test("--baseline prints both columns and never changes the verdict", printsBothColumns);

test("--json prints the report with the baseline", () => {
  const { out } = run([`--dir=${GOOD}`, `--baseline=${V0225}`, "--json"]);
  const parsed = JSON.parse(out);
  assert.equal(parsed.correct, true);
  assert.equal(parsed.baseline.allSweepsSkipped, 1);
});

test("an unreadable manifest is a usage error naming the fix", () => {
  const { code, err } = run([`--dir=${join(FIXTURES, "nowhere")}`]);
  assert.equal(code, 2);
  assert.match(err, /fleet job fetch <id> --to <dir>/);
  assert.equal(run([]).code, 2);
});

test("a done entry whose record does not parse, or has no capture, is a failed capture", () => {
  const files: Record<string, string> = {
    "d/manifest.json": JSON.stringify({ captures: [{ file: "a.json", status: "done" }, { file: "b.json", status: "done" }, { file: "c.json", status: "pending" }] }),
    "d/a.json": "{not json",
    "d/b.json": JSON.stringify({ status: 500 }),
  };
  const report = gateReportOf({ dir: "d", read: (path) => { const text = files[path]; if (text === undefined) throw new Error("ENOENT"); return text; } });
  assert.equal(report.failed, 3);
  assert.equal(report.captures, 0);
  assert.equal(report.correct, false, "a job with no readable capture is not correct");
});

test("the table format is the Owner's, with a last line the gates and smokes look for", () => {
  const text = formatReport(gateReportOf({ dir: GOOD, read }));
  assert.match(text, /^captures {13}\s+3\n/);
  assert.equal(text.split("\n").at(-1), "CORRECTNESS: ok");
});

test("run as a command it refuses an unknown flag and exits with the verdict", () => {
  const script = join(import.meta.dirname, "gate-report.ts");
  const bad = spawnSync(process.execPath, [script, `--dir=${GOOD}`, "--bogus"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  const failing = spawnSync(process.execPath, [script, `--dir=${V0225}`], { encoding: "utf8" });
  assert.equal(failing.status, 1);
  assert.match(failing.stdout, /CORRECTNESS: FAIL/);
});

test("a space-separated flag or a stray argument is refused, never silently ignored", () => {
  assert.equal(run([`--dir=${GOOD}`, "--baseline", V0225]).code, 2);
  assert.equal(run([`--dir=${GOOD}`, "--json=0"]).code, 2);
  assert.equal(run(["--dir", GOOD]).code, 2);
});

test("a manifest entry that is not an object is a failed capture", () => {
  const files: Record<string, string> = { "d/manifest.json": JSON.stringify({ captures: ["oops"] }) };
  const report = gateReportOf({ dir: "d", read: (path) => files[path] ?? "" });
  assert.equal(report.failed, 1);
});

const INERT_SEAL = { heading: 0, link: 4, linkCounted: 0 };

const judged = (census: Record<string, unknown>, formFields: string[] = []) =>
  judgeCapture({ structure: { links: [], formFields }, diagnostics: [{ event: "pageState", heading: 0, link: 0, ...census }] });

test("A11-1244: an aria-modal seal with the rest inert and nothing read is empty with structure, as behind a native modal", () => {
  assert.equal(judged({ behindModal: INERT_SEAL }).emptyWithStructure, true);
  assert.equal(judged({ behindModal: { heading: 2, link: 0, linkCounted: 0 } }).emptyWithStructure, true, "sealed headings count too");
  assert.equal(judged({ link: 4, behindModal: { heading: 0, link: 4, linkCounted: 4 } }).emptyWithStructure, true, "the native shape");
});

test("A11-1244: the same page with the dialog's button read passes", () => {
  const verdict = judged({ behindModal: INERT_SEAL }, ["Accept, button"]);
  assert.deepEqual([verdict.hasStructure, verdict.emptyWithStructure], [true, false]);
});

test("A11-1244: a single heading or link, on the page or sealed off, is structure", () => {
  for (const one of [{ heading: 1 }, { link: 1 }, { behindModal: { heading: 1, link: 0, linkCounted: 0 } }, { behindModal: { heading: 0, link: 1, linkCounted: 0 } }]) {
    assert.equal(judged(one).hasStructure, true, JSON.stringify(one));
  }
});

test("A11-1244: with no count of its own or behind a modal, a census has no structure", () => {
  for (const behindModal of [undefined, null, { heading: 0, link: 0, linkCounted: 0 }]) {
    assert.equal(judged({ behindModal }).hasStructure, false);
  }
});
