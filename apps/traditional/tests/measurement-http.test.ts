import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import Koa from "koa";
import { createAnalyzeHandler } from "../src/analyze.js";
import { DOCUMENTS } from "../src/documents.js";
import { measureHttp } from "../src/instrumentation/http.js";
import { browserAccess } from "../src/http.js";
import type { CheckResult } from "../src/types.js";

test("real Koa multipart/body bytes, one batch timing and independent OPTIONS count", async (t) => {
  const events: Record<string, any>[] = [];
  const original = console.log;
  console.log = (line) => events.push(JSON.parse(line));
  t.after(() => {
    console.log = original;
  });
  const app = new Koa();
  app.use(measureHttp);
  app.use(browserAccess);
  app.use(
    createAnalyzeHandler({
      rateLimit: async () => true,
      analyzePdf: async () => ({}) as CheckResult["pdf"],
      analyzeDocuments: async () => ({
        violations: [],
        impossibleToDetermine: [],
        questions: [],
        summary: "Český текст",
      }),
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const form = new FormData();
  form.set("rules", DOCUMENTS[0].profile_id);
  form.set("assignment", "Český текст");
  for (const name of ["one.pdf", "two.pdf"])
    form.append(
      "documents",
      new File(["%PDF-fixture"], name, { type: "application/pdf" }),
    );
  const request = new Request(`${origin}/analyze`, {
    method: "POST",
    body: form,
    headers: { Origin: origin },
  });
  const expectedBytes = (await request.clone().arrayBuffer()).byteLength;
  const response = await fetch(request);
  const body = await response.text();
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(JSON.parse(body)), ["one.pdf", "two.pdf"]);
  const id = response.headers.get("X-Analysis-Request-Id");
  assert.ok(id);
  const backend = events.find(
    (e) => e.event === "analysis.backend" && e.requestId === id,
  );
  assert.ok(
    backend.backendProcessingMs <= backend.backendResponsePreparationMs,
  );
  assert.equal(backend.browserRequestBodyBytes, expectedBytes);
  assert.equal(backend.backendResponseBodyBytes, Buffer.byteLength(body));
  const inbound = events.find(
    (e) => e.event === "http.inbound" && e.requestId === id,
  );
  assert.equal(inbound.requestBodyBytes, expectedBytes);
  assert.equal(inbound.responseBodyBytes, Buffer.byteLength(body));
  assert.equal(inbound.requestBodyComplete, true);
  assert.equal(
    events.filter(
      (e) => e.event === "analysis.request.end" && e.requestId === id,
    ).length,
    2,
  );
  const options = await fetch(`${origin}/analyze`, {
    method: "OPTIONS",
    headers: { Origin: origin },
  });
  await options.text();
  assert.equal(options.status, 204);
  assert.equal(events.filter((e) => e.event === "http.inbound").length, 2);
  const preflight = events.find(
    (e) => e.event === "http.inbound" && e.method === "OPTIONS",
  );
  assert.equal(preflight.responseBodyBytes, 0);
  assert.notEqual(preflight.requestId, id);
});
