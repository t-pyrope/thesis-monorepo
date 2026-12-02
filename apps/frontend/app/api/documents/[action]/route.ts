import { NextRequest } from "next/server";
import { getBackend, backendCookieName } from "@/lib/backend/config";
import { isValidSession, SESSION_COOKIE } from "@/lib/session";
import {
  prepareDocument,
  ownerOf,
  readTicket,
  readResult,
  cleanupRun,
  documentError,
} from "@academic-analyzer/backend-common/blob-analysis";
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ action: string }> },
) {
  const { action } = await context.params;
  if (!["prepare", "result", "cleanup-run"].includes(action))
    return new Response(null, { status: 404 });
  if (request.headers.get("origin") !== request.nextUrl.origin)
    return new Response(null, { status: 403 });
  const backend = getBackend();
  const token = request.cookies.get(
    backend.mode === "serverless"
      ? SESSION_COOKIE
      : backendCookieName(backend.mode),
  )?.value;
  if (!token || (backend.mode === "serverless" && !isValidSession(token)))
    return new Response(null, { status: 401 });
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (backend.mode !== "serverless") {
      const response = await fetch(`${backend.url}/documents/${action}`, {
        method: "POST",
        headers: {
          Cookie: `${SESSION_COOKIE}=${token}`,
          "Content-Type": "application/json",
        },
        body: await request.text(),
        cache: "no-store",
        redirect: "error",
        signal: request.signal,
      });
      return new Response(response.body, {
        status: response.status,
        headers: { ...headers, "Content-Type": "application/json" },
      });
    }
    const body = await request.json();
    const owner = ownerOf(token);
    if (action === "prepare")
      return Response.json(await prepareDocument(body, owner), { headers });
    if (action === "cleanup-run")
      return Response.json(await cleanupRun(body.runId, owner), { headers });
    const result = await readResult(readTicket(body.ticket, owner));
    return Response.json(result ?? { error: "Result not found" }, {
      status: result ? 200 : 404,
      headers,
    });
  } catch (error) {
    const result = documentError(error);
    return Response.json(result.body, { status: result.status, headers });
  }
}
