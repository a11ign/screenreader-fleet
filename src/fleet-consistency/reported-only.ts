/** The fields that are compared and named but gate nothing. */

/**
 * THE THIRD CHANNEL: fields that are COMPARED AND NAMED, and that gate nothing — #2063.
 *
 * `MUST_MATCH` above is a capture gate in both its channels. A disagreement there sets `consistent:
 * false` and `capture-fleet-guard` exits 3; a field any compared guest fails to report lands in
 * `fields.coverage` and, since #2047, exits 3 as well. So a field that belongs in the REPORT but must not
 * refuse a run has nowhere to go in either — and adding it to one of them anyway is not a small
 * mis-filing: `displayAdapter` reads one value on nine guests and another on the tenth, one letter apart,
 * so a gate on it would refuse every capture on this fleet for ever.
 *
 * THIS CHANNEL IS A WAITING ROOM FOR SOME FIELDS AND A PERMANENT HOME FOR OTHERS, and the two must not be
 * confused. `nodeVersion` was the first kind: `ceo` ruled the order on #2063, 2026-09-23 — **report it,
 * then pin provisioning so the fleet converges, and only then may it join `MUST_MATCH`** — and #2170 is
 * that last step, taken once the fleet read one runtime on all ten guests. `displayAdapter` is the
 * second kind: the difference it reports is HARDWARE (`Intel(R) UHD Graphics 630` against
 * `Intel(R) HD Graphics 630` on one box), so no provisioning run converges it and it can never graduate
 * the way `nodeVersion` did. A field arriving here needs its exit named, or "not yet a gate" decays into
 * "never looked at again".
 *
 * So these fields are compared exactly as the gating ones are, and their drift is named on the verdict
 * line with each guest's value — but they contribute to NEITHER `mismatches` NOR `fields.coverage`, which
 * are the only two things any gate reads. A fleet differing on one of them is `consistent: true`.
 *
 * A field NOBODY reports is `unreported` here rather than silent, which is the same distinction #1997
 * drew for the gating fields: a field compared on nobody draws no values to disagree about and would
 * otherwise read exactly like a field every guest agrees on. It is the state `displayAdapter` sat in
 * until the worker carrying it was deployed on 2026-09-23, and the state any field added here starts in,
 * and it must be readable as such without refusing anything.
 */
export const REPORTED_ONLY = [
  {
    /**
     * `ceo`'s fold-in on #2063. It is not the driver version, which `ceo` ruled on #1567 does not split the fleet. A permanent
     * resident: one guest reads different Intel hardware by one letter, so no provisioning run can converge it.
     */
    path: "displayAdapter", why: "the adapter is what decides whether a pinned display mode can be held " +
      "at all -- on 2026-09-22 workers 7-11 were on Microsoft's Basic Display Adapter and captured at " +
      "640x480 under a `provisionRevision` identical to their peers' (#1955); the pinned Intel driver " +
      "install resolved that, and all ten read an Intel adapter at CM_PROB_NONE on 2026-09-23. NOT a " +
      "gate, and no longer because nobody reports it: 10 of 10 guests report it since " +
      "2026-09-23T18:02Z, reading `Intel(R) UHD Graphics 630` on nine and `Intel(R) HD Graphics 630` " +
      "on one as of 2026-09-23. That single letter is a real hardware difference rather than a driver " +
      "fallback, so no provisioning run can converge it and a gate would refuse that guest for ever " +
      "(#2063, reading on #2170)" },
  {
    /**
     * A separate field because `windowsVersion` is a capture-cache-key input: appending the revision to it would invalidate every
     * cached capture. The exit: it graduates to `MUST_MATCH` once the fleet reads one value (#4405): report, converge, then gate. Until a
     * worker carrying it is deployed it reads `unreported` on every box.
     */
    path: "windowsBuild", why: "two boxes one cumulative update apart share a `windowsVersion` and are not the " +
      "same Windows; the revision (`CurrentBuild.UBR`) is what tells them apart. NOT a gate yet: it graduates " +
      "to MUST_MATCH once the fleet reads one value (#4433, #4405)" },
  {
    /**
     * The worker runs unelevated and cannot read the updater's tasks, so it reports the elevated guard task's record (#5021). Only
     * `state` is compared: `checkedAt` differs on every box by construction. A waiting room like `windowsBuild`: not a gate while workers
     * carrying the field are still being deployed (#4405).
     */
    path: "edgeUpdaterGuard.state", why: "a box whose Edge updater came back is one auto-update away from a " +
      "different browser than its peers: the guard task re-disables it every 15 minutes and records what it had to " +
      "change, and `stale` or `absent` is a guard that is not running or not yet provisioned. NOT a gate yet: " +
      "reported until the fleet's workers carry the field and the guard (#5021, #4405)" },
];
