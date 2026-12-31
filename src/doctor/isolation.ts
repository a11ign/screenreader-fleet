import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

import { checkoutLayout, notACheckout } from "./checkout.ts";
import { controlPlaneIsolation } from "./control-plane-isolation.ts";
import { addCheck as add, advise } from "./recorder.ts";

/**
 * IS THE FLEET KEY SITTING NEXT TO 100 MB OF PACKAGES NOBODY AUDITED? — ADR 0012, checked rather than
 * asserted.
 *
 * Found on 2026-08-29 to be violated on BOTH machines the ADR is about: the control plane carried 56 MB
 * and 121 packages beside the key, and this laptop carries 103 MB beside the same key plus the lab key.
 * The document was accurate about the intent and described a system that did not exist — which is worse
 * than no document, because it is read as a guarantee.
 *
 * Reported by `doctor` because that is the command whose whole promise is that every check names its own
 * fix, and because a check nobody runs is one this repo has learned not to write.
 *
 * A workspace is a checkout with sources, which is what makes "delete node_modules" the wrong advice here
 * and the right advice on a control plane. It is always true past the installed-package guard.
 *
 * NOT a hard failure: this machine cannot do its job without the key today, and a doctor that refuses to
 * say READY over an architectural debt would simply be ignored. It is reported every run so it stays
 * visible, which is the difference between a known debt and a forgotten one.
 *
 * @param baseDirectory the directory the command's module is in
 */
export function checkIsolation(baseDirectory: string) {
  const { root, checkout } = checkoutLayout(baseDirectory);
  if (!checkout) return notACheckout(["isolation"], root);
  const hasFleetKey = existsSync(fleetKeyPath());
  const hasNodeModules = existsSync(resolve(root, "node_modules"));
  const verdict = controlPlaneIsolation({ hasNodeModules, hasFleetKey, isWorkspace: checkout });
  if (!verdict.violated) return add("isolation", true, verdict.why);
  advise("isolation", verdict.why,
    "docs/control-plane-plan.md L3 — drive the control plane rather than holding its keys");
}

/**
 * `~` is a SHELL expansion, not a filesystem one: `existsSync("~/.ssh/...")` is always false, which would
 * make this guard report every machine as compliant. The silent-pass failure mode, in the guard written
 * because a document silently passed.
 */
function fleetKeyPath(): string {
  const raw = process.env.A11Y_SSH_KEY || "~/.ssh/a11y-witness_ed25519";
  return raw.startsWith("~/") ? resolve(homedir(), raw.slice(2)) : raw;
}
