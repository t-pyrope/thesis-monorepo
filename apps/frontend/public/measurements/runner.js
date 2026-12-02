import { pipelineExperiment } from "./pipeline-experiment.js";
import { readMeasuredResponse, csv } from "./client.js";
const $ = (id) => document.getElementById(id);
let records = [];
let controller;
let lastRunUnknown = false;
const push = (record) => {
  records.push(record);
  window.dispatchEvent(
    new CustomEvent("experiment-record", { detail: record }),
  );
};
const download = (name, text, type) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
async function documents() {
  const files = [...$("documents").files];
  if (
    !files.length ||
    files.length > 30 ||
    new Set(files.map((f) => f.name)).size !== files.length
  )
    throw new Error("Choose 1–30 documents with unique names.");
  const manifest = [];
  for (const file of files) {
    const hash = await crypto.subtle.digest(
      "SHA-256",
      await file.arrayBuffer(),
    );
    manifest.push({
      name: file.name,
      size: file.size,
      sha256: [...new Uint8Array(hash)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(""),
    });
  }
  return { files, manifest };
}
$("freeze").onclick = async () => {
  try {
    const { manifest } = await documents();
    const assignmentHash = await hashText($("assignment").value);
    download(
      "documents-manifest.json",
      JSON.stringify(
        {
          schemaVersion: 1,
          rules: $("rules").value,
          assignmentHash,
          documents: manifest,
        },
        null,
        2,
      ),
      "application/json",
    );
  } catch (e) {
    $("status").textContent = e.message;
  }
};
async function hashText(text) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
function integer(id, minimum) {
  const n = Number($(id).value);
  if (
    !Number.isSafeInteger(n) ||
    n < minimum ||
    (id === "concurrency" && n > 30)
  )
    throw new Error(`Invalid ${id}`);
  return n;
}
$("run").onclick = async () => {
  if (
    lastRunUnknown &&
    !window.confirm(
      "Предыдущая серверная обработка могла продолжиться. Повторный запуск может привести к повторному выполнению и дополнительным расходам. Продолжить?",
    )
  )
    return;
  let started;
  records = [];
  $("run").disabled = $("freeze").disabled = true;
  $("stop").disabled = false;
  $("cleanup").disabled = true;
  try {
    const { files, manifest } = await documents();
    if (!$("manifest").files[0])
      throw new Error("Load the frozen manifest before running.");
    const expected = JSON.parse(await $("manifest").files[0].text());
    const assignment = $("assignment").value;
    const rules = $("rules").value;
    if (
      expected.schemaVersion !== 1 ||
      JSON.stringify(expected.documents) !== JSON.stringify(manifest) ||
      expected.rules !== rules ||
      expected.assignmentHash !== (await hashText(assignment))
    )
      throw new Error(
        "Documents, order, profile or assignment differ from frozen manifest.",
      );
    const concurrency = integer("concurrency", 1),
      repeats = integer("repeats", 1),
      warmup = integer("warmup", 0);
    const mode = $("mode").value;
    let endpoint = "/api/analyze";
    if (mode === "traditional") {
      const origin = new URL($("origin").value);
      if (
        !["http:", "https:"].includes(origin.protocol) ||
        origin.pathname !== "/" ||
        origin.search ||
        origin.hash ||
        origin.username ||
        origin.password
      )
        throw new Error("Backend must be an HTTP(S) origin.");
      endpoint = `${origin.origin}/analyze`;
    }
    controller = new AbortController();
    records = [];
    if ($("protocol").value === "document-pipeline-v2") {
      if (concurrency !== 1)
        throw new Error(
          "Document pipeline requires U=1/K=1; concurrency must be 1.",
        );
      const outcome = await pipelineExperiment({
        files,
        manifest,
        mode,
        origin: mode === "traditional" ? new URL($("origin").value).origin : "",
        rules,
        assignment,
        repeats,
        warmup,
        revision: $("revision").value.trim(),
        settings: JSON.parse($("settings").value),
        signal: controller.signal,
        push,
      });
      lastRunUnknown =
        outcome.summary.outcome === "interrupted_unknown_analysis";
      $("status").textContent = JSON.stringify(outcome.summary, null, 2);
      $("cleanup").disabled = outcome.summary.aborted;
      $("cleanup").onclick = async () => {
        $("cleanup").disabled = true;
        try {
          await outcome.cleanup();
        } catch (error) {
          $("status").textContent = error.message;
        }
      };
      return;
    }

    const runId = crypto.randomUUID();
    push({
      event: "experiment.config",
      runId,
      mode,
      endpoint,
      concurrency,
      repeats,
      warmup,
      documents: manifest,
      rules,
      assignmentHash: expected.assignmentHash,
      browser: navigator.userAgent,
      startedAt: new Date().toISOString(),
    });
    $("run").disabled = $("freeze").disabled = true;
    $("stop").disabled = false;
    const one = async (phase, iteration) => {
      const body = new FormData();
      body.set("rules", rules);
      body.set("assignment", assignment);
      for (const file of files) body.append("documents", file);
      let clientRecord;
      try {
        const { response, text } = await readMeasuredResponse(
          () =>
            fetch(endpoint, {
              method: "POST",
              body,
              credentials: mode === "traditional" ? "include" : "same-origin",
              cache: "no-store",
              signal: controller.signal,
            }),
          { runId, phase, iteration, mode },
          (record) => {
            clientRecord = record;
            push(record);
          },
        );
        // Parse AFTER the client timer. Only count documents actually returned.
        const result = response.ok ? JSON.parse(text) : null;
        const successfulDocuments =
          response.status === 200 && result && typeof result === "object"
            ? files.filter(
                (f) =>
                  Object.hasOwn(result, f.name) &&
                  result[f.name]?.pdf &&
                  result[f.name]?.ai,
              ).length
            : 0;
        push({
          event: "experiment.result",
          runId,
          phase,
          iteration,
          requestId: clientRecord?.requestId ?? null,
          clientRequestId: clientRecord?.clientRequestId ?? null,
          successfulDocuments,
          success: successfulDocuments === files.length,
        });
        return successfulDocuments;
      } catch (error) {
        push({
          event: "experiment.result",
          runId,
          phase,
          iteration,
          requestId: clientRecord?.requestId ?? null,
          clientRequestId: clientRecord?.clientRequestId ?? null,
          successfulDocuments: 0,
          success: false,
          errorName: error.name,
        });
        return 0;
      }
    };
    for (let i = 0; i < warmup && !controller.signal.aborted; i++)
      await one("warmup", i);
    if (controller.signal.aborted) throw new Error("Stopped during warm-up.");
    let next = 0,
      successfulDocuments = 0;
    const windowStart = new Date().toISOString();
    started = performance.now();
    await Promise.all(
      Array.from({ length: Math.min(concurrency, repeats) }, async () => {
        while (next < repeats && !controller.signal.aborted) {
          const i = next++;
          const completed = await one("measured", i);
          successfulDocuments += completed;
        }
      }),
    );
    const windowMs = performance.now() - started;
    const summary = {
      event: "experiment.summary",
      runId,
      windowStart,
      windowEnd: new Date().toISOString(),
      windowMs,
      successfulDocuments,
      throughputDocumentsPerSecond: successfulDocuments / (windowMs / 1000),
      attemptedBatches: next,
      aborted: controller.signal.aborted,
      windowBoundary: "first_measured_dispatch_to_last_result_validation",
    };
    push(summary);
    $("status").textContent = JSON.stringify(summary, null, 2);
  } catch (e) {
    $("status").textContent = e.message;
  } finally {
    $("run").disabled = $("freeze").disabled = false;
    $("stop").disabled = true;
    $("jsonl").disabled = $("csv").disabled = !records.length;
  }
};
$("stop").onclick = () => controller?.abort();
$("jsonl").onclick = () =>
  download(
    "browser-measurements.jsonl",
    records.map((r) => JSON.stringify(r)).join("\n") + "\n",
    "application/x-ndjson",
  );
$("csv").onclick = () =>
  download("browser-measurements.csv", csv(records), "text/csv");
