import { NextRequest } from "next/server";

export const maxDuration = 1800;

import { getBackend } from "@/lib/backend/config";
import { remoteAnalyze } from "@/lib/backend/remote";
import {
  logInboundAttempt,
  captureAnalysisBoundary,
} from "@/lib/instrumentation/analysis";

export async function POST(request: NextRequest) {
  const boundary = captureAnalysisBoundary();
  if (getBackend().mode !== "serverless") return remoteAnalyze(request);
  const { POST } = await import("@/lib/backend/serverless-analyze");
  return POST(request, boundary);
}

// Same response as Next's automatic OPTIONS implementation; now observable.
export async function OPTIONS(request: NextRequest) {
  if (getBackend().mode === "serverless") {
    const requestId =
      request.headers.get("x-measurement-request-id") ?? crypto.randomUUID();
    // Proxy owns the authoritative inbound count. This only completes its status.
    if (!request.headers.has("x-measurement-request-id")) {
      logInboundAttempt({
        requestId,
        method: "OPTIONS",
        httpStatus: 204,
        requestBodyBytes: null,
        responseBodyBytes: 0,
        source: "web_options_without_proxy",
      });
    } else {
      console.log(
        JSON.stringify({
          event: "http.inbound.end",
          requestId,
          method: "OPTIONS",
          direction: "browser_to_backend",
          httpStatus: 204,
          requestBodyBytes: null,
          responseBodyBytes: 0,
          source: "web_options",
        }),
      );
    }

    return new Response(null, {
      status: 204,
      headers: { Allow: "OPTIONS, POST", "X-Analysis-Request-Id": requestId },
    });
  }

  return new Response(null, {
    status: 204,
    headers: { Allow: "OPTIONS, POST" },
  });
}
