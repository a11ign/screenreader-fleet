/**
 * NO DEVELOPMENT TOOL COMES WITH THIS PACKAGE (A11-1247). The control machine installs it beside the key that reaches every box, and may
 * hold only what runs there (a11ign/a11ign ADR 0012, ADR 0045). `@a11ign/toolchain` was listed under `dependencies`, and its required peer
 * `@rstest/core` put the test runner, rspack and TypeScript into every production install.
 *
 * Two readings. The lockfile says what a production install lays down. The built files say what they import, so that a tool moved to
 * `devDependencies` is not one the package then fails to load without.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { test } from "node:test";

import ts from "typescript";
import { parse } from "yaml";

import type { BuiltFile, Lockfile, Manifest, Parent, Reached, Resolved, Walk } from "./production-closure.test.types.ts";

const DEVELOPMENT_TOOL = /^(?:@a11ign\/toolchain$|typescript$|tsx$|eslint$|@(?:rstest|rspack|rsbuild|rslib)\/)/;

const packageDirectory = resolve(import.meta.dirname, "..");
const distributionDirectory = join(packageDirectory, "dist");

function developmentTools(manifest: Manifest, lockfile: Lockfile): string[] {
  const tools = productionClosure(manifest, lockfile).filter(({ name }) => DEVELOPMENT_TOOL.test(name));
  return tools.map(({ chain }) => chain.join(" -> "));
}

/**
 * Every package a production install of this package lays down, each with the first chain that reached it. A peer that pnpm
 * resolved is listed among a snapshot's `dependencies`, which is how a peer's own packages are walked too. This package's own peers
 * count unless optional, since an installer adds them.
 *
 * @param manifest this package's `package.json`, which says which peers are required
 * @param lockfile the pnpm lockfile, as `importers` and `snapshots`
 */
function productionClosure(manifest: Manifest, lockfile: Lockfile): Reached[] {
  const { dependencies, optionalDependencies, devDependencies = {} } = lockfile.importers["."];
  const peers = requiredPeers(manifest);
  const lockedPeers = Object.entries(devDependencies).filter(([name]) => peers.includes(name));
  const direct = Object.entries({ ...Object.fromEntries(lockedPeers), ...dependencies, ...optionalDependencies });
  const walk: Walk = { snapshots: new Map(Object.entries(lockfile.snapshots)), seen: new Set(), reached: [] };
  for (const [name, { version }] of direct) visit(walk, { name, version, chain: [name] });
  return walk.reached;
}

function requiredPeers({ peerDependencies = {}, peerDependenciesMeta }: Manifest): string[] {
  return Object.keys(peerDependencies).filter((name) => !peerDependenciesMeta?.[name]?.optional);
}

/**
 * Records one locked package in the `walk` and goes on to what it brings. An alias is locked under the real package's key, which is
 * then the whole of the `resolved` version.
 *
 * @param walk the lockfile's snapshots, and what has been reached so far
 * @param resolved one dependency edge: the name it is asked for by, the version locked for it, and the chain to it
 */
function visit(walk: Walk, resolved: Resolved): void {
  const { name, version, chain } = resolved;
  const named = `${name}@${version}`;
  const key = walk.snapshots.has(named) ? named : version;
  if (walk.seen.has(key)) return;
  const snapshot = walk.snapshots.get(key);
  if (!snapshot) throw new Error(`${key} is not in the lockfile's snapshots (${chain.join(" -> ")})`);
  walk.seen.add(key);
  walk.reached.push({ name: key.slice(0, key.indexOf("@", 1)), chain });
  visitChildren(walk, { snapshot, chain });
}

function visitChildren(walk: Walk, { snapshot, chain }: Parent): void {
  const children = Object.entries({ ...snapshot.dependencies, ...snapshot.optionalDependencies });
  for (const [name, version] of children) visit(walk, { name, version, chain: [...chain, name] });
}

const readManifest = (): Manifest => JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8")) as Manifest;
const readLockfile = (): Lockfile => parse(readFileSync(join(packageDirectory, "pnpm-lock.yaml"), "utf8")) as Lockfile;

test("a production install of this package holds no development tool", () => {
  const manifest = readManifest();
  const lockfile = readLockfile();
  const names = productionClosure(manifest, lockfile).map(({ name }) => name);
  assert.ok(names.includes("@guidepup/guidepup"), "the walk goes past the direct dependencies, through the worker");
  assert.deepEqual(developmentTools(manifest, lockfile), []);
});

test("a tool reached through a dependency's peer, an optional dependency or an alias is named with its chain", () => {
  const lockfile: Lockfile = {
    importers: { ".": { dependencies: { "runtime": { version: "1.0.0" } }, optionalDependencies: { "extra": { version: "1.0.0" } } } },
    snapshots: {
      "runtime@1.0.0": { dependencies: { "@rstest/core": "0.12.6", "compiler": "typescript@6.0.3" } },
      "@rstest/core@0.12.6": {},
      "typescript@6.0.3": {},
      "extra@1.0.0": { optionalDependencies: { "@rspack/core": "2.0.0(peer@1.0.0)" } },
      "@rspack/core@2.0.0(peer@1.0.0)": {},
    },
  };
  assert.deepEqual(developmentTools({}, lockfile), [
    "runtime -> @rstest/core",
    "runtime -> compiler",
    "extra -> @rspack/core",
  ]);
});

test("a required peer locked for development is walked, and an optional one is not", () => {
  const lockfile: Lockfile = {
    importers: { ".": { devDependencies: { "tsx": { version: "4.0.0" }, "eslint": { version: "10.0.0" } } } },
    snapshots: { "tsx@4.0.0": {}, "eslint@10.0.0": {} },
  };
  const manifest = { peerDependencies: { "tsx": "^4", "eslint": "^10" }, peerDependenciesMeta: { "eslint": { optional: true } } };
  assert.deepEqual(developmentTools(manifest, lockfile), ["tsx"]);
});

test("an import of a package the manifest does not promise is named, and a built-in, a sibling file and a peer are not", () => {
  const source = [
    'import { a } from "@a11ign/toolchain/lib/cli-flags";',
    'import fs from "fs"; import "node:path"; import "./sibling.mjs";',
    'export { b } from "@scope/peer";',
    'const c = await import("undeclared/deep");',
  ].join("\n");
  assert.deepEqual(undeclaredImports({ peerDependencies: { "@scope/peer": "1" } }, [{ file: "x.mjs", source }]), [
    "x.mjs imports @a11ign/toolchain",
    "x.mjs imports undeclared",
  ]);
});

/**
 * Skipped without a build, and a failure in CI, which builds first: the rule of `built-package.test.ts`.
 *
 * @param context the test
 */
function importsOnlyWhatIsDeclared(context: TestContext) {
  if (!whenBuilt(context)) return;
  const files = builtFiles();
  assert.ok(files.flatMap(({ source }) => importedPackages(source)).includes("@a11ign/screenreader-worker"), "the reading finds imports");
  assert.deepEqual(undeclaredImports(readManifest(), files), []);
}

function whenBuilt(context: TestContext): boolean {
  if (existsSync(distributionDirectory)) return true;
  const notBuilt = `${distributionDirectory} does not exist: run \`pnpm run build\` first`;
  if (process.env.CI !== undefined) assert.fail(notBuilt);
  context.skip(notBuilt);
  return false;
}

function builtFiles(): BuiltFile[] {
  const names = readdirSync(distributionDirectory, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".mjs") || file.endsWith(".d.ts"));
  return names.map((file) => ({ file, source: readFileSync(join(distributionDirectory, file), "utf8") }));
}

/**
 * One line for each import of a built file that an install of this package does not promise to satisfy.
 *
 * @param manifest this package's `package.json`
 * @param files the built files
 */
function undeclaredImports(manifest: Manifest, files: BuiltFile[]): string[] {
  const declared = new Set(Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }));
  return files.flatMap(({ file, source }) =>
    importedPackages(source).filter((name) => !declared.has(name)).map((name) => `${file} imports ${name}`));
}

function importedPackages(source: string): string[] {
  const { importedFiles } = ts.preProcessFile(source, true, true);
  const specifiers = importedFiles.map(({ fileName }) => fileName);
  return specifiers.filter((specifier) => !specifier.startsWith(".") && !isBuiltin(specifier)).map(packageOf);
}

/** The package a `package.json` has to name for a `specifier` such as `@scope/name/subpath` or `name/subpath`. */
function packageOf(specifier: string): string {
  return specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
}

test("no built module or declaration imports a package that `dependencies` and `peerDependencies` do not name", importsOnlyWhatIsDeclared);
