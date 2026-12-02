import type { Middleware } from "koa";
import {
  prepareDocument,
  ownerOf,
  readTicket,
  readResult,
  cleanupRun,
  documentError,
} from "./blob-analysis.js";
import { SESSION_COOKIE } from "./session.js";

// Mounted behind the architecture's existing authentication/origin checks.
export const documentApi: Middleware = async (ctx) => {
  ctx.set("Cache-Control", "private, no-store");
  const owner = ownerOf(ctx.cookies.get(SESSION_COOKIE, { signed: false })!);
  try {
    const body = ctx.request.body as Record<string, unknown>;
    if (ctx.path === "/documents/prepare")
      ctx.body = await prepareDocument(body as never, owner);
    else if (ctx.path === "/documents/result") {
      const result = await readResult(readTicket(body.ticket as string, owner));
      ctx.status = result ? 200 : 404;
      ctx.body = result ?? { error: "Result not found" };
    } else if (ctx.path === "/documents/cleanup-run")
      ctx.body = await cleanupRun(body.runId as string, owner);
    else ctx.status = 404;
  } catch (error) {
    const result = documentError(error);
    ctx.status = result.status;
    ctx.body = result.body;
  }
};
