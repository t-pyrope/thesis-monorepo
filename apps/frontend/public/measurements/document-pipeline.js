import { readMeasuredResponse } from "./client.js";

export const UNKNOWN_ANALYSIS_MESSAGE =
  "Не удалось получить результат. Серверная обработка могла продолжиться";
class ConfirmedAnalysisError extends Error {}

// Shared by the UI and experiment runner. One upload producer, one analysis consumer.
// Producer waits until consumer takes a document, so at most one next PDF is prefetched.
export async function runDocumentBatch({
  files,
  runId,
  rules,
  assignment,
  request,
  signal,
  onChange = () => {},
  emit: sink = () => {},
  retry = 0,
  references = [],
  pollIntervalMs = 2000,
  indices = files.map((_, i) => i),
}) {
  const emit = (record) => {
    try {
      sink({ retry, ...record });
    } catch {
      /* observational */
    }
  };
  const started = performance.now();
  let firstResultMs = null;
  let stopped = false,
    unknownAnalysisIndex = null,
    unknownAnalysisId = null;
  const uploads = new AbortController();
  const stopUploads = () => {
    uploads.abort();
    changed();
  };
  const rows = files.map((file, index) => ({
    index,
    name: file.name,
    status: "waiting",
    reference: references[index],
  }));
  const notify = (index, fields) => {
    Object.assign(rows[index], fields);
    onChange(index, { ...rows[index] });
  };
  const json = async (path, body, operation, index, requestSignal = signal) => {
    const serialized = JSON.stringify(body);
    const { response, text } = await readMeasuredResponse(
      () =>
        request(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: serialized,
          signal: requestSignal,
        }),
      {
        runId,
        index,
        operation,
        requestBodyBytes: new TextEncoder().encode(serialized).byteLength,
      },
      emit,
    );
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error(`Invalid ${operation} response`);
    }
    if (!response.ok)
      throw new Error(value?.error ?? `HTTP ${response.status}`);
    return value;
  };
  const delay = () =>
    new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, pollIntervalMs);
      signal.addEventListener("abort", abort, { once: true });
    });
  let queued = null,
    producerDone = false;
  const waiters = new Set();
  const changed = () => {
    for (const resolve of waiters) resolve();
    waiters.clear();
  };
  const wait = () =>
    new Promise((resolve) => {
      waiters.add(resolve);
    });
  const producer = async () => {
    try {
      for (const index of indices) {
        if (signal.aborted || stopped) break;
        // Cannot upload another until this single prefetched item is consumed.
        while (queued !== null && !signal.aborted && !stopped) await wait();
        if (signal.aborted || stopped) break;
        const documentStarted = performance.now();
        try {
          let reference = rows[index].reference;
          if (!reference) {
            notify(index, { status: "uploading", documentStarted });
            reference = await json(
              "/documents/prepare",
              { name: files[index].name, size: files[index].size, runId },
              "prepare",
              index,
              uploads.signal,
            );
            notify(index, { reference }); // Retain ID even if the upload fails.
            const { response } = await readMeasuredResponse(
              () =>
                fetch(reference.uploadUrl, {
                  method: "PUT",
                  body: files[index],
                  headers: { "Content-Type": "application/pdf" },
                  signal: uploads.signal,
                }),
              {
                runId,
                index,
                operation: "upload",
                filePayloadBytes: files[index].size,
                requestBodyBytes: files[index].size,
              },
              emit,
            );
            if (!response.ok)
              throw new Error(`Upload failed (HTTP ${response.status})`);
          }
          if (stopped || signal.aborted) {
            notify(index, { status: "ready", reference, uploaded: true });
            break;
          }
          notify(index, {
            status: "ready",
            reference,
            uploaded: true,
            documentStarted,
          });
          queued = index;
          changed();
          // Wait until consumer takes the item, then upload one next item.
          while (queued !== null && !signal.aborted && !stopped) await wait();
        } catch (error) {
          if (stopped || signal.aborted) {
            notify(index, { status: "waiting", reference: undefined });
          } else {
            notify(index, {
              status: "error",
              error: error.message,
              reference: undefined,
            });
            emit({
              event: "document.end",
              runId,
              index,
              success: false,
              operation: "upload",
              elapsedMs: performance.now() - documentStarted,
            });
          }
        }
      }
    } finally {
      producerDone = true;
      changed();
    }
  };
  const abort = () => stopUploads();
  signal.addEventListener("abort", abort, { once: true });
  try {
    await Promise.all([
      producer(),
      (async () => {
        while (!signal.aborted && !stopped) {
          while (
            queued === null &&
            !producerDone &&
            !signal.aborted &&
            !stopped
          )
            await wait();
          if (signal.aborted || stopped || (queued === null && producerDone))
            break;
          const index = queued;
          queued = null;
          changed();
          const row = rows[index];
          notify(index, { status: "analyzing" });
          let receiving = "analysis";
          try {
            const body = new FormData();
            body.set("rules", rules);
            body.set("assignment", assignment);
            body.set("ticket", row.reference.ticket);
            const { response, text } = await readMeasuredResponse(
              () => request("/analyze", { method: "POST", body, signal }),
              {
                runId,
                index,
                operation: "analysis",
                analysisId: row.reference.analysisId,
              },
              emit,
            );
            let result = JSON.parse(text);
            if (!response.ok) {
              if (response.status === 410)
                notify(index, { reference: undefined });
              // A gateway/service availability response cannot prove the analysis stopped.
              if (
                [502, 503, 504].includes(response.status) ||
                typeof result.error !== "string"
              )
                throw new Error(`Uncertain HTTP ${response.status}`);
              throw new ConfirmedAnalysisError(result.error);
            }
            if (response.status === 202) {
              const jobId = result.jobId;
              if (jobId !== row.reference.analysisId)
                throw new Error("Invalid job ID");
              while (true) {
                receiving = "poll";
                const statusResponse = await readMeasuredResponse(
                  () => request(`/analyze/jobs/${jobId}`, { signal }),
                  { runId, index, operation: "poll" },
                  emit,
                );
                const state = JSON.parse(statusResponse.text);
                if (!statusResponse.response.ok)
                  throw new Error(
                    `Status unavailable (HTTP ${statusResponse.response.status})`,
                  );
                if (state.status === "failed") {
                  if (state.error?.includes("Nahrajte"))
                    notify(index, { reference: undefined });
                  throw new ConfirmedAnalysisError(
                    state.error ?? "Analysis failed",
                  );
                }
                if (state.status === "completed") {
                  receiving = "result";
                  result = await json(
                    "/documents/result",
                    { ticket: row.reference.ticket },
                    "result",
                    index,
                  );
                  break;
                }
                if (!["queued", "running"].includes(state.status))
                  throw new Error("Invalid job status");
                await delay();
              }
            }
            if (!result?.[row.name]?.pdf || !result?.[row.name]?.ai)
              throw new Error("Invalid analysis result");
            firstResultMs ??= performance.now() - started;
            notify(index, {
              status: "completed",
              result: result[row.name],
              error: undefined,
            });
            emit({
              event: "document.end",
              runId,
              index,
              analysisId: row.reference.analysisId,
              success: true,
              elapsedMs: performance.now() - row.documentStarted,
            });
          } catch (error) {
            if (error instanceof ConfirmedAnalysisError) {
              notify(index, { status: "error", error: error.message });
              emit({
                event: "document.end",
                runId,
                index,
                analysisId: row.reference?.analysisId,
                success: false,
                outcome: "confirmed_error",
                elapsedMs: performance.now() - row.documentStarted,
              });
            } else {
              stopped = true;
              unknownAnalysisIndex = index;
              unknownAnalysisId = row.reference?.analysisId ?? null;
              notify(index, {
                status: "unknown",
                error: UNKNOWN_ANALYSIS_MESSAGE,
              });
              emit({
                event: "document.interrupted",
                runId,
                index,
                analysisId: unknownAnalysisId,
                outcome: "unknown",
                operation: receiving,
                reason: "response_unavailable_or_invalid",
                errorName: error instanceof Error ? error.name : "UnknownError",
                elapsedMs: performance.now() - row.documentStarted,
              });
              stopUploads();
            }
          }
        }
      })(),
    ]);
  } finally {
    signal.removeEventListener("abort", abort);
    uploads.abort();
  }
  const interrupted = stopped || signal.aborted;
  return {
    rows,
    firstResultMs,
    batchMs: performance.now() - started,
    interrupted,
    completed: !interrupted,
    unknownAnalysisIndex,
    unknownAnalysisId,
  };
}
