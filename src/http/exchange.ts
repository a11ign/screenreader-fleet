/** One `node:http` exchange: the request, its deadline, its socket, and the answer collected from it. */
import { type ClientRequest, type IncomingMessage, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

import type { Exchange, OnResponse, RequestJsonResult, Settle } from "../worker-http.types.ts";

/**
 * Send the request and settle once: with the whole answer, or with the first failure.
 *
 * @param sent what to send, and how patiently
 * @param settle the promise to settle
 * @param settle.resolve given the answer
 * @param settle.reject given the failure
 */
export function exchange(sent: Exchange, { resolve, reject }: Settle): void {
  const settle: Settle = {
    resolve: (result) => { clearTimeout(deadline); resolve(result); },
    reject: (error) => { clearTimeout(deadline); reject(error); },
  };
  const request = openRequest(sent, (response) => readAnswer(response, settle));
  const deadline = startDeadline(request, sent);
  keepSocketAlive(request, sent.keepAliveDelayMs);
  request.on("error", settle.reject);
  if (sent.payload !== null) request.write(sent.payload);
  request.end();
}

/**
 * The request, over TLS when the address says so, not yet ended.
 *
 * @param sent what to send
 * @param sent.target the parsed address
 * @param sent.method the HTTP method
 * @param sent.payload the serialised body, or null
 * @param onResponse given the answer's headers and stream
 */
function openRequest({ target, method, payload }: Exchange, onResponse: OnResponse): ClientRequest {
  const send = target.protocol === "https:" ? httpsRequest : httpRequest;
  return send(target, { method, headers: requestHeaders(payload) }, onResponse);
}

/**
 * Our own deadline, because node:http has no equivalent of a total-request timeout: its `timeout` option
 * measures socket INACTIVITY, which a worker holding a connection open while NVDA reads a page never trips.
 * The message says "timed out" so the prose fallback in isTransient still classifies it, and the code says
 * so too for anything that prefers codes: recovery in this repo is keyed on CODES and never on message text
 * (`capture-faults.mjs`), so the field is load-bearing rather than decorative.
 *
 * @param request destroyed when the time is up
 * @param sent what was sent
 * @param sent.url named in the error
 * @param sent.timeoutMs how long the whole exchange may take
 */
function startDeadline(request: ClientRequest, { url, timeoutMs }: Exchange) {
  return setTimeout(() => {
    const error = (new Error(`Request to ${url} timed out after ${timeoutMs} ms`) as NodeJS.ErrnoException);
    error.code = "ETIMEDOUT";
    request.destroy(error);
  }, timeoutMs);
}

/**
 * KEEPALIVE, KEPT ON PRECAUTIONARY GROUNDS ONLY. ITS DIAGNOSIS WAS WRONG, AND THE REASON IS TOPOLOGY.
 *
 * The story attached to this was: a capture holds a connection SILENT for minutes, so NAT and Wi-Fi
 * power-save reap it as idle. It was argued from *High Performance Browser Networking* -- "Most mobile
 * carriers set a 5-30 minute NAT connection timeout" -- and that passage is about MOBILE CARRIERS AND
 * THE PUBLIC INTERNET.
 *
 * THIS IS A LAN. The control plane and every worker sit on the same /24; the route between them is
 * `link#14`, direct on the link layer with no gateway hop. NAT happens at the router on the
 * way OUT. There is no translation table between these hosts, so there is nothing here that a NAT
 * timeout could expire. The theory was inapplicable from the first line, and the mismatch went
 * unnoticed because the quotation fitted the SYMPTOM.
 *
 * The measurements agree, which is how it was caught rather than believed. Keepalive explicitly OFF,
 * ~26 s silent captures:
 *
 *     8 sequential on one box        0 lost
 *     15 across five boxes at once   0 lost    <- the exact condition the 9/40 was measured under
 *
 * 0 of 23. At the old 22% rate P(0 in 23) = 0.78^23 = 0.4%, so the rate really did change -- and these
 * trials ran WITHOUT the keepalive, so it is not shown to be why. Losses went 9/40 -> 0 when it landed
 * and nobody tested removing it: "a green result vouches for the mechanism", committed inside the work
 * that kept finding that trap elsewhere.
 *
 * So: the losses were REAL and their cause is UNKNOWN. NAT is excluded by topology; the worker's own
 * `keepAliveTimeout` and `requestTimeout` were excluded by measurement; the boxes' NIC power settings
 * were already correct. What is left is the Wi-Fi association itself or something transient, and this
 * comment will not guess again.
 *
 * Item A is unaffected and that is the useful part: the async path holds no long connection at all, so
 * it is immune whatever the mechanism was. A STRUCTURAL FIX DOES NOT DEPEND ON THE DIAGNOSIS BEING
 * RIGHT, which is the strongest argument there is for preferring one.
 *
 * Nagle is off too: it would batch the request itself; a capture POST is one small write followed by a wait,
 * so there is nothing to batch and delaying it only adds latency to the request that starts the work.
 *
 * @param request whose socket to set up
 * @param delayMs how long the socket idles before the first probe
 */
function keepSocketAlive(request: ClientRequest, delayMs: number) {
  request.on("socket", (socket) => {
    socket.setKeepAlive(true, delayMs);
    socket.setNoDelay(true);
  });
}

/**
 * The content length is explicit, so the worker never has to read a chunked body. Byte length, not character
 * count: a non-ASCII task string would otherwise under-declare and the worker would wait for bytes that never
 * arrive.
 *
 * @param payload the serialised body, or null
 */
function requestHeaders(payload: string | null) {
  if (payload === null) return { accept: "application/json" };
  return {
    accept: "application/json",
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  };
}

/**
 * Read the whole body of `response` and settle with it.
 *
 * @param response the answer as it arrives
 * @param settle told the result, or what broke while reading
 * @param settle.resolve given the result
 * @param settle.reject given what broke
 */
async function readAnswer(response: IncomingMessage, { resolve, reject }: Settle) {
  try {
    resolve(resultOf(response.statusCode, await collect(response)));
  } catch (error) {
    reject(error);
  }
}

/**
 * The result a caller sees. `?? 0` because node types `statusCode` optional -- it is set on every client
 * response, and a 0 would fall out of the 2xx range exactly as an absent one should, so the fallback cannot
 * change an answer.
 *
 * @param statusCode the response's status
 * @param text the whole body
 */
function resultOf(statusCode: number | undefined, text: string): RequestJsonResult {
  const status = statusCode ?? 0;
  return { status, ok: status >= 200 && status < 300, text, json: parse(text) };
}

/**
 * The body of `response` as one string.
 *
 * @param response the answer as it arrives
 */
function collect(response: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    response.setEncoding("utf8");
    response.on("data", (chunk: string) => { text += chunk; });
    response.on("end", () => resolve(text));
    response.on("error", reject);
  });
}

/**
 * Parsed JSON, or undefined — a worker error page is not a parse failure worth throwing over.
 *
 * @param text the body as sent
 */
function parse(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
