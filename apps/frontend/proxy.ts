import { NextRequest, NextResponse } from "next/server";
import { isValidSession, SESSION_COOKIE } from "@/lib/session";
import { getBackend, backendCookieName } from "@/lib/backend/config";

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // Cron authenticates with its own bearer secret, independently of UI sessions.
  if (path === "/api/cron/pdf-cleanup") return NextResponse.next();
  const measured =
    path === "/api/analyze" && getBackend().mode === "serverless";
  const requestId = measured ? crypto.randomUUID() : undefined;

  const record = (httpStatus: number | null) => {
    if (!requestId) return;
    try {
      console.log(
        JSON.stringify({
          eventAt: new Date().toISOString(),
          event: "http.inbound",
          direction: "browser_to_backend",
          requestId,
          method: request.method,
          httpStatus,
          requestBodyBytes: null,
          responseBodyBytes: null,
          source: "next_proxy",
        }),
      );
    } catch {
      /* logging is observational */
    }
  };
  const pass = () => {
    if (!requestId) return NextResponse.next();

    record(null);

    const headers = new Headers(request.headers);
    // Override untrusted client values; forwarding adds no browser preflight.
    headers.set("x-measurement-request-id", requestId);

    const response = NextResponse.next({ request: { headers } });
    response.headers.set("X-Analysis-Request-Id", requestId);
    response.headers.set("Server-Timing", `request;desc="${requestId}"`);

    return response;
  };
  if (
    path === "/login" ||
    (path === "/api/login" && getBackend().mode !== "traditional")
  ) {
    return NextResponse.next();
  }
  const backend = getBackend();

  if (backend.mode === "traditional") {
    if (path.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Use the traditional backend directly" },
        { status: 410 },
      );
    }

    const response = NextResponse.next();
    response.headers.set("Cache-Control", "private, no-store");

    return response;
  }
  const authenticated =
    backend.mode === "serverless"
      ? isValidSession(request.cookies.get(SESSION_COOKIE)?.value)
      : !!request.cookies.get(backendCookieName(backend.mode))?.value;

  // Remote backend validates its own signature on /analyze; this is only a page guard.
  if (!authenticated) {
    if (path.startsWith("/api/")) {
      record(401);

      const response = NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 },
      );

      if (requestId) {
        response.headers.set("X-Analysis-Request-Id", requestId);
        response.headers.set("Server-Timing", `request;desc="${requestId}"`);
      }

      return response;
    }
    return NextResponse.redirect(new URL("/login", request.url), 303);
  }

  const response = pass();
  response.headers.set("Cache-Control", "private, no-store");

  return response;
}

export const config = {
  matcher: ["/((?!_next/static/|_next/image|favicon.ico$).*)"],
};
