// @ts-check
/**
 * HTTP to a capture worker, on a connection that may stay silent for ten minutes.
 *
 * ## Why this is not `fetch`
 *
 * Node's global `fetch` is undici, and undici caps the wait for RESPONSE HEADERS at 300 s
 * (`headersTimeout`). `AbortSignal.timeout()` does not govern it — it is a separate mechanism, settable
 * only through a dispatcher. Measured on Node v24.7.0 against a server that withheld headers for 310 s:
 *
 *     global fetch  + AbortSignal.timeout(560s) : THREW — TypeError: fetch failed :: UND_ERR_HEADERS_TIMEOUT
 *     node:http request                         : SURVIVED — got 200
 *
 * That cap lands squarely inside this project's own budget ladder. `capture-pure.mjs` set a 420 s sweep
 * budget inside a 520 s hard timeout, deliberately raised so that "a real page was sampled not validated",
 * and the three clients then declared 560 s, 560 s and 320 s. Every one of those numbers is above 300 s, so
 * the effective ceiling was undici's — not any constant in this repo.
 *
 * The failure is silent and it destroys evidence. The worker writes its status and body together at the END
 * of a capture (`send(res, 200, {...})`), so headers arrive last; a capture that takes 301 s therefore has
 * its socket torn down by the CLIENT at the moment it finishes, and the worker writes a completed capture
 * into a dead socket. The host sees `fetch failed`, classifies it transient, and retries — paying another
 * full capture to reach the same cliff. Three such pages in a row on one worker trips `shouldEvictWorker`
 * and removes a machine that was never faulty.
 *
 * `cli.ts` had the diagnosis exactly right in a comment — it names `UND_ERR_HEADERS_TIMEOUT` and the ~300 s
 * cap — and then raised an `AbortSignal`, which governs a different mechanism. This repo's own "a comment
 * that names an ambiguity, above code that resolves it by assumption", one step worse: the comment named
 * the mechanism and the code still addressed another one.
 *
 * ## Why not an undici dispatcher
 *
 * `undici` is not a dependency here, and installing it would not help by itself: the standalone package
 * keeps its own global dispatcher, so `setGlobalDispatcher` does not reach Node's built-in `fetch`. Using
 * it would mean importing undici's `fetch` too. `node:http` is in core, has no client-side headers cap at
 * all, and gives us one explicit deadline over the whole exchange instead of three interacting ones.
 *
 * ## Errors carry a CODE
 *
 * `node:http` reports `error.code` (`ECONNREFUSED`, `EHOSTUNREACH`, `ECONNRESET`) where `fetch` collapsed
 * everything into `TypeError: fetch failed`. That is strictly better — `capture-faults.mjs` records what
 * matching on prose costs — but it is a behaviour change the retry logic has to know about, so
 * `isTransient` now keys on those codes. `EHOSTUNREACH` matters most: it is how a bare-metal worker's NIC
 * waking from selective suspend presents, and under `fetch` it was transient only by accident, because the
 * wrapper said "fetch failed".
 */
import { exchange } from "./http/exchange.ts";
import type { RequestJsonOptions, RequestJsonResult } from "./worker-http.types.ts";

export { assertWorkerUrl } from "./http/worker-address.ts";

/**
 * How long a CLIENT should wait for a capture. One definition, because five had drifted.
 *
 * It must exceed the worker's own hard timeout (`CAPTURE_HARD_TIMEOUT_DEFAULT_MS`, 720 s since A11-1071,
 * 520 s before) or the client gives up first, and a capture the worker would have completed is reported as a
 * client failure. Five
 * clients sat at 300 s -- `compare-workers`, `bench-capture`, `evidence-check`, `repeat-capture` and
 * `capture-real-pages` -- against that 520 s. On the generated corpus nothing noticed, because a 1,338-byte
 * page finishes in seconds. On REAL pages it silently dropped whatever used its budget, biasing the
 * real-page corpus toward small simple pages: precisely the axis that corpus exists to add.
 *
 * 560,000 -> 620,000 on architecture-audit.md §14.5: `runCapture` (server.mjs) spends up to
 * `DESKTOP_PREPARE_TIMEOUT_MS` (60 s) clearing the desktop BEFORE the hard-timeout-wrapped capture attempt
 * even starts, sequentially rather than overlapping it -- so the true worst case a worker can legitimately
 * take is 60 s + 520 s = 580 s, not 520 s alone. The old 560 s ceiling sat BELOW that, so a real page that
 * used the full prepare budget and the full capture budget was killed by the CLIENT first and reported as
 * a client failure for work the worker would have finished -- the exact shape this constant already exists
 * to prevent, one rung further out. 620,000 keeps the same 40 s margin above the new true worst case that
 * the original 560,000 kept above 520,000. `budget-ladder.test.ts` asserts the full sequence, not only the
 * capture attempt inside it.
 *
 * 620,000 -> 820,000 (A11-1071): the worker's hard timeout rose to 720 s, so that a Tab walk of 150 stops fits
 * after the capture's budget. With the 60 s of desktop preparation the longest answer is now 780 s, and the same
 * 40 s margin stands above it.
 *
 * Deliberately NOT imported from `@a11ign/screenreader-worker`: this package runs on macOS and Linux and must
 * not depend on a win32-only one. `budget-ladder.test.ts` enforces the relationship instead, over every
 * client it DISCOVERS rather than a list -- which is how the 300 s clients stayed invisible while a guard
 * for exactly this existed and read one hardcoded path.
 *
 * `DATASET_CAPTURE_TIMEOUT_MS` still overrides it in the dataset runner, which is the only client that
 * wants a per-run ceiling.
 */
export const CAPTURE_CLIENT_TIMEOUT_MS = 820_000;

/**
 * How long a capture's silent connection may idle before the OS proves it is still there.
 *
 * 15 s, and RAISING IT TO 60 s WAS TRIED AND REVERTED — by this file's own test, which refuses a delay
 * above ~30 s because common NAT idle timeouts start there.
 *
 * The reasoning for raising it was that the async path removed the long-lived connection, so nothing needs
 * an aggressive value. That is true of the async path and FALSE of the `A11Y_SYNC_CAPTURE` escape hatch,
 * which still holds one socket silent for a whole capture. At 60 s the first probe would fire after the
 * reap, so the hatch would be unprotected while the constant looked deliberate — a guard weakened for a
 * reason that did not cover the case it exists for.
 *
 * It stays aggressive until item D explains why THIS path reaps in seconds when the literature says
 * minutes. An unexplained number is not a solved problem.
 *
 * EXPORTED so its test can key on the exact value. Node's own HTTP SERVER calls `setKeepAlive(true, 5000)`
 * on every socket it accepts, so a test that merely looked for "keepalive with a plausible delay" matched
 * the server's call and passed with this hook DELETED — found by mutation, not by reading.
 */
export const KEEPALIVE_DELAY_MS = 15_000;

/**
 * One request, with a single deadline covering connect, headers and body.
 *
 * @param url the full address to ask
 * @param [options] how to ask
 * @param options.method the HTTP method
 * @param options.body sent as JSON when given
 * @param options.timeoutMs the deadline over the whole exchange
 * @returns `json` is a JSON body off the wire, and every caller reads named fields from it -- `body.error`,
 *   `body.fault`, `health.busy`, `body.transcript`. Its type names those fields without verifying them. The
 *   SHAPE that matters is checked where it is defined: `capture-core`'s `Capture` typedef, and the worker's
 *   own `/health` contract.
 */
export function requestJson(url: string, { method = "GET", body, timeoutMs = 30_000 }: RequestJsonOptions = {}): Promise<RequestJsonResult> {
  const target = new URL(url);
  const payload = body === undefined ? null : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    exchange({ url, target, method, payload, timeoutMs, keepAliveDelayMs: KEEPALIVE_DELAY_MS }, { resolve, reject });
  });
}
