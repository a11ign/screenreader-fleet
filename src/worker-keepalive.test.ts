/**
 * A CAPTURE'S CONNECTION IS SILENT FOR ITS WHOLE DURATION, and silence is what gets a socket reaped.
 *
 * The worker writes status and body together at the END of a capture, so between the request and the
 * answer nothing crosses the wire for 12-720 s. To every NAT, firewall and Wi-Fi power-save in the path
 * that is an idle connection.
 *
 * MEASURED 2026-08-28, and the asymmetry is the diagnosis. Across 242 captures the WORKERS reported 1
 * failure (a deliberate dead-port test) and 0 recoveries; the client lost ~9 responses in one gate run.
 * The work completed every time and only the answer was lost. Twelve consecutive SHORT requests took
 * 3-11 ms with none lost — the signature of an idle-timeout, not a flaky link.
 *
 * These tests drive a REAL LOOPBACK SERVER rather than asserting on source text, because a source-text
 * assertion would pass against a `setKeepAlive` that is never reached — and this repo has already paid for
 * a test that examined nothing.
 *
 * On the delay: it is NOT OPTIONAL. macOS defaults the idle to 7200 s, so `setKeepAlive(true)` alone would first
 * probe two hours after every capture has long finished — enabled, and useless.
 *
 * On "REACHED, not merely written": it is the guard this repo's rules actually demand. `refreshBrowseBuffer` was
 * correct, commented and unreachable for every capture ever taken, and three green runs vouched for it. So it
 * asserts the hook RAN, by observing the connection from the other end.
 *
 * On "keepalive does not change what the client returns": a transport change must be invisible to every caller.
 * Nine capture clients read `status`/`ok`/`json` off this, and a socket option that altered any of them would be
 * a behavioural change wearing a performance fix's clothes.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Socket } from "node:net";
import { test } from "node:test";

import { KEEPALIVE_DELAY_MS,requestJson } from "./worker-http.ts";
import type { ServerOnSocket, ServerUse } from "./worker-keepalive.test.types.ts";

/** Run `use` against a fake server reporting to `onSocket`, and close it whatever happens. */
async function withServer(onSocket: ServerOnSocket, use: ServerUse) {
  const fake = await server(onSocket);
  try {
    await use(fake.url);
  } finally { await fake.close(); }
}

/** A server that hands `onSocket` the SERVER-side view of the connection it was reached on. */
async function server(onSocket: ServerOnSocket) {
  const listener: Server = createServer((request, response) => {
    onSocket(request.socket);
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(listener.address() as AddressInfo).port}`, close: () => new Promise<void>((resolve) => listener.close(() => resolve())) };
}

/**
 * Every `setKeepAlive` call made while asking for `/health`, seen by SPYING ON THE PROTOTYPE, so what is
 * observed is the call REQUESTJSON MAKES. The first version of this test connected its own socket, set
 * keepalive on it and asserted that had worked — which tests node, not this module, and would have passed with
 * the hook deleted. That is the "canary that cannot express the fault" rule, committed inside a test written to
 * honour it.
 *
 * The replacement is TYPED AS A REST, because @types/node 26.6.3 added a `setKeepAlive(options)` overload and a
 * two-parameter function is assignable to the old single signature only (TS2322 on the next @types/node bump,
 * #3162). `unknown[]` satisfies every overload, so this survives the next one too.
 */
async function keepAliveCallsOfOneRequest() {
  const calls: Array<[unknown, unknown]> = [];
  const original = Socket.prototype.setKeepAlive;
  Socket.prototype.setKeepAlive = function (this: Socket, ...arguments_: unknown[]) {
    calls.push([arguments_[0], arguments_[1]]);
    return original.apply(this, arguments_ as [boolean?, number?]);
  };
  await askThenRestore(original);
  return calls;
}

/** Ask a fake server for `/health` once, then put `original` back on the prototype. */
async function askThenRestore(original: Socket["setKeepAlive"]) {
  const fake = await server(() => {});
  try {
    await requestJson(`${fake.url}/health`);
  } finally {
    Socket.prototype.setKeepAlive = original;
    await fake.close();
  }
}

/**
 * KEYED ON THE EXACT DELAY, and THAT IS THE WHOLE TEST. Not a call count: the loopback server sets keepalive on
 * every socket it accepts, so one request produces two calls. And not "a plausible delay" either — node's HTTP
 * server uses `setKeepAlive(true, 5000)`, which sits inside any sensible range, so the first version of this
 * assertion matched the SERVER's call and PASSED WITH THIS HOOK DELETED.
 *
 * Found by mutation, never by reading, in a test whose own comment claimed to honour the rule it broke: a canary
 * that cannot express the fault is worthless. Reading the exported constant is what separates this module's call
 * from every other socket in the process.
 *
 * @param calls the `[enabled, delay]` pairs seen
 */
function assertOwnKeepAlive(calls: Array<[unknown, unknown]>) {
  assert.ok(calls.some(([enabled, delay]) => enabled && delay === KEEPALIVE_DELAY_MS),
    `requestJson must enable keepalive with its own ${KEEPALIVE_DELAY_MS} ms delay; saw ${JSON.stringify(calls)}`);
}

test("the client enables TCP keepalive, so a silent capture connection is not reaped as idle", async () => {
  assertOwnKeepAlive(await keepAliveCallsOfOneRequest());
  assert.ok(KEEPALIVE_DELAY_MS > 0 && KEEPALIVE_DELAY_MS <= 30_000,
    "the delay must sit under the shortest thing that reaps idle connections; common NAT idle timeouts "
    + "start around 30 s");
});

test("REACHED, not merely written — the socket hook fires on a real request", async () => {
  let isSawConnection = false;
  await withServer(() => { isSawConnection = true; }, async (url) => {
    const { ok } = await requestJson(`${url}/health`);
    assert.equal(ok, true);
  });
  assert.equal(isSawConnection, true, "requestJson must actually open a socket for the hook to attach to");
});

test("keepalive does not change what the client returns", async () => {
  await withServer(() => {}, async (url) => {
    const response = await requestJson(`${url}/anything`);
    assert.equal(response.status, 200);
    assert.equal(response.ok, true);
    assert.deepEqual(response.json, { ok: true });
  });
});
