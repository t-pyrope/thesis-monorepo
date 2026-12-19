import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import OpenAI from "openai";
import {
  measureAnalysisRequest,
  measureOpenAICall,
  prepareAnalysisBody,
  measuredFormData,
  captureAnalysisBoundary,
} from "../src/instrumentation/analysis.js";

async function capture(work: (events: Record<string, any>[]) => Promise<void>) {
  const events: Record<string, any>[] = [];
  const original = console.log;
  console.log = (value) => events.push(JSON.parse(value));
  try {
    await work(events);
  } finally {
    console.log = original;
  }
}

test("same start, one serialization, exact full multipart consumed bytes, process resources", async () => {
  await capture(async (events) => {
    const form = new FormData();
    form.set("assignment", "Český текст");
    form.append("documents", new File(["PDF bytes"], "document.pdf"));
    const original = new Request("http://localhost/analyze", {
      method: "POST",
      body: form,
    });
    // Buffering is a test oracle only, never production instrumentation.
    const expected = await original.clone().arrayBuffer();
    let serializations = 0;
    await measureAnalysisRequest(async () => {
      const parsed = await measuredFormData(original);
      assert.equal(parsed.get("assignment"), "Český текст");
      const json = prepareAnalysisBody({
        toJSON() {
          serializations++;
          const start = performance.now();
          while (performance.now() - start < 5) {
            /* distinguish timing boundaries */
          }
          return { summary: "Český текст" };
        },
      });
      return new Response(json, { status: 200 });
    });
    const backend = events.find((e) => e.event === "analysis.backend")!;
    assert.equal(serializations, 1);
    assert.equal(backend.browserRequestBodyBytes, expected.byteLength);
    assert.ok(backend.browserRequestBodyBytes > 9);
    assert.equal(backend.browserRequestBodyComplete, true);
    assert.equal(
      backend.backendResponseBodyBytes,
      Buffer.byteLength(JSON.stringify({ summary: "Český текст" })),
    );
    assert.ok(
      backend.backendResponsePreparationMs - backend.backendProcessingMs >= 4,
    );
    assert.equal(backend.resourceScope, "process_during_request_window");
    assert.ok(backend.cpuUserUs >= 0 && backend.memoryEnd.rss > 0);
    assert.equal(backend.maxActiveRequests, 1);
  });
});

test("dispatcher boundary includes lazy loading before the analysis wrapper", async () => {
  await capture(async (events) => {
    const boundary = captureAnalysisBoundary();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await measureAnalysisRequest(
      async () => new Response(prepareAnalysisBody({ ok: true })),
      undefined,
      undefined,
      boundary,
    );
    const backend = events.find((e) => e.event === "analysis.backend");
    assert.ok(backend.backendProcessingMs >= 8);
    assert.ok(
      backend.backendResponsePreparationMs >= backend.backendProcessingMs,
    );
  });
});

test("concurrent windows are marked process-wide and missing bodies stay null", async () => {
  await capture(async (events) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = measureAnalysisRequest(async () => {
      await gate;
      return new Response(prepareAnalysisBody({}));
    });
    const second = measureAnalysisRequest(async () => {
      release();
      return new Response(prepareAnalysisBody({}));
    });
    await Promise.all([first, second]);
    const backends = events.filter((e) => e.event === "analysis.backend");
    assert.equal(backends.length, 2);
    assert.ok(
      backends.every(
        (e) => e.maxActiveRequests === 2 && e.browserRequestBodyBytes === null,
      ),
    );
  });
});

test("real OpenAI SDK retry is an extra transport attempt, not an extra SDK operation", async (t) => {
  const originalBase = process.env.OPENAI_BASE_URL;
  let received = 0;
  const server = createServer(async (req, res) => {
    for await (const _chunk of req) {
      /* consume */
    }
    received++;
    res.setHeader("content-type", "application/json");
    res.statusCode = received === 1 ? 503 : 200;
    res.end(
      JSON.stringify(
        received === 1
          ? { error: { message: "retry fixture" } }
          : { id: "file-test" },
      ),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseURL = `http://127.0.0.1:${address.port}`;
  process.env.OPENAI_BASE_URL = baseURL;
  t.after(async () => {
    if (originalBase === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = originalBase;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  await capture(async (events) => {
    // Default retry settings preserved; only the destination is a local fixture.
    const client = new OpenAI({ apiKey: "test", baseURL });
    await measureAnalysisRequest(async (measureDocument) => {
      await measureDocument(() =>
        measureOpenAICall("files.create", 8, () =>
          client.files.create({
            file: new File(["test"], "test.pdf"),
            purpose: "user_data",
          }),
        ),
      );
      return new Response(prepareAnalysisBody({ ok: true }));
    });
    const starts = events.filter((e) => e.event === "http.attempt.start");
    const ends = events.filter((e) => e.event === "http.attempt.end");
    assert.equal(received, 2);
    assert.equal(starts.length, 2);
    assert.equal(new Set(starts.map((e) => e.attemptId)).size, 2);
    assert.deepEqual(
      ends.map((e) => e.httpStatus),
      [503, 200],
    );
    assert.equal(events.at(-1)?.openaiCallCount, 1);
    assert.ok(
      starts.every((e) => e.requestId === events.at(-1)?.requestId && e.callId),
    );
  });
});
