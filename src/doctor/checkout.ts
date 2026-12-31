import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import type { CheckoutLayoutResult } from "../doctor.types.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../git-safe-env.ts";
import { advise } from "./recorder.ts";

/**
 * A checkout, not `node_modules`: the layout `../../../` from `src/` only means "the repo root" inside one.
 *
 * @param root the directory that would be the repo root
 */
export const isMonorepoRoot = (root: string) =>
  existsSync(resolve(root, "packages")) && existsSync(resolve(root, "package.json"));

/**
 * The checkout root three checks read, or `null` from an installed package (a11ign/a11ign#3784).
 *
 * `../../../` from `dist/` is the repo root in a checkout and `node_modules` when installed, where a check that reads it
 * reports on a directory that is not the machine's checkout and turns on that. The directory is INJECTED so a test can
 * stand in for either layout, as `runsDirFor`'s is.
 *
 * @param baseDirectory the directory the command's module is in
 * @returns
 */
export function checkoutLayout(baseDirectory: string): CheckoutLayoutResult {
  const root = resolve(baseDirectory, "..", "..", "..");
  return { root, checkout: isMonorepoRoot(root) };
}

/**
 * What a checkout-only check reports from an installed package: ADVISORY, naming the directory it declined to read.
 * Never `ok: false`, which would turn READY into NOT READY on a path it should not have read.
 *
 * @param names the checks that cannot run here
 * @param root the directory that is not a checkout
 */
export const notACheckout = (names: string[], root: string) => {
  for (const name of names) {
    advise(name, `n/a: installed package -- ${root} is not a checkout, so there is nothing here for this check to read`);
  }
};

/**
 * ", N commit(s) behind origin/main" or "" -- best-effort, and silently empty on any failure (not a git
 * checkout at all, no `origin/main`, `otherRoot` unknown). This is a NOTE on an already-advisory finding,
 * not itself a fact `doctor` promises; the resolution mismatch is reported either way.
 *
 * The git spawns use this package's one scrubber (`git-safe-env.ts`), so they cannot inherit GIT_DIR.
 *
 * @param otherRoot the other checkout, or `null` when it could not be told
 * @returns
 */
export function behindOriginMainNote(otherRoot: string | null): string {
  return otherRoot ? countBehindNote(otherRoot) : "";
}

function countBehindNote(otherRoot: string): string {
  try {
    const behindBy = execFileSync("git", ["rev-list", "--count", "HEAD..origin/main"],
      { cwd: otherRoot, encoding: "utf8", env: sandboxGitEnvironment() }).trim();
    return behindBy === "0" ? "" : `, ${behindBy} commit(s) behind origin/main`;
  } catch {
    return "";
  }
}
