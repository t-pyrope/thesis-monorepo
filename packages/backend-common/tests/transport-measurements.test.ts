import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { Redis } from "@upstash/redis";
import {
  measureAnalysisRequest,
  prepareAnalysisBody,
  measureAnalysisStage,
} from "@academic-analyzer/analysis-core/instrumentation/analysis";

test("Upstash transport failure and default retry are both observed once", async (t) => {
  const previous = process.env.UPSTASH_REDIS_REST_URL;
  let count = 0;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const commands = JSON.parse(body);
    if (++count === 1) {
      req.socket.destroy();
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify(
        commands.map(() => ({ result: Buffer.from("ok").toString("base64") })),
      ),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    if (previous === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = previous;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const events: Record<string, any>[] = [];
  const log = console.log;
  console.log = (value) => events.push(JSON.parse(value));
  t.after(() => {
    console.log = log;
  });
  // Default auto-pipelining and retry policy, as used by the application.
  const redis = new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: "test",
  });
  await Promise.all(
    ["one", "two"].map((key) =>
      measureAnalysisRequest(async () => {
        assert.equal(
          await measureAnalysisStage("request.rate_limit", () =>
            redis.get(key),
          ),
          "ok",
        );
        return new Response(prepareAnalysisBody({ ok: true }));
      }),
    ),
  );
  const starts = events.filter((e) => e.event === "http.attempt.start");
  const ends = events.filter((e) => e.event === "http.attempt.end");
  assert.equal(count, 2);
  assert.equal(starts.length, 2);
  assert.equal(ends.length, 2);
  assert.ok(
    starts.every(
      (e) =>
        e.direction === "backend_to_upstash" &&
        !e.requestId &&
        e.candidateRequestIds.length === 2,
    ),
  );
  assert.equal(ends[0].transportError, true);
  assert.equal(ends[0].httpStatus, null);
  assert.equal(ends[1].httpStatus, 200);
});
