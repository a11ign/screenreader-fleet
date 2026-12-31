/** Where `worker:compare` writes its report. */
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { flagValue } from "../cli-flags.ts";
import type { OutDirectoryForOptions } from "../compare-workers.types.ts";

/** Whether `root` is a checkout, not `node_modules`: the layout `../../../` from the command only means "the repo root" inside one. */
const isMonorepoRoot = (root: string) =>
  existsSync(resolve(root, "packages")) && existsSync(resolve(root, "package.json"));

/**
 * Where the report is written: under the caller's `--runs-dir=`, else the monorepo's own `runs/`, else a refusal naming
 * the directory and the flag (a11ign/a11ign#3767).
 *
 * Resolved from the command's own module, never the cwd -- same reason as `doctor.mjs`'s `runsDirFor`, which this duplicates because
 * this package cannot import `@a11ign/lab`'s canonical `runs/` resolution without a dependency cycle. From an INSTALLED
 * package `../../../` is `node_modules`, so the default would write the report under the dependency. A supplied
 * directory need not exist: the report's own `mkdirSync` makes it, which is what asking for one means.
 * `baseDirectory` is INJECTED so a test can stand in for either layout.
 *
 * @param where what to read
 * @param where.argv the arguments that may carry `--runs-dir=`
 * @param where.baseDirectory the directory of the command's module
 */
export function outDirectoryFor({ argv, baseDirectory }: OutDirectoryForOptions): string {
  const supplied = flagValue(argv, "runs-dir");
  if (supplied === "") throw new Error("worker:compare: --runs-dir= is empty. Pass --runs-dir=<the runs directory>.");
  if (supplied !== undefined) return resolve(supplied, "worker-compare");
  const root = resolve(baseDirectory, "..", "..", "..");
  if (isMonorepoRoot(root)) return resolve(root, "runs", "worker-compare");
  throw new Error(`worker:compare: no runs directory: ${root} is not a checkout (this is an installed package), so there is `
    + "no runs/ to write worker-compare/ under. Pass --runs-dir=<the runs directory>.");
}
