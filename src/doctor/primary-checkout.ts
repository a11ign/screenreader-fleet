import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";

import type { CheckoutState } from "../doctor.types.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../git-safe-env.ts";
import { checkoutLayout, notACheckout } from "./checkout.ts";
import { addCheck as add, advise } from "./recorder.ts";

/**
 * IS THIS CHECKOUT MARKED AS THE PRIMARY, and does that match what it looks like?
 *
 * The primary-checkout guards (`pre-commit`, `post-checkout`) are OPT-IN as of #198: they fire only where
 * `git config --local a11y.primaryCheckout` is `true`. That is the correct default — inferring it from
 * `.git` being a directory made the hook fire on the lab, which is an ordinary clone, and broke every
 * `lab:job -e ref=<branch>`.
 *
 * But an opt-in guard nobody can find the switch for is an OFF guard, and "unmarked" must not read the
 * same as "safe". So this reports the state on every run rather than only when something is wrong — the
 * `isolation` check takes the same shape for the same reason: a debt that is reported every run is
 * a known one, and a debt reported never is a forgotten one.
 *
 * ADVISORY, never a hard failure. `doctor` exits 0 when a RUN can proceed, and an unmarked checkout can
 * run perfectly well — it is the fleet-driving machine's protection that is missing, not its capability.
 * A doctor that refused READY over this would be ignored, which is how a guard gets switched off.
 *
 * It does not GUESS which machine deserves the mark. `doctor` runs on laptops, worktrees, the lab and CI,
 * and telling four of those five to mark themselves would be the #198 defect wearing an advisory's
 * clothes. It states what is true and names the command; the operator decides.
 *
 * A linked worktree's `.git` is a FILE (`gitdir: ...`) and it SHARES `.git/config` with the repository it
 * was created from -- so the mark alone reads true inside every worktree off a marked primary. Both
 * conditions, exactly as `scripts/git-hooks/lib/is-primary-checkout.sh` requires them; a doctor that
 * disagreed with the hook it reports on would be worse than silent.
 *
 * @param baseDirectory the directory the command's module is in
 */
export function checkPrimaryCheckout(baseDirectory: string) {
  const { root, checkout } = checkoutLayout(baseDirectory);
  if (!checkout) return notACheckout(["primary checkout"], root);
  reportCheckout({ isLinked: isLinkedWorktree(root), isMarked: isMarkedPrimary(root) });
}

function reportCheckout({ isLinked, isMarked }: CheckoutState) {
  if (isLinked) {
    return add("primary checkout", true,
      "a linked worktree — never the primary, whatever the shared .git/config says");
  }
  if (isMarked) return reportMarked();
  reportUnmarked();
}

function reportMarked() {
  add("primary checkout", true,
    "MARKED — pre-commit refuses commits here and post-checkout keeps it detached at origin/main");
}

function reportUnmarked() {
  advise("primary checkout",
    "not marked, so the primary-checkout guards are INERT here. Correct for the lab, a worker or a "
    + "colleague's clone; wrong for the machine that drives the fleet.",
    "pnpm run primary:mark -- --set   (only on the fleet-driving checkout — see docs/primary-checkout.md)");
}

/**
 * A linked worktree's `.git` is a FILE; an absent one is neither, and neither is the primary.
 *
 * @param root the checkout to look in
 */
function isLinkedWorktree(root: string): boolean {
  try {
    return !statSync(resolve(root, ".git")).isDirectory();
  } catch {
    return false;
  }
}

/**
 * `git config --get` exits 1 on an absent key: not marked, not an error.
 *
 * @param root the checkout whose local config is read
 */
function isMarkedPrimary(root: string): boolean {
  try {
    return execFileSync("git", ["config", "--local", "--get", "a11y.primaryCheckout"],
      { cwd: root, encoding: "utf8", env: sandboxGitEnvironment() }).trim() === "true";
  } catch {
    return false;
  }
}
