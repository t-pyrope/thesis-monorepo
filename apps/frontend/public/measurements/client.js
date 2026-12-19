// Shared by the application and the browser runner. No request headers are added.
export async function readMeasuredResponse(
  fetchResponse,
  metadata = {},
  emit = () => {},
) {
  const clientRequestId = crypto.randomUUID();
  const started = performance.now();
  let response;
  let bytes = 0;
  try {
    response = await fetchResponse();
    const stream = response.body?.pipeThrough(
      new TransformStream({
        transform(chunk, controller) {
          bytes += chunk.byteLength;
          controller.enqueue(chunk);
        },
      }),
    );
    // Replace the normal response.json() text read; no clone or second full buffer.
    const text = stream ? await new Response(stream).text() : "";
    const clientResponseMs = performance.now() - started;
    const requestId = response.headers.get("X-Analysis-Request-Id");
    // Server-Timing carries only a correlation ID. No DNS/TCP/TLS timings are read.
    const timing = requestId
      ? performance
          .getEntriesByType("resource")
          .find((entry) =>
            entry.serverTiming?.some(
              (server) =>
                server.name === "request" && server.description === requestId,
            ),
          )
      : null;
    const encodedResponseBodyBytes =
      timing && (timing.encodedBodySize > 0 || bytes === 0)
        ? timing.encodedBodySize
        : null;
    const record = {
      event: "analysis.client",
      ...metadata,
      clientRequestId,
      requestId,
      clientResponseMs,
      httpStatus: response.status,
      responseBodyBytes: bytes,
      responseBodyComplete: true,
      encodedResponseBodyBytes,
      encodedResponseBodyMethod:
        encodedResponseBodyBytes === null
          ? "unavailable"
          : "resource_timing_matched_server_id",
      responseContentLengthBytes: response.headers.has("Content-Length")
        ? Number(response.headers.get("Content-Length"))
        : null,
      responseContentEncoding: response.headers.get("Content-Encoding"),
      requestBodyBytes: metadata.requestBodyBytes ?? null,
      requestBodyMethod:
        metadata.requestBodyBytes === undefined
          ? "unavailable_browser_formdata"
          : "known_request_body_bytes",
      responseBodyMethod: "fetch_decoded_stream_chunks",
      success: response.ok,
    };
    try {
      emit(record);
    } catch {
      /* measurement must not affect the request */
    }
    return { response, text, record };
  } catch (error) {
    try {
      emit({
        event: "analysis.client",
        ...metadata,
        clientRequestId,
        requestId: response?.headers.get("X-Analysis-Request-Id") ?? null,
        clientResponseMs: null,
        elapsedUntilFailureMs: performance.now() - started,
        httpStatus: response?.status ?? null,
        responseBodyBytes: response ? bytes : null,
        responseBodyComplete: false,
        requestBodyBytes: null,
        success: false,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    } catch {
      /* observational */
    }
    throw error;
  }
}
export function emitClientMeasurement(record) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("analysis-measurement", { detail: record }),
  );
  console.info(JSON.stringify(record));
}
export function csv(records) {
  const fields = [...new Set(records.flatMap((record) => Object.keys(record)))];
  const value = (v) =>
    v === undefined || v === null
      ? ""
      : typeof v === "object"
        ? JSON.stringify(v)
        : String(v);
  const quote = (v) => `"${value(v).replaceAll('"', '""')}"`;
  return (
    [
      fields.map(quote).join(","),
      ...records.map((r) => fields.map((f) => quote(r[f])).join(",")),
    ].join("\n") + "\n"
  );
}
