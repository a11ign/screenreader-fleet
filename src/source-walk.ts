// @ts-check
/**
 * Every source file under the repository root, so a guard can be written over what EXISTS rather than over a list.
 *
 * This repo's most expensive recurring shape is a check that only examines the places somebody already
 * thought of. Two instances are recorded in `budget-ladder.test.ts` alone: the worker-file list that let a
 * file deploy invisibly, and the ladder guard that read ONE hardcoded path and therefore could not see
 * `capture-real-pages.mjs` declaring 300 s against a 520 s hard timeout — inverted, on the client that
 * needed it most.
 *
 * Extracted here because there were about to be TWO copies of the walk: one for capture budgets and one for
 * `--worker` validation. A duplicated discovery is a discovery that drifts, which is the same defect one
 * level up.
 *
 * `dist` is excluded because it is build output of the very files being checked, so including it
 * double-counts and reports a stale copy as a violation after the source has been fixed. Test files are
 * excluded because a guard asserting on other guards' source is noise.
 *
 * Dot-directories are skipped, as `.gitignore` would, because this walk reads the FILESYSTEM and a test may
 * plant a transient one inside the repository (`corpus-backup.test.ts` does, as `.corpus-backup-mutation-*`,
 * so a copied script can resolve `node_modules`). Listing it and reading the file after the other test has
 * removed it failed `pnpm run verify` with ENOENT (#3337, after #2876 and #1919). No tracked source lives in
 * one, and a dot-directory is not a place a guard's population should come from.
 */
import { type Dirent, readdirSync, readFileSync } from "node:fs";
import { dirname,join } from "node:path";
import { fileURLToPath } from "node:url";

import type { SourceFilesOptions } from "./source-walk.types.ts";

/** The repository root, resolved from this module rather than from the caller's cwd. */
export const REPOSITORY = join(dirname(fileURLToPath(import.meta.url)), "..");

const SKIPPED_DIRECTORY = /^(node_modules|dist|\..*)$/;

/**
 * Every non-test source file under the repository root, as `[relativePath, source]`.
 *
 * @param [options] where to look
 * @param [options.root] the directory to walk; this repository's root when left out
 */
export function sourceFiles({ root = REPOSITORY }: SourceFilesOptions = {}): Array<[string, string]> {
  return sourcesUnder(root, root);
}

/** The files under `directory`, depth first, each read as the walk reaches it. Paths are told from `root`. */
function sourcesUnder(directory: string, root: string): Array<[string, string]> {
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries.flatMap((entry) => sourcesAt(join(directory, entry.name), entry, root));
}

/** The files `entry`, found at `path`, stands for: a directory's own, one source file, or none. Paths are told from `root`. */
function sourcesAt(path: string, entry: Dirent, root: string): Array<[string, string]> {
  if (entry.isDirectory()) return SKIPPED_DIRECTORY.test(entry.name) ? [] : sourcesUnder(path, root);
  const isSource = /\.(mjs|ts)$/.test(entry.name) && !entry.name.includes(".test.");
  return isSource ? [[path.slice(root.length + 1), readFileSync(path, "utf8")]] : [];
}
