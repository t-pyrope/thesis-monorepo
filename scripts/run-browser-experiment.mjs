// Real Chromium runner + CDP observation. Never replace this with Node HTTP fetch.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
const [configPath, output = "/tmp/browser-experiment"] = process.argv.slice(2);
if (!configPath)
  throw new Error(
    "Usage: node scripts/run-browser-experiment.mjs CONFIG.json [OUTPUT_PREFIX]",
  );
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const resolve = (file) => path.resolve(path.dirname(configPath), file);
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(
  modulePath ? pathToFileURL(modulePath).href : "playwright"
);
const browser = await chromium.launch({
  headless: config.headless ?? false,
  channel: config.channel,
});
try {
  const context = await browser.newContext({
    storageState: config.storageState
      ? resolve(config.storageState)
      : undefined,
  });
  const page = await context.newPage();
  if (!config.storageState)
    throw new Error(
      "Provide a saved browser storageState from normal login; credentials are never exported.",
    );
  const session = await context.newCDPSession(page);
  await session.send("Network.enable");
  const network = [],
    pending = new Map(),
    hops = new Map();
  let runId = null;
  const endpoint =
    config.mode === "traditional"
      ? new URL("/analyze", config.backendOrigin).href
      : new URL("/api/analyze", config.frontendOrigin).href;
  const finish = (cdpId, fields = {}) => {
    const attempt = pending.get(cdpId);
    if (!attempt) return;
    network.push({
      event: "browser.http.attempt.end",
      ...attempt,
      ...fields,
      eventAt: new Date().toISOString(),
      runId,
    });
    pending.delete(cdpId);
  };
  session.on("Network.requestWillBeSent", (event) => {
    if (event.redirectResponse)
      finish(event.requestId, {
        httpStatus: event.redirectResponse.status,
        redirect: true,
      });
    const url = new URL(event.request.url);
    const root = new URL(endpoint);
    const applicationRequest =
      url.origin === root.origin &&
      /\/(api\/)?(analyze|documents)(\/|$)/.test(url.pathname);
    const blobRequest =
      url.hostname === "blob.vercel-storage.com" ||
      url.hostname.endsWith(".blob.vercel-storage.com");
    if (!applicationRequest && !blobRequest) return;
    const hop = (hops.get(event.requestId) ?? -1) + 1;
    hops.set(event.requestId, hop);
    const attempt = {
      attemptId: randomUUID(),
      cdpRequestId: event.requestId,
      redirectHop: hop,
      direction: applicationRequest ? "browser_to_backend" : "browser_to_blob",
      method: event.request.method,
      requestId: null,
      observationMethod: "chromium_network_requestWillBeSent",
      eventAt: new Date().toISOString(),
    };
    pending.set(event.requestId, attempt);
    network.push({ event: "browser.http.attempt.start", ...attempt, runId });
  });
  session.on("Network.responseReceived", (event) => {
    const attempt = pending.get(event.requestId);
    if (!attempt) return;
    attempt.httpStatus = event.response.status;
    attempt.requestId =
      Object.entries(event.response.headers).find(
        ([name]) => name.toLowerCase() === "x-analysis-request-id",
      )?.[1] ?? null;
    attempt.fromDiskCache = event.response.fromDiskCache ?? false;
    attempt.fromServiceWorker = event.response.fromServiceWorker ?? false;
  });
  session.on("Network.loadingFinished", (event) =>
    finish(event.requestId, { complete: true }),
  );
  session.on("Network.loadingFailed", (event) =>
    finish(event.requestId, {
      complete: false,
      networkError: event.errorText,
      canceled: event.canceled ?? false,
    }),
  );
  await page.goto(
    new URL("/measurements/runner.html", config.frontendOrigin).href,
  );
  await page.locator("#mode").selectOption(config.mode);
  await page
    .locator("#protocol")
    .selectOption(config.protocol ?? "document-pipeline-v2");
  await page
    .locator("#revision")
    .fill(
      config.revision ??
        execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    );
  const trackedDiff = execFileSync("git", ["diff", "HEAD"], {
    encoding: "utf8",
  });
  const newFiles = execFileSync(
    "git",
    ["ls-files", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter(Boolean);
  const sourceHash = createHash("sha256").update(trackedDiff);
  for (const file of newFiles)
    sourceHash.update(file).update(fs.readFileSync(file));
  await page.evaluate(
    (metadata) => {
      window.__experimentSource = metadata;
    },
    {
      sourceTreeDirty: !!trackedDiff || !!newFiles.length,
      sourceDiffSha256: sourceHash.digest("hex"),
    },
  );

  await page
    .locator("#settings")
    .fill(JSON.stringify(config.settings ?? { provider: "openai" }));
  await page.locator("#origin").fill(config.backendOrigin ?? "");
  const manifest = JSON.parse(
    fs.readFileSync(resolve(config.manifest), "utf8"),
  );
  await page.locator("#rules").fill(manifest.rules);
  await page.locator("#assignment").fill(config.assignment ?? "");
  await page.locator("#documents").setInputFiles(config.documents.map(resolve));
  await page.locator("#manifest").setInputFiles(resolve(config.manifest));
  for (const field of ["concurrency", "repeats", "warmup"])
    await page.locator(`#${field}`).fill(String(config[field]));
  await page.evaluate(() => {
    window.__experimentRecords = [];
    window.addEventListener("experiment-record", (event) =>
      window.__experimentRecords.push(event.detail),
    );
  });
  await page.exposeFunction("setExperimentRunId", (id) => {
    runId = id;
  });
  await page.evaluate(() =>
    window.addEventListener("experiment-record", (event) => {
      if (event.detail.event === "experiment.config")
        window.setExperimentRunId(event.detail.runId);
    }),
  );
  await page.locator("#run").click();
  await page.waitForFunction(
    () =>
      window.__experimentRecords.some(
        (r) => r.event === "experiment.summary",
      ) ||
      (!document.getElementById("run").disabled &&
        document.getElementById("status").textContent !== "Ready."),
    null,
    { timeout: config.timeoutMs ?? 3600000 },
  );
  // loadingFinished notifications can arrive just after stream consumption.
  await page.waitForTimeout(100);
  const runSummary = await page.evaluate(() =>
    window.__experimentRecords.find(
      (record) => record.event === "experiment.summary",
    ),
  );
  if (config.cleanup === true && runSummary && !runSummary.aborted) {
    await page.locator("#cleanup").click();
    await page.waitForFunction(() =>
      window.__experimentRecords.some((r) => r.event === "experiment.cleanup"),
    );
  }
  const records = await page.evaluate(() => window.__experimentRecords);
  for (const id of pending.keys())
    finish(id, { complete: false, networkError: "not_completed_at_export" });
  // Set runId retrospectively; the first network event can precede the binding.
  for (const event of network) event.runId = runId;
  const all = [...records, ...network];
  fs.writeFileSync(
    `${output}.jsonl`,
    all.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );
  const { csv } = await import("./aggregate-measurements.mjs");
  fs.writeFileSync(`${output}.csv`, csv(all));
  console.log(await page.locator("#status").innerText());
  if (!records.some((r) => r.event === "experiment.summary"))
    throw new Error(
      "Run did not complete; inspect page status and exported records.",
    );
  if (runSummary?.aborted)
    throw new Error(
      "Run interrupted; exported records preserve the unknown analysis outcome.",
    );
} finally {
  await browser.close();
}
