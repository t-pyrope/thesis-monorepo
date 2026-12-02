import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = await import(
  pathToFileURL(process.env.PLAYWRIGHT_MODULE).href
);
const listen = async (handler) => {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
};

test("Chromium: all modes U=1/K=1, one next upload, incremental results, isolated failure, manual retry, runner v2", async () => {
  const attempts = [],
    uploaded = new Set(),
    jobs = new Map();
  let uploadActive = 0,
    analysisActive = 0,
    maxUpload = 0,
    maxAnalysis = 0,
    ahead = 0,
    maxAhead = 0,
    id = 0;
  let failSecond = true,
    disconnectSecond = false;
  const service = await listen(async (req, res) => {
    const pathname = new URL(req.url, "http://fixture").pathname;
    if (pathname.startsWith("/measurements/")) {
      const file = path.resolve("apps/frontend/public", `.${pathname}`);
      if (!fs.existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      res.setHeader(
        "content-type",
        file.endsWith(".js") ? "text/javascript" : "text/html",
      );
      res.end(fs.readFileSync(file));
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    attempts.push({ method: req.method, pathname });
    const json = (value, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (pathname.endsWith("/documents/prepare")) {
      const value = JSON.parse(body);
      const analysisId = `fixture-${id++}`;
      jobs.set(analysisId, { name: value.name, polls: 0 });
      json({
        analysisId,
        ticket: analysisId,
        uploadUrl: `${service.origin}/upload/${analysisId}`,
      });
      return;
    }
    if (pathname.startsWith("/upload/")) {
      uploadActive++;
      maxUpload = Math.max(maxUpload, uploadActive);
      await new Promise((resolve) => setTimeout(resolve, 10));
      uploaded.add(pathname.split("/").pop());
      ahead++;
      maxAhead = Math.max(maxAhead, ahead);
      uploadActive--;
      json({});
      return;
    }
    if (pathname.endsWith("/analyze")) {
      const ticket = body.match(/name="ticket"\r\n\r\n([^\r]+)/)?.[1];
      assert.ok(uploaded.has(ticket));
      if (!jobs.get(ticket).started) {
        ahead--;
        jobs.get(ticket).started = true;
      }
      const job = jobs.get(ticket);
      if (job.name === "second.pdf" && disconnectSecond) {
        res.writeHead(200, { "content-type": "application/json" });
        res.write("{");
        setTimeout(() => res.destroy(), 10);
        return;
      }
      analysisActive++;
      maxAnalysis = Math.max(maxAnalysis, analysisActive);
      if (job.name === "second.pdf" && failSecond) {
        failSecond = false;
        analysisActive--;
        json({ error: "Fixture failure" }, 500);
        return;
      }
      if (req.headers["x-mode"] === "event-driven") {
        json({ jobId: ticket }, 202);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 70));
      analysisActive--;
      json({ [job.name]: { pdf: {}, ai: { summary: job.name } } });
      return;
    }
    if (/\/analyze\/jobs\//.test(pathname)) {
      const job = jobs.get(pathname.split("/").pop());
      job.polls++;
      if (job.polls >= 3) {
        analysisActive--;
        json({ status: "completed" });
      } else json({ status: "running" });
      return;
    }
    if (pathname.endsWith("/documents/result")) {
      const job = jobs.get(JSON.parse(body).ticket);
      json({ [job.name]: { pdf: {}, ai: { summary: job.name } } });
      return;
    }
    if (pathname.endsWith("/documents/cleanup-run")) {
      json({ deleted: 0 });
      return;
    }
    json({ error: "Not found" }, 404);
  });
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const page = await browser.newPage();
    await page.goto(`${service.origin}/measurements/runner.html`);
    for (const mode of ["traditional", "serverless", "event-driven"]) {
      failSecond = true;
      const result = await page.evaluate(
        async ({ mode }) => {
          const { runDocumentBatch } =
            await import("/measurements/document-pipeline.js");
          const files = ["first.pdf", "second.pdf", "third.pdf"].map(
            (name) => new File(["%PDF"], name, { type: "application/pdf" }),
          );
          const states = [],
            records = [];
          const request = (url, init = {}) =>
            fetch(`/api${url}`, {
              ...init,
              headers: { ...init.headers, "x-mode": mode },
            });
          const first = await runDocumentBatch({
            files,
            runId: crypto.randomUUID(),
            rules: "fixture",
            assignment: "",
            request,
            signal: new AbortController().signal,
            pollIntervalMs: 10,
            emit: (r) => records.push(r),
            onChange: (i, row) => states.push({ i, status: row.status }),
          });
          const beforeRetry = records.filter(
            (r) => r.operation === "analysis",
          ).length;
          const retry = await runDocumentBatch({
            files,
            runId: crypto.randomUUID(),
            rules: "fixture",
            assignment: "",
            request,
            signal: new AbortController().signal,
            pollIntervalMs: 10,
            indices: [1],
            references: first.rows.map((r) => r.reference),
            emit: (r) => records.push(r),
          });
          return {
            rows: first.rows.map((r) => r.status),
            firstResultMs: first.firstResultMs,
            batchMs: first.batchMs,
            states,
            beforeRetry,
            analysisAfterRetry: records.filter(
              (r) => r.operation === "analysis",
            ).length,
            retried: retry.rows[1].status,
            uploadCalls: records.filter((r) => r.operation === "upload").length,
            polls: records.filter((r) => r.operation === "poll").length,
          };
        },
        { mode },
      );
      assert.deepEqual(result.rows, ["completed", "error", "completed"]);
      assert.equal(result.retried, "completed");
      assert.equal(result.beforeRetry, 3);
      assert.equal(result.analysisAfterRetry, 4);
      assert.equal(result.uploadCalls, 3);
      assert.ok(result.firstResultMs < result.batchMs);
      assert.ok(
        result.states.findIndex((r) => r.i === 0 && r.status === "completed") <
          result.states.findIndex((r) => r.i === 2 && r.status === "completed"),
      );
      assert.ok(mode !== "event-driven" || result.polls >= 6);
    }
    await page.locator("#mode").selectOption("serverless");
    await page.locator("#revision").fill("a".repeat(40));
    await page.locator("#rules").fill("fixture");
    await page.locator("#documents").setInputFiles(
      ["first.pdf", "third.pdf"].map((name) => ({
        name,
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF"),
      })),
    );
    const manifest = {
      schemaVersion: 1,
      rules: "fixture",
      assignmentHash: createHash("sha256").update("").digest("hex"),
      documents: ["first.pdf", "third.pdf"].map((name) => ({
        name,
        size: 4,
        sha256: createHash("sha256").update("%PDF").digest("hex"),
      })),
    };
    await page.locator("#manifest").setInputFiles({
      name: "manifest.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(manifest)),
    });
    await page.locator("#repeats").fill("1");
    await page.locator("#warmup").fill("0");
    await page.evaluate(() => {
      window.records = [];
      window.addEventListener("experiment-record", (event) =>
        window.records.push(event.detail),
      );
    });
    await page.locator("#run").click();
    await page.waitForFunction(() =>
      window.records.some((r) => r.event === "experiment.summary"),
    );
    const runner = await page.evaluate(() => window.records);
    assert.equal(
      runner.find((r) => r.event === "experiment.config").schemaVersion,
      2,
    );
    assert.equal(
      runner.find((r) => r.event === "experiment.summary").successfulDocuments,
      2,
    );
    await page.locator("#cleanup").click();
    await page.waitForFunction(() =>
      window.records.some((r) => r.event === "experiment.cleanup"),
    );
    // A truncated analysis response must stop the runner and subsequent repetitions.
    disconnectSecond = true;
    const interruptedFiles = ["first.pdf", "second.pdf", "third.pdf"];
    const interruptedManifest = {
      ...manifest,
      documents: interruptedFiles.map((name) => ({
        name,
        size: 4,
        sha256: createHash("sha256").update("%PDF").digest("hex"),
      })),
    };
    await page
      .locator("#documents")
      .setInputFiles(
        interruptedFiles.map((name) => ({
          name,
          mimeType: "application/pdf",
          buffer: Buffer.from("%PDF"),
        })),
      );
    await page
      .locator("#manifest")
      .setInputFiles({
        name: "manifest.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(interruptedManifest)),
      });
    await page.locator("#repeats").fill("3");
    await page.evaluate(() => {
      window.records = [];
    });
    const before = attempts.filter((r) =>
      r.pathname.endsWith("/analyze"),
    ).length;
    await page.locator("#run").click();
    await page.waitForFunction(() =>
      window.records.some((r) => r.event === "experiment.summary"),
    );
    const interrupted = await page.evaluate(() => window.records);
    const summary = interrupted.find((r) => r.event === "experiment.summary");
    assert.equal(summary.outcome, "interrupted_unknown_analysis");
    assert.equal(summary.aborted, true);
    assert.equal(summary.completedBatches, 0);
    assert.equal(summary.failedDocuments, 0);
    assert.equal(
      interrupted.find((r) => r.event === "experiment.batch").batchMs,
      null,
    );
    assert.equal(
      attempts.filter((r) => r.pathname.endsWith("/analyze")).length - before,
      2,
    );
    assert.equal(await page.locator("#cleanup").isDisabled(), true);
    page.once("dialog", async (dialog) => {
      assert.match(dialog.message(), /расход/);
      await dialog.dismiss();
    });
    await page.locator("#run").click();
    assert.equal(
      attempts.filter((r) => r.pathname.endsWith("/analyze")).length - before,
      2,
    );

    // CLI exports the interrupted observation, exits nonzero and skips requested cleanup.
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "thesis-unknown-cli-"));
    for (const name of interruptedFiles)
      fs.writeFileSync(path.join(temp, name), "%PDF");
    fs.writeFileSync(
      path.join(temp, "manifest.json"),
      JSON.stringify(interruptedManifest),
    );
    fs.writeFileSync(
      path.join(temp, "session.json"),
      JSON.stringify({ cookies: [], origins: [] }),
    );
    fs.writeFileSync(
      path.join(temp, "config.json"),
      JSON.stringify({
        frontendOrigin: service.origin,
        mode: "serverless",
        protocol: "document-pipeline-v2",
        revision: "a".repeat(40),
        storageState: "session.json",
        manifest: "manifest.json",
        documents: interruptedFiles,
        concurrency: 1,
        repeats: 3,
        warmup: 0,
        headless: true,
        channel: "chrome",
        cleanup: true,
      }),
    );
    const cleanupBefore = attempts.filter((r) =>
      r.pathname.endsWith("/cleanup-run"),
    ).length;
    ahead = 0; // A previous interrupted run can leave one uploaded PDF unconsumed.
    const child = spawn(
      process.execPath,
      [
        "scripts/run-browser-experiment.mjs",
        path.join(temp, "config.json"),
        path.join(temp, "out"),
      ],
      { env: process.env, stdio: "pipe" },
    );
    let output = "";
    child.stdout.on("data", (data) => {
      output += data;
    });
    child.stderr.on("data", (data) => {
      output += data;
    });
    const [exitCode] = await once(child, "close");
    assert.equal(exitCode, 1, output);
    const exported = fs
      .readFileSync(path.join(temp, "out.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(
      exported.find((r) => r.event === "experiment.summary").outcome,
      "interrupted_unknown_analysis",
    );
    assert.ok(exported.some((r) => r.event === "document.interrupted"));
    assert.equal(
      attempts.filter((r) => r.pathname.endsWith("/cleanup-run")).length,
      cleanupBefore,
    );
    assert.equal(maxUpload, 1);
    assert.equal(maxAnalysis, 1);
    assert.ok(maxAhead <= 1);
    assert.ok(attempts.some((r) => r.pathname.includes("/documents/result")));
  } finally {
    await browser.close();
    await new Promise((resolve) => service.server.close(resolve));
  }
});
