/** The host vars that take a box out of the capture set: reading them, and attaching them to their hosts. */
import type { ApplyDeclarationsOptions, Declarations, Declared, Frame, Host, Parked, RefuseStrayOptions, WithLine, WithLineIndex } from "../fleet-env.types.ts";

/**
 * A host var declaring whether the host is in the CAPTURE SET. Absent means in: the default is unchanged, so
 * a host that says nothing needs no inventory edit.
 */
export const CAPTURE_KEY = "a11y_capture";
const CAPTURE_LINE = new RegExp(`^(\\s*)${CAPTURE_KEY}\\s*:\\s*(\\S+)\\s*$`);
const CAPTURE_SUSPECT = new RegExp(`${CAPTURE_KEY}\\s*:`);

/**
 * A host var marking a PARKED box (A11-825): out of the capture set until a person checks it, and still enrolled.
 * The accepted value is the one control's `fleet-parked.ts` accepts, date and reason as one quoted string.
 */
export const PARKED_KEY = "a11y_parked";
const PARKED_SUSPECT = new RegExp(`^\\s*${PARKED_KEY}\\s*:`);
const PARKED_LINE = new RegExp(`^\\s*${PARKED_KEY}\\s*:\\s*"(\\d{4}-\\d{2}-\\d{2}): ([^"]*[^"\\s])"\\s*(?:#.*)?$`);

/**
 * Record the line if it is one of these host vars.
 *
 * @param declarations what has been declared so far, changed in place
 * @param at the line, its index and the keys enclosing it
 * @returns false for any other line, which is left to the caller
 */
export function readDeclaration(declarations: Declarations, at: WithLineIndex): boolean {
  const { declared, parked } = declarations;
  if (PARKED_SUSPECT.test(at.line)) readParkedDeclaration(parked, at);
  else if (CAPTURE_SUSPECT.test(at.line)) readCaptureDeclaration(declared, at);
  else return false;
  return true;
}

/**
 * Record `a11y_parked` against the host whose var it is. A value that does not parse is refused: read as "not
 * parked" it would put a dead box back in the capture set.
 *
 * @param parked the marks by host name, changed in place
 * @param at where the line is
 * @param at.line the line that mentions the var
 * @param at.index its position in the file, from 0
 * @param at.stack the keys enclosing it
 */
function readParkedDeclaration(parked: Map<string, Parked & WithLine>, { line, index, stack }: WithLineIndex): void {
  const owner = ownerOf(stack, line.length - line.trimStart().length);
  const match = PARKED_LINE.exec(line);
  if (!match) {
    throw new Error(
      `inventory.yml:${index + 1} does not parse: ${line.trim()}\n`
      + `${PARKED_KEY} of ${owner} must be "<YYYY-MM-DD>: <reason>" in double quotes.`);
  }
  parked.set(owner, { since: match[1], reason: match[2], line: index + 1 });
}

/**
 * Record `a11y_capture: true|false` against the host whose var it is — the nearest enclosing key.
 *
 * Strict for the reason `fleet-env.ts` gives: `a11y_capture: no` or `"false"` that this reader took for "not
 * declared" would leave a cold host in the capture set, and a capture guard would then refuse the run
 * naming the wrong cause. Only the two literals are read; anything else names its line.
 *
 * @param declared the answers by host name, changed in place
 * @param at where the line is
 * @param at.line the line that mentions the var
 * @param at.index its position in the file, from 0
 * @param at.stack the keys enclosing it
 */
function readCaptureDeclaration(declared: Map<string, Declared>, { line, index, stack }: WithLineIndex): void {
  const match = CAPTURE_LINE.exec(line);
  const value = match?.[2];
  if (value !== "true" && value !== "false") {
    throw new Error(
      `inventory.yml:${index + 1} declares ${CAPTURE_KEY} but not as \`true\` or \`false\`: ${line.trim()}\n`
      + "This reader takes those two literals and nothing else, so a host is never left in or out of the "
      + "capture set by a spelling it did not understand.");
  }
  const owner = ownerOf(stack, (match as RegExpMatchArray)[1].length);
  declared.set(owner, { capture: value === "true", line: index + 1 });
}

/**
 * The nearest key enclosing a line at this indent: whose var the line is.
 *
 * @param stack the keys enclosing the line
 * @param indent the column the line starts at
 * @returns the key, or an empty string if nothing encloses it
 */
function ownerOf(stack: Frame[], indent: number): string {
  return stack.findLast((frame) => frame.indent < indent)?.key ?? "";
}

/**
 * Attach each declaration to its host, and refuse one that belongs to no host of the group.
 *
 * A declaration on a group or on a host in another group would otherwise be read and dropped, which is the
 * silent shape this module exists to refuse: somebody believes a machine is out of the capture set and it is
 * not.
 *
 * @param hosts the group's hosts, all still in the capture set
 * @param declarations what the file declared
 * @param declarations.declared the `a11y_capture` answers
 * @param declarations.parked the `a11y_parked` marks
 * @param declarations.group the worker group, named in a refusal
 * @returns the hosts with their declarations
 */
export function applyDeclarations(hosts: Host[], { declared, parked, group }: ApplyDeclarationsOptions): Host[] {
  const names = new Set(hosts.map((host) => host.name));
  refuseStray(declared, { key: CAPTURE_KEY, names, group });
  refuseStray(parked, { key: PARKED_KEY, names, group });
  return hosts.map((host) => {
    const capture = declared.get(host.name ?? "")?.capture ?? true;
    const mark = parked.get(host.name ?? "");
    return mark ? { ...host, capture, parked: { since: mark.since, reason: mark.reason } } : { ...host, capture };
  });
}

/**
 * Refuse a declaration whose owner is not a host of the group.
 *
 * @param declarations the declarations of one var, by owner
 * @param against what they are checked against
 * @param against.key the var's name, for the message
 * @param against.names the group's host names
 * @param against.group the worker group, for the message
 */
function refuseStray(declarations: Map<string, WithLine>, { key, names, group }: RefuseStrayOptions): void {
  for (const [owner, { line }] of declarations) {
    if (!names.has(owner)) {
      throw new Error(
        `inventory.yml:${line} declares ${key} on \`${owner}\`, which is not a host in ${group}.\n`
        + `Declare it directly under the host (\`${group}.hosts.<name>.${key}\`); it is not read anywhere else.`);
    }
  }
}
