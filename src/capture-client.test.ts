/**
 * A capture survives a lost socket — for every client, not just the corpus runner.
 *
 * The worker has stored completed captures under a caller-chosen id for months. TEN lab modules POST to
 * `/capture` and exactly ONE used the recovery, which is this repo's most expensive recurring shape:
 * a remedy applied at one call site when the behaviour reaches several.
 *
 * Measured cost on 2026-08-28: three `gate:stability` canaries lost to `FAILED read ETIMEDOUT` across two
 * runs — three different pages on three different boxes, so it is the transport and not either. Every one
 * of those captures had COMPLETED and was sitting in the worker's store.
 *
 * THE TESTS BELOW DRIVE `sync: true` DELIBERATELY. That path is no longer the default — it is the escape
 * hatch — but it is still reachable, and an escape hatch nobody tests is one that fails at the moment it is
 * reached for. The async path, which is what ships, is exercised in `capture-async.test.ts`.
 */
import assert from "node:assert/strict";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mock,test } from "node:test";

import { captureTolerantly, recoverCapture } from "./capture-client.ts";
import type { AnswerResponse, BodyResult, WorkerHandler, WorkerUse } from "./capture-client.types.ts";

/** Run `use` against a fake worker answering with `handler`, and close it whatever happens. */
async function withWorker(handler: WorkerHandler, use: WorkerUse) {
  const fake = await worker(handler);
  try {
    await use(fake.url);
  } finally { await fake.close(); }
}

/** A worker that behaves however `handler` says, so the client is driven rather than described. */
async function worker(handler: WorkerHandler) {
  const server: Server = createServer((request, response) => {
    let received = "";
    request.on("data", (chunk) => { received += chunk; });
    request.on("end", () => handler(request.url ?? "", response, received));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** The parsed body of the worker's `result`. One narrow reader, rather than an `any` cast at every assertion. */
const body = (result: BodyResult) => result.json as Record<string, unknown>;

const json = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
};

/** A worker whose `/capture` socket dies, and which then has `stored` to give back. */
const droppingThePost = (stored: AnswerResponse): WorkerHandler => (url, response) => {
  if (url === "/capture") { response.destroy(); return; }
  stored(response);
};

/** A worker holding the finished capture whose first response never arrived. */
const holdingTheCapture = droppingThePost((response) => json(response, 200, { transcript: ["x"] }));

/** Echoes the id it was given, and records each route in `seen`. */
function echoingInto(seen: string[]): WorkerHandler {
  return (url, response, received) => {
    seen.push(url);
    json(response, 200, { transcript: ["ok"], captureId: JSON.parse(received).captureId });
  };
}

test("a clean capture posts once and carries the caller's captureId", async () => {
  const seen: string[] = [];
  await withWorker(echoingInto(seen), async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" }, sync: true });
    assert.equal(result.recovered, false);
    assert.deepEqual(seen, ["/capture"], "no recovery request when nothing was lost");
    assert.ok(body(result).captureId, "the id must reach the worker, or nothing can be recovered");
  });
});

/**
 * The worker finishes the capture and then the socket dies. Re-capturing would pay 12-720 s again for work that
 * is already done and stored.
 */
function finishingThenDroppingTheSocket() {
  let posts = 0;
  const drop = droppingThePost((response) => json(response, 200, { transcript: ["the original response"] }));
  const handler: WorkerHandler = (url, response, received) => {
    if (url === "/capture") posts += 1;
    drop(url, response, received);
  };
  return { handler, posts: () => posts };
}

test("A DROPPED RESPONSE IS RECOVERED, NOT RE-CAPTURED — the whole point", async () => {
  const fake = finishingThenDroppingTheSocket();
  await withWorker(fake.handler, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" }, sync: true });
    assert.equal(result.recovered, true);
    assert.deepEqual(body(result).transcript, ["the original response"]);
    assert.equal(fake.posts(), 1, "recovering must not also re-capture — that would pay for it twice");
  });
});

test("`recovered` travels with the result, so a transport fault cannot hide as a clean attempt", async () => {
  await withWorker(holdingTheCapture, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" }, sync: true });
    assert.equal(result.recovered, true,
      "a caller measuring the transport needs to know this cost a round trip, not a capture");
  });
});

/** A worker that drops the first POST and kept nothing of it. */
function keepingNothing() {
  let posts = 0;
  const answerPost = (response: ServerResponse) => {
    posts += 1;
    if (posts === 1) { response.destroy(); return; }
    json(response, 200, { transcript: ["second attempt"] });
  };
  const handler: WorkerHandler = (url, response) => {
    if (url === "/capture") return answerPost(response);
    json(response, 404, { error: "unknown captureId" });
  };
  return { handler, posts: () => posts };
}

test("NOTHING KEPT means capture again — a 404 is not an error, it is 'never heard of it'", async () => {
  const fake = keepingNothing();
  await withWorker(fake.handler, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" }, sync: true });
    assert.equal(result.recovered, false);
    assert.equal(fake.posts(), 2, "an older worker that kept nothing must fall back to capturing");
    assert.deepEqual(body(result).transcript, ["second attempt"]);
  });
});

/**
 * 500 is the worker's own diagnosis. Losing it replaces a diagnosis with silence, which this project has
 * repeatedly misread as a dead machine.
 */
const holdingAFailure = droppingThePost((response) =>
  json(response, 500, { error: "NVDA is running but not speaking", fault: "screen-reader-mute" }));

test("A RECOVERED FAILURE KEEPS ITS FAULT CODE, rather than becoming 'no answer'", async () => {
  await withWorker(holdingAFailure, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" }, sync: true });
    assert.equal(result.status, 500);
    assert.equal(body(result).fault, "screen-reader-mute",
      "the caller's own classification must see the fault, exactly as on the original response");
  });
});

test("STILL RUNNING is not recoverable and is not 'never heard of it'", async () => {
  await withWorker((url, response) => json(response, 202, { state: "running" }), async (url) => {
    assert.equal(await recoverCapture(url, "an-id"), null,
      "202 means wait or re-issue — it must not be returned as a completed capture");
  });
});

/**
 * An HTTP 500 on the FIRST attempt resolves rather than rejects, so it reaches the caller untouched and no
 * recovery is attempted. Turning the worker's diagnosis into a retry is how a defect gets laundered.
 */
function alreadyBusy() {
  let posts = 0;
  const handler: WorkerHandler = (url, response) => {
    posts += 1;
    json(response, 500, { error: "a capture is already in progress", fault: null });
  };
  return { handler, posts: () => posts };
}

test("A NON-TRANSIENT FAILURE IS NOT RETRIED — a real defect must not become 'flaky'", async () => {
  const fake = alreadyBusy();
  await withWorker(fake.handler, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" }, sync: true });
    assert.equal(result.status, 500);
    assert.equal(fake.posts(), 1, "one request: an answered error is an answer");
  });
});

test("beforeRecovery runs BEFORE the question, so a caller may wait for the box to come back", async () => {
  const waited = mock.fn(async () => {});
  await withWorker(holdingTheCapture, async (url) => {
    await captureTolerantly({ worker: url, body: { url: "http://x/" }, beforeRecovery: waited, sync: true });
    assert.equal(waited.mock.callCount(), 1);
  });
});
