import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
const modulePath = process.env.PLAYWRIGHT_MODULE;
if (!modulePath)
  throw new Error("Set PLAYWRIGHT_MODULE to an installed playwright/index.mjs");
const { chromium } = await import(pathToFileURL(modulePath).href);
const listen = async (handler) => {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
};
const close = (server) => new Promise((resolve) => server.close(resolve));

test("real browser streams full body before recording, observes preflight and runs/export fixed batches", async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "thesis-browser-"));
  const bodies = [],
    attempts = [];
  const backend = await listen(async (req, res) => {
    attempts.push(req.method);
    if (req.url.includes("fail=1")) {
      req.socket.destroy();
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Expose-Headers", "X-Analysis-Request-Id");
    const requestId = randomUUID();
    res.setHeader("X-Analysis-Request-Id", requestId);
    res.setHeader("Server-Timing", `request;desc="${requestId}"`);
    res.setHeader("Timing-Allow-Origin", req.headers.origin ?? "*");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Fixture");
      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.statusCode = 204;
      res.end();
      return;
    }
    let bytes = 0;
    for await (const chunk of req) bytes += chunk.length;
    bodies.push(bytes);
    res.setHeader("content-type", "application/json");
    const body = JSON.stringify({
      "fixed.pdf": { pdf: {}, ai: {}, summary: "Český текст" },
    });
    if (req.url.includes("compress=1")) {
      res.setHeader("Content-Encoding", "gzip");
      res.end(gzipSync(body));
      return;
    }
    res.write(body.slice(0, 10));
    setTimeout(() => res.end(body.slice(10)), 40);
  });
  const frontend = await listen((req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (!pathname.startsWith("/measurements/")) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const file = path.resolve("apps/frontend/public", `.${pathname}`);
    if (!fs.existsSync(file)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader(
      "Content-Type",
      file.endsWith(".js") ? "text/javascript" : "text/html",
    );
    res.end(fs.readFileSync(file));
  });
  t.after(async () => {
    await Promise.all([close(frontend.server), close(backend.server)]);
  });
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${frontend.origin}/measurements/runner.html`);
    await page.locator("#protocol").selectOption("batch-v1");
    const session = await context.newCDPSession(page);
    await session.send("Network.enable");
    const methods = [];
    session.on("Network.requestWillBeSent", (e) => {
      if (e.request.url === `${backend.origin}/analyze`)
        methods.push(e.request.method);
    });
    const result = await page.evaluate(async (endpoint) => {
      const { readMeasuredResponse } = await import("/measurements/client.js");
      let emitted;
      const result = await readMeasuredResponse(
        () =>
          fetch(endpoint, {
            method: "POST",
            headers: { "X-Fixture": "force-preflight-only-in-test" },
            body: "fixture",
            credentials: "include",
          }),
        {},
        (record) => {
          emitted = record;
        },
      );
      const parsed = JSON.parse(result.text);
      return {
        record: emitted,
        parsed,
        size: new TextEncoder().encode(result.text).length,
      };
    }, `${backend.origin}/analyze`);
    assert.ok(result.record.clientResponseMs >= 35);
    assert.equal(result.record.responseBodyBytes, result.size);
    assert.equal(result.record.responseBodyComplete, true);
    assert.equal(result.record.encodedResponseBodyBytes, result.size);
    assert.ok(result.record.requestId);
    assert.ok(methods.includes("OPTIONS") && methods.includes("POST"));
    const compressed = await page.evaluate(async (endpoint) => {
      const { readMeasuredResponse } = await import("/measurements/client.js");
      const result = await readMeasuredResponse(() =>
        fetch(endpoint, { method: "POST", body: "fixture" }),
      );
      return { record: result.record, text: result.text };
    }, `${backend.origin}/analyze?compress=1`);
    assert.equal(
      compressed.record.responseBodyBytes,
      Buffer.byteLength(compressed.text),
    );
    assert.equal(
      compressed.record.encodedResponseBodyBytes,
      gzipSync(compressed.text).byteLength,
    );
    const failure = await page.evaluate(async (endpoint) => {
      const { readMeasuredResponse } = await import("/measurements/client.js");
      let record;
      try {
        await readMeasuredResponse(
          () => fetch(endpoint, { method: "POST", body: "fixture" }),
          {},
          (value) => {
            record = value;
          },
        );
      } catch {
        /* expected transport failure */
      }
      return record;
    }, `${backend.origin}/analyze?fail=1`);
    assert.equal(failure.clientResponseMs, null);
    assert.equal(failure.success, false);
    assert.equal(failure.requestId, null);
    assert.ok(failure.clientRequestId);
    await context.storageState({ path: path.join(temp, "state.json") });
  } finally {
    await browser.close();
  }
  const file = Buffer.from("%PDF-fixed-fixture");
  fs.writeFileSync(path.join(temp, "fixed.pdf"), file);
  fs.writeFileSync(
    path.join(temp, "manifest.json"),
    JSON.stringify({
      schemaVersion: 1,
      rules: "fixture",
      assignmentHash: createHash("sha256").update("").digest("hex"),
      documents: [
        {
          name: "fixed.pdf",
          size: file.length,
          sha256: createHash("sha256").update(file).digest("hex"),
        },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(temp, "config.json"),
    JSON.stringify({
      mode: "traditional",
      protocol: "batch-v1",
      frontendOrigin: frontend.origin,
      backendOrigin: backend.origin,
      storageState: "state.json",
      manifest: "manifest.json",
      documents: ["fixed.pdf"],
      assignment: "",
      concurrency: 2,
      repeats: 3,
      warmup: 1,
      headless: true,
      channel: "chrome",
      timeoutMs: 15000,
    }),
  );
  const prefix = path.join(temp, "run");
  const process = spawn(
    globalThis.process.execPath,
    [
      "scripts/run-browser-experiment.mjs",
      path.join(temp, "config.json"),
      prefix,
    ],
    { env: globalThis.process.env },
  );
  let output = "";
  process.stdout.on("data", (b) => {
    output += b;
  });
  process.stderr.on("data", (b) => {
    output += b;
  });
  const [code] = await once(process, "exit");
  assert.equal(code, 0, output);
  const records = fs
    .readFileSync(`${prefix}.jsonl`, "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse);
  const summary = records.find((r) => r.event === "experiment.summary");
  assert.equal(summary.successfulDocuments, 3);
  assert.equal(summary.attemptedBatches, 3);
  assert.equal(
    summary.throughputDocumentsPerSecond,
    3 / (summary.windowMs / 1000),
  );
  const clients = records.filter((r) => r.event === "analysis.client");
  assert.equal(clients.length, 4);
  assert.equal(clients.filter((r) => r.phase === "warmup").length, 1);
  assert.ok(
    clients.every(
      (r) => r.clientResponseMs >= 35 && r.requestBodyBytes === null,
    ),
  );
  const starts = records.filter(
    (r) => r.event === "browser.http.attempt.start",
  );
  assert.equal(starts.length, 4);
  assert.ok(
    records
      .filter((r) => r.event === "browser.http.attempt.end")
      .every((r) => r.requestId),
  );
  assert.ok(bodies.slice(-4).every((n) => n > file.length));
  assert.ok(
    fs.readFileSync(`${prefix}.csv`, "utf8").includes("clientResponseMs"),
  );
  console.log(`Browser fixture output: ${prefix}.jsonl`);
});
