import { randomUUID } from "node:crypto";
import type { Middleware } from "koa";
import { logInboundAttempt } from "./analysis.js";

// Observe natural reads/writes without pulling the request stream or buffering it.
export const measureHttp: Middleware = async (ctx, next) => {
  const requestId = randomUUID();
  ctx.state.measurementRequestId = requestId;
  ctx.set("X-Analysis-Request-Id", requestId);
  ctx.set("Server-Timing", `request;desc="${requestId}"`);
  let requestBytes: number | null = null;
  let responseBytes = 0;
  const read = ctx.req.read;
  ctx.req.read = function (size?: number) {
    const chunk = read.call(this, size);
    if (chunk !== null)
      requestBytes = (requestBytes ?? 0) + Buffer.byteLength(chunk);
    return chunk;
  };
  const count = (chunk: unknown, encoding?: unknown) => {
    if (typeof chunk === "string")
      responseBytes += Buffer.byteLength(
        chunk,
        typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8",
      );
    else if (chunk instanceof Uint8Array) responseBytes += chunk.byteLength;
  };
  const write = ctx.res.write;
  const end = ctx.res.end;
  ctx.res.write = function (this: typeof ctx.res, ...args: unknown[]) {
    count(args[0], args[1]);
    return Reflect.apply(write, this, args);
  } as typeof write;
  ctx.res.end = function (this: typeof ctx.res, ...args: unknown[]) {
    count(args[0], args[1]);
    return Reflect.apply(end, this, args);
  } as typeof end;
  let recorded = false;
  const record = () => {
    if (recorded) return;
    recorded = true;
    logInboundAttempt({
      requestId,
      method: ctx.method,
      httpStatus: ctx.status,
      requestBodyBytes: requestBytes ?? (ctx.req.readableEnded ? 0 : null),
      requestBodyComplete: ctx.req.readableEnded,
      responseBodyBytes: responseBytes,
      responseBodyComplete: ctx.res.writableFinished,
      source: ctx.res.writableFinished ? "node_finish" : "node_close_partial",
    });
  };
  ctx.res.once("finish", record);
  ctx.res.once("close", record);
  await next();
};
