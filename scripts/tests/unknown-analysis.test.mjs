import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runDocumentBatch,
  UNKNOWN_ANALYSIS_MESSAGE,
} from "../../apps/frontend/public/measurements/document-pipeline.js";
import { pipelineExperiment } from "../../apps/frontend/public/measurements/pipeline-experiment.js";

const files = ["first.pdf", "second.pdf", "third.pdf", "fourth.pdf"].map(
  (name) => new File(["%PDF"], name, { type: "application/pdf" }),
);
function fixture(mode, failure) {
  const analyses = [],
    records = [];
  let prepared = 0;
  const request = async (path, init = {}) => {
    if (path === "/documents/prepare") {
      const { name } = JSON.parse(init.body);
      prepared++;
      return Response.json({
        analysisId: name,
        ticket: name,
        uploadUrl: "data:application/json,%7B%7D",
      });
    }
    if (path === "/analyze") {
      const name = init.body.get("ticket");
      analyses.push(name);
      if (name === "second.pdf") {
        if (failure === "network") throw new TypeError("Fixture disconnected");
        if (failure === "gateway")
          return Response.json({ error: "Bad gateway" }, { status: 502 });
        if (failure === "truncated")
          return new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(new TextEncoder().encode("{"));
                c.error(new Error("Body disconnected"));
              },
            }),
          );
        if (failure === "malformed") return new Response("{invalid");
        if (failure === "confirmed")
          return Response.json({ error: "Analysis failed" }, { status: 500 });
        if (mode === "event-driven")
          return Response.json({ jobId: name }, { status: 202 });
      }
      return Response.json({ [name]: { pdf: {}, ai: {} } });
    }
    if (path.startsWith("/analyze/jobs/")) {
      if (failure === "poll-network")
        throw new TypeError("Status disconnected");
      if (failure === "poll-404")
        return Response.json({ error: "Not found" }, { status: 404 });
      if (failure === "job-failed")
        return Response.json({ status: "failed", error: "Analysis failed" });
      return Response.json({ status: "completed" });
    }
    if (path === "/documents/result")
      throw new TypeError("Result disconnected");
    throw new Error(`Unexpected request ${path}`);
  };
  return {
    request,
    analyses,
    records,
    get prepared() {
      return prepared;
    },
  };
}
for (const mode of ["traditional", "serverless", "event-driven"]) {
  for (const failure of [
    "network",
    "truncated",
    "malformed",
    "gateway",
    ...(mode === "event-driven"
      ? ["poll-network", "poll-404", "result-network"]
      : []),
  ]) {
    test(`${mode}: ${failure} stops next analyses, preserves results, no retry or false document failure`, async () => {
      const f = fixture(mode, failure);
      const result = await runDocumentBatch({
        files,
        runId: "fixture",
        rules: "fixture",
        assignment: "",
        request: f.request,
        signal: new AbortController().signal,
        pollIntervalMs: 1,
        emit: (r) => f.records.push(r),
      });
      assert.deepEqual(f.analyses, ["first.pdf", "second.pdf"]);
      assert.ok(f.prepared <= 3); // Never upload fourth document after outcome became unknown.
      assert.equal(result.rows[0].status, "completed");
      assert.deepEqual(result.rows[0].result, { pdf: {}, ai: {} });
      assert.equal(result.rows[1].status, "unknown");
      assert.equal(result.rows[1].error, UNKNOWN_ANALYSIS_MESSAGE);
      assert.equal(result.completed, false);
      assert.equal(result.interrupted, true);
      assert.equal(result.unknownAnalysisId, "second.pdf");
      assert.equal(
        f.records.filter((r) => r.event === "document.interrupted").length,
        1,
      );
      assert.equal(
        f.records.filter((r) => r.event === "document.end" && r.index === 1)
          .length,
        0,
      );
    });
  }
  test(`${mode}: confirmed error allows later documents`, async () => {
    const f = fixture(
      mode,
      mode === "event-driven" ? "job-failed" : "confirmed",
    );
    const result = await runDocumentBatch({
      files,
      runId: "fixture",
      rules: "fixture",
      assignment: "",
      request: f.request,
      signal: new AbortController().signal,
    });
    assert.equal(result.completed, true);
    assert.equal(result.interrupted, false);
    assert.deepEqual(
      result.rows.map((row) => row.status),
      ["completed", "error", "completed", "completed"],
    );
    assert.equal(f.analyses.length, 4);
  });
}

test("runner: unknown outcome stops repetitions, exports interrupted batch, disables cleanup and completed throughput", async () => {
  const savedFetch = globalThis.fetch,
    savedWindow = globalThis.window;
  const f = fixture("serverless", "network");
  const events = [];
  globalThis.window = {};
  globalThis.fetch = (url, init) =>
    String(url).startsWith("data:")
      ? savedFetch(url, init)
      : f.request(String(url).replace(/^\/api/, ""), init);
  try {
    const outcome = await pipelineExperiment({
      files,
      manifest: [],
      mode: "serverless",
      rules: "fixture",
      assignment: "",
      repeats: 3,
      warmup: 0,
      revision: "a".repeat(40),
      signal: new AbortController().signal,
      push: (event) => events.push(event),
    });
    assert.equal(outcome.summary.aborted, true);
    assert.equal(outcome.summary.completed, false);
    assert.equal(outcome.summary.outcome, "interrupted_unknown_analysis");
    assert.equal(outcome.summary.unknownAnalysisId, "second.pdf");
    assert.equal(outcome.summary.completedBatches, 0);
    assert.equal(outcome.summary.attemptedBatches, 1);
    assert.equal(outcome.summary.successfulDocuments, 1);
    assert.equal(outcome.summary.failedDocuments, 0);
    assert.equal(outcome.summary.throughputDocumentsPerSecond, null);
    const batch = events.find((event) => event.event === "experiment.batch");
    assert.equal(batch.batchMs, null);
    assert.equal(batch.completed, false);
    assert.ok(batch.elapsedMs >= 0);
    assert.deepEqual(f.analyses, ["first.pdf", "second.pdf"]);
    await assert.rejects(outcome.cleanup(), /disabled/);
  } finally {
    globalThis.fetch = savedFetch;
    if (savedWindow === undefined) delete globalThis.window;
    else globalThis.window = savedWindow;
  }
});
