/**
 * `pollFailureLimit` — how many consecutive failed polls end the wait for a capture.
 *
 * A failed poll is "we could not ask", never "the capture failed". The default (5) bounds the wait on a
 * box that has gone; `Infinity` leaves the operation's own deadline as the only way to give up, for a
 * caller that would rather wait than abandon a capture the worker is still running (A11-651).
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { test } from "node:test";

import { captureTolerantly } from "./capture-client.ts";
import type { AnswerPoll, WithCode, WithTranscript, WorkerOptions, WorkerUse } from "./capture-poll-limit.test.types.ts";

const json = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
};

/** Run `use` against a fake worker built from `options`, and close it whatever happens. */
async function withWorker(options: WorkerOptions, use: WorkerUse) {
  const fake = await worker(options);
  try {
    await use(fake.url, fake.polls);
  } finally { await fake.close(); }
}

/**
 * A worker that accepts the capture, drops its first `drops` polls, then answers. With `hang` it never answers
 * a poll: the poll's own timeout is what ends it.
 */
async function worker({ drops, hang = false }: WorkerOptions) {
  let polls = 0;
  const answerPoll = (response: ServerResponse) => {
    polls += 1;
    if (hang) return;
    if (polls <= drops) return response.destroy();
    json(response, 200, { transcript: ["captured after dropped polls"] });
  };
  const server: Server = createServer((request, response) => {
    request.resume();
    request.on("end", () => route(request, response, answerPoll));
  });
  const sockets = trackSockets(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    polls: () => polls,
    close: () => closeAll(server, sockets),
  };
}

function closeAll(server: Server, sockets: Set<Socket>) {
  return new Promise<void>((resolve) => {
    for (const socket of sockets) socket.destroy();
    server.close(() => resolve());
  });
}

function trackSockets(server: Server) {
  const sockets = new Set<Socket>();
  server.on("connection", (socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  return sockets;
}

function route(request: IncomingMessage, response: ServerResponse, answerPoll: AnswerPoll) {
  if (request.url === "/capture") return json(response, 202, { state: "running" });
  answerPoll(response);
}

/** Each dropped poll costs one 2 s poll interval, so six of them take about 12 s. */
const SLOW = { timeout: 60_000 };

test("pollFailureLimit: Infinity retries six failed polls and returns the capture", SLOW, async () => {
  await withWorker({ drops: 6 }, async (url, polls) => {
    const result = await captureTolerantly({
      worker: url, body: { url: "http://x/" }, timeoutMs: 40_000, pollFailureLimit: Infinity });
    assert.equal(result.status, 200);
    assert.deepEqual((result.json as WithTranscript).transcript, ["captured after dropped polls"]);
    assert.equal(polls(), 7, "six dropped polls, then the answer");
  });
});

/** The rejection `error` when the poll failures, not the deadline, ended the wait. */
function assertPollError(error: Error & WithCode) {
  assert.doesNotMatch(error.message, /did not finish within/, "a poll error, not the deadline");
  return true;
}

test("the default limit still gives up after 5 failed polls", SLOW, async () => {
  await withWorker({ drops: 6 }, async (url, polls) => {
    await assert.rejects(
      () => captureTolerantly({ worker: url, body: { url: "http://x/" }, timeoutMs: 40_000 }),
      assertPollError);
    assert.equal(polls(), 5, "gave up on the fifth failure, before the sixth poll that would have answered");
  });
});

/** The rejection `error` when the deadline ended the wait. */
function assertDeadline(error: Error & WithCode) {
  assert.equal(error.code, "ETIMEDOUT");
  assert.match(error.message, /did not finish within 5000 ms/);
  return true;
}

test("a worker that never answers is abandoned at the deadline, not by a poll error", SLOW, async () => {
  await withWorker({ drops: 0, hang: true }, async (url) => {
    await assert.rejects(
      () => captureTolerantly({
        worker: url, body: { url: "http://x/" }, timeoutMs: 5000, pollFailureLimit: Infinity }),
      assertDeadline);
  });
});

test("a pollFailureLimit below 1 or NaN is refused, not left to throw undefined mid-poll", async () => {
  for (const bad of [0, -1, NaN]) {
    await assert.rejects(
      () => captureTolerantly({ worker: "http://127.0.0.1:1", body: {}, pollFailureLimit: bad }),
      RangeError);
  }
});
