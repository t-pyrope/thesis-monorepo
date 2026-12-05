import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import Koa from "koa";
import type { Queue } from "bullmq";
import { createAnalyzeHandler } from "../../apps/traditional/src/analyze.js";
import { createApp } from "../../apps/event-driven/src/app.js";
import { createProcessor } from "../../apps/event-driven/src/process-analysis.js";
import type { AnalysisRequested } from "../../apps/event-driven/src/jobs.js";
import type { DocumentRules, PdfRuleDefinition } from "@academic-analyzer/analysis-core/types";
import { DOCUMENTS } from "../../apps/traditional/src/documents.js";
import {
  createSession,
  SESSION_COOKIE,
} from "@academic-analyzer/backend-common/session";
import {
  blobStore,
  ownerOf,
  resultPath,
} from "@academic-analyzer/backend-common/blob-analysis";
import {
  PDF_PREFIX,
  PDF_MAX_AGE_MS,
} from "@academic-analyzer/backend-common/pdf-cleanup";

process.env.SESSION_SECRET = "fixture-secret-at-least-thirty-two-characters";
test("real traditional HTTP handler and event API/worker: Blob refs, durable results, no new S3 objects, age blocks inference", async () => {
  const original = { ...blobStore };
  const objects = new Map<string, Uint8Array>();
  const metadata = new Map<string, Date>();
  const operations: string[] = [];
  const token = createSession();
  const owner = ownerOf(token);
  blobStore.head = (async (key: string) => ({
    uploadedAt: metadata.get(key),
    size: 4,
    contentType: "application/pdf",
  })) as typeof blobStore.head;
  blobStore.get = (async (key: string) =>
    objects.has(key)
      ? { statusCode: 200, stream: new Blob([objects.get(key)!]).stream() }
      : null) as typeof blobStore.get;
  blobStore.put = (async (
    key: string,
    value: string,
    options: { ttlDays: number },
  ) => {
    assert.equal(options.ttlDays, 1);
    operations.push("result.saved");
    objects.set(key, Buffer.from(value));
    return {};
  }) as typeof blobStore.put;
  blobStore.del = async (key) => {
    operations.push("pdf.deleted");
    objects.delete(key);
  };
  let inferred = 0;
  const deps = {
    rateLimit: async () => true,
    analyzePdf: async (file: File, documentRules: DocumentRules | undefined, pdfRules?: readonly PdfRuleDefinition[]) => {
      assert.equal(await file.text(), "%PDF");
      assert.deepEqual(documentRules, DOCUMENTS[0].documentRules);
      assert.deepEqual(pdfRules, DOCUMENTS[0].pdfRules);
      return {} as never;
    },
    analyzeDocuments: async () => {
      inferred++;
      return {
        summary: "fixture",
        violations: [],
        impossibleToDetermine: [],
        questions: [],
      };
    },
  };
  const makeRef = () => {
    const analysisId = randomUUID(),
      runId = randomUUID();
    const ref = {
      analysisId,
      runId,
      owner,
      name: "work.pdf",
      size: 4,
      pathname: `${PDF_PREFIX}${owner}/${runId}/${analysisId}.pdf`,
    };
    objects.set(ref.pathname, Buffer.from("%PDF"));
    metadata.set(ref.pathname, new Date());
    const encoded = Buffer.from(JSON.stringify(ref)).toString("base64url");
    return {
      ref,
      ticket: `${encoded}.${createHmac("sha256", process.env.SESSION_SECRET!).update(encoded).digest("base64url")}`,
    };
  };
  const form = (ticket: string) => {
    const body = new FormData();
    body.set("rules", DOCUMENTS[0].profile_id);
    body.set("assignment", "");
    body.set("ticket", ticket);
    return body;
  };
  const syncApp = new Koa();
  syncApp.use(createAnalyzeHandler(deps));
  const syncServer = syncApp.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => syncServer.once("listening", resolve));
  const syncPort = (syncServer.address() as { port: number }).port;
  const jobs = new Map<string, any>();
  const queue = {
    getJob: async (id: string) => jobs.get(id),
    add: async (
      _name: string,
      data: AnalysisRequested,
      options: { jobId: string },
    ) => {
      assert.equal(data.manifestKey, "");
      assert.ok(data.blob);
      const job = {
        id: options.jobId,
        data,
        state: "waiting",
        getState: async function () {
          return this.state;
        },
      };
      jobs.set(job.id, job);
      return job;
    },
  } as unknown as Queue<AnalysisRequested>;
  const legacy = {
    put: async () => {
      throw new Error("Must not write S3");
    },
    get: async () => {
      throw new Error("Must not read S3");
    },
  };
  const eventServer = createApp(queue, legacy, async () => true).listen(
    0,
    "127.0.0.1",
  );
  await new Promise<void>((resolve) => eventServer.once("listening", resolve));
  const eventPort = (eventServer.address() as { port: number }).port;
  const headers = { Cookie: `${SESSION_COOKIE}=${token}` };
  try {
    const first = makeRef();
    const response = await fetch(`http://127.0.0.1:${syncPort}/analyze`, {
      method: "POST",
      headers,
      body: form(first.ticket),
    });
    assert.equal(response.status, 200);
    assert.equal(
      ((await response.json()) as any)["work.pdf"].ai.summary,
      "fixture",
    );
    assert.ok(objects.has(resultPath(first.ref)));
    assert.ok(!objects.has(first.ref.pathname));
    assert.deepEqual(operations, ["result.saved", "pdf.deleted"]);
    const duplicate = await fetch(`http://127.0.0.1:${syncPort}/analyze`, {
      method: "POST",
      headers,
      body: form(first.ticket),
    });
    assert.equal(duplicate.status, 200);
    assert.equal(inferred, 1);
    const old = makeRef();
    metadata.set(old.ref.pathname, new Date(Date.now() - PDF_MAX_AGE_MS));
    const expired = await fetch(`http://127.0.0.1:${syncPort}/analyze`, {
      method: "POST",
      headers,
      body: form(old.ticket),
    });
    assert.equal(expired.status, 410);
    assert.match(await expired.text(), /Nahrajte/);
    assert.equal(inferred, 1);
    const second = makeRef();
    const queued = await fetch(`http://127.0.0.1:${eventPort}/analyze`, {
      method: "POST",
      headers,
      body: form(second.ticket),
    });
    assert.equal(queued.status, 202);
    assert.equal(((await queued.json()) as any).jobId, second.ref.analysisId);
    const job = jobs.get(second.ref.analysisId);
    await createProcessor(legacy, deps)(job);
    job.state = "completed";
    assert.equal(inferred, 2);
    assert.ok(!objects.has(second.ref.pathname));
    assert.ok(objects.has(resultPath(second.ref)));
    const result = await fetch(
      `http://127.0.0.1:${eventPort}/jobs/${job.id}/result`,
      { headers },
    );
    assert.equal(result.status, 200);
    assert.equal(
      ((await result.json()) as any)["work.pdf"].ai.summary,
      "fixture",
    );
    const unauthorized = await fetch(
      `http://127.0.0.1:${eventPort}/jobs/${job.id}/result`,
      { headers: { Cookie: `${SESSION_COOKIE}=${createSession()}` } },
    );
    assert.equal(unauthorized.status, 404);
  } finally {
    Object.assign(blobStore, original);
    await Promise.all([
      new Promise<void>((resolve) => syncServer.close(() => resolve())),
      new Promise<void>((resolve) => eventServer.close(() => resolve())),
    ]);
  }
});

test("cron requires its bearer secret, bypasses UI sessions, and only lists the PDF prefix", async () => {
  const { GET } =
    await import("../../apps/frontend/app/api/cron/pdf-cleanup/route.js");
  const previous = process.env.CRON_SECRET;
  const originalList = blobStore.list;
  let calls = 0;
  process.env.CRON_SECRET = "fixture-cron-secret";
  blobStore.list = (async ({ prefix }: { prefix: string }) => {
    calls++;
    assert.equal(prefix, PDF_PREFIX);
    return { blobs: [], hasMore: false };
  }) as typeof blobStore.list;
  try {
    for (const authorization of [
      "",
      "Bearer wrong",
      `Bearer ${"é".repeat(19)}`,
    ]) {
      const response = await GET(
        new Request("http://fixture/api/cron/pdf-cleanup", {
          headers: { authorization },
        }),
      );
      assert.equal(response.status, 401);
    }
    assert.equal(calls, 0);
    const response = await GET(
      new Request("http://fixture/api/cron/pdf-cleanup", {
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      }),
    );
    assert.equal(response.status, 200);
    assert.equal(calls, 1);
  } finally {
    blobStore.list = originalList;
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  }
});
