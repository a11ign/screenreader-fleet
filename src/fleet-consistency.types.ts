export type WithField = { field: string; };

/**
 * One field the guests disagree about, and the guests' values for it.
 *
 * Named once because it is produced by `fleetConsistency` and consumed by `describeMismatches`, and the
 * two had already drifted apart the moment either was annotated — `object` on one side against
 * `Record<string, unknown>` on the other, which typecheck caught in the test that calls them in sequence.
 * Two spellings of one shape is the duplication this repo names as its most expensive recurring defect,
 * and a typedef is the cheapest form of "delete a copy".
 */
export type Mismatch = { field: string; why: string; values: Record<string, unknown>; };

/**
 * Which fields the verdict is actually ABOUT -- #1997.
 *
 * `compared` NAMES the fields at least one guest reported a value for; `unchecked` names the ones that
 * drew a value from NOBODY. The second list exists because `check()` below skips an absent value, which
 * is right (a rolling deploy must not flag the guest it has not reached yet) and has a cost: a field no
 * guest reports contributes no values, `new Set([]).size > 1` is false, and it reads as agreement.
 * A field compared on nobody and a field equal on everybody produced the IDENTICAL verdict.
 *
 * Measured 2026-09-22T20:09Z on the live fleet, at the merge of #1953: nine fields at 10/10 guests and
 * `displayMode` at 0/10, and `fleet:status` printed `fleet CONSISTENT across 10 of 10 -- these workers
 * are interchangeable for capture`. The display was still not compared. Naming the two lists is what
 * lets a reader tell "they agree" from "nobody was asked".
 *
 * `coverage` IS THE SAME QUESTION WITHOUT THE THRESHOLD -- #2019. The two lists above are a PARTITION on
 * "did anybody report it", which answers 0-of-10 and says nothing about 1-of-10; `fleet:status` read the
 * second as agreement about ten guests on the strength of one. So every asked field also carries how many
 * of the asked guests actually reported it, and the verdict draws its own line. `compared`/`unchecked`
 * stay because they are what a caller greps for the REMEDY -- a field at 0 sends a reader to the field,
 * a field at k sends them to the boxes -- and `coverage` is the measurement both are derived from.
 */
export type FieldReporters = { field: string; reported: number; asked: number; };

export type FieldCoverage = { compared: string[]; unchecked: string[]; coverage: FieldReporters[]; };

/**
 * One reported-only field that has something to say, and WHICH thing it is saying — #2063.
 *
 * `drifted` is the guests giving more than one value; `unreported` is some or all of them giving none.
 * Two states rather than a boolean because the REMEDY differs and the report has to name it: drift sends
 * a reader to the provisioning pin, silence sends them to the worker deploy. Neither is a refusal.
 *
 * It carries `reported`/`asked` for the same reason `FieldReporters` does — a count is what lets a reader
 * tell 0 of 10 from 9 of 10 — and the values map for the reason `Mismatch` does: drift detected and not
 * located is not actionable.
 */
export type ReportedDrift = { field: string; why: string; values: Record<string, unknown>; reported: number; asked: number; state: "drifted" | "unreported"; };

/**
 * ONE FIELD READ ACROSS THE FLEET, before anybody decides what it means.
 *
 * Split out from `fleetConsistency` when the third channel arrived (#2063), because the READING and the
 * CONSEQUENCE are two things and only the second differs between the channels: `MUST_MATCH` turns a
 * reading into a mismatch and a coverage row, `REPORTED_ONLY` turns the same reading into a named drift
 * that gates nothing. One reader means the two channels cannot drift apart in how they compare — a
 * second copy of this loop is how a "reported-only" field would end up counted differently from a gating
 * one and nobody would know which was right.
 */
export type Guest = { worker: string; environment?: Record<string, unknown>; policy?: Record<string, unknown>; };

export type Reading = { field: string; why: string; values: Record<string, unknown>; reported: number; asked: number; };

export type FleetConsistencyResult = {
  consistent: boolean; mismatches: Mismatch[]; compared: number; fields: FieldCoverage;
  reportedOnly: ReportedDrift[];
};

export type GateOnResult = { mismatches: Mismatch[]; fields: FieldCoverage; };

export type ReadFieldOptions = {
  field: string; why: string; source: (guest: Guest) => Record<string, unknown> | undefined;
  key: string;
};

/** A field as read, with what it says on the reported-only channel: `null` when there is nothing to say. */
export type JudgedReading = Reading & { state: ReportedDrift["state"] | null; };

export type GuestBlock = { worker: string; block: Record<string, unknown> | undefined; };

export type CollectedBlock = { worker: string; block: Record<string, unknown>; };

export type GuestValue = { worker: string; value: unknown; };
