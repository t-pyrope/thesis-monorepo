import {
  measureAnalysisStage,
  withStorageOperation,
} from "@academic-analyzer/analysis-core/instrumentation/analysis";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  get,
  put,
  head,
  list,
  del,
  issueSignedToken,
  presignUrl,
} from "@vercel/blob";
import {
  PDF_PREFIX,
  RESULT_PREFIX,
  assertFreshPdf,
  cleanupPdfs,
  deletePdfBestEffort,
} from "./pdf-cleanup.js";

export interface BlobStore {
  get: typeof get;
  put: typeof put;
  head: typeof head;
  list: typeof list;
  del(pathname: string): Promise<void>;
}
export const blobStore: BlobStore = {
  get,
  put,
  head,
  list,
  del: async (pathname: string) => {
    await del(pathname);
  },
};

const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export interface DocumentRef {
  analysisId: string;
  runId: string;
  owner: string;
  pathname: string;
  name: string;
  size: number;
}
export interface AnalysisInput {
  ticket: string;
  rules: string;
  assignment: string;
}
export class DocumentError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
const sign = (text: string) =>
  createHmac("sha256", process.env.SESSION_SECRET!)
    .update(text)
    .digest("base64url");
export const ownerOf = (token: string) => sign(`blob-owner:${token}`);
export function readTicket(ticket: string, owner: string): DocumentRef {
  if (typeof ticket !== "string" || ticket.length > 10000)
    throw new DocumentError("Invalid document reference");
  const [data, signature] = ticket.split(".");
  const expected = sign(data ?? "");
  if (
    !signature ||
    Buffer.byteLength(signature) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  )
    throw new DocumentError("Invalid document reference");
  const ref = JSON.parse(
    Buffer.from(data, "base64url").toString(),
  ) as DocumentRef;
  if (
    ref.owner !== owner ||
    !uuid.test(ref.analysisId) ||
    !uuid.test(ref.runId) ||
    ref.pathname !== `${PDF_PREFIX}${owner}/${ref.runId}/${ref.analysisId}.pdf`
  )
    throw new DocumentError("Document not found", 404);
  return ref;
}
export function resultPath(ref: DocumentRef) {
  return `${RESULT_PREFIX}${ref.owner}/${ref.runId}/${ref.analysisId}.json`;
}
export async function prepareDocument(
  input: { name: string; size: number; runId: string },
  owner: string,
) {
  if (
    typeof input.name !== "string" ||
    !input.name.toLowerCase().endsWith(".pdf") ||
    input.name.length > 255 ||
    !uuid.test(input.runId) ||
    !Number.isSafeInteger(input.size) ||
    input.size < 1
  )
    throw new DocumentError("Choose a PDF document and valid run ID");
  const analysisId = randomUUID();
  const pathname = `${PDF_PREFIX}${owner}/${input.runId}/${analysisId}.pdf`;
  const ref: DocumentRef = {
    analysisId,
    pathname,
    owner,
    runId: input.runId,
    name: input.name,
    size: input.size,
  };
  const encoded = Buffer.from(JSON.stringify(ref)).toString("base64url");
  const signed = await withStorageOperation(
    {
      runId: input.runId,
      documentId: analysisId,
      operation: "upload.authorize",
    },
    () =>
      issueSignedToken({
        pathname,
        operations: ["put"],
        allowedContentTypes: ["application/pdf"],
        maximumSizeInBytes: input.size,
      }),
  );
  const { presignedUrl } = await presignUrl(signed, {
    operation: "put",
    pathname,
    access: "private",
    allowedContentTypes: ["application/pdf"],
    maximumSizeInBytes: input.size,
    addRandomSuffix: false,
    allowOverwrite: false,
  });
  // Only a pathname-scoped PUT URL goes to the browser. Never the store token.
  return {
    analysisId,
    pathname,
    ticket: `${encoded}.${sign(encoded)}`,
    uploadUrl: presignedUrl,
  };
}
export async function readResult(
  ref: DocumentRef,
  store: BlobStore = blobStore,
): Promise<unknown | null> {
  const value = await withStorageOperation(
    { runId: ref.runId, documentId: ref.analysisId, operation: "result.read" },
    () => store.get(resultPath(ref), { access: "private", useCache: false }),
  );
  if (!value || value.statusCode !== 200) return null;
  return JSON.parse(await new Response(value.stream).text());
}
export async function downloadDocument(
  ref: DocumentRef,
  store: BlobStore = blobStore,
): Promise<File> {
  const started = performance.now();
  let metadata;
  try {
    metadata = await withStorageOperation(
      {
        runId: ref.runId,
        documentId: ref.analysisId,
        operation: "download.head",
      },
      () => store.head(ref.pathname),
    );
  } catch (error) {
    if (error instanceof Error && error.name === "BlobNotFoundError")
      throw new DocumentError(
        "PDF není dostupné. Nahrajte dokument znovu.",
        410,
      );
    throw error;
  }
  try {
    assertFreshPdf(metadata.uploadedAt);
  } catch {
    throw new DocumentError(
      "PDF je starší než tři hodiny. Nahrajte dokument znovu.",
      410,
    );
  }
  if (metadata.size !== ref.size || metadata.contentType !== "application/pdf")
    throw new DocumentError("Invalid uploaded PDF");
  const value = await withStorageOperation(
    { runId: ref.runId, documentId: ref.analysisId, operation: "download" },
    () => store.get(ref.pathname, { access: "private", useCache: false }),
  );
  if (!value || value.statusCode !== 200)
    throw new DocumentError("PDF není dostupné. Nahrajte dokument znovu.", 410);
  const bytes = await new Response(value.stream).arrayBuffer();
  if (bytes.byteLength !== ref.size)
    throw new DocumentError("Incomplete PDF download");
  // Recheck after the complete download, immediately before processing.
  try {
    assertFreshPdf(metadata.uploadedAt);
  } catch {
    throw new DocumentError(
      "PDF je starší než tři hodiny. Nahrajte dokument znovu.",
      410,
    );
  }
  console.log(
    JSON.stringify({
      event: "storage.pdf.download",
      analysisId: ref.analysisId,
      runId: ref.runId,
      downloadedBytes: bytes.byteLength,
      elapsedMs: performance.now() - started,
    }),
  );
  return new File([bytes], ref.name, { type: "application/pdf" });
}
export async function saveResult(
  ref: DocumentRef,
  result: unknown,
  store: BlobStore = blobStore,
) {
  const body = JSON.stringify(result);
  await withStorageOperation(
    { runId: ref.runId, documentId: ref.analysisId, operation: "result.write" },
    () =>
      measureAnalysisStage("storage.result.write", () =>
        store.put(resultPath(ref), body, {
          access: "private",
          contentType: "application/json",
          addRandomSuffix: false,
          ttlDays: 1,
        }),
      ),
  );
  console.log(
    JSON.stringify({
      event: "analysis.result.persisted",
      analysisId: ref.analysisId,
      runId: ref.runId,
      resultReadyAt: new Date().toISOString(),
      uploadedBytes: Buffer.byteLength(body),
    }),
  );
  // Deletion has its own timing/attempt record. Failure never invalidates the saved result.
  await withStorageOperation(
    { runId: ref.runId, documentId: ref.analysisId, operation: "cleanup.pdf" },
    () =>
      measureAnalysisStage("storage.pdf.cleanup", () =>
        deletePdfBestEffort(store, ref.pathname),
      ),
  );
}
export async function cleanupRun(
  runId: string,
  owner: string,
  store: BlobStore = blobStore,
) {
  if (!uuid.test(runId)) throw new DocumentError("Invalid run ID");
  const started = performance.now();
  const scopedStore = {
    ...store,
    list: (options: Parameters<BlobStore["list"]>[0]) =>
      withStorageOperation({ runId, operation: "cleanup.list" }, () =>
        store.list(options),
      ),
    del: (pathname: string) =>
      withStorageOperation({ runId, operation: "cleanup.delete" }, () =>
        store.del(pathname),
      ),
  };
  const pdfs = await cleanupPdfs(scopedStore, {
    prefix: `${PDF_PREFIX}${owner}/${runId}/`,
    allAges: true,
  });
  const prefix = `${RESULT_PREFIX}${owner}/${runId}/`;
  let cursor: string | undefined;
  let deletedResults = 0,
    failedResults = 0;
  const cursors = new Set<string>();
  do {
    const page = await scopedStore.list({ prefix, cursor });
    for (const blob of page.blobs) {
      if (!blob.pathname.startsWith(prefix) || !blob.pathname.endsWith(".json"))
        continue;
      try {
        await scopedStore.del(blob.pathname);
        deletedResults++;
      } catch {
        failedResults++;
        console.error(
          JSON.stringify({ event: "storage.result.delete.failed", runId }),
        );
      }
    }
    if (!page.hasMore) break;
    if (!page.cursor || cursors.has(page.cursor))
      throw new Error("Invalid Blob pagination cursor");
    cursors.add(page.cursor);
    cursor = page.cursor;
  } while (true);
  return {
    pdfs,
    deletedResults,
    failedResults,
    elapsedMs: performance.now() - started,
  };
}
export function documentError(error: unknown) {
  return {
    status: error instanceof DocumentError ? error.status : 503,
    body: {
      error:
        error instanceof DocumentError
          ? error.message
          : "Document service is unavailable",
    },
  };
}
