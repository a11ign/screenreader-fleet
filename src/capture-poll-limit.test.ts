/**
 * `pollFailureLimit` — how many consecutive failed polls end the wait for a capture.
 *
 * A failed poll is "we could not ask", never "the capture failed". The default (5) bounds the wait on a
 * box that has gone; `Infinity` leaves the operation's own deadline as the only way to give up, for a
 * caller that would rather wait than abandon a capture the worker is still running (A11-651).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server, type ServerResponse } from "node:http";
import { AddressInfo } from "node:net";

import { captureTolerantly } from "./capture-client.ts";

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
};

/** A worker that accepts the capture, drops its first `drops` polls, then answers (or never answers). */
async function worker({ drops, hang = false }: { drops: number; hang?: boolean }) {
  let polls = 0;
  const sockets = new Set<import("node:net").Socket>();
  const s: Server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      if (req.url === "/capture") return json(res, 202, { state: "running" });
      polls += 1;
      if (hang) return; // never answers: the poll's own timeout is what ends it
      if (polls <= drops) return res.destroy();
      json(res, 200, { transcript: ["captured after dropped polls"] });
    });
  });
  s.on("connection", (socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`,
    polls: () => polls,
    close: () => new Promise<void>((r) => { for (const k of sockets) k.destroy(); s.close(() => r()); }),
  };
}

// Each dropped poll costs one 2 s poll interval, so six of them take about 12 s.
const SLOW = { timeout: 60_000 };

test("pollFailureLimit: Infinity retries six failed polls and returns the capture", SLOW, async () => {
  const w = await worker({ drops: 6 });
  try {
    const result = await captureTolerantly({
      worker: w.url, body: { url: "http://x/" }, timeoutMs: 40_000, pollFailureLimit: Infinity });
    assert.equal(result.status, 200);
    assert.deepEqual((result.json as { transcript: string[] }).transcript, ["captured after dropped polls"]);
    assert.equal(w.polls(), 7, "six dropped polls, then the answer");
  } finally { await w.close(); }
});

test("the default limit still gives up after 5 failed polls", SLOW, async () => {
  const w = await worker({ drops: 6 });
  try {
    await assert.rejects(
      () => captureTolerantly({ worker: w.url, body: { url: "http://x/" }, timeoutMs: 40_000 }),
      (error: Error & { code?: string }) => {
        assert.doesNotMatch(error.message, /did not finish within/, "a poll error, not the deadline");
        return true;
      });
    assert.equal(w.polls(), 5, "gave up on the fifth failure, before the sixth poll that would have answered");
  } finally { await w.close(); }
});

test("a worker that never answers is abandoned at the deadline, not by a poll error", SLOW, async () => {
  const w = await worker({ drops: 0, hang: true });
  try {
    await assert.rejects(
      () => captureTolerantly({
        worker: w.url, body: { url: "http://x/" }, timeoutMs: 5_000, pollFailureLimit: Infinity }),
      (error: Error & { code?: string }) => {
        assert.equal(error.code, "ETIMEDOUT");
        assert.match(error.message, /did not finish within 5000 ms/);
        return true;
      });
  } finally { await w.close(); }
});

test("a pollFailureLimit below 1 or NaN is refused, not left to throw undefined mid-poll", async () => {
  for (const bad of [0, -1, Number.NaN]) {
    await assert.rejects(
      () => captureTolerantly({ worker: "http://127.0.0.1:1", body: {}, pollFailureLimit: bad }),
      RangeError);
  }
});
