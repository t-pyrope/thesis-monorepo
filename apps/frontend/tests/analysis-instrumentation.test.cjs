/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

// Load the real application modules without a Next server or API credentials.
function loadTs(relativePath, overrides = {}) {
  const filename = path.resolve(__dirname, "..", relativePath);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = (id) => overrides[id] ?? originalRequire(id);
  loaded._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
      },
    }).outputText,
    filename,
  );
  return loaded.exports;
}

const instrumentation = loadTs(
  "../../packages/analysis-core/src/instrumentation/analysis.ts",
);
const OpenAI = require("openai").default;
const openai = new OpenAI({ apiKey: "test-only", maxRetries: 0 });
const resultSchema = loadTs("../../packages/analysis-core/src/ai/result.ts");
const providers = loadTs("../../packages/analysis-core/src/ai/providers.ts", {
  "../instrumentation/analysis.js": instrumentation,
  "./result.js": resultSchema,
  "./config.js": {},
  "./ollama-transport.js": {},
});
const coreAi = loadTs("../../packages/analysis-core/src/ai.ts", {
  "./instrumentation/analysis.js": instrumentation,
  "./ai/result.js": resultSchema,
  "./ai/providers.js": providers,
  "./ai/config.js": {},
  "./pdf/extractPdfText.js": {
    extractPdfText: async () => "[PDF page 1]\nTest document",
  },
});
const { analyzeDocuments } = loadTs("lib/ai.ts", {
  "@academic-analyzer/analysis-core/ai": {
    createAnalyzeDocuments: () => coreAi.createAnalyzeDocuments(() => openai),
  },
});

async function capture(work) {
  const events = [];
  const originalLog = console.log;
  console.log = (line) => events.push(JSON.parse(line));
  try {
    await work(events);
  } finally {
    console.log = originalLog;
  }
}

test("real analysis call path logs each SDK operation and request completion", async () => {
  await capture(async (events) => {
    const calls = [];
    const result = {
      violations: [],
      impossibleToDetermine: [],
      summary: "ok",
      questions: [],
    };
    openai.fetch = async (url) => {
      // The SDK probes fetch support using a local data URL before uploading.
      if (String(url) === "data:,") return new Response("");
      calls.push(String(url));
      return Response.json({
        id: "resp-test",
        object: "response",
        status: "completed",
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: JSON.stringify(result),
                annotations: [],
              },
            ],
          },
        ],
      });
    };
    const response = await instrumentation.measureAnalysisRequest(
      async (measureDocument) => {
        const actual = await measureDocument(() =>
          instrumentation.measureAnalysisStage("ai.analyze", () =>
            analyzeDocuments([new File(["document"], "work.pdf")], {
              rules: [],
            }),
          ),
        );
        assert.deepEqual(actual, result);
        return Response.json(actual);
      },
    );
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    const ends = events.filter(
      (event) => event.event === "analysis.openai.end",
    );
    assert.deepEqual(
      ends.map((event) => event.operation),
      ["responses.create"],
    );
    const requestEnd = events.at(-1);
    assert.equal(requestEnd.event, "analysis.request.end");
    assert.equal(requestEnd.openaiCallCount, 1);
    assert.equal(requestEnd.success, true);
    for (const end of ends) {
      assert.equal(end.success, true);
      assert.equal(end.httpStatus, 200);
      assert.equal(end.requestId, requestEnd.requestId);
      assert.equal(end.analysisId, requestEnd.analysisId);
      assert.ok(
        events.some(
          (start) =>
            start.event === "analysis.openai.start" &&
            start.callId === end.callId,
        ),
      );
    }
  });
});

test("failed SDK operation and rejected handler still emit end events", async () => {
  await capture(async (events) => {
    const failure = Object.assign(new Error("test failure"), { status: 400 });
    await assert.rejects(
      instrumentation.measureAnalysisRequest(async (measureDocument) => {
        await measureDocument(() =>
          instrumentation.measureOpenAICall("responses.create", 10, () => ({
            withResponse: async () => {
              throw failure;
            },
          })),
        );
        return Response.json({});
      }),
      (error) => error === failure,
    );
    const end = events.find((event) => event.event === "analysis.openai.end");
    assert.equal(end.httpStatus, 400);
    assert.equal(end.success, false);
    assert.equal(events.at(-1).event, "analysis.request.end");
    assert.equal(events.at(-1).success, false);
  });
});

test("early returns and multiple completed documents receive request summaries", async () => {
  for (const status of [400, 403, 429, 500]) {
    await capture(async (events) => {
      await instrumentation.measureAnalysisRequest(
        async () => new Response(null, { status }),
      );
      assert.equal(events.at(-1).event, "analysis.request.end");
      assert.equal(events.at(-1).httpStatus, status);
      assert.equal(events.at(-1).openaiCallCount, 0);
    });
  }
  await capture(async (events) => {
    await instrumentation.measureAnalysisRequest(async (measureDocument) => {
      await measureDocument(async () => "first");
      await measureDocument(async () => "second");
      return Response.json({});
    });
    const ends = events.filter(
      (event) => event.event === "analysis.request.end",
    );
    assert.equal(ends.length, 2);
    assert.ok(ends.every((event) => event.success));
    assert.notEqual(ends[0].analysisId, ends[1].analysisId);
  });
});

test("assignment reaches the AI request and API rejects oversized assignments", async () => {
  const constants = loadTs("../../packages/analysis-core/src/constants.ts");
  const validation = loadTs("../../packages/analysis-core/src/validation.ts", {
    "./constants.js": constants,
  });
  const result = {
    violations: [],
    impossibleToDetermine: [],
    summary: "ok",
    questions: [],
  };
  const requests = [];
  openai.fetch = async (url, options) => {
    if (String(url) === "data:,") return new Response("");
    requests.push(JSON.parse(options.body));
    return Response.json({
      id: "resp-test",
      object: "response",
      status: "completed",
      output: [
        {
          type: "message",
          content: [
            {
              type: "output_text",
              text: JSON.stringify(result),
              annotations: [],
            },
          ],
        },
      ],
    });
  };
  const { POST } = loadTs("lib/backend/serverless-analyze.ts", {
    "@/lib/session": {
      isValidSession: () => true,
      SESSION_COOKIE: "__Host-app-session",
    },
    "@/lib/rate-limit": { rateLimit: async () => true },
    "@/lib/validation": validation,
    "@/lib/ai": { analyzeDocuments },
    "@/lib/pdf/analyzePdf": { analyzePdf: async () => ({}) },
    "@/app/components/constants": {
      DOCUMENTS: [{ profile_id: "test", rules: [], documentRules: [] }],
    },
    "@/lib/instrumentation/analysis": instrumentation,
  });
  await capture(async () => {
    for (const assignment of [
      "Cílem práce je vytvořit aplikaci.\nPorovnej výsledky.",
      "",
      "a".repeat(constants.MAX_ASSIGNMENT_LENGTH),
      "a".repeat(constants.MAX_ASSIGNMENT_LENGTH + 1),
    ]) {
      const form = new FormData();
      form.set("rules", "test");
      form.set("assignment", assignment);
      form.append(
        "documents",
        new File(["document"], "work.pdf", { type: "application/pdf" }),
      );
      const before = requests.length;
      const response = await POST(
        new (require("next/server").NextRequest)(
          "http://localhost/api/analyze",
          { method: "POST", body: form },
        ),
      );
      if (assignment.length > constants.MAX_ASSIGNMENT_LENGTH) {
        assert.equal(response.status, 400);
        assert.equal(requests.length, before);
      } else {
        assert.equal(response.status, 200);
        const content = requests.at(-1).input[0].content;
        assert.deepEqual(
          content.map((part) => part.type),
          ["input_text"],
        );
        const input = JSON.parse(content[0].text);
        assert.equal(input.assignment, assignment);
        assert.equal(input.documents[0].text, "[PDF page 1]\nTest document");
      }
    }
  });
});

test("serverless has matching processing/serialization boundaries and counts full multipart once per batch", async () => {
  const constants = loadTs("../../packages/analysis-core/src/constants.ts");
  const validation = loadTs("../../packages/analysis-core/src/validation.ts", {
    "./constants.js": constants,
  });
  const pdfRules = [
    {
      id: "fixture.pdf",
      engine: "file_size",
      parameters: { maxMiB: 50 },
      description: "PDF size",
      severity: "error",
    },
  ];
  const { POST } = loadTs("lib/backend/serverless-analyze.ts", {
    "@/lib/session": {
      isValidSession: () => true,
      SESSION_COOKIE: "__Host-app-session",
    },
    "@/lib/rate-limit": { rateLimit: async () => true },
    "@/lib/validation": validation,
    "@/lib/ai": { analyzeDocuments: async () => ({ summary: "Český текст" }) },
    "@/lib/pdf/analyzePdf": {
      analyzePdf: async (_file, _legacy, actualRules) => {
        assert.deepEqual(actualRules, pdfRules);
        return {};
      },
    },
    "@/app/components/constants": {
      DOCUMENTS: [
        { profile_id: "test", rules: [], documentRules: [], pdfRules },
      ],
    },
    "@/lib/instrumentation/analysis": instrumentation,
  });
  await capture(async (events) => {
    const form = new FormData();
    form.set("rules", "test");
    form.set("assignment", "Český текст");
    for (const name of ["one.pdf", "two.pdf"])
      form.append(
        "documents",
        new File(["PDF fixture"], name, { type: "application/pdf" }),
      );
    const request = new (require("next/server").NextRequest)(
      "http://localhost/api/analyze",
      { method: "POST", body: form },
    );
    const bytes = (await request.clone().arrayBuffer()).byteLength;
    const response = await POST(request);
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(JSON.parse(body)), ["one.pdf", "two.pdf"]);
    const backend = events.find((e) => e.event === "analysis.backend");
    assert.equal(
      events.filter((e) => e.event === "analysis.backend").length,
      1,
    );
    assert.equal(
      events.filter((e) => e.event === "analysis.request.end").length,
      2,
    );
    assert.equal(backend.browserRequestBodyBytes, bytes);
    assert.equal(backend.browserRequestBodyComplete, true);
    assert.equal(backend.backendResponseBodyBytes, Buffer.byteLength(body));
    assert.ok(
      backend.backendProcessingMs <= backend.backendResponsePreparationMs,
    );
    assert.equal(
      response.headers.get("X-Analysis-Request-Id"),
      backend.requestId,
    );
    assert.equal(events.filter((e) => e.event === "http.inbound").length, 1);
  });
});

test("serverless proxy and OPTIONS share an ID and do not double-count inbound attempts", async () => {
  let authenticated = true;
  const config = {
    getBackend: () => ({ mode: "serverless", url: null }),
    backendCookieName: () => "unused",
  };
  const { proxy } = loadTs("proxy.ts", {
    "@/lib/session": {
      isValidSession: () => authenticated,
      SESSION_COOKIE: "__Host-app-session",
    },
    "@/lib/backend/config": config,
  });
  const { OPTIONS } = loadTs("app/api/analyze/route.ts", {
    "@/lib/backend/config": config,
    "@/lib/backend/remote": {
      remoteAnalyze: () => {
        throw new Error("must not proxy");
      },
    },
    "@/lib/instrumentation/analysis": instrumentation,
  });
  const NextRequest = require("next/server").NextRequest;
  await capture(async (events) => {
    const forwarded = proxy(
      new NextRequest("http://localhost/api/analyze", {
        method: "OPTIONS",
        headers: { "x-measurement-request-id": "untrusted" },
      }),
    );
    const id = forwarded.headers.get(
      "x-middleware-request-x-measurement-request-id",
    );
    assert.ok(id && id !== "untrusted");
    const response = await OPTIONS(
      new NextRequest("http://localhost/api/analyze", {
        method: "OPTIONS",
        headers: { "x-measurement-request-id": id },
      }),
    );
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Allow"), "OPTIONS, POST");
    assert.equal(response.headers.get("X-Analysis-Request-Id"), id);
    assert.equal(events.filter((e) => e.event === "http.inbound").length, 1);
    assert.equal(
      events.filter((e) => e.event === "http.inbound.end").length,
      1,
    );
    assert.ok(events.every((e) => e.requestId === id));
    authenticated = false;
    const denied = proxy(
      new NextRequest("http://localhost/api/analyze", { method: "POST" }),
    );
    assert.equal(denied.status, 401);
    assert.deepEqual(await denied.json(), { error: "Unauthorized" });
    assert.equal(events.filter((e) => e.event === "http.inbound").length, 2);
    assert.equal(events.at(-1).httpStatus, 401);
  });
});
