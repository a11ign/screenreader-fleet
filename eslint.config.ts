/** This repository's lint: `recommended-type-checked`, `ai`, `jsdoc` and `package-json` of @hey-proxie/clean-code-lint. No comment can turn a rule off. */
import cleanCode from "@hey-proxie/clean-code-lint";
import type { Linter } from "eslint";
import tseslint from "typescript-eslint";

/**
 * The commands, and the two modules they stop through. `unicorn/no-process-exit` knows a command by its `#!` line, which the build writes
 * (`rslib.config.ts`), because these files are also modules that tests and other programs import.
 */
const COMMANDS: Linter.Config = {
  files: ["src/check-worker-code.ts", "src/cli-flags.ts", "src/code-drift.ts", "src/compare-workers.ts", "src/doctor.ts"],
  rules: { "unicorn/no-process-exit": "off" },
};

/** The names other repositories import: `@a11ign/screenreader-fleet/fleet-env` and `/git-safe-env`. */
const PUBLISHED_NAMES: Linter.Config = {
  files: ["src/fleet-env*.ts", "src/git-safe-env*.ts"],
  rules: { "unicorn/name-replacements": ["error", { checkFilenames: false }] },
};

/** `src` holds one file for each entry of `exports` and `bin`, and the files other repositories read by path. Anything else goes in a folder. */
const PUBLISHED_FILES: Linter.Config = {
  files: ["src/*.ts"],
  rules: { "clean-code/max-files-per-directory": ["error", { max: 25 }] },
};

const config: Linter.Config[] = [
  { ignores: ["node_modules/**", "dist/**", "**/fixtures/**"] },
  { linterOptions: { noInlineConfig: true } },
  ...cleanCode.configs["recommended-type-checked"],
  ...cleanCode.configs.ai,
  ...cleanCode.configs.jsdoc,
  ...cleanCode.configs["package-json"],
  { files: ["**/*.ts"], languageOptions: { parser: tseslint.parser } },
  COMMANDS,
  PUBLISHED_NAMES,
  PUBLISHED_FILES,
];

export default config;
