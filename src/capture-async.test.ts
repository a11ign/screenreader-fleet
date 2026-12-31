/**
 * DISPATCH, THEN POLL — capture-protocol-plan item A, and the path that ships.
 *
 * A capture is 12–720 s of work. The synchronous form held one connection open, SILENT, for all of it: the
 * worker writes status and body together at the end, so nothing crossed the wire in between and every NAT,
 * firewall and Wi-Fi power-save in the path read it as idle. Measured 2026-08-28 — 9 of 40 responses lost,
 * while the WORKERS reported 0 failures across 242 captures. The work completed every time; only the answer
 * was lost.
 *
 * Answering 202 immediately removes the long connection rather than managing it, and makes `GET
 * /capture/<id>` — which existed for this shape all along and was reached only after a failure — the NORMAL
 * path. A route that runs only when something breaks is one nobody notices has broken.
 *
 * On "CAPTURE_LOST is distinguishable from a transport failure, because they need opposite handling":
 * A LOST CAPTURE IS A RE-ISSUABLE CASE, and until 2026-08-29 nothing acted on that.
 *
 * `CAPTURE_LOST` is thrown when the worker 404s a captureId it had already accepted — it restarted
 * mid-capture. The error says "the work is gone and the case must be re-issued", and it is in neither
 * `TRANSIENT_FAULTS` nor `TRANSIENT_NETWORK_CODES`, so it escaped the dataset runner's attempt loop,
 * reached the worker pool as one consecutive failure, and the case was recorded failed WITHOUT being
 * requeued. Three in a row would evict the worker and hand the work back; a single restart lost exactly
 * one case, quietly.
 *
 * Pinned here, at the throw site, because that is where the contract is: the code must stay distinguishable
 * from a transport failure, which is retried, and from a 404 on an UNKNOWN id, which means re-issue too but
 * arrives by a different route.
 *
 * On "A LOST 202 IS RECONCILED BY THE SAME ID, not thrown away":
 * LOSING THE 202 IS NOT LOSING THE CAPTURE — architecture-audit.md §14.3.
 *
 * The initial `POST {async:true}` was awaited OUTSIDE any recovery block: a lost acknowledgement threw
 * `ECONNRESET` straight at the caller, with the client-minted `captureId` — the only handle able to ask
 * the worker whether it actually started — thrown away with it. Reproduced with a loopback server that
 * accepts the POST, destroys the response socket before the client reads it, and would answer a completed
 * capture on `GET /capture/<id>`: before the fix this threw with ZERO GETs ever attempted.
 *
 * On "a tiny timeoutMs is not padded by a full unconditional POLL_MS sleep":
 * THE DEADLINE IS NOT A SUGGESTION — architecture-audit.md §14.5. Every wait inside the poll loop used a
 * fixed constant (a 2 s sleep, a 10 s progress read, a 30 s result read) regardless of how little of
 * `timeoutMs` was left, so a caller asking for `timeoutMs: 20` against a worker that answers IMMEDIATELY
 * still measured ~2,012 ms before getting a result back — the audit's own loopback probe, reproduced here
 * verbatim. This is a deadline-CONTRACT test: the claim is not that captures finish in 20 ms, it is that
 * the client must not silently pad a tiny requested budget by two orders of magnitude when nothing forced
 * it to.
 *
 * On "a POST THAT NEVER REACHED THE WORKER is retried with a fresh id, confirmed via the SAME one first":
 * A POST THAT NEVER ARRIVES IS DIFFERENT FROM ONE WHOSE ANSWER WAS LOST, and only the first is safe to
 * retry with a fresh id immediately. This is the audit's "never-accepted test", the sibling the
 * accepted-but-lost test above needs.
 */
import assert from "node:assert/strict";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import type { BodyResult, Recorded, WithCode, WithLastPhase, WithStateStatus, WorkerHandler, WorkerUse } from "./capture-async.test.types.ts";
import { captureTolerantly } from "./capture-client.ts";

const json = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
};

/** Run `use` against a fake worker answering with `handler`, and close it whatever happens. */
async function withWorker(handler: WorkerHandler, use: WorkerUse) {
  const fake = await worker(handler);
  try {
    await use(fake.url);
  } finally { await fake.close(); }
}

/** A worker that behaves however `handler` says, so the client is DRIVEN rather than described. */
async function worker(handler: WorkerHandler) {
  const server: Server = createServer((request, response) => {
    let received = "";
    request.on("data", (chunk) => { received += chunk; });
    request.on("end", () => handler(request.url ?? "", response, received));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const body = (result: BodyResult) => result.json as Record<string, unknown>;

/** A capture still running for the first two polls, then the answer — the shape of a real capture. */
function finishingOnThirdPoll() {
  let polls = 0;
  const handler: WorkerHandler = (url, response, raw) => {
    if (url === "/capture") return acceptAsync(response, raw);
    if (++polls <= 2) return json(response, 202, { state: "running" });
    json(response, 200, { transcript: ["the completed capture"] });
  };
  return { handler, polls: () => polls };
}

function acceptAsync(response: ServerResponse, raw: string) {
  assert.equal(JSON.parse(raw).async, true, "the client must ask for the async path");
  return json(response, 202, { captureId: JSON.parse(raw).captureId, state: "running" });
}

test("the POST is a handshake: 202 arrives at once and the result is COLLECTED, not awaited", async () => {
  const fake = finishingOnThirdPoll();
  await withWorker(fake.handler, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" } });
    assert.deepEqual(body(result).transcript, ["the completed capture"]);
    assert.ok(fake.polls() >= 3, "the client must poll until the capture finishes");
  });
});

/**
 * The whole point of the design. Under the synchronous form this drop destroyed the capture; here it costs one
 * round trip because the work is not on the connection.
 */
function droppingTheFirstPoll(): WorkerHandler {
  let polls = 0;
  return (url, response) => {
    if (url === "/capture") return json(response, 202, { state: "running" });
    polls += 1;
    if (polls === 1) return response.destroy();
    json(response, 200, { transcript: ["survived a dropped poll"] });
  };
}

test("A DROPPED POLL IS NOT A FAILED CAPTURE — nothing is riding on that socket", async () => {
  await withWorker(droppingTheFirstPoll(), async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" }, timeoutMs: 20_000 });
    assert.deepEqual(body(result).transcript, ["survived a dropped poll"]);
  });
});

/**
 * 202 and 404 are opposite instructions: wait, versus the work is gone and the case must be re-issued. Waiting
 * out a 720 s budget for a capture nobody is running is the conflation this repo has paid for. It routes on
 * `url` and answers on `response`.
 */
const acceptsThenForgets: WorkerHandler = (url, response) => {
  if (url === "/capture") return json(response, 202, { state: "running" });
  json(response, 404, { error: "unknown captureId" });
};

/** The rejection `error` for a capture the worker no longer knows. */
function assertLost(error: Error & WithCode) {
  assert.equal(error.code, "CAPTURE_LOST");
  assert.match(error.message, /restarted/);
  return true;
}

/**
 * The budget is BOUNDED, so a mutation that stops treating 404 as lost FAILS rather than hanging for the
 * default budget. A test that hangs on a broken build reads as a broken test.
 */
const LOST_BUDGET_MS = 6000;

test("A WORKER THAT FORGOT THE CAPTURE IS NOT ONE STILL RUNNING IT", async () => {
  await withWorker(acceptsThenForgets, async (url) => {
    await assert.rejects(
      () => captureTolerantly({ worker: url, body: { url: "http://x/" }, timeoutMs: LOST_BUDGET_MS }),
      assertLost);
  });
});

/**
 * Every wire change in this project ships additive (`captureId`, `fault`), so a host can be deployed before the
 * fleet. A worker that does not know the field runs the capture synchronously and answers 200 with the result;
 * that is a correct answer and must not be retried or treated as a fault.
 *
 * FAITHFUL TO A REAL OLD WORKER, which 404s an unknown route from its router fallback. The first version of this
 * fake answered 200 to EVERY url, so a mutation that ignored the 200 and polled instead still passed — the poll
 * got the same body back. A fake that cannot express the fault is the canary rule wearing a test double's
 * clothes. It routes on `url` and answers on `response`.
 */
const oldWorker: WorkerHandler = (url, response) => url === "/capture"
  ? json(response, 200, { transcript: ["captured synchronously"] })
  : json(response, 404, { error: "not found" });

test("AN OLDER WORKER THAT IGNORES `async` STILL WORKS — the additive contract", async () => {
  await withWorker(oldWorker, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" } });
    assert.equal(result.status, 200);
    assert.deepEqual(body(result).transcript, ["captured synchronously"]);
  });
});

/**
 * The worker is the component that knows WHY a capture failed. Losing that replaces a diagnosis with "no
 * answer", which this project has repeatedly misread as a dead machine. It routes on `url` and answers on
 * `response`.
 */
const mutedScreenReader: WorkerHandler = (url, response) => {
  if (url === "/capture") return json(response, 202, { state: "running" });
  json(response, 500, { error: "NVDA is running but not speaking", fault: "screen-reader-mute" });
};

test("a failed capture keeps its FAULT CODE across the poll, exactly as the POST would have", async () => {
  await withWorker(mutedScreenReader, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" } });
    assert.equal(result.status, 500);
    assert.equal(body(result).fault, "screen-reader-mute");
  });
});

/**
 * Item B. "The worker is dead" and "it is 400 s into a sweep" look identical when the client sees nothing until
 * the end — a distinction that cost two days once.
 */
function sweeping(): WorkerHandler {
  let polls = 0;
  return (url, response) => {
    if (url === "/capture") return json(response, 202, { state: "running" });
    if (url === "/progress") return json(response, 200, { busy: true, lastPhase: "sweep", elapsedMs: 4000 });
    if (++polls <= 1) return json(response, 202, { state: "running" });
    json(response, 200, { transcript: ["done"] });
  };
}

test("progress is reported WHILE the capture runs, which the synchronous form could never do", async () => {
  const seen: string[] = [];
  await withWorker(sweeping(), async (url) => {
    await captureTolerantly({ worker: url, body: { url: "http://x/" },
      onProgress: (progress) => { seen.push(String((progress as WithLastPhase).lastPhase)); } });
    assert.ok(seen.includes("sweep"), `the caller must see the phase; saw ${JSON.stringify(seen)}`);
  });
});

/**
 * Progress is a convenience. Letting it break a capture that is going fine would trade a real result for a
 * diagnostic, which is the wrong way round. It routes on `url` and drops `response` for the progress read.
 */
const progressDrops: WorkerHandler = (url, response) => {
  if (url === "/capture") return json(response, 202, { state: "running" });
  if (url === "/progress") return response.destroy();
  json(response, 200, { transcript: ["fine"] });
};

test("A PROGRESS READ THAT FAILS MUST NOT FAIL THE CAPTURE", async () => {
  await withWorker(progressDrops, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" },
      onProgress: () => {} });
    assert.deepEqual(body(result).transcript, ["fine"]);
  });
});

/** The rejection `error` for a capture that outlasted its budget. */
function assertUnfinished(error: Error & WithCode) {
  assert.equal(error.code, "ETIMEDOUT");
  assert.match(error.message, /did not finish/);
  return true;
}

test("the budget bounds the POLLING, so a capture that never finishes is not waited on for ever", async () => {
  await withWorker((url, response) => json(response, 202, { state: "running" }), async (url) => {
    await assert.rejects(
      () => captureTolerantly({ worker: url, body: { url: "http://x/" }, timeoutMs: 2500 }),
      assertUnfinished);
  });
});

test("CAPTURE_LOST is distinguishable from a transport failure, because they need opposite handling", async () => {
  const { isTransient } = await import("./transient-fault.ts");
  const lost = Object.assign(new Error("worker forgot capture X — it restarted mid-capture"),
    { code: "CAPTURE_LOST" });
  assert.equal(isTransient(lost), false,
    "a lost capture is NOT a flaky socket — the work is gone, and retrying the same id would 404 forever");
  const dropped = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
  assert.equal(isTransient(dropped), true,
    "a dropped connection IS transient — the capture may still be running and recoverable by id");
});

/**
 * A worker that accepts the capture and will finish shortly -- only the ACKNOWLEDGEMENT dies here -- and counts
 * what it was asked.
 */
function losingTheAcknowledgement() {
  const recorded = new Map<string, Recorded | WithStateStatus>();
  const asked = { posts: 0, gets: 0 };
  const accept = (response: ServerResponse, raw: string) => {
    asked.posts += 1;
    const id = JSON.parse(raw).captureId as string;
    recorded.set(id, { state: "running" });
    setTimeout(() => recorded.set(id, { state: "done", status: 200, body: { transcript: ["recovered"] } }), 20);
    return response.destroy();
  };
  const handler: WorkerHandler = (url, response, raw) => {
    if (url === "/capture") return accept(response, raw);
    asked.gets += 1;
    answerStored(response, url.split("/").pop() ?? "", recorded);
  };
  return { handler, asked };
}

function answerStored(response: ServerResponse, id: string, recorded: Map<string, Recorded | WithStateStatus>) {
  const entry = recorded.get(id);
  if (!entry) return json(response, 404, { error: "no such capture" });
  if (entry.state === "running") return json(response, 202, { state: "running", captureId: id });
  json(response, entry.status, entry.body);
}

test("A LOST 202 IS RECONCILED BY THE SAME ID, not thrown away", async () => {
  const fake = losingTheAcknowledgement();
  await withWorker(fake.handler, async (url) => {
    const result = await captureTolerantly({ worker: url, body: { url: "http://x/" }, timeoutMs: 5000 });
    assert.deepEqual(body(result).transcript, ["recovered"]);
    assert.equal(fake.asked.posts, 1, "reconciling a lost acknowledgement must not pay for a second capture");
    assert.ok(fake.asked.gets >= 1, "recovering must ask the worker, or this test cannot tell recovery from luck");
  });
});

/** Accepts the capture (by `url`) and answers on `response` on the very FIRST poll. */
const doneImmediately: WorkerHandler = (url, response) => {
  if (url === "/capture") return json(response, 202, { state: "running" });
  json(response, 200, { transcript: ["done immediately"] });
};

/**
 * How long a 20 ms budget takes to come back from the worker at `url`. Either outcome is a compliant answer to it -- succeeding because
 * the deadline still had room for one fast local poll, or honestly timing out because it did not. What the OLD
 * code could never do is take ~2,012 ms to arrive at either one, which is the only thing asserted on it.
 */
async function timeTinyBudget(url: string) {
  const start = Date.now();
  await captureOrTimeout(url);
  return Date.now() - start;
}

async function captureOrTimeout(url: string) {
  try {
    await captureTolerantly({ worker: url, body: { url: "http://x/" }, timeoutMs: 20 });
  } catch {
    // timing out is as good an answer
  }
}

test("a tiny timeoutMs is not padded by a full unconditional POLL_MS sleep", async () => {
  await withWorker(doneImmediately, async (url) => {
    const elapsed = await timeTinyBudget(url);
    assert.ok(elapsed < 500, `expected well under the old ~2,012 ms for a 20 ms budget; took ${elapsed} ms`);
  });
});

/** The first POST never reaches the handler's own bookkeeping at all -- nothing is ever `begin()`. */
function droppingTheFirstPost() {
  const asked = { posts: 0, gets: 0 };
  const answerPost = (response: ServerResponse, raw: string) => {
    asked.posts += 1;
    if (asked.posts === 1) return response.destroy();
    return json(response, 200, { transcript: ["second attempt"], captureId: JSON.parse(raw).captureId });
  };
  const handler: WorkerHandler = (url, response, raw) => {
    if (url === "/capture") return answerPost(response, raw);
    asked.gets += 1;
    json(response, 404, { error: "no such capture" });
  };
  return { handler, asked };
}

test("a POST THAT NEVER REACHED THE WORKER is retried with a fresh id, confirmed via the SAME one first",
  async () => {
    const fake = droppingTheFirstPost();
    await withWorker(fake.handler, async (url) => {
      const result = await captureTolerantly({ worker: url, body: { url: "http://x/" }, timeoutMs: 5000 });
      assert.deepEqual(body(result).transcript, ["second attempt"]);
      assert.equal(fake.asked.posts, 2, "a confirmed-absent id must fall back to a fresh POST, exactly like the sync path");
      assert.ok(fake.asked.gets >= 1, "the fallback must ask FIRST — minting a new id immediately is what the audit forbids");
    });
  });
