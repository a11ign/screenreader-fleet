import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { WithExports } from "../doctor.types.ts";

/**
 * The `exports` targets of `packageDirectory` that are NOT on disk, or `null` when the package's manifest could not be
 * read or declares none -- "could not tell" and "missing" need opposite responses (investigate vs. rebuild), and a
 * lookup failure is never read as a clean answer.
 *
 * WHY EXISTENCE AND NOT FRESHNESS. This asked `tsc --build --dry` whether the package's outputs were current, and
 * a11ign builds `judge` with Rslib now (a11ign/a11ign#3580): its `tsconfig.json` is `noEmit`, so tsc has no output to
 * be up to date about and answered wrongly on every run (a11ign/a11ign#3810). Rslib writes no stamp of the source it
 * built from, and a timestamp comparison is the wrong first version this check once had (#256: `git checkout` moves
 * source mtimes with no content change, so every worktree would read stale the moment it switched branches). So what
 * is read is what Rslib's output actually IS: the files `exports` promises. A present but out-of-date `dist` is
 * therefore NOT caught here, and the check says "present", never "up to date".
 *
 * @param packageDirectory the package whose manifest and files are read
 * @returns
 */
export function missingExportTargets(packageDirectory: string): string[] | null {
  const manifest = readManifest(packageDirectory);
  if (manifest === undefined) return null;
  const targets = exportTargets((manifest as WithExports | null)?.exports);
  if (targets.length === 0) return null;
  return targets.filter((target) => !existsSync(resolve(packageDirectory, target)));
}

/**
 * The parsed `package.json`, or `undefined` (which no JSON text parses to) when it could not be read.
 *
 * @param packageDirectory where the manifest is
 */
function readManifest(packageDirectory: string): unknown {
  try {
    return JSON.parse(readFileSync(resolve(packageDirectory, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Every file a package's `exports` map points at, as paths relative to the package directory. Conditions nest
 * (`types`, `default`, `import`), so this walks the whole map rather than reading one key.
 *
 * @param exportsField the `exports` value, or one condition inside it
 * @returns
 */
function exportTargets(exportsField: unknown): string[] {
  if (typeof exportsField === "string") return [exportsField];
  if (exportsField === null || typeof exportsField !== "object") return [];
  return Object.values(exportsField).flatMap(exportTargets);
}

/**
 * Pure: which checkout root does a resolved `packages/<name>/dist/...` path belong to? Everything before
 * the first `/packages/` -- this repo's own, fixed layout, not a guess. `null` when the path does not look
 * like it, which a caller must treat as "could not tell", never as "this checkout".
 *
 * @param resolvedRealPath where the specifier really resolved to
 * @returns
 */
export function checkoutRootFor(resolvedRealPath: string): string | null {
  const index = resolvedRealPath.indexOf("/packages/");
  return index === -1 ? null : resolvedRealPath.slice(0, index);
}

/**
 * Pure: does `resolvedRealPath` (already realpath'd) live under `thisCheckoutRootReal` (also realpath'd)?
 * Both must be realpath'd BEFORE calling this, never inside it -- comparing a symlinked path against a
 * realpath'd root would report every worktree as foreign to itself, since a worktree's own files are
 * reached through no symlink while its `node_modules` is one.
 *
 * @param resolvedRealPath where the specifier really resolved to
 * @param thisCheckoutRootReal this checkout's real root
 * @returns
 */
export function resolvesToThisCheckout(resolvedRealPath: string, thisCheckoutRootReal: string): boolean {
  return resolvedRealPath === thisCheckoutRootReal
    || resolvedRealPath.startsWith(thisCheckoutRootReal.endsWith("/") ? thisCheckoutRootReal : `${thisCheckoutRootReal}/`);
}
