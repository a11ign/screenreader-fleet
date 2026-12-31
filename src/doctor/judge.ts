import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import type { ResolutionFailure, ScorerLookup } from "../doctor.types.ts";
import { addCheck as add } from "./recorder.ts";

/**
 * Can the judge this run will use actually score?
 *
 * The default is `local`, mirroring judge.ts's deliberately: a doctor that disagrees with the thing it
 * inspects is worse than no doctor. It was once "codex", a backend judge.ts does not offer, so the normal
 * case (JUDGE_BACKEND unset) told the operator to install a tool the product cannot use.
 *
 * `||`, not `??`: an env var set to the EMPTY string is how CI passes "unset", and `??` only defaults on
 * nullish — so an empty JUDGE_BACKEND matched no backend and reported a typo that nobody made.
 *
 * An unknown backend is refused rather than reported on — the same rule action.yml applies, because a typo
 * must not quietly change which judge assessed the page.
 *
 * @param from a path or file URL to resolve `@a11ign/judge` from
 */
export async function checkJudgeBackend(from: string) {
  const backend = (process.env.JUDGE_BACKEND || "local").toLowerCase();
  if (backend === "local") return checkLocalScorer(from);
  if (backend === "anthropic" || backend === "openai") return checkRemoteBackend(backend);
  add("judge", false, `backend=${backend} is not one of local, anthropic, openai`,
    "unset JUDGE_BACKEND to use the default local scorer");
}

/**
 * An install that skips peers leaves judge out; sending the operator to install the scorer would be the wrong
 * fix. And a scorer that cannot be resolved is "could not ASK", which is not "the weights are missing": the
 * message names what failed to resolve.
 *
 * @param from a path or file URL to resolve `@a11ign/judge` from
 */
async function checkLocalScorer(from: string) {
  const unresolved = judgeResolutionFailure(from);
  if (unresolved !== undefined) return reportUnresolvedJudge(unresolved.message);
  const lookup = await lookUpWeights(from);
  if ("failure" in lookup) {
    return add("judge", false, `backend=local, but @a11ign/scorer could not be resolved from @a11ign/judge: ${lookup.failure}`,
      "install @a11ign/scorer (a peer dependency of @a11ign/judge) beside @a11ign/judge");
  }
  reportWeights(lookup.weights);
}

function judgeResolutionFailure(from: string): ResolutionFailure | undefined {
  try {
    judgeEntryFrom(from);
    return undefined;
  } catch (error) {
    return { message: (error as Error).message };
  }
}

function reportUnresolvedJudge(message: string) {
  add("judge", false, `backend=local, but @a11ign/judge could not be resolved: ${message}`,
    "install @a11ign/judge (an optional peer of @a11ign/screenreader-fleet, needed for JUDGE_BACKEND=local) beside @a11ign/screenreader-fleet");
}

async function lookUpWeights(from: string): Promise<ScorerLookup> {
  try {
    return { weights: await scorerWeightsFrom(from) };
  } catch (error) {
    return { failure: (error as Error).message };
  }
}

function reportWeights(weights: string) {
  const isPresent = existsSync(weights);
  add("judge", isPresent,
    isPresent ? "backend=local, trained scorer present" : "backend=local, but the trained scorer is missing",
    `expected weights at ${weights} (where @a11ign/scorer says they are) — reinstall @a11ign/scorer`);
}

function checkRemoteBackend(backend: "anthropic" | "openai") {
  const key = backend === "anthropic" ? "ANTHROPIC_API_KEY" : "JUDGE_BASE_URL";
  const value = process.env[key];
  add("judge", Boolean(value), `backend=${backend}`, `export ${key}=...`);
}

/**
 * The real path of `@a11ign/judge` as `from` resolves it. Judge is this package's optional PEER
 * (a11ign/a11ign ADR 0048, A11-776), so it may be absent.
 *
 * @param from a path or file URL to resolve from
 */
function judgeEntryFrom(from: string): string {
  return realpathSync(createRequire(from).resolve("@a11ign/judge"));
}

/**
 * Where the trained scorer's weights are, asked of `@a11ign/scorer` itself (a11ign/a11ign#3784).
 *
 * This was `../../scorer/models/...` from this package: the monorepo layout, which from an installed package points into
 * `node_modules/@a11ign/` and answers "missing" under pnpm, where the scorer sits beside `@a11ign/judge` in the store and
 * not beside this package. The scorer is a PEER of the judge, so it is resolved FROM the judge's real path, the one place
 * both layouts agree it is reachable, and its own `scorerPaths()` says where its weights are ("the weights are the API").
 *
 * @param from a path or file URL to resolve `@a11ign/judge` from
 * @returns
 */
export async function scorerWeightsFrom(from: string): Promise<string> {
  const judgeEntry = judgeEntryFrom(from);
  const scorerEntry = realpathSync(createRequire(judgeEntry).resolve("@a11ign/scorer"));
  const { scorerPaths } = await import(pathToFileURL(scorerEntry).href);
  return scorerPaths().weights;
}
