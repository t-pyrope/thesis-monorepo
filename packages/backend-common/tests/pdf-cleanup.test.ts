import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PDF_PREFIX,
  PDF_MAX_AGE_MS,
  assertFreshPdf,
  cleanupPdfs,
} from "../src/pdf-cleanup.js";
import {
  downloadDocument,
  saveResult,
  resultPath,
  type BlobStore,
  type DocumentRef,
} from "../src/blob-analysis.js";
const now = Date.now();
const path = `${PDF_PREFIX}owner/run/work.pdf`;
const ref: DocumentRef = {
  analysisId: "analysis",
  runId: "run",
  owner: "owner",
  pathname: path,
  name: "work.pdf",
  size: 4,
};

test("three-hour boundary: younger accepted, exact/older rejected before download", async () => {
  assert.doesNotThrow(() =>
    assertFreshPdf(new Date(now - PDF_MAX_AGE_MS + 1), now),
  );
  assert.throws(
    () => assertFreshPdf(new Date(now - PDF_MAX_AGE_MS), now),
    /Nahrajte/,
  );
  assert.throws(
    () => assertFreshPdf(new Date(now - PDF_MAX_AGE_MS - 1), now),
    /Nahrajte/,
  );
  let downloaded = false;
  const store = {
    head: async () => ({
      uploadedAt: new Date(Date.now() - PDF_MAX_AGE_MS),
      contentType: "application/pdf",
      size: 4,
    }),
    get: async () => {
      downloaded = true;
      throw new Error("must not download");
    },
  } as unknown as BlobStore;
  await assert.rejects(downloadDocument(ref, store), /Nahrajte/);
  assert.equal(downloaded, false);
});
test("full stream consumed before file is available; partial body rejected", async () => {
  let complete = false;
  const store = {
    head: async () => ({
      uploadedAt: new Date(),
      contentType: "application/pdf",
      size: 4,
    }),
    get: async () => ({
      statusCode: 200,
      stream: new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array([37, 80]));
          setTimeout(() => {
            c.enqueue(new Uint8Array([68, 70]));
            complete = true;
            c.close();
          }, 10);
        },
      }),
    }),
  } as unknown as BlobStore;
  const file = await downloadDocument(ref, store);
  assert.equal(complete, true);
  assert.equal(file.size, 4);
  await assert.rejects(
    downloadDocument({ ...ref, size: 5 }, store),
    /Invalid uploaded/,
  );
});
test("all pages, exact age, failed deletes continue, prefix and JSON isolation, safe repeated cleanup", async () => {
  const deleted: string[] = [],
    cursors: (string | undefined)[] = [],
    logs: unknown[] = [];
  const old = new Date(now - PDF_MAX_AGE_MS);
  const store = {
    list: async ({ prefix, cursor }: { prefix: string; cursor?: string }) => {
      assert.equal(prefix, PDF_PREFIX);
      cursors.push(cursor);
      return cursor
        ? {
            blobs: [{ pathname: `${PDF_PREFIX}ok.pdf`, uploadedAt: old }],
            hasMore: false,
          }
        : {
            blobs: [
              { pathname: `${PDF_PREFIX}broken.pdf`, uploadedAt: old },
              {
                pathname: `${PDF_PREFIX}new.pdf`,
                uploadedAt: new Date(now - 1),
              },
              { pathname: "historical/old.pdf", uploadedAt: old },
              { pathname: `${PDF_PREFIX}result.json`, uploadedAt: old },
            ],
            hasMore: true,
            cursor: "next",
          };
    },
    del: async (pathname: string) => {
      if (pathname.includes("broken")) throw new Error("fixture");
      deleted.push(pathname);
    },
  };
  for (let i = 0; i < 2; i++)
    assert.deepEqual(
      await cleanupPdfs(store, {
        now: () => now,
        log: (value) => logs.push(value),
      }),
      { scanned: 5, deleted: 1, failed: 1, skipped: 3 },
    );
  assert.deepEqual(cursors, [undefined, "next", undefined, "next"]);
  assert.deepEqual(deleted, [`${PDF_PREFIX}ok.pdf`, `${PDF_PREFIX}ok.pdf`]);
  assert.equal(logs.length, 4);
  await assert.rejects(
    cleanupPdfs(store, { prefix: "historical/" }),
    /Outside/,
  );
});
test("durable JSON TTL=1 precedes deletion; deletion failure does not invalidate saved result", async () => {
  const events: string[] = [];
  const store = {
    put: async (key: string, value: string, options: { ttlDays: number }) => {
      events.push("saved");
      assert.equal(key, resultPath(ref));
      assert.equal(options.ttlDays, 1);
      assert.equal(value, '{"ok":true}');
    },
    del: async () => {
      events.push("deleted");
      throw new Error("fixture");
    },
  } as unknown as BlobStore;
  await saveResult(ref, { ok: true }, store);
  assert.deepEqual(events, ["saved", "deleted"]);
  events.length = 0;
  store.put = (async () => {
    throw new Error("failed to save");
  }) as typeof store.put;
  await assert.rejects(saveResult(ref, {}, store), /failed to save/);
  assert.deepEqual(events, []);
});

test("explicit run cleanup includes only its PDFs and results across pages", async () => {
  const { cleanupRun, ownerOf, readTicket } =
    await import("../src/blob-analysis.js");
  const { createHmac } = await import("node:crypto");
  process.env.SESSION_SECRET = "fixture-secret-at-least-thirty-two-characters";
  const runId = "c3dbf242-f3bd-492d-a04d-8b5a69c093e1";
  const owner = ownerOf("fixture-session");
  const deleted: string[] = [];
  const prefixes: string[] = [];
  const store = {
    list: async ({ prefix, cursor }: { prefix: string; cursor?: string }) => {
      prefixes.push(prefix);
      const extension = prefix.includes("source-pdfs") ? "pdf" : "json";
      return {
        blobs: [
          {
            pathname: `${prefix}${cursor ?? "first"}.${extension}`,
            uploadedAt: new Date(),
          },
          {
            pathname: `${PDF_PREFIX}someone-else/other/run.pdf`,
            uploadedAt: new Date(0),
          },
        ],
        hasMore: !cursor,
        cursor: cursor ? undefined : "next",
      };
    },
    del: async (pathname: string) => {
      deleted.push(pathname);
    },
  } as unknown as BlobStore;
  const result = await cleanupRun(runId, owner, store);
  assert.equal(result.pdfs.deleted, 2);
  assert.equal(result.deletedResults, 2);
  assert.ok(prefixes.every((prefix) => prefix.includes(`/${owner}/${runId}/`)));
  assert.ok(
    deleted.every((pathname) => pathname.includes(`/${owner}/${runId}/`)),
  );
  await assert.rejects(cleanupRun("../other", owner, store), /Invalid run/);
  const reference = {
    ...ref,
    runId,
    owner,
    analysisId: "37c412f0-424b-40cb-a672-9962ce68b63e",
    pathname: `${PDF_PREFIX}${owner}/${runId}/37c412f0-424b-40cb-a672-9962ce68b63e.pdf`,
  };
  const data = Buffer.from(JSON.stringify(reference)).toString("base64url");
  const ticket = `${data}.${createHmac("sha256", process.env.SESSION_SECRET!).update(data).digest("base64url")}`;
  assert.equal(readTicket(ticket, owner).analysisId, reference.analysisId);
  assert.throws(
    () => readTicket(ticket, ownerOf("different-session")),
    /not found/,
  );
  assert.throws(() => readTicket(ticket + "x", owner), /Invalid/);
});

test("cleanup logging failure cannot invalidate successful or failed deletion", async () => {
  const { deletePdfBestEffort } = await import("../src/pdf-cleanup.js");
  const logger = () => {
    throw new Error("fixture logger failure");
  };
  assert.equal(
    await deletePdfBestEffort({ del: async () => {} }, path, logger),
    true,
  );
  assert.equal(
    await deletePdfBestEffort(
      {
        del: async () => {
          throw new Error("fixture delete failure");
        },
      },
      path,
      logger,
    ),
    false,
  );
});
