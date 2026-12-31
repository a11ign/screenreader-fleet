import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { flagValue } from "../cli-flags.ts";
import { isMonorepoRoot } from "../lib/monorepo-root.ts";

/**
 * The `runs/` directory doctor reads the dataset from: the caller's `--runs-dir=`, else the monorepo's own `runs/`,
 * else a refusal naming the directory and the flag (a11ign/a11ign#3767).
 *
 * `@a11ign/lab` owns the canonical `runs/` resolution (`packages/lab/src/dataset-paths.mjs`), but `lab` depends on
 * `worker-fleet`, so this package cannot import it without a cycle: the same computation, duplicated (and again in
 * `compare-workers.mjs`) rather than left cwd-anchored. From an INSTALLED package `../../../` is `node_modules`, so the
 * default is taken only when that directory is a checkout; a missing `runs/` inside one is normal (a fresh clone).
 *
 * @param argv the command's arguments, where `--runs-dir=` may be
 * @param baseDirectory the directory the command's module is in
 * @returns
 */
export function resolveRunsDirectory(argv: readonly string[], baseDirectory: string): string {
  const supplied = flagValue(argv, "runs-dir");
  if (supplied !== undefined) {
    if (existsSync(supplied)) return resolve(supplied);
    throw new Error(`doctor: --runs-dir=${supplied} does not exist. Pass --runs-dir=<the runs directory>.`);
  }
  const root = resolve(baseDirectory, "..", "..", "..");
  if (isMonorepoRoot(root)) return resolve(root, "runs");
  throw new Error(`doctor: no runs directory: ${root} is not a checkout (this is an installed package), so there is no runs/ `
    + "to default to. Pass --runs-dir=<the runs directory>.");
}
