/**
 * REFUSE A DEPLOY THAT WOULD SILENTLY INVALIDATE THE CORPUS.
 *
 * `CAPTURE_PROTOCOL_VERSION` is a capture-cache key. Shipping a change to it invalidates every cached
 * capture — `RECAPTURE_COST` below says how many a full re-run produces — and that is sometimes exactly
 * what you want. What must never happen is it going out without somebody deciding.
 *
 * **The guard existed and reached only the DEPRECATED path.** `deploy-worker.mjs` refuses without
 * `--allow-protocol-change`, and that script is `utmctl file push` against a VM UUID: it cannot reach a
 * bare-metal worker and fails immediately off macOS. Every box in `inventory.yml` is bare metal and
 * deploys through `fleet:deploy`, which had no such check. So the only live deploy path was the unguarded
 * one — this repo's signature defect (a remedy that reaches one call site when the behaviour reaches
 * several) with the remedy on the path nobody uses.
 *
 * **This asks the FLEET, not git, and that is the stronger question.** The UTM guard compares the working
 * tree against HEAD, which answers "did I commit the bump". Useful, and not the thing at risk: what
 * decides whether the cache survives is whether the version about to ship differs from the one the boxes
 * are *already serving*, because that is the version every cached capture was stamped under. Reading it
 * from `/health` also means the check shares no failure mode with the action — the deploy goes over SSH,
 * the verification over HTTP — which is this repo's rule after a hash-check that returned EMPTY whenever
 * the channel it used was broken, and read as a flaky tool rather than a failed deploy.
 */
import type { ProtocolVerdictOptions, ProtocolVerdictResult, ServedProtocolsResult } from "./protocol-guard.types.ts";
import { requestJson } from "./worker-http.ts";

/**
 * WHAT A FULL RECAPTURE COSTS, in the words the two deploy refusals print -- derived here and shown, not
 * retyped (#2244). The refusals printed 2,122, a count from 2026-07-26; on 2026-09-23 the cache held 4,500
 * captures across 1,715 cases.
 *
 * **The population is what a full RE-RUN produces, not what the cache holds.** A run captures each case
 * `manifest.json` lists, twice; the cache holds 4,500 captures because it also holds cases the manifest no
 * longer lists, and a protocol bump does not make those cost anything, since nothing will ask for them
 * again. So 1,715 x 2 = 3,430 is the price an operator is deciding on, and 4,500 is not.
 *
 * The inputs are `orchestrator`'s reading on the corpus host, 2026-09-23T14:26Z (#1561 comment
 * 5796655391), and are not re-measured here. This file cannot read the manifest -- the control host that
 * runs the guard does not have the corpus -- so the reading is dated in the message itself, where a stale
 * one is visible to the person who acts on it.
 *
 * **NO WALL-CLOCK.** This used to say "about four hours of fleet time". That was a rate times the 1,061-case
 * corpus of 2026-07-26 on a fleet of a size nothing in this file can read, and #2155 dropped its own estimates for the same
 * reason. The rate is what `npm run fleet:status` can show; the product is somebody's to time.
 */
const MANIFEST_CASES = 1715;
const CAPTURES_PER_CASE = 2;
export const RECAPTURE_COST =
  `${(MANIFEST_CASES * CAPTURES_PER_CASE).toLocaleString("en-US")} captures `
  + `(${MANIFEST_CASES.toLocaleString("en-US")} cases in manifest.json x ${CAPTURES_PER_CASE}, read `
  + "2026-09-23T14:26Z; how long that takes depends on the fleet, so time a run rather than trust a figure)";

/** How long a worker gets to answer `/health` before it counts as unreachable. */
const HEALTH_TIMEOUT_MS = 5000;

/**
 * Decide whether a deploy may proceed.
 *
 * @param options the two sides to compare
 * @param options.local the version this checkout would ship
 * @param options.served what each worker says it serves
 * @param options.allowed whether the change was asked for
 * @param options.source the file `local` was read from
 * @returns
 */
export function protocolVerdict({ local, served, allowed, source }: ProtocolVerdictOptions): ProtocolVerdictResult {
  if (local === null || local === undefined) return unreadableLocal(source);
  const reachable = served.filter((s) => s.protocol !== null && s.protocol !== undefined);
  if (reachable.length === 0) return { refuse: !allowed, message: noAnswerMessage(local) };
  const differing = reachable.filter((s) => String(s.protocol) !== String(local));
  if (differing.length === 0) return { refuse: false, message: "" };
  const detail = differing.map((s) => `    ${s.worker} serves ${s.protocol}`).join("\n");
  return allowed ? announcedChange(local, detail) : refusedChange(local, detail);
}

/**
 * The refusal when this checkout's version cannot be read. It NAMES THE FILE IT WAS GIVEN, never a hardcoded
 * one. This message said "from capture-core.mjs" while the caller had long since been pointed elsewhere, so
 * the one sentence a broken guard prints sent the reader to a file that was not the problem.
 *
 * @param source the file the version was to be read from
 */
function unreadableLocal(source?: string): ProtocolVerdictResult {
  return { refuse: true, message: `cannot read CAPTURE_PROTOCOL_VERSION from ${source ?? "the worker "
    + "source"}, so this deploy cannot say whether it would invalidate the corpus. That is a broken `
    + "guard, not a clean one." };
}

/**
 * EXAMINED NOTHING IS NOT AGREEMENT. If no worker answered, the guard has no opinion — and a guard with no
 * opinion that reports success is the `evidence:check` defect: it exited 0 saying "evidence unchanged" having
 * compared 2 of 48, because its own guard covered only `compared === 0` and called that "the extreme case
 * rather than a different one". Nothing here is the extreme case of that; it IS that.
 *
 * @param local the version this checkout would ship
 */
function noAnswerMessage(local: number | string): string {
  return "no worker answered /health, so nothing could say which "
    + `CAPTURE_PROTOCOL_VERSION the fleet is serving. Local is ${local}. Deploying blind could invalidate `
    + "every cached capture. Check `npm run fleet:status`, or pass --allow-protocol-change if you mean it.";
}

/**
 * The notice for a change that was asked for.
 *
 * @param local the version being deployed
 * @param detail one line per differing worker
 */
function announcedChange(local: number | string, detail: string): ProtocolVerdictResult {
  return { refuse: false, message: `\n  Deploying CAPTURE_PROTOCOL_VERSION ${local} as requested.\n${detail}\n`
    + "  Every cached capture becomes invalid and the next run recaptures all of them.\n" };
}

/**
 * The refusal for a change nobody asked for.
 *
 * @param local the version this checkout would ship
 * @param detail one line per differing worker
 */
function refusedChange(local: number | string, detail: string): ProtocolVerdictResult {
  return { refuse: true, message:
    `\nREFUSING TO DEPLOY: this checkout has CAPTURE_PROTOCOL_VERSION = ${local}, and the fleet does not.\n\n`
    + `${detail}\n\n`
    + "That value is a capture-cache key, so deploying it invalidates every cached capture and forces a\n"
    + `full recapture: ${RECAPTURE_COST}.\n\n`
    + "  If that is what you want:   npm run fleet:deploy -- --allow-protocol-change\n"
    + "  If it is not:               check what changed in packages/nvda-worker/src/capture-core.mjs\n" };
}

/**
 * Ask each worker which protocol it serves.
 *
 * A worker that cannot be reached reports `null` rather than being dropped, so the caller can tell "the
 * fleet agrees" from "we could not ask" — the distinction the verdict above turns on. Unreachable is a
 * VERDICT here, handled by `protocolVerdict`, not an error: swallowing it would be wrong only if nothing
 * downstream distinguished it, and something does.
 *
 * It asks through `requestJson`, not `fetch` -- the same worker JSON API this repo's own audit found
 * duplicated with its own timeout mechanism at several other call sites (worker-http.mjs's own header), and
 * this one is on the deploy-guard path: a swallowed truncation here would misreport a fleet mid-protocol-bump
 * as unreachable rather than as differing, silently weakening the one check standing between a deploy and an
 * unannounced cache wipe.
 *
 * The protocol is `?? null` and never `?? 0`: a worker predating the field has no opinion, and reading absence
 * as a number is the defect this project pays for most often. `response.json` is `undefined` rather than a
 * throw on unparseable JSON (requestJson's own contract), which `?.` already treats as "no opinion".
 *
 * @param urls the workers' base URLs
 * @returns
 */
export async function servedProtocols(urls: string[]): Promise<ServedProtocolsResult[]> {
  return Promise.all(urls.map(async (url) => {
    try {
      const response = await requestJson(`${url.replace(/\/$/, "")}/health`, { timeoutMs: HEALTH_TIMEOUT_MS });
      return { worker: url, protocol: response.json?.environment?.captureProtocol ?? null };
    } catch {
      return { worker: url, protocol: null };
    }
  }));
}
