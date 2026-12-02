import { runDocumentBatch } from "./document-pipeline.js";
import { readMeasuredResponse } from "./client.js";
export async function pipelineExperiment({
  files,
  manifest,
  mode,
  origin,
  rules,
  assignment,
  repeats,
  warmup,
  revision,
  settings,
  signal,
  push,
}) {
  if (!/^[a-f0-9]{40}$/.test(revision))
    throw new Error("Provide the full source commit SHA.");
  const runId = crypto.randomUUID();
  const request = (path, init = {}) =>
    fetch(mode === "traditional" ? `${origin}${path}` : `/api${path}`, {
      ...init,
      credentials: mode === "traditional" ? "include" : "same-origin",
      cache: "no-store",
    });
  push({
    event: "experiment.config",
    schemaVersion: 2,
    protocol: "document-pipeline-v2",
    runId,
    revision,
    ...window.__experimentSource,
    mode,
    settings,
    settingsSource: "operator_config_not_runtime_verified",
    uploadConcurrency: 1,
    analysisConcurrency: 1,
    prefetchDocuments: 1,
    repeats,
    warmup,
    documents: manifest,
    rules,
    assignmentHash: [
      ...new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(assignment),
        ),
      ),
    ]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(""),
    browser: navigator.userAgent,
    startedAt: new Date().toISOString(),
    runnerRetries: 0,
  });
  let firstResultMs = null,
    start,
    windowStart,
    windowEnd,
    successfulDocuments = 0,
    failedDocuments = 0;
  const batches = [];
  let interrupted = false,
    unknownAnalysisId = null,
    unknownAnalysisIndex = null;
  run: for (const phase of ["warmup", "measured"]) {
    if (phase === "measured") {
      start = performance.now();
      windowStart = new Date().toISOString();
    }
    for (
      let iteration = 0;
      iteration < (phase === "warmup" ? warmup : repeats) && !signal.aborted;
      iteration++
    ) {
      const metadata = {
        experimentRunId: runId,
        phase,
        iteration,
        mode,
        retry: 0,
      };
      const observation = await runDocumentBatch({
        files,
        runId,
        rules,
        assignment,
        request,
        signal,
        emit: (record) => {
          push({ ...record, ...metadata });
          if (
            phase === "measured" &&
            record.event === "document.end" &&
            record.success
          )
            firstResultMs ??= performance.now() - start;
        },
      });
      const success = observation.rows.filter(
        (row) => row.status === "completed",
      ).length;
      push({
        event: "experiment.batch",
        runId,
        ...metadata,
        firstResultMs: observation.firstResultMs,
        batchMs: observation.completed ? observation.batchMs : null,
        elapsedMs: observation.batchMs,
        completed: observation.completed,
        interrupted: observation.interrupted,
        unknownAnalysisId: observation.unknownAnalysisId,
        unknownAnalysisIndex: observation.unknownAnalysisIndex,
        successfulDocuments: success,
        failedDocuments: observation.rows.filter(
          (row) => row.status === "error",
        ).length,
      });
      if (phase === "measured") {
        successfulDocuments += success;
        failedDocuments += observation.rows.filter(
          (row) => row.status === "error",
        ).length;
        batches.push(observation);
      }
      if (observation.interrupted) {
        interrupted = true;
        unknownAnalysisId = observation.unknownAnalysisId;
        unknownAnalysisIndex = observation.unknownAnalysisIndex;
        break run;
      }
    }
  }
  windowEnd = new Date().toISOString();
  const windowMs = start === undefined ? 0 : performance.now() - start;
  const summary = {
    event: "experiment.summary",
    schemaVersion: 2,
    runId,
    firstResultMs,
    windowMs,
    windowStart,
    windowEnd,
    successfulDocuments,
    failedDocuments,
    attemptedBatches: batches.length,
    completedBatches: batches.filter((batch) => batch.completed).length,
    completed: !interrupted && !signal.aborted,
    unknownAnalysisId,
    unknownAnalysisIndex,
    outcome: unknownAnalysisId
      ? "interrupted_unknown_analysis"
      : interrupted || signal.aborted
        ? "interrupted"
        : "completed",
    aborted: interrupted || signal.aborted,
    throughputDocumentsPerSecond:
      !interrupted && !signal.aborted && windowMs
        ? successfulDocuments / (windowMs / 1000)
        : null,
    windowBoundary:
      "first_upload_dispatch_to_last_result_validation_cleanup_reported_separately",
  };
  push(summary);
  return {
    summary,
    cleanup: async () => {
      if (summary.aborted)
        throw new Error(
          "Cleanup is disabled: server analysis may still be running.",
        );
      // Explicit, separately timed action. Does not rerun inference.
      const started = performance.now();
      const { response, text } = await readMeasuredResponse(
        () =>
          request("/documents/cleanup-run", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ runId }),
          }),
        { runId, operation: "cleanup", phase: "cleanup" },
        push,
      );
      push({
        event: "experiment.cleanup",
        runId,
        elapsedMs: performance.now() - started,
        success: response.ok,
        result: JSON.parse(text),
      });
    },
  };
}
