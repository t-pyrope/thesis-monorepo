import type { Middleware } from "koa";
import { isAllowedOrigin } from "./http.js";
import { SESSION_COOKIE, sessionCookieOptions } from "./session.js";
export { login, requireAuth } from "@academic-analyzer/backend-common/auth";

export const requireMutationOrigin: Middleware = async (ctx, next) => {
  if (
    !["GET", "HEAD", "OPTIONS"].includes(ctx.method) &&
    !isAllowedOrigin(ctx.get("Origin"), `${ctx.protocol}://${ctx.host}`)
  ) {
    ctx.status = 403;
    ctx.body = { error: "Forbidden origin" };
    return;
  }
  await next();
};

export const logout: Middleware = async (ctx) => {
  ctx.set("Cache-Control", "no-store");
  ctx.cookies.set(SESSION_COOKIE, "", {
    ...sessionCookieOptions,
    sameSite: process.env.COOKIE_SAME_SITE === "none" ? "none" : "lax",
    maxAge: 0,
  });
  ctx.status = 204;
};
