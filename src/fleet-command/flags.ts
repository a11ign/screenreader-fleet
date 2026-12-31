/**
 * `fleet:env`'s own flag reader and flag check. The toolchain package has THE copy, and this cannot import it (#4680);
 * `fleet-env.test.ts` pins that the two reach the same verdict on every flag shape.
 */
import { compareCodeUnits } from "../lib/compare-code-units.ts";

const KNOWN_FLAGS = ["--list", "--inventory=", "--group-vars="];

const flagNameOf = (argument: string) => argument.split("=", 1)[0];

/**
 * `--name=value`'s value, or undefined; `.slice` rather than `split("=")` so a value holding its own `=` survives.
 *
 * @param argv the command's arguments
 * @param name the flag, without its dashes
 * @returns the first such flag's value
 */
export function flagValue(argv: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = argv.find((argument) => argument.startsWith(prefix));
  return hit === undefined ? undefined : hit.slice(prefix.length);
}

/**
 * Its output is `eval`-ed by a shell, so a wrong shape is executed rather than read. An unrecognised flag is otherwise
 * IGNORED, so it runs the default and reports success. Runs from `main()`, which is the CLI-entry path: importing this
 * module as a library never inspects the importer's flags.
 *
 * @param argv the command's arguments
 * @returns true when a flag is unknown, after naming each on stderr
 */
export function refuseUnknownFlags(argv: readonly string[]): boolean {
  const unknown = unknownFlagsOf(argv);
  if (unknown.length === 0) return false;
  for (const flag of unknown) process.stderr.write(`  npm run fleet:env: unknown flag ${flag}\n`);
  process.stderr.write(`  It takes: ${KNOWN_FLAGS.map(flagNameOf).toSorted(compareCodeUnits).join(" ")}\n`
    + "  Refusing rather than ignoring it: an ignored flag runs the default and reports success.\n");
  return true;
}

/**
 * The arguments that look like flags and are not among `fleet:env`'s own. A bare `--` is npm's separator, and a
 * single-dash letter IS a flag (`-e` was an ansible argument that went unrefused for a whole fleet operation, #4425).
 *
 * @param argv the command's arguments
 * @param known the flags the command takes
 * @returns each unknown flag's name
 */
export function unknownFlagsOf(argv: readonly string[], known: readonly string[] = KNOWN_FLAGS): string[] {
  const accepted = new Set(known.map(flagNameOf));
  return argv
    .filter((argument) => argument !== "--" && (argument.startsWith("--") || /^-[A-Za-z]/.test(argument)))
    .map(flagNameOf)
    .filter((name) => !accepted.has(name));
}
