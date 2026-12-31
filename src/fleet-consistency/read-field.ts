/** One field read across the fleet, before anybody decides what it means. */
import type { CollectedBlock, Guest, GuestBlock, GuestValue, ReadFieldOptions, Reading } from "../fleet-consistency.types.ts";

/**
 * One reader for the gating and the reported-only channels, so the two cannot drift apart in how they compare (#2063):
 * only what is done with a reading differs.
 *
 * The reporter count is counted on the guests, never read off `values` (#2019, #2018): `values` is keyed by worker name, and a
 * caller that supplies guests without one collapses every guest onto a single `undefined` key, as `capture-real-pages.mjs` does.
 *
 * A block this caller did not collect is a fact about the probe, not the fleet (`/health` carries no policy), so such a guest is
 * not asked: counting it would report a permanent gap on an axis nobody asked about.
 *
 * An absent value is not a mismatch: an older worker that does not report a field must not be flagged against newer ones.
 *
 * @param present the guests that carried anything to compare
 * @param ask the field to read; `ask.source` picks the block it lives in, not the value, so that "the guest did not report
 *   this field" can be told from "this caller never collected that block"
 */
export function readField(present: Guest[], ask: ReadFieldOptions): Reading {
  const { field, why, source, key } = ask;
  const asked = present.map((guest) => ({ worker: guest.worker, block: source(guest) })).filter(isCollected);
  const reported = asked.map(({ worker, block }) => ({ worker, value: valueAt(block, key) })).filter(isReported);
  const values: Record<string, unknown> = Object.fromEntries(reported.map(({ worker, value }) => [worker, value]));
  return { field, why, values, reported: reported.length, asked: asked.length };
}

function isCollected(guest: GuestBlock): guest is CollectedBlock {
  return guest.block !== undefined && guest.block !== null;
}

function isReported({ value }: GuestValue): boolean {
  return value !== undefined && value !== null;
}

/**
 * `a.b` is `block.a.b` (#5021: `edgeUpdaterGuard.state`, because the worker sends the guard's whole record and only its `state`
 * is comparable). A segment that is missing, `null` or not an object ends the walk at `undefined`, which reads as "not
 * reported": the same answer an older worker that sends nothing gets.
 *
 * @param block the block of one guest to walk into
 * @param key the dotted path of the value wanted
 */
function valueAt(block: Record<string, unknown>, key: string): unknown {
  let value: unknown = block;
  for (const segment of key.split(".")) value = propertyOf(value, segment);
  return value;
}

function propertyOf(value: unknown, name: string): unknown {
  if (value === undefined || value === null) return undefined;
  return (value as Record<string, unknown>)[name];
}
