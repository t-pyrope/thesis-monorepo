import { timingSafeEqual } from "node:crypto";
import { blobStore } from "@academic-analyzer/backend-common/blob-analysis";
import { cleanupPdfs } from "@academic-analyzer/backend-common/pdf-cleanup";
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const actual = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (
    !secret ||
    Buffer.byteLength(actual) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
  )
    return new Response(null, { status: 401 });
  const started = performance.now();
  try {
    const summary = await cleanupPdfs(blobStore);
    console.log(
      JSON.stringify({
        event: "storage.pdf.cron",
        ...summary,
        elapsedMs: performance.now() - started,
      }),
    );
    return Response.json(summary, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error(
      JSON.stringify({
        event: "storage.pdf.cron.failed",
        elapsedMs: performance.now() - started,
      }),
    );
    return Response.json({ error: "Cleanup incomplete" }, { status: 503 });
  }
}
