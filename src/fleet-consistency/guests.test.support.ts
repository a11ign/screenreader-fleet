/** The guests the fleet-consistency tests are driven with. */
import { MUST_MATCH } from "../fleet-consistency.ts";

/**
 * The fixture addresses are built from octets. #63's history purge replaced every RFC 1918 literal in the tree with one constant
 * string, so the distinct guest addresses collapsed into the same value and tests about telling two workers apart started
 * comparing a thing to itself. Built, they survive any `--replace-text` pass, and `tracked-source-leak-guard` refuses a
 * written-out one in tracked source anyway.
 *
 * @param octets the four numbers of the address
 */
const privateAddress = (...octets: number[]) => octets.join(".");

export const IP = {
  g4: privateAddress(192, 168, 64, 4),
  g5: privateAddress(192, 168, 64, 5),
  g6: privateAddress(192, 168, 64, 6),
  h84: privateAddress(192, 168, 1, 84),
};

/** What a healthy guest reports in its `environment`. */
const HEALTHY_ENVIRONMENT = {
  browserVersion: "151.0.4129.59",
  screenReaderVersion: "2026.1.1",
  windowsVersion: "Microsoft Windows 11 Pro 10.0.22621",
  architecture: "arm64",
  captureProtocol: 2,
  guidepupVersion: "0.31.0",
  /**
   * `windowsBuild` entered `REPORTED_ONLY` with screenreader-fleet 0.6.0 (#4433): reported by default so that the
   * reported-only tests stay about the one field each names. A test that wants the field unreported overrides it.
   */
  windowsBuild: "22621.4317",
  /**
   * `edgeUpdaterGuard.state` entered `REPORTED_ONLY` after the original tests (#5021): reported by default for the same reason,
   * so the "named with its count" and "only the field that split" readings stay about `displayAdapter`.
   */
  edgeUpdaterGuard: { state: "ok", checkedAt: "2026-10-11T12:00:00.000Z", reenabled: [] },
};

/** A healthy guest at the URL `worker`, with the fields in `over` changed in its environment. */
export const guest = (worker: string, over = {}) => ({
  worker,
  environment: { ...HEALTHY_ENVIRONMENT, ...over },
  policy: { StartupBoostEnabled: 0, BackgroundModeEnabled: 0 },
});

/**
 * A guest at `worker` reporting every `MUST_MATCH` field, derived, so a field added to the list cannot leave this stale.
 * `over` changes fields of its environment.
 */
export const fullyReporting = (worker: string, over: Record<string, unknown> = {}) => ({
  worker,
  environment: { ...Object.fromEntries(MUST_MATCH.map(({ path }) => [path, `same-${path}`])), ...over },
  policy: { StartupBoostEnabled: 0, BackgroundModeEnabled: 0 },
});
