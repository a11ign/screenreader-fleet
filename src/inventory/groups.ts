/** Which group each line of the inventory sits in, read from its indentation. */
import type { Frame } from "../fleet-env.types.ts";

/** A line that declares a host address, ignoring anything commented out. */
export const HOST_LINE = /^\s*ansible_host\s*:\s*(\S+)\s*$/;
/**
 * A mapping key, bare or quoted, with or without an inline value. Indentation is the only thing that says where it sits.
 * As in YAML, the colon that ends it is one followed by a space or the end of the line, so `box.lan:22:` is one key.
 */
const KEY_LINE = /^(\s*)("[^"]*"|'[^']*'|[A-Za-z0-9_][\w.:-]*?)\s*:(?=\s|$)/;
/** An anchor or a tag (`hosts: &boxes`) still opens the block below it. */
const NOTHING_AFTER_THE_KEY = /^\s*(?:[&!]\S+\s*)*(?:#.*)?$/;

/**
 * Which group each line of the inventory sits in, index-aligned with `text.split(/\r?\n/)`.
 *
 * Exported so there is ONE group implementation. `fleet-discover.mjs` has its own host reader with its own
 * regexes -- two readers of one file, which this repo's notes call its most expensive recurring shape -- and
 * when this module became group-aware that one did not, so `fleet:discover` probed the lab container on
 * :8765 and reported it "ASLEEP?". A phantom worker in the diagnostic instead of in the dispatch list is
 * still a phantom worker. Rather than teach a second parser about groups, both now ask this.
 *
 * @param text the inventory
 * @returns the group of each line, or undefined for a line in no group
 */
export function groupPerLine(text: string): Array<string | undefined> {
  const stack: Frame[] = [];
  return text.split(/\r?\n/).map((line) => {
    if (!isBlankOrComment(line) && !HOST_LINE.test(line)) descend(stack, line);
    return groupOf(stack.map((frame) => frame.key));
  });
}

/**
 * Whether a line says nothing to this reader.
 *
 * @param line one line of the inventory
 * @returns true for an empty line and for one that is only a comment
 */
export function isBlankOrComment(line: string): boolean {
  return !line.trim() || line.trimStart().startsWith("#");
}

/**
 * Track the YAML path by indentation — a stack, not a parser.
 *
 * Deliberately not a YAML library, for the reason `fleet-env.ts` gives about `ansible-inventory`: the control
 * plane must be able to read the fleet without installing anything. Indentation is sufficient because the
 * only question asked of the path is which group a host is in.
 *
 * Only a key that OPENS a block is part of the path. A parked box carries `a11y_parked: "<why>"` above its
 * `ansible_host` (`park.yml`), and as a frame that line named the box `a11y_parked`, which refused every
 * deploy (A11-813).
 *
 * @param stack the path so far, changed in place
 * @param line one line of the inventory
 */
export function descend(stack: Frame[], line: string): void {
  const match = KEY_LINE.exec(line);
  if (!match) return;
  const indent = match[1].length;
  while ((stack.at(-1)?.indent ?? -1) >= indent) stack.pop();
  if (NOTHING_AFTER_THE_KEY.test(line.slice(match[0].length))) stack.push({ indent, key: match[2].replaceAll(/^["']|["']$/g, "") });
}

/**
 * The group a host sits in: the key directly beneath `children`.
 *
 * Ansible nests as `all.children.<group>.hosts.<name>`, so the group is positional rather than something
 * to pattern-match on a name. Reading it from the path means a group added later needs no change here.
 *
 * @param path the keys enclosing a line, outermost first
 * @returns the group's name, or undefined outside `children`
 */
export function groupOf(path: Array<string | undefined>): string | undefined {
  const children = path.indexOf("children");
  return children === -1 ? undefined : path[children + 1];
}
