import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregate, csv } from "../aggregate-measurements.mjs";
test("deduplicate batch summaries and transport observations without summing durations", () => {
  const summary = (id) => ({
    event: "analysis.request.end",
    requestId: "r",
    analysisId: id,
    analysisSuccess: true,
    requestDurationMs: 100,
    openaiCallCount: 2,
    approximateBytesSent: 10,
    approximateBytesReceived: 20,
  });
  const events = [
    summary("a"),
    summary("b"),
    summary("a"),
    {
      event: "analysis.backend",
      requestId: "r",
      backendProcessingMs: 90,
      backendResponsePreparationMs: 95,
      browserRequestBodyBytes: null,
    },
    { event: "analysis.client", requestId: "r", clientResponseMs: 120 },
    { event: "http.inbound", requestId: "r" },
    { event: "browser.http.attempt.end", requestId: "r", attemptId: "b1" },
    {
      event: "http.attempt.start",
      requestId: "r",
      attemptId: "o1",
      direction: "backend_to_openai",
    },
    {
      event: "http.attempt.start",
      requestId: "r",
      attemptId: "o1",
      direction: "backend_to_openai",
    },
    {
      event: "http.attempt.end",
      requestId: "r",
      attemptId: "o1",
      httpStatus: 503,
    },
    {
      event: "http.attempt.start",
      requestId: "r",
      attemptId: "o2",
      direction: "backend_to_openai",
    },
  ];
  const { rows } = aggregate(events);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].backendProcessingMs, 90);
  assert.equal(rows[0].backendResponsePreparationMs, 95);
  assert.equal(rows[0].clientResponseMs, 120);
  assert.equal(rows[0].sdkOperations, 4);
  assert.equal(rows[0].openaiHttpAttempts, 2);
  assert.equal(rows[0].browserToBackendAttempts, 1);
  assert.equal(rows[0].browserRequestBodyBytes, null);
  assert.equal(rows[0].startedDocuments, 2);
  assert.ok(csv([{ requestId: 'a,"b', value: null }]).includes('"a,""b"'));
});

test("client failures without a BE ID remain separate rows with unknown backend data", () => {
  const { rows } = aggregate([
    {
      event: "analysis.client",
      requestId: null,
      clientRequestId: "local-failure",
      clientResponseMs: null,
      httpStatus: null,
      success: false,
    },
    {
      event: "experiment.result",
      requestId: null,
      clientRequestId: "local-failure",
      successfulDocuments: 0,
    },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].requestId, null);
  assert.equal(rows[0].clientRequestId, "local-failure");
  assert.equal(rows[0].backendProcessingMs, null);
  assert.equal(rows[0].successfulReceivedDocuments, 0);
});

test("a shared Upstash pipeline is counted once globally and has no false per-request attribution", () => {
  const events = [
    { event: "analysis.backend", requestId: "r1" },
    { event: "analysis.backend", requestId: "r2" },
    {
      event: "http.attempt.start",
      attemptId: "u1",
      direction: "backend_to_upstash",
      candidateRequestIds: ["r1", "r2"],
    },
    {
      event: "analysis.client",
      requestId: "r1",
      runId: "run",
      phase: "measured",
    },
    {
      event: "analysis.client",
      requestId: "r2",
      runId: "run",
      phase: "measured",
    },
    {
      event: "experiment.summary",
      runId: "run",
      windowMs: 100,
      successfulDocuments: 2,
    },
  ];
  const { rows, runSummaries, transportSummary } = aggregate(events);
  assert.ok(
    rows.every(
      (r) =>
        r.upstashHttpAttempts === null &&
        r.upstashAmbiguousAttemptIds[0] === "u1",
    ),
  );
  assert.equal(transportSummary.upstashHttpAttempts, 1);
  assert.equal(runSummaries[0].outgoingHttpAttemptsIncludingWarmup.upstash, 1);
});
