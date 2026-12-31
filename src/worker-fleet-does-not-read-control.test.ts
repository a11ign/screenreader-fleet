/**
 * Relocated from packages/worker-fleet/src/worker-fleet-does-not-read-control.test.ts by a11ign#5350 (the fleet-owned half).
 *
 * `@a11ign/screenreader-fleet` IS PUBLISHED. The core's `control` checkout is NEVER published, and it does not
 * travel with the package.
 *
 * The core's `control-has-no-dependencies.test.ts` walks the import graph OUT of `control`, and it cannot see
 * the REVERSE edge: reading a FILE by a hardcoded relative path is not an import specifier its walker looks at.
 * That reverse edge was real. `fleet-env.ts` reads `../../control/ansible/inventory.yml` and the group vars
 * directly, and an installed tarball cannot resolve that path at all.
 *
 * THIS IS THE GUARD THAT WOULD HAVE CAUGHT IT. It walks every module reachable from this package's PUBLISHED
 * surface -- `exports` and `bin`, the only things an external `npm install` can reach -- and refuses any file
 * reference (an import specifier, or a `new URL(...)` path) that resolves OUTSIDE this package's root, unless
 * the exact file:line is named in `EXEMPT` with a reason.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Exemption } from "./worker-fleet-does-not-read-control.test.types.ts";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const SRC = fileURLToPath(new URL("./", import.meta.url));
const PKG = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));

/**
 * The published surface's entry points, as SOURCE files -- never `dist`, for the reason every other
 * source-reading guard in this repo gives: a build can go stale between a source change and the test that
 * would catch it, and reading `dist` is how that staleness hides.
 *
 * Derived from `package.json`'s own `exports`/`bin`, not hand-listed: a target ending `.js` is TypeScript
 * compiled to `dist`, so the source is the same name under `src/` with a `.ts` extension; `.mjs` targets
 * are copied verbatim, so the source is the identical filename. `.sh` is not JavaScript and carries no
 * import graph to walk. The registry manifest names a built `.mjs` for a source that is TypeScript
 * (`dist/index.mjs` is `src/index.ts`).
 */
function publishedEntryPoints(): string[] {
  const targets = new Set<string>();
  const exported = Object.values(PKG.exports ?? {}) as Record<string, string>[];
  for (const entry of exported) {
    if (entry.default) targets.add(entry.default);
  }
  const binTargets = Object.values(PKG.bin ?? {}) as string[];
  for (const target of binTargets) targets.add(target);
  return [...targets]
    .filter((t) => !t.endsWith(".sh"))
    .map((t) => t.replace(/^\.\/dist\//, "").replace(/^\.\/src\//, ""))
    .map((name) => (name.endsWith(".js") ? name.replace(/\.js$/, ".ts") : name))
    .map((name) => (name.endsWith(".mjs") && !existsSync(resolve(SRC, name)) && existsSync(resolve(SRC, name.replace(/\.mjs$/, ".ts")))
      ? name.replace(/\.mjs$/, ".ts") : name));
}

/**
 * Why a line reaching outside this package is not a violation. Each entry names the line by its whole text, not just its file, so
 * a file with several references cannot hide a new bad one behind an old justified one, and an edit above the line changes nothing.
 *
 * A REASON, never a bare acknowledgement.
 */
const EXEMPT: Exemption[] = [
  {
    file: "fleet-env.ts",
    line: 'resolve(baseDirectory, "..", "..", "control", "ansible", relative);',
    reason:
      "GAP, recorded 2026-09-06 (architecture audit §3.2), not fully closed: the monorepo's own default for INVENTORY and GROUP_VARS. "
      + "doctor and check-worker-code are published bins that must keep resolving THIS monorepo's "
      + "bare-metal fleet when run as `npm run doctor`, so the path is an injected PARAMETER rather than "
      + "an unconditional read. ONE helper, `monorepoAnsibleFile`, builds both defaults, "
      + "each is used only when that path EXISTS, and otherwise the bin exits 2 naming the path and the flag that supplies it "
      + "(`--inventory`, `--group-vars`), so an installed tarball does not inherit a path it can never find. What is left is the "
      + "NAME of the monorepo's path in a published file: honesty, not breakage. It is built from `resolve(..., \"control\", ...)` "
      + "segments, not a relative import literal, so the scan above does not see it and this entry is read back by the test below alone.",
  },
];

/**
 * Every module reachable from `entryFile`, following relative imports, as absolute path to source: mirrors the core's
 * control-has-no-dependencies.test.ts.
 */
function walk(entryFile: string): Map<string, string> {
  const files = new Map<string, string>();
  const queue = [resolve(SRC, entryFile)];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (!files.has(file)) visit(file, files, queue);
  }
  return files;
}

/** Adds `file` to `files`, when it can be read, and its unread imports to `queue`. */
function visit(file: string, files: Map<string, string>, queue: string[]): void {
  const source = readIfPresent(file);
  if (source === undefined) return;
  files.set(file, source);
  queue.push(...importsOf(file, source).filter((resolved) => !files.has(resolved)));
}

/** The files that the `from "./..."` clauses of `source`, the text of `file`, resolve to. */
function importsOf(file: string, source: string): string[] {
  const resolved = Array.from(stripComments(source).matchAll(/\bfrom\s+"(\.[^"]+)"/g), (m) => resolveImport(file, m[1]));
  return resolved.filter((target) => target !== undefined);
}

/** Which real file the relative specifier `spec` in `fromFile` resolves to: `.mjs` and TS's `.js`-means-`.ts` both apply. */
function resolveImport(fromFile: string, spec: string): string | undefined {
  const base = resolve(dirname(fromFile), spec);
  return [base, `${base}.mjs`, `${base}.ts`, base.replace(/\.js$/, ".ts")].find((candidate) => readIfPresent(candidate) !== undefined);
}

/** The text of `path`, or undefined when it cannot be read as a file. */
function readIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** Comments stripped from `source`, so a file path mentioned in PROSE is not mistaken for one the code resolves. */
function stripComments(source: string): string {
  return source.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/^\s*\/\/.*$/gm, "");
}

test("every file reachable from the published surface is discovered", () => {
  const entries = publishedEntryPoints();
  assert.ok(entries.length >= 5, `expected several published entry points, found ${entries.length}`);
  let total = 0;
  for (const entry of entries) total += walk(entry).size;
  assert.ok(total >= 5, `the walk from ${entries.join(", ")} found only ${total} file(s) — it is examining `
    + "almost nothing");
});

/**
 * Every reference in ONE file, `file` with the text `source`, that resolves outside the package, and is not EXEMPT.
 */
function offendersIn(file: string, source: string): string[] {
  return source.split("\n").flatMap((line, index) => offendersOnLine(file, line, index));
}

/** The references on `line`, the line at `index` of `file`, that resolve outside the package and are not EXEMPT. */
function offendersOnLine(file: string, line: string, index: number): string[] {
  const relativePath = file.slice(SRC.length);
  if (EXEMPT.some((exemption) => exemption.file === relativePath && exemption.line === line.trim())) return [];
  const outside = relativeLiterals(line).filter((spec) => isOutsidePackage(resolve(dirname(file), spec)));
  return outside.map((spec) => `${relativePath}:${index + 1} resolves outside the package via "${spec}": ${line.trim()}`);
}

/** True when the path `resolved` is outside this package's root -- the only place an installed tarball can read from. */
function isOutsidePackage(resolved: string): boolean {
  return relative(REPO, resolved).startsWith("..");
}

/**
 * Every relative-path-shaped string literal in `source`: `from "..."`, and `new URL("...", ...)` -- the shape
 * a file reference in this package actually takes. One extractor for both, because an import specifier and a
 * file-read path are the same kind of fact (`where does this code reach`).
 */
function relativeLiterals(source: string): string[] {
  const imported = Array.from(source.matchAll(/\bfrom\s+"(\.[^"]+)"/g), (m) => m[1]);
  const located = Array.from(source.matchAll(/new URL\(\s*"(\.[^"]+)"/g), (m) => m[1]);
  return [...imported, ...located];
}

test("nothing reachable from the published surface reads a file outside the package, unless EXEMPT", () => {
  const offenders = publishedEntryPoints()
    .flatMap((entry) => [...walk(entry)])
    .flatMap(([file, source]) => offendersIn(file, source));
  assert.deepEqual(offenders, [],
    "this package is PUBLISHED, and the core's control checkout never is -- a file reachable from the published "
    + "surface (exports + bin) must not resolve outside the package root. Either remove the reference, or add it "
    + "to EXEMPT with the reason it is a deliberate, documented default (see fleet-env.ts's entry).");
});

test("every EXEMPT entry names a line that still makes the reference it excuses", () => {
  for (const exemption of EXEMPT) assertStillExcuses(exemption);
});

function assertStillExcuses({ file, line, reason }: Exemption) {
  assert.ok(reason.length > 40, `${file}: an exemption needs a reason, not a name`);
  const lines = readFileSync(resolve(SRC, file), "utf8").split("\n").map((each) => each.trim());
  assert.equal(lines.filter((each) => each === line).length, 1,
    `EXEMPT names a line of ${file} that is not in it exactly once -- the reference it excuses has moved or been removed, so the `
    + `exemption is stale: ${line}`);
  assert.match(line, /control/, `EXEMPT names a line of ${file} that does not mention "control"`);
}
