import fs from "node:fs";
import { pathToFileURL } from "node:url";

export function aggregate(events) {
  const requests = new Map();
  const get = (id) => {
    if (!requests.has(id))
      requests.set(id, {
        requestId: id,
        summaries: new Map(),
        attempts: new Map(),
        browserAttempts: new Set(),
      });
    return requests.get(id);
  };
  const attemptEnds = new Map(
    events
      .filter((e) => e.event === "http.attempt.end")
      .map((e) => [e.attemptId, e]),
  );
  for (const e of events) {
    const key = e.requestId ?? e.clientRequestId;
    if (!key) continue; // Uncorrelated attempts remain in the raw export.
    const r = get(key);
    if (e.requestId) r.serverRequestId = e.requestId;
    if (e.event === "analysis.backend") r.backend = e;
    if (e.event === "analysis.client") r.client = e;
    if (e.event === "http.inbound") r.inbound = e;
    if (e.event === "http.inbound.end") r.inboundEnd = e;
    if (e.event === "analysis.request.end") r.summaries.set(e.analysisId, e);
    if (e.event === "http.attempt.start")
      r.attempts.set(e.attemptId, { ...e, ...attemptEnds.get(e.attemptId) });
    if (e.event === "browser.http.attempt.end")
      r.browserAttempts.add(e.attemptId);
    if (e.event === "experiment.result") r.result = e;
  }
  const transportStarts = new Map(
    events
      .filter((e) => e.event === "http.attempt.start")
      .map((e) => [e.attemptId, e]),
  );
  const rows = [...requests.values()].map((r) => {
    const b = r.backend,
      c = r.client;
    const summaries = [...r.summaries.values()];
    const count = (direction) =>
      [...r.attempts.values()].filter((e) => e.direction === direction).length;
    return {
      requestId: r.serverRequestId ?? null,
      clientRequestId: c?.clientRequestId ?? null,
      mode: c?.mode ?? null,
      runId: c?.runId ?? null,
      phase: c?.phase ?? null,
      httpStatus:
        c?.httpStatus ??
        b?.httpStatus ??
        r.inboundEnd?.httpStatus ??
        r.inbound?.httpStatus ??
        null,
      backendProcessingMs: b?.backendProcessingMs ?? null,
      backendResponsePreparationMs: b?.backendResponsePreparationMs ?? null,
      clientResponseMs: c?.clientResponseMs ?? null,
      browserRequestBodyBytes:
        b?.browserRequestBodyBytes ??
        r.inboundEnd?.requestBodyBytes ??
        r.inbound?.requestBodyBytes ??
        null,
      browserRequestBodyComplete: b?.browserRequestBodyComplete ?? null,
      backendResponseBodyBytes:
        b?.backendResponseBodyBytes ??
        r.inboundEnd?.responseBodyBytes ??
        r.inbound?.responseBodyBytes ??
        null,
      browserReceivedBodyBytes: c?.responseBodyBytes ?? null,
      encodedResponseBodyBytes: c?.encodedResponseBodyBytes ?? null,
      browserReceivedBodyComplete: c?.responseBodyComplete ?? null,
      // Browser CDP is authoritative when present; server receipt is a fallback,
      // never an additional attempt for the same request.
      browserToBackendAttempts:
        r.browserAttempts.size || (r.inbound ? 1 : null),
      blobHttpAttempts: count("backend_to_blob"),
      blobCleanupHttpAttempts: count("backend_to_blob_cleanup"),
      operation: c?.operation ?? null,
      documentIndex: c?.index ?? null,
      openaiHttpAttempts: count("backend_to_openai"),
      upstashHttpAttempts: [...transportStarts.values()].some(
        (e) => !e.requestId && e.candidateRequestIds?.includes(r.requestId),
      )
        ? null
        : count("backend_to_upstash"),
      upstashAmbiguousAttemptIds: [...transportStarts.values()]
        .filter(
          (e) => !e.requestId && e.candidateRequestIds?.includes(r.requestId),
        )
        .map((e) => e.attemptId),
      outgoingTransportErrors: [...r.attempts.values()].filter(
        (e) => e.transportError,
      ).length,
      outgoingHttpErrorResponses: [...r.attempts.values()].filter(
        (e) => e.httpStatus >= 400,
      ).length,
      outgoingIncompleteObservations: [...r.attempts.values()].filter(
        (e) => !attemptEnds.has(e.attemptId),
      ).length,
      sdkOperations: summaries.reduce((sum, e) => sum + e.openaiCallCount, 0),
      approximateOpenaiPayloadSent: summaries.reduce(
        (sum, e) => sum + e.approximateBytesSent,
        0,
      ),
      approximateOpenaiPayloadReceived: summaries.reduce(
        (sum, e) => sum + e.approximateBytesReceived,
        0,
      ),
      startedDocuments: summaries.filter((e) => e.analysisSuccess !== undefined)
        .length,
      successfulReceivedDocuments: r.result?.successfulDocuments ?? null,
      processId: b?.processId ?? null,
      runtimeInstanceId: b?.runtimeInstanceId ?? null,
      cpuUserUs: b?.cpuUserUs ?? null,
      cpuSystemUs: b?.cpuSystemUs ?? null,
      memoryStartRss: b?.memoryStart?.rss ?? null,
      memoryEndRss: b?.memoryEnd?.rss ?? null,
      sampledPeakRss: b?.sampledPeakRss ?? null,
      maxActiveRequests: b?.maxActiveRequests ?? null,
      resourceScope: b?.resourceScope ?? null,
    };
  });
  const seen = new Set();
  const runSummaries = events
    .filter(
      (e) =>
        e.event === "experiment.summary" &&
        !seen.has(e.runId) &&
        seen.add(e.runId),
    )
    .map((e) => {
      const runEvents = events.filter((r) => r.runId === e.runId);
      const attempts = new Map(
        runEvents
          .filter((r) => r.event === "browser.http.attempt.start")
          .map((r) => [r.attemptId, r]),
      );
      const byMethod = {};
      const measuredByMethod = {};
      const browserEnds = new Map(
        runEvents
          .filter((r) => r.event === "browser.http.attempt.end")
          .map((r) => [r.attemptId, r]),
      );
      const clientPhases = new Map(
        runEvents
          .filter((r) => r.event === "analysis.client" && r.requestId)
          .map((r) => [r.requestId, r.phase]),
      );
      for (const a of attempts.values()) {
        const phase = clientPhases.get(browserEnds.get(a.attemptId)?.requestId);
        const at = Date.parse(a.eventAt);
        if (
          phase === "measured" ||
          (!phase &&
            at >= Date.parse(e.windowStart) &&
            at <= Date.parse(e.windowEnd))
        )
          measuredByMethod[a.method] = (measuredByMethod[a.method] ?? 0) + 1;
      }
      for (const a of attempts.values())
        byMethod[a.method] = (byMethod[a.method] ?? 0) + 1;
      const requestIds = new Set(
        runEvents.filter((r) => r.requestId).map((r) => r.requestId),
      );
      const outgoing = [...transportStarts.values()].filter(
        (a) =>
          a.runId === e.runId ||
          requestIds.has(a.requestId) ||
          (a.candidateRequestIds?.length &&
            a.candidateRequestIds.every((id) => requestIds.has(id))),
      );
      return {
        ...e,
        outgoingHttpAttemptsIncludingWarmup: {
          blob: outgoing.filter((a) => a.direction === "backend_to_blob")
            .length,
          blobCleanup: outgoing.filter(
            (a) => a.direction === "backend_to_blob_cleanup",
          ).length,
          openai: outgoing.filter((a) => a.direction === "backend_to_openai")
            .length,
          upstash: outgoing.filter((a) => a.direction === "backend_to_upstash")
            .length,
        },
        browserHttpAttemptsByMethodIncludingWarmup: byMethod,
        browserHttpAttemptsByMethodMeasured: measuredByMethod,
        uncorrelatedBrowserAttempts: runEvents.filter(
          (r) => r.event === "browser.http.attempt.end" && !r.requestId,
        ).length,
      };
    });
  const transportSummary = {
    event: "transport.export.summary",
    blobHttpAttempts: [...transportStarts.values()].filter(
      (a) => a.direction === "backend_to_blob",
    ).length,
    blobCleanupHttpAttempts: [...transportStarts.values()].filter(
      (a) => a.direction === "backend_to_blob_cleanup",
    ).length,
    openaiHttpAttempts: [...transportStarts.values()].filter(
      (a) => a.direction === "backend_to_openai",
    ).length,
    upstashHttpAttempts: [...transportStarts.values()].filter(
      (a) => a.direction === "backend_to_upstash",
    ).length,
    uncorrelatedOrSharedAttempts: [...transportStarts.values()].filter(
      (a) => !a.requestId,
    ).length,
  };
  return { rows, runSummaries, transportSummary };
}
export function csv(rows) {
  const fields = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const quote = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  return (
    [
      fields.map(quote).join(","),
      ...rows.map((row) =>
        fields
          .map((f) =>
            quote(
              typeof row[f] === "object" && row[f] !== null
                ? JSON.stringify(row[f])
                : row[f],
            ),
          )
          .join(","),
      ),
    ].join("\n") + "\n"
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [prefix, ...inputs] = process.argv.slice(2);
  if (!prefix || !inputs.length)
    throw new Error(
      "Usage: node scripts/aggregate-measurements.mjs OUTPUT_PREFIX INPUT.jsonl [INPUT.jsonl...]",
    );
  const events = inputs.flatMap((file) =>
    fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line, i) => {
        try {
          return JSON.parse(line);
        } catch {
          throw new Error(
            `${file}:${i + 1}: expected JSONL (export only structured events)`,
          );
        }
      }),
  );
  const { rows, runSummaries, transportSummary } = aggregate(events);
  fs.writeFileSync(
    `${prefix}.jsonl`,
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );
  fs.writeFileSync(`${prefix}.csv`, csv(rows));
  fs.writeFileSync(
    `${prefix}.transport.jsonl`,
    JSON.stringify(transportSummary) + "\n",
  );
  fs.writeFileSync(
    `${prefix}.runs.jsonl`,
    runSummaries.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );
}
