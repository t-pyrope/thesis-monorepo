import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Queue, QueueEvents, Worker } from "bullmq";
import { createProcessor } from "../src/process-analysis.js";
import {
  redisConnection,
  EVENT_NAME,
  sessionOwner,
  type AnalysisRequested,
} from "../src/jobs.js";
import { mockBlobStore } from "./blob-fixture.js";
import { createSession } from "../src/session.js";
import { DOCUMENTS } from "../src/documents.js";
import type { CheckResult } from "../src/types.js";
import { measureJob } from "../src/instrumentation/jobs.js";

test(
  "real Redis/BullMQ completes or fails exactly once, serially",
  {
    skip: !process.env.TEST_REDIS_URL,
    timeout: 20000,
  },
  async () => {
    process.env.REDIS_URL = process.env.TEST_REDIS_URL;
    const name = `test-analysis-${randomUUID()}`;
    const connection = redisConnection();
    const queue = new Queue<AnalysisRequested>(name, {
      connection,
      defaultJobOptions: { attempts: 1 },
    });
    const events = new QueueEvents(name, { connection });
    process.env.SESSION_SECRET = "test-secret-with-at-least-32-characters";
    const storage = mockBlobStore();
    const token = createSession();
    let active = 0;
    let maxActive = 0;
    let calls = 0;
    const processor = createProcessor({
      async analyzePdf(file) {
        calls++;
        await new Promise((resolve) => setTimeout(resolve, 25));
        if (file.name === "broken.pdf") throw new Error("Invalid PDF");
        return {} as CheckResult["pdf"];
      },
      async analyzeDocuments() {
        return {
          violations: [],
          impossibleToDetermine: [],
          summary: "ok",
          questions: [],
        };
      },
    });
    await queue.setGlobalConcurrency(1);
    const worker = new Worker<AnalysisRequested>(
      name,
      (job) =>
        measureJob(job, async () => {
          active++;
          maxActive = Math.max(maxActive, active);
          try {
            return await processor(job);
          } finally {
            active--;
          }
        }),
      { connection, concurrency: 1, maxStalledCount: 0 },
    );
    try {
      await events.waitUntilReady();
      const makeJob = async (filename: string) => {
        const document = storage.document(token, filename);
        const job = await queue.add(
          EVENT_NAME,
          {
            owner: sessionOwner(token),
            blob: {
              ticket: document.ticket,
              rules: DOCUMENTS[0].profile_id,
              assignment: "",
            },
          },
          { jobId: document.ref.analysisId, attempts: 1 },
        );
        return { job, document };
      };
      const { job: successful, document: successDocument } =
        await makeJob("work.pdf");
      const { job: broken, document: brokenDocument } =
        await makeJob("broken.pdf");
      const failure = assert.rejects(
        broken.waitUntilFinished(events, 10000),
        /Invalid PDF/,
      );
      await successful.waitUntilFinished(events, 10000);
      assert.equal(await successful.getState(), "completed");
      assert.ok(storage.objects.has(successDocument.resultKey));
      assert.equal(storage.objects.has(successDocument.ref.pathname), false);
      await failure;
      assert.equal(await broken.getState(), "failed");
      const reloaded = await queue.getJob(broken.id!);
      assert.equal(reloaded!.attemptsMade, 1);
      assert.equal(storage.objects.has(brokenDocument.resultKey), false);
      assert.equal(calls, 2);
      assert.equal(maxActive, 1);
    } finally {
      storage.restore();
      await worker.close();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
    }
  },
);
