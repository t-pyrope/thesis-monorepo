/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const filename = path.resolve(__dirname, "../lib/backend/browser.ts");
const loaded = new Module(filename, module);
loaded._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText,
  filename,
);
const { browserRequest, traditionalBrowserOrigin } = loaded.exports;

test("traditional uploads and auth use Render credentials; other modes retain Vercel paths", async (t) => {
  const savedFetch = global.fetch;
  const savedMode = process.env.NEXT_PUBLIC_BACKEND_MODE;
  const savedUrl = process.env.TRADITIONAL_BACKEND_URL;
  t.after(() => {
    global.fetch = savedFetch;
    for (const [key, value] of Object.entries({
      NEXT_PUBLIC_BACKEND_MODE: savedMode,
      TRADITIONAL_BACKEND_URL: savedUrl,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.TRADITIONAL_BACKEND_URL = "https://render.example.com/";
  const form = new FormData();
  form.append(
    "documents",
    new Blob(["test PDF"], { type: "application/pdf" }),
    "test.pdf",
  );
  const controller = new AbortController();
  for (const mode of ["traditional", "serverless", "event-driven"]) {
    process.env.NEXT_PUBLIC_BACKEND_MODE = mode;
    for (const endpoint of ["/login", "/analyze", "/logout"]) {
      global.fetch = async (url, options) => {
        assert.equal(
          url,
          mode === "traditional"
            ? `https://render.example.com${endpoint}`
            : `/api${endpoint}`,
        );
        assert.equal(
          options.credentials,
          mode === "traditional" ? "include" : "same-origin",
        );
        assert.equal(options.body, form);
        assert.equal(options.signal, controller.signal);
        assert.equal(options.headers, undefined); // Browser owns multipart boundary.
        return Response.json({ "test.pdf": { summary: "ok" } });
      };
      const response = await browserRequest(endpoint, {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      assert.deepEqual(await response.json(), {
        "test.pdf": { summary: "ok" },
      });
    }
  }
  process.env.NEXT_PUBLIC_BACKEND_MODE = "traditional";
  for (const url of [
    "",
    "https://render.example.com/path",
    "https://user:pass@render.example.com",
  ]) {
    process.env.TRADITIONAL_BACKEND_URL = url;
    assert.throws(traditionalBrowserOrigin);
  }
});
