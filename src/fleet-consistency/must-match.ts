/** The fields a capture run is gated on: a disagreement on any of these refuses the run. */

/**
 * Fields that must match across the fleet, and why each one matters.
 *
 * `workerCode` is absent on purpose: it changes when a comment changes, and the deploy tooling already
 * verifies it against the checkout. Flagging it here would cry wolf on every reworded line.
 */
export const MUST_MATCH = [
  { path: "browserVersion", why: "Edge renders and announces differently across releases; it is in the cache key" },
  { path: "screenReaderVersion", why: "NVDA's wording changes between releases; it is in the cache key" },
  { path: "guidepupVersion", why: "guidepup parses NVDA's speech before we see it — 0.29.2 emitted an " +
      "intermittent U+FFFC where 0.31.0 emits a consistent empty segment, for the same page" },
  { path: "windowsVersion", why: "a second OS image would blend two corpora into one" },
  { path: "architecture", why: "ARM64 and x64 guests are not interchangeable evidence" },
  { path: "captureProtocol", why: "a guest on an older protocol produces evidence that means something else" },
  { path: "browserProfile", why: "a COLD browser profile is not the same evidence as a warm one: a fresh " +
      "`--user-data-dir` shows Edge's first-run surface, which NVDA's quick-nav escapes into and records " +
      "as phantom page content, and a learning profile is what drove the U+FFFC artefact from 3% to 31% " +
      "of affected captures. Two guests on different profiles are not interchangeable, and it is in the " +
      "cache key for the same reason. `adopted` on both sides means both predate the stamp, which is a " +
      "match rather than an unknown" },
  { path: "screenReaderSettings", why: "a guest capturing with `reportLanguage` off is blind to 3.1.2 and " +
      "one with it on is not — the same page yields different transcripts, so the two are not " +
      "interchangeable evidence. It is in the cache key for the same reason" },
  {
    /**
     * A cache key that was not compared is the worst combination: the field records what the guest really has (NVDA's config, Edge's
     * policies, ForegroundLockTimeout), so a split fleet produced two evidence populations and the cache merely stopped hitting, which reads as
     * ordinary churn. Re-provision the pool together.
     */
    path: "provisionRevision", why: "a re-provisioned guest has different NVDA/Edge configuration, and " +
      "it is already a cache key -- a split fleet shows up only as unexplained cache misses" },
  {
    /**
     * Added after `fleet:status` called 10 of 10 interchangeable over five guests at 1024x768 and five at 640x480 (#1953, #1567,
     * #1955). `provisionRevision` does not cover it: that stamp records which provisioning ran, not what it achieved, so a guest whose display
     * driver install failed still gets the new stamp. A stamp cannot fail closed on a thing it does not read.
     */
    path: "displayMode", why: "a guest capturing on a 640x480 desktop and one on 1024x768 are not " +
      "interchangeable evidence: the window is what a real display holds (#1561), and a page's CSS can " +
      "hide content below a width -- metoffice hides its h1 under 1280px. NOT a cache key: adding one " +
      "invalidates every cached capture, which is a separate and far more expensive decision than making " +
      "this sentence honest" },
  {
    /**
     * The pin, not the desktop `displayMode` reports (#1561): a guest on pre-pin code asks Edge for nothing and gets
     * `--start-maximized` under the same `captureProtocol`, so a rolling deploy would split the corpus in silence. Unlike `displayMode` it is a
     * cache key (`environmentKey`), on purpose: the pinned window makes the width a property of the capture rather than of the box.
     */
    path: "windowSize", why: "a capture taken in a pinned 1024x768 window and one taken maximized on " +
      "whatever the desktop gave are not interchangeable evidence -- a page's CSS can hide content below " +
      "a width, and metoffice hides its h1 under 1280px. It is in the cache key (#1561), so a split " +
      "fleet also writes two evidence populations" },
  {
    /**
     * The third step of `ceo`'s ruling on #2063: report it, pin provisioning (`worker_node_version` in the worker role) so the
     * fleet converges, and only then gate (#2170). The precondition was a `/health` reading and not `provisionRevision`: after a clean
     * provision three of five upgraded guests still reported the old runtime, because `/health` reports the running process (which writes the
     * corpus records) and only the deploy's restart moved them.
     */
    path: "nodeVersion", why: "the guest's Node runtime is recorded into every corpus record " +
      "(`export-screenreader-dataset.mjs`), so two guests on different runtimes write two populations " +
      "into one corpus and a good/bad pair can straddle them -- the comparison that pair exists to make " +
      "then carries a runtime difference nobody asked for. NOT a cache key: adding one invalidates every " +
      "capture stamped before it, which is the same separate and far more expensive decision " +
      "`displayMode` two entries up records" },
];

/** Edge policy values every guest must agree on, checked separately because they come from /diagnostics. */
export const POLICY_MUST_MATCH = ["StartupBoostEnabled", "BackgroundModeEnabled"];
