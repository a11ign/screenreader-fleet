import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Whether `root` is a checkout, not `node_modules`: the layout `../../../` from a command's module only means "the repo root" inside one.
 *
 * @param root the directory that would be the repo root
 */
export const isMonorepoRoot = (root: string) =>
  existsSync(resolve(root, "packages")) && existsSync(resolve(root, "package.json"));
