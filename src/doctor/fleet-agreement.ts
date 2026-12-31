import type { Coverage, FleetAgreementLineOptions, ProbedWorker } from "../doctor.types.ts";
import { describeMismatches, fleetConsistency } from "../fleet-consistency.ts";
import type { Mismatch } from "../fleet-consistency.types.ts";
import { addCheck as add } from "./recorder.ts";

/**
 * Are the guests interchangeable?
 *
 * The pool assumes so: cases go to whichever worker is free, the cache lets any guest reuse another's
 * evidence, and a good/bad pair is only comparable because both halves came from equivalent machines.
 * Two real divergences happened in one day -- Edge auto-updated on one guest while the others stayed
 * behind, and StartupBoostEnabled read 1 on two guests and 0 on a third -- and BOTH were caught by a
 * human reading a console by eye. That is not a detection mechanism.
 *
 * Never a FAIL. A run on slightly mismatched guests is worse than one on matched guests and far better
 * than no run, and a diagnostic must not be the thing that takes the pool offline.
 *
 * @param probed every worker asked, with what it answered
 * @param configured how many are in the fleet
 */
export function checkFleetConsistency(probed: ProbedWorker[], configured: number) {
  const guests = probed.flatMap(({ url, health }) =>
    (health ? { worker: url, environment: health.environment, policy: undefined } : []));
  const { consistent, mismatches, fields } = fleetConsistency(guests);
  if (guests.length < 2) return;
  if (consistent) {
    add("fleet", true, fleetAgreementLine({ agreeing: guests.length, configured, fields }));
    return;
  }
  reportInconsistent(mismatches);
}

/**
 * The remedy NAMES THE FIELDS THAT DIFFER, derived from the mismatches, and that is the same fix as the
 * agreement line below: it used to retype "browser, screen reader, OS and protocol" too, so a fleet split
 * on `displayMode` was told to go and align four fields that already matched.
 *
 * @param mismatches the fields the guests disagree on
 */
function reportInconsistent(mismatches: Mismatch[]) {
  add("fleet", true, `INCONSISTENT — ${describeMismatches(mismatches).join("; ")}`,
    "re-provision the odd one out so every worker reports the same "
    + mismatches.map((mismatch) => mismatch.field).join(", "));
}

/**
 * The agreement sentence, with WHICH FIELDS AGREED DERIVED rather than retyped — #1997.
 *
 * "OF N CONFIGURED", because agreement among a SUBSET is not agreement. Unreachable guests are skipped
 * by the caller — correctly, that check is not their business — so without the denominator "3 guests
 * agree" reads as a whole fleet on a fleet of five, which is the examined-nothing shape one step in from
 * zero.
 *
 * NO COUNTS SUPPLIED IS A CANNOT-ASK, NOT A PASS — `fleet:status` takes the same line on the same shape. A
 * caller carrying the pre-#2019 `fields` has answered "did anybody report each field" and not "how many",
 * so it cannot rule out the 1-of-3 case; falling back to `compared` here would restore the sentence this
 * function exists to stop making, and nothing would say so.
 *
 * AND THE FIELD NAMES ARE NOT TYPED HERE. This line used to read "agree on browser, screen reader, OS
 * and protocol": four names, by hand, beside a `MUST_MATCH` that has ten. `guidepupVersion`,
 * `architecture`, `browserProfile`, `screenReaderSettings`, `provisionRevision` and `displayMode` were
 * all compared and none of them was mentioned, and the remediation string repeated the same four — so
 * the sentence had been making a POSITIVE, false claim about its own scope since the fifth field was
 * added, and no test could notice because nothing tied the words to the list. A sentence enumerating
 * what a machine compared is a second copy of that machine's predicate; derived, it cannot go stale.
 *
 * `fleet:status` says nothing about field coverage and this said something untrue about it, which is why
 * #1997's fix has to reach both. Never a FAIL either way: a mismatched pool is worse than a matched one
 * and far better than no pool, and a diagnostic must not be the thing that takes the fleet offline.
 *
 * AND THE LIST IS WHAT EVERY COMPARED GUEST REPORTED, NOT WHAT ANY ONE OF THEM DID — #2034, carrying
 * #2019's ruling into the second of the two commands #1997 named. `fields.compared` is TRUE-IF-ANYBODY,
 * so a field ONE guest of three reported was named inside a list introduced by the words "guests agree
 * on", and the reporter count contradicting it sat in the same return value. Measured 2026-09-22 at
 * #2033's head: `coverage: {"field":"displayMode","reported":1,"asked":3}` beside `3 of 3 guests agree
 * on 10 compared field(s) (..., displayMode)`. One guest's display was read. Naming it is worse than
 * counting it, because the naming is what #1997 added to make the sentence actionable.
 *
 * THREE FACTS, THREE SENTENCES, and that split is #2019's ruling rather than a style choice: `N of N`
 * is agreement, `k of N` is *some boxes did not report it* and sends a reader to the BOXES, `0 of N` is
 * *nobody could be asked* and sends them to the FIELD. Collapsing the middle one into either of the
 * outer two is the defect this fixes in one direction and #1997's in the other.
 *
 * DERIVED FROM `coverage`, AND NOT FROM `compared`/`unchecked` — the same call `fleet:status` makes
 * (`fieldCoverageGap`, #2019). The two lists are that same measurement thresholded at "anybody", so
 * reading the whole case off one and the partial case off the other gives one fact two sources that can
 * disagree. The lists stay in the return value, where a caller greps them for the remedy.
 *
 * @param options the counts and the fields
 * @param options.agreeing how many guests agreed
 * @param options.configured how many are in the fleet
 * @param options.fields what was compared, and by how many guests
 * @returns
 */
export function fleetAgreementLine({ agreeing, configured, fields }: FleetAgreementLineOptions): string {
  const rest = agreeing < configured ? " — the rest could not be asked" : "";
  const counted = `${agreeing} of ${configured} guests agree`;
  const { coverage } = fields;
  if (coverage === undefined) {
    return `${counted}, and no field coverage was supplied, so WHICH `
      + `fields were compared, and by HOW MANY guests, was never asked${rest}`;
  }
  return counted + coverageClauses(coverage, rest);
}

/**
 * The half of the sentence that is read off the counts: the fields everybody reported, then the gaps.
 *
 * @param coverage how many guests reported each field
 * @param rest what to say about the guests that could not be asked
 */
function coverageClauses(coverage: Coverage[], rest: string): string {
  const whole = coverage.filter(({ reported, asked }) => reported === asked).map(({ field }) => field);
  const named = whole.length === 0 ? "" : ` (${whole.join(", ")})`;
  const gaps = [partialClause(coverage), uncheckedClause(coverage)].filter((clause) => clause !== "");
  return ` on ${whole.length} of ${coverage.length} field(s)${named}${rest}${gaps.join("")}`;
}

/**
 * "it"/"them" for a clause that names a list, so one gap does not read as a plural.
 *
 * @param count how many the clause names
 */
const itOrThem = (count: number) => (count === 1 ? "it" : "them");

/**
 * #2034's clause: the fields SOME compared guests reported and others did not, each with its `k of N`.
 *
 * NAMED WITH ITS COUNT, never counted — the same choice `fleet:status`' `partialClause` makes, and for
 * the same reason #1997 gave for naming the zero case. "1 field was partly reported" sends a reader back
 * to `doctor`; "displayMode (1 of 3 reported it)" tells them two boxes owe an answer, which is the
 * finding — either the converge did not reach them, or their probe for the field failed (#1953).
 *
 * @param coverage how many guests reported each field
 * @returns empty when no field is partly reported
 */
function partialClause(coverage: Coverage[]): string {
  const partial = coverage.filter(({ reported, asked }) => reported > 0 && reported < asked);
  if (partial.length === 0) return "";
  const named = partial.map(({ field, reported, asked }) => `${field} (${reported} of ${asked} reported it)`);
  return `; reported by only SOME of the compared guests, so agreement says nothing about `
    + `${itOrThem(partial.length)}: ${named.join(", ")}`;
}

/**
 * #1997's clause: the fields asked of everybody and answered by nobody.
 *
 * NAMED, not counted: "one field was not compared" sends a reader back to doctor, and "displayMode was
 * not compared" sends them to the deploy that would report it.
 *
 * @param coverage how many guests reported each field
 * @returns empty when every asked field drew at least one value
 */
function uncheckedClause(coverage: Coverage[]): string {
  const unchecked = coverage.filter(({ reported }) => reported === 0).map(({ field }) => field);
  if (unchecked.length === 0) return "";
  return `; NOT compared on any guest, so agreement says nothing about ${itOrThem(unchecked.length)}: `
    + unchecked.join(", ");
}
