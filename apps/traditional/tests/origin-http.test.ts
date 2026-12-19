import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import Koa from "koa";
import { browserAccess } from "../src/http.js";
import { requireMutationOrigin } from "../src/auth.js";

test("real Koa requests reject foreign Origin rather than comparing it with itself", async (t) => {
  const saved = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = "https://thesis-traditional.vercel.app";
  const app = new Koa();
  app.use(browserAccess);
  app.use(requireMutationOrigin);
  app.use((ctx) => {
    ctx.status = 204;
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    if (saved === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = saved;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  for (const method of ["OPTIONS", "POST", "GET"]) {
    for (const origin of [
      "https://thesis-traditional.vercel.app",
      "https://untrusted.example.com",
      "null",
      url,
    ]) {
      const response = await fetch(`${url}/analyze`, {
        method,
        headers: { Origin: origin },
      });
      const allowed =
        origin === "https://thesis-traditional.vercel.app" || origin === url;
      assert.equal(response.status, allowed ? 204 : 403, `${method} ${origin}`);
      assert.equal(
        response.headers.get("Access-Control-Allow-Origin"),
        allowed ? origin : null,
      );
      assert.equal(
        response.headers.get("Access-Control-Allow-Credentials"),
        allowed ? "true" : null,
      );
    }
  }
  const missingOrigin = await fetch(`${url}/analyze`, { method: "POST" });
  assert.equal(missingOrigin.status, 403);
});
