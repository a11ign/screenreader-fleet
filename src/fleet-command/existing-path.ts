/** Which file the command reads, and the refusal when it is not there. */
import { existsSync } from "node:fs";

import type { ExistingPathOptions } from "../fleet-env.types.ts";

/**
 * The supplied path, or the default, if the file is there.
 *
 * @param path one of the command's two files
 * @param path.flag the flag that supplies it
 * @param path.supplied the flag's value, if given
 * @param path.fallback the monorepo default
 * @returns the path that exists
 */
export function existingPath({ flag, supplied, fallback }: ExistingPathOptions): string {
  const path = supplied ?? fallback;
  if (existsSync(path)) return path;
  const origin = supplied === undefined ? "the monorepo layout this command defaults to has no such file" : "no such file";
  throw new Error(`fleet:env: ${path} does not exist (${origin}). Pass --${flag}=<file>.`);
}
