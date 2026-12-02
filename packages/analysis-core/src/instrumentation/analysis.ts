import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { channel } from "node:diagnostics_channel";

type Measurement = {
  analysisId: string;
  openaiCallCount: number;
  aiCallCount: number;
  approximateBytesSent: number;
  approximateBytesReceived: number;
  analysisSuccess?: boolean;
};

type RequestMetrics = {
  requestId: string;
  started: number;
  backendProcessingMs: number | null;
  backendResponsePreparationMs: number | null;
  browserRequestBodyBytes: number | null;
  browserRequestBodyComplete: boolean;
  backendResponseBodyBytes: number | null;
};
type StorageScope = { runId?: string; documentId?: string; operation: string };

type Attempt = {
  attemptId: string;
  requestId?: string;
  analysisId?: string;
  callId?: string;
  direction: string;
  method: string;
  started: number;
  headersReceived?: boolean;
  candidateRequestIds?: string[];
  correlation?: string;
};

// Next may bundle this module into several entry points. Share contexts and install
// diagnostics subscribers once per process to avoid duplicate attempt records.
const globalRuntime = globalThis as typeof globalThis & {
  __academicMetricsV2?: {
    context: AsyncLocalStorage<Measurement>;
    requestMetrics: AsyncLocalStorage<RequestMetrics>;
    callContext: AsyncLocalStorage<string>;
    requestContext: AsyncLocalStorage<string>;
    attempts: WeakMap<object, Attempt>;
    installed: boolean;
    windows: Set<{ maxActive: number }>;
    runtimeInstanceId: string;
    upstashScopes: Set<string>;
    storageContext: AsyncLocalStorage<StorageScope>;
  };
};

const runtime = (globalRuntime.__academicMetricsV2 ??= {
  context: new AsyncLocalStorage<Measurement>(),
  requestMetrics: new AsyncLocalStorage<RequestMetrics>(),
  callContext: new AsyncLocalStorage<string>(),
  requestContext: new AsyncLocalStorage<string>(),
  attempts: new WeakMap<object, Attempt>(),
  installed: false,
  windows: new Set(),
  runtimeInstanceId: randomUUID(),
  upstashScopes: new Set(),
  storageContext: new AsyncLocalStorage<StorageScope>(),
});

const { context, requestMetrics, callContext, requestContext, attempts } =
  runtime;

export function withStorageOperation<T>(
  scope: StorageScope,
  work: () => Promise<T>,
): Promise<T> {
  return runtime.storageContext.run(scope, work);
}

export function currentRequestId() {
  return requestContext.getStore();
}

// Payload diagnostics contain counts/hashes only, never document text or secrets.
export function logAnalysisDiagnostic(event: string, fields: object) {
  log({
    ...fields,
    event,
    requestId: currentRequestId(),
    analysisId: context.getStore()?.analysisId,
  });
}

export function captureAnalysisBoundary() {
  return {
    started: performance.now(),
    requestStart: new Date().toISOString(),
    resourceStart: process.memoryUsage(),
    cpuStart: process.cpuUsage(),
  };
}

export function recordRequestBody(bytes: number, complete: boolean) {
  const metrics = requestMetrics.getStore();

  if (metrics) {
    metrics.browserRequestBodyBytes = bytes;
    metrics.browserRequestBodyComplete = complete;
  }
}

// Called exactly where the result becomes ready, before its normal serialization.
export function prepareAnalysisBody(body: unknown, json = true): string {
  const metrics = requestMetrics.getStore();

  if (metrics)
    metrics.backendProcessingMs = performance.now() - metrics.started;
  const text = json ? JSON.stringify(body) : String(body);

  if (metrics) {
    metrics.backendResponsePreparationMs = performance.now() - metrics.started;
    metrics.backendResponseBodyBytes = Buffer.byteLength(text, "utf8");
  }
  return text;
}

export async function measuredFormData(request: Request): Promise<FormData> {
  if (!request.body) return request.formData();
  let bytes = 0;

  const body = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        recordRequestBody(bytes, false);
        controller.enqueue(chunk);
      },
      flush() {
        recordRequestBody(bytes, true);
      },
    }),
  );
  // Streaming counter; the existing formData parser remains the only body buffer.
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body,
    duplex: "half",
    signal: request.signal,
  } as RequestInit).formData();
}

// Observe actual Node fetch transport dispatches, including SDK retries/redirects.
// Do not also count fetch calls or SDK operations as HTTP attempts.
if (!runtime.installed) {
  runtime.installed = true;
  channel("undici:request:create").subscribe((message) => {
    try {
      const { request } = message as {
        request: { origin: string; method: string; path?: string };
      };
      const host = new URL(String(request.origin)).host;
      const redisHost = process.env.UPSTASH_REDIS_REST_URL
        ? new URL(process.env.UPSTASH_REDIS_REST_URL).host
        : null;
      const openaiHost = new URL(
        process.env.OPENAI_BASE_URL ?? "https://api.openai.com",
      ).host;
      const ollamaHost =
        process.env.AI_PROVIDER === "ollama"
          ? new URL(process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434")
              .host
          : null;
      const direction =
        host === ollamaHost
          ? "backend_to_ollama"
          : host === openaiHost
            ? "backend_to_openai"
            : host === redisHost
              ? "backend_to_upstash"
              : host === "blob.vercel-storage.com" ||
                  host.endsWith(".blob.vercel-storage.com") ||
                  (process.env.VERCEL_BLOB_API_URL &&
                    host === new URL(process.env.VERCEL_BLOB_API_URL).host)
                ? request.method === "DELETE" ||
                  request.path?.split("?")[0] === "/delete"
                  ? "backend_to_blob_cleanup"
                  : "backend_to_blob"
                : null;
      if (!direction) return;
      const candidates =
        direction === "backend_to_upstash" ? [...runtime.upstashScopes] : [];
      // Auto-pipelining can combine commands from concurrent requests. Do not assign
      // the whole shared HTTP request to whichever ALS context happened to flush it.
      const ambiguous = candidates.length > 1;
      const metadata = {
        ...runtime.storageContext.getStore(),
        attemptId: randomUUID(),
        requestId: ambiguous ? undefined : currentRequestId(),
        candidateRequestIds: candidates,
        correlation: ambiguous
          ? "ambiguous_concurrent_upstash"
          : "async_context",
        analysisId: context.getStore()?.analysisId,
        callId: callContext.getStore(),
        direction,
        method: request.method,
        started: performance.now(),
      };
      attempts.set(request, metadata);
      const { started: _started, ...fields } = metadata;
      void _started;

      log({ event: "http.attempt.start", ...fields, processId: process.pid });
    } catch {
      /* diagnostics must not affect transport */
    }
  });
  function endAttempt(message: unknown, failed: boolean) {
    try {
      const { request, response, error } = message as {
        request: object;
        response?: { statusCode: number };
        error?: Error;
      };

      const metadata = attempts.get(request);

      if (!metadata) return;

      if (metadata.headersReceived) {
        if (failed)
          log({
            event: "http.attempt.body_error",
            attemptId: metadata.attemptId,
            requestId: metadata.requestId,
            errorName: error?.name,
          });
        attempts.delete(request);
        return;
      }

      if (failed) attempts.delete(request);
      else metadata.headersReceived = true;

      const { started, headersReceived: _headers, ...fields } = metadata;
      void _headers;

      log({
        event: "http.attempt.end",
        ...fields,
        processId: process.pid,
        httpStatus: response?.statusCode ?? null,
        transportError: failed,
        errorName: error?.name,
        durationMs: performance.now() - started,
        completionBoundary: "response_headers_or_transport_error",
      });
    } catch {
      /* diagnostics must not affect transport */
    }
  }
  channel("undici:request:headers").subscribe((message) =>
    endAttempt(message, false),
  );
  channel("undici:request:error").subscribe((message) =>
    endAttempt(message, true),
  );
  channel("undici:request:trailers").subscribe((message) => {
    attempts.delete((message as { request: object }).request);
  });
}

export function logInboundAttempt(fields: {
  requestId: string;
  method: string;
  httpStatus: number;
  requestBodyBytes: number | null;
  responseBodyBytes: number | null;
  source: string;
  requestBodyComplete?: boolean;
  responseBodyComplete?: boolean;
}) {
  log({ event: "http.inbound", direction: "browser_to_backend", ...fields });
}

export function logAnalysisError(event: string, error: unknown) {
  // Do not serialize arbitrary error fields (SDK errors may contain payloads).
  log({
    event,
    requestId: requestContext.getStore(),
    analysisId: context.getStore()?.analysisId,
    error:
      error instanceof Error
        ? { name: error.name, message: error.message, stack: error.stack }
        : { name: "UnknownError", message: "Non-Error value thrown" },
  });
}

export async function measureAnalysisStage<T>(
  stage: string,
  work: () => Promise<T>,
  pageNumber?: number,
): Promise<T> {
  const started = performance.now();
  const rateScope =
    stage === "request.rate_limit" ? currentRequestId() : undefined;

  if (rateScope) runtime.upstashScopes.add(rateScope);

  const metadata = {
    requestId: requestContext.getStore(),
    analysisId: context.getStore()?.analysisId,
    stage,
    pageNumber,
  };

  log({ event: "analysis.stage.start", ...metadata });

  try {
    const result = await work();

    log({
      event: "analysis.stage.end",
      ...metadata,
      durationMs: performance.now() - started,
    });

    return result;
  } catch (error) {
    log({
      event: "analysis.stage.failed",
      ...metadata,
      durationMs: performance.now() - started,
    });

    logAnalysisError("analysis.error", error);
    throw error;
  } finally {
    if (rateScope) runtime.upstashScopes.delete(rateScope);
  }
}

// Only explicitly constructed metadata reaches the logger.
function log(metadata: object) {
  try {
    console.log(
      JSON.stringify({
        eventAt: new Date().toISOString(),
        runtimeInstanceId: runtime.runtimeInstanceId,
        ...metadata,
      }),
    );
  } catch {
    // Measurement failures must never change application behavior.
  }
}

export function approximateJsonBytes(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
  } catch {
    return 0;
  }
}

function measurement(): Measurement {
  return {
    analysisId: randomUUID(),
    openaiCallCount: 0,
    aiCallCount: 0,
    approximateBytesSent: 0,
    approximateBytesReceived: 0,
  };
}

export async function measureAnalysisRequest<R extends { status: number }>(
  handler: (
    measureDocument: <T>(work: () => Promise<T>) => Promise<T>,
  ) => Promise<R>,
  requestId: string = randomUUID(),
  inbound?: { method: string; observedAtProxy: boolean },
  boundary = captureAnalysisBoundary(),
): Promise<R> {
  const { requestStart, started, resourceStart, cpuStart } = boundary;
  const analyses: Measurement[] = [];
  const resourceWindow = { maxActive: runtime.windows.size + 1 };
  runtime.windows.add(resourceWindow);
  const concurrentAtStart = runtime.windows.size;
  for (const window of runtime.windows)
    window.maxActive = Math.max(window.maxActive, concurrentAtStart);
  let sampledPeakRss = resourceStart.rss;
  const sampler = setInterval(() => {
    sampledPeakRss = Math.max(sampledPeakRss, process.memoryUsage().rss);
  }, 50);
  sampler.unref();

  const timings: RequestMetrics = {
    requestId,
    started,
    backendProcessingMs: null,
    backendResponsePreparationMs: null,
    browserRequestBodyBytes: null,
    browserRequestBodyComplete: false,
    backendResponseBodyBytes: null,
  };
  let httpStatus = 500;

  log({
    event: "analysis.request.start",
    requestId,
    requestStart,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
  });
  try {
    const response = await requestContext.run(requestId, () =>
      requestMetrics.run(timings, () =>
        handler(async (work) => {
          const metrics = measurement();
          analyses.push(metrics);
          return context.run(metrics, async () => {
            log({
              event: "analysis.start",
              requestId,
              analysisId: metrics.analysisId,
            });
            try {
              const result = await work();
              metrics.analysisSuccess = true;
              return result;
            } catch (error) {
              metrics.analysisSuccess = false;
              throw error;
            }
          });
        }),
      ),
    );
    httpStatus = response.status;
    return response;
  } finally {
    const requestEnd = new Date().toISOString();
    const requestDurationMs = performance.now() - started;
    clearInterval(sampler);
    const resourceEnd = process.memoryUsage();
    const cpu = process.cpuUsage(cpuStart);
    runtime.windows.delete(resourceWindow);

    log({
      event: "analysis.backend",
      requestId,
      httpStatus,
      processId: process.pid,
      backendProcessingMs: timings.backendProcessingMs,
      backendResponsePreparationMs: timings.backendResponsePreparationMs,
      browserRequestBodyBytes: timings.browserRequestBodyBytes,
      browserRequestBodyComplete: timings.browserRequestBodyComplete,
      backendResponseBodyBytes: timings.backendResponseBodyBytes,
      requestBodyMethod: "consumed_stream_chunks",
      responseBodyMethod: "utf8_serialized_body",
      cpuUserUs: cpu.user,
      cpuSystemUs: cpu.system,
      resourceScope: "process_during_request_window",
      memoryStart: resourceStart,
      memoryEnd: resourceEnd,
      sampledPeakRss: Math.max(sampledPeakRss, resourceEnd.rss),
      memorySampleIntervalMs: 50,
      concurrentAtStart,
      maxActiveRequests: resourceWindow.maxActive,
    });

    if (inbound)
      log({
        event: inbound.observedAtProxy ? "http.inbound.end" : "http.inbound",
        direction: "browser_to_backend",
        requestId,
        method: inbound.method,
        httpStatus,
        requestBodyBytes: timings.browserRequestBodyBytes,
        requestBodyComplete: timings.browserRequestBodyComplete,
        responseBodyBytes: timings.backendResponseBodyBytes,
        source: "web_handler_prepared_body",
      });

    // Rejected/invalid requests still get a zero-call summary.
    for (const metrics of analyses.length ? analyses : [measurement()]) {
      log({
        event: "analysis.request.end",
        requestId,
        ...metrics,
        requestStart,
        requestEnd,
        requestDurationMs,
        httpStatus,
        success:
          httpStatus >= 200 &&
          httpStatus < 300 &&
          metrics.analysisSuccess !== false,
        callCountUnit: "sdk_operation",
        byteEstimateUnit: "payload_excluding_retries_and_transport_overhead",
      });
    }
  }
}

export async function measureAICall<T>(
  operation: "files.create" | "responses.create" | "ollama.chat",
  approximateBytesSent: number,
  call: () => { withResponse(): Promise<{ data: T; response: Response }> },
  provider: "openai" | "ollama" = "openai",
): Promise<T> {
  const metrics = context.getStore();
  const requestId = requestContext.getStore();
  const callId = randomUUID();
  const callStart = new Date().toISOString();
  const started = performance.now();
  let httpStatus: number | null = null;
  let success = false;
  let approximateBytesReceived = 0;

  if (metrics) {
    metrics.aiCallCount++;
    if (provider === "openai") metrics.openaiCallCount++;
    metrics.approximateBytesSent += approximateBytesSent;
  }

  log({
    event: `analysis.${provider}.start`,
    provider,
    requestId,
    analysisId: metrics?.analysisId,
    callId,
    operation,
    callStart,
  });
  try {
    const { data, response } = await callContext.run(callId, () =>
      call().withResponse(),
    );

    httpStatus = response.status;
    approximateBytesReceived = approximateJsonBytes(data);
    success = response.ok;
    return data;
  } catch (error) {
    if (error && typeof error === "object") {
      if ("status" in error && typeof error.status === "number")
        httpStatus = error.status;
      if ("error" in error)
        approximateBytesReceived = approximateJsonBytes(error.error);
    }

    throw error;
  } finally {
    if (metrics) metrics.approximateBytesReceived += approximateBytesReceived;

    log({
      event: `analysis.${provider}.end`,
      provider,
      requestId,
      analysisId: metrics?.analysisId,
      callId,
      operation,
      callStart,
      callEnd: new Date().toISOString(),
      callDurationMs: performance.now() - started,
      approximateBytesSent,
      approximateBytesReceived,
      httpStatus,
      success,
    });
  }
}

// Backward compatible name for existing OpenAI instrumentation callers.
export const measureOpenAICall = measureAICall;
