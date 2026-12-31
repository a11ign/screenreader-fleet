import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import type { DistributionLookup, SpecifierResolution } from "../doctor.types.ts";
import { behindOriginMainNote, checkoutLayout, notACheckout } from "./checkout.ts";
import { checkoutRootFor, missingExportTargets, resolvesToThisCheckout } from "./distribution-targets.ts";
import { addCheck as add, advise } from "./recorder.ts";

const SPECIFIER = "@a11ign/judge/rules";

/**
 * WHOSE dist a cross-package import actually resolves to, and is IT stale (#256) -- both computed from
 * the exact SPECIFIER a real import site in this repo uses, never the bare package name. CLAUDE.md's own
 * recorded lesson: "resolving @a11ign/judge does not prove @a11ign/judge/rules came from your
 * tree" -- a package can export subpaths from elsewhere, so resolving the root proves nothing about a
 * subpath. `@a11ign/judge/rules` is a real specifier this repo imports
 * (`packages/lab/scripts/score-rules.ts` and others), not a synthetic probe.
 *
 * ADVISORY, never a hard failure -- same reasoning as `isolation`: a worktree resolving to the
 * primary's dist can still run every command correctly today, and a doctor that refused READY over an
 * environmental fact would be ignored, which is how a guard gets switched off. It is reported every run
 * so a stale answer is a known condition, not a silent one.
 *
 * @param lookup where to look from
 * @param lookup.baseDirectory the directory the command's module is in
 * @param lookup.from the URL the specifier is resolved from
 */
export function checkDistribution({ baseDirectory, from }: DistributionLookup) {
  const { root: thisCheckoutRoot, checkout } = checkoutLayout(baseDirectory);
  if (!checkout) return notACheckout(["dist-resolution", "dist-freshness"], thisCheckoutRoot);
  const resolution = resolveSpecifier(from);
  if ("failure" in resolution) {
    return advise("dist-resolution", `could not resolve ${SPECIFIER} to check whose dist it comes from -- `
      + resolution.failure, "pnpm run build");
  }
  reportResolution(resolution.path, thisCheckoutRoot);
  reportFreshness(checkoutRootFor(resolution.path) ?? thisCheckoutRoot);
}

function resolveSpecifier(from: string): SpecifierResolution {
  try {
    return { path: realpathSync(createRequire(from).resolve(SPECIFIER)) };
  } catch (error) {
    return { failure: (error as Error).message };
  }
}

function reportResolution(resolvedRealPath: string, thisCheckoutRoot: string) {
  if (resolvesToThisCheckout(resolvedRealPath, realpathSync(thisCheckoutRoot))) {
    add("dist-resolution", true, `${SPECIFIER} resolves to this checkout's own dist`);
  } else {
    const behindNote = behindOriginMainNote(checkoutRootFor(resolvedRealPath));
    advise("dist-resolution", `${SPECIFIER} resolves to ${resolvedRealPath} (NOT this checkout${behindNote})`,
      "pnpm run primary:update && pnpm run build   # if that is the primary checkout");
  }
}

/**
 * THE HALF A RESOLUTION CHECK ALONE MISSES: resolving to your OWN tree is no protection if your own dist was
 * never built -- so this reads whichever checkout the specifier ACTUALLY resolved to, not always this one.
 * Existence of the `exports` targets, not freshness: see `missingExportTargets`.
 *
 * @param distributionRoot the checkout the specifier resolved into
 */
function reportFreshness(distributionRoot: string) {
  const judgeDirectory = resolve(distributionRoot, "packages/judge");
  const missing = missingExportTargets(judgeDirectory);
  if (missing === null) {
    return advise("dist-freshness", `could not read the exports of ${judgeDirectory}/package.json to see whether its dist is built`,
      "pnpm run build");
  }
  reportMissing(missing, distributionRoot);
}

function reportMissing(missing: string[], distributionRoot: string) {
  if (missing.length === 0) {
    return add("dist-freshness", true, `every exports target of packages/judge under ${distributionRoot} is present (existence only: Rslib leaves no stamp to read freshness from)`);
  }
  advise("dist-freshness", `packages/judge under ${distributionRoot} is missing ${missing.length} exports target(s): ${missing.join(", ")}`,
    "pnpm run build   # in that checkout");
}
