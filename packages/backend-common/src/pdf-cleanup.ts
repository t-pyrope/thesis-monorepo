// Versioned namespace deliberately excludes legacy S3/Blob material and JSON results.
export const PDF_PREFIX = "thesis-analyzer/v1/source-pdfs/";
export const RESULT_PREFIX = "thesis-analyzer/v1/results/";
export const PDF_MAX_AGE_MS = 3 * 60 * 60 * 1000;

export interface StoredPdf {
  pathname: string;
  uploadedAt: Date;
}
export interface CleanupStore {
  list(options: { prefix: string; cursor?: string }): Promise<{
    blobs: StoredPdf[];
    hasMore: boolean;
    cursor?: string;
  }>;
  del(pathname: string): Promise<void>;
}
export function isExpiredPdf(uploadedAt: Date, now = Date.now()): boolean {
  const timestamp = uploadedAt.getTime();
  if (!Number.isFinite(timestamp) || timestamp > now)
    throw new Error("Invalid PDF upload date");
  return now - timestamp >= PDF_MAX_AGE_MS;
}
export function assertFreshPdf(uploadedAt: Date, now = Date.now()): void {
  if (isExpiredPdf(uploadedAt, now))
    throw new Error("PDF je starší než tři hodiny. Nahrajte dokument znovu.");
}
export async function deletePdfBestEffort(
  store: Pick<CleanupStore, "del">,
  pathname: string,
  log: (record: Record<string, unknown>) => void = (record) =>
    console.log(JSON.stringify(record)),
): Promise<boolean> {
  if (!pathname.startsWith(PDF_PREFIX) || !pathname.endsWith(".pdf"))
    throw new Error("Outside source PDF namespace");
  const started = performance.now();
  const report = (record: Record<string, unknown>) => {
    try {
      log(record);
    } catch {
      /* observational */
    }
  };
  try {
    await store.del(pathname);
    report({
      event: "storage.pdf.delete",
      pathname,
      success: true,
      elapsedMs: performance.now() - started,
    });
    return true;
  } catch (error) {
    report({
      event: "storage.pdf.delete",
      pathname,
      success: false,
      elapsedMs: performance.now() - started,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return false;
  }
}
export async function cleanupPdfs(
  store: CleanupStore,
  options: {
    now?: () => number;
    prefix?: string;
    allAges?: boolean;
    log?: (record: Record<string, unknown>) => void;
  } = {},
) {
  const prefix = options.prefix ?? PDF_PREFIX;
  if (!prefix.startsWith(PDF_PREFIX))
    throw new Error("Outside source PDF namespace");
  let cursor: string | undefined;
  const seen = new Set<string>();
  const summary = { scanned: 0, deleted: 0, failed: 0, skipped: 0 };
  do {
    const page = await store.list({ prefix, cursor });
    for (const blob of page.blobs) {
      summary.scanned++;
      if (
        !blob.pathname.startsWith(prefix) ||
        !blob.pathname.endsWith(".pdf") ||
        (!options.allAges &&
          !isExpiredPdf(
            new Date(blob.uploadedAt),
            options.now?.() ?? Date.now(),
          ))
      ) {
        summary.skipped++;
        continue;
      }
      if (await deletePdfBestEffort(store, blob.pathname, options.log))
        summary.deleted++;
      else summary.failed++;
    }
    if (!page.hasMore) break;
    if (!page.cursor || seen.has(page.cursor))
      throw new Error("Invalid Blob pagination cursor");
    seen.add(page.cursor);
    cursor = page.cursor;
  } while (true);
  return summary;
}
