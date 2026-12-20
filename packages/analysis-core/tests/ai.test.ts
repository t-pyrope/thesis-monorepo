import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import OpenAI from "openai";
import { createAnalyzeDocuments, readAIConfig } from "../src/ai.js";
import {
  createOllamaProvider,
  createOpenAIProvider,
} from "../src/ai/providers.js";
import { extractPdfText } from "../src/pdf/extractPdfText.js";
import profile from "../src/docs/01-czu-pef-bakalarka.json" with { type: "json" };
import { pdfFile } from "./fixtures/pdf.mjs";

const result = {
  violations: [],
  impossibleToDetermine: [],
  summary: "Test analysis",
  questions: ["Question?"],
};

test("OpenAI receives only locally extracted text, assignment and unchanged AI rules", async () => {
  const requests: { url: string; body: any }[] = [];
  const client = new OpenAI({
    apiKey: "test-key",
    maxRetries: 0,
    fetch: async (url, init) => {
      requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return Response.json({
        id: "resp_test",
        object: "response",
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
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
    },
  });
  assert.deepEqual(
    await createAnalyzeDocuments(() => client)(
      [pdfFile()],
      profile,
      "Assignment text",
    ),
    result,
  );
  assert.equal(requests.length, 1);
  assert.ok(requests[0].url.endsWith("/responses"));
  const body = requests[0].body;
  assert.deepEqual(
    body.input[0].content.map((item: any) => item.type),
    ["input_text"],
  );
  const input = JSON.parse(body.input[0].content[0].text);
  assert.equal(input.assignment, "Assignment text");
  assert.match(
    input.documents[0].text,
    /\[PDF page 1\][\s\S]*Academic thesis analysis/,
  );
  assert.ok(!input.documents[0].text.includes("%PDF"));
  for (const rule of profile.rules)
    assert.ok(body.instructions.includes(rule.id));
  assert.ok(body.instructions.includes("impossibleToDetermine"));
  assert.ok(body.instructions.includes(`celkem ${profile.rules.length}`));
  assert.ok(body.instructions.includes("bez omezení jejich počtu"));
  assert.ok(body.instructions.includes("podpůrnou citací"));
});

test("Ollama sends the same text and schema to a configurable remote endpoint", async () => {
  const config = readAIConfig({
    AI_PROVIDER: "ollama",
    AI_MODEL: "installed-model",
    OLLAMA_BASE_URL: "http://192.168.1.50:11434/",
    OLLAMA_API_KEY: "proxy-token",
    OLLAMA_NUM_CTX: "32768",
  });
  config.think = false;
  const provider = createOllamaProvider(config, async (url, init) => {
    assert.equal(url, "http://192.168.1.50:11434/api/chat");
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      "Bearer proxy-token",
    );
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "installed-model");
    assert.equal(body.stream, false);
    assert.equal(body.options.num_ctx, 32768);
    assert.equal(body.think, false);
    assert.equal(body.options.think, undefined);
    assert.equal(body.truncate, false);
    assert.equal(body.shift, false);
    assert.equal(body.format.type, "object");
    assert.equal(body.messages[0].role, "system");
    assert.match(body.messages[1].content, /Academic thesis analysis/);
    assert.equal(init?.signal, undefined);
    return Response.json({
      done: true,
      message: { content: JSON.stringify(result) },
    });
  });
  assert.deepEqual(
    await createAnalyzeDocuments(() => provider)([pdfFile()], profile),
    result,
  );
});

test("providers receive byte-identical full PDF input, instructions and result schema", async () => {
  let openaiBody: any;
  let ollamaBody: any;
  const client = new OpenAI({
    apiKey: "stub",
    maxRetries: 0,
    fetch: async (_url, init) => {
      openaiBody = JSON.parse(String(init?.body));
      return Response.json({
        object: "response",
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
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
    },
  });
  const ollama = createOllamaProvider(
    readAIConfig({
      AI_PROVIDER: "ollama",
      AI_MODEL: "qwen3:8b",
      OLLAMA_NUM_CTX: "32768",
    }),
    async (_url, init) => {
      ollamaBody = JSON.parse(String(init?.body));
      return Response.json({
        done: true,
        done_reason: "stop",
        prompt_eval_count: 123,
        eval_count: 45,
        message: { content: JSON.stringify(result) },
      });
    },
  );
  const pdf = pdfFile(
    "BT /F1 12 Tf 70 750 Td (FIRST full document LAST) Tj ET",
  );
  const logs: any[] = [];
  const originalLog = console.log;
  console.log = (line: string) => logs.push(JSON.parse(line));
  try {
    for (const provider of [createOpenAIProvider(client), ollama])
      await createAnalyzeDocuments(() => provider)(
        [pdf],
        profile,
        "Same assignment",
      );
  } finally {
    console.log = originalLog;
  }
  assert.equal(ollamaBody.messages[0].content, openaiBody.instructions);
  assert.equal(
    ollamaBody.messages[1].content,
    openaiBody.input[0].content[0].text,
  );
  assert.deepEqual(ollamaBody.format, openaiBody.text.format.schema);
  assert.ok(!("think" in ollamaBody));
  const payload = JSON.parse(ollamaBody.messages[1].content);
  assert.equal(payload.documents[0].text, await extractPdfText(pdf));
  const inputs = logs.filter((entry) => entry.event === "analysis.input");
  assert.equal(inputs.length, 2);
  for (const key of [
    "documents",
    "inputBytes",
    "inputSha256",
    "instructionsSha256",
    "schemaSha256",
  ])
    assert.deepEqual(inputs[0][key], inputs[1][key]);
  assert.equal(inputs[0].documents[0].pages, 1);
  assert.equal(inputs[0].documents[0].emptyPages, 0);
  assert.equal(
    inputs[0].inputSha256,
    createHash("sha256").update(ollamaBody.messages[1].content).digest("hex"),
  );
  const completion = logs.find(
    (entry) => entry.event === "analysis.ollama.result",
  );
  assert.equal(completion.promptEvalCount, 123);
  assert.equal(completion.evalCount, 45);
  assert.equal(completion.doneReason, "stop");
  assert.equal(
    logs.filter((entry) => entry.event === "analysis.output.validated").length,
    2,
  );
  assert.ok(!JSON.stringify(logs).includes("FIRST full document LAST"));
  assert.ok(!JSON.stringify(logs).includes("Same assignment"));
});

test("Ollama rejects overlapping analyses and releases the guard after failure", async () => {
  const config = readAIConfig({ AI_PROVIDER: "ollama", AI_MODEL: "local" });
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const provider = createOllamaProvider(config, async () => {
    await waiting;
    return new Response(null, { status: 500 });
  });
  const first = provider.generate({ instructions: "test", input: "test" });
  await assert.rejects(
    provider.generate({ instructions: "test", input: "test" }),
    /one analysis at a time/,
  );
  release();
  await assert.rejects(first, /HTTP 500/);
  await assert.rejects(
    provider.generate({ instructions: "test", input: "test" }),
    /HTTP 500/,
  );
});

test("Ollama fails explicitly for HTTP errors, incomplete output and unreachable servers", async () => {
  const config = readAIConfig({
    AI_PROVIDER: "ollama",
    AI_MODEL: "installed-model",
  });
  const request = { instructions: "test", input: "test" };
  await assert.rejects(
    createOllamaProvider(
      config,
      async () => new Response("private body", { status: 404 }),
    ).generate(request),
    /HTTP 404/,
  );
  await assert.rejects(
    createOllamaProvider(config, async () =>
      Response.json({ done: false }),
    ).generate(request),
    /incomplete/,
  );
  await assert.rejects(
    createOllamaProvider(config, async () => {
      throw new TypeError("fetch failed");
    }).generate(request),
    /reachability/,
  );
  await assert.rejects(
    createOllamaProvider(config, async () =>
      Response.json({
        done: true,
        done_reason: "length",
        message: { content: "{}" },
      }),
    ).generate(request),
    /incomplete/,
  );
});

test("invalid analysis is rejected", async () => {
  await assert.rejects(
    createAnalyzeDocuments(() => ({
      generate: async () => JSON.stringify({ summary: "incomplete schema" }),
    }))([pdfFile()], profile),
  );
});

test("configuration validates provider-specific requirements and network settings", () => {
  assert.equal(readAIConfig({ AI_GATEWAY_API_KEY: "test" }).model, "openai/gpt-6-astra");
  assert.equal(
    readAIConfig({ AI_PROVIDER: "ollama", AI_MODEL: "local-model" }).apiKey,
    undefined,
  );
  assert.equal(
    readAIConfig({
      AI_PROVIDER: "ollama",
      AI_MODEL: "local",
      AI_TIMEOUT_MS: "1",
    }).timeoutMs,
    undefined,
  );
  assert.throws(() => readAIConfig({ AI_PROVIDER: "other" }), /AI_PROVIDER/);
  assert.throws(() => readAIConfig({ AI_PROVIDER: "ollama" }), /AI_MODEL/);
  assert.throws(() => readAIConfig({}), /AI_GATEWAY_API_KEY/);
  assert.throws(
    () =>
      readAIConfig({
        AI_PROVIDER: "openai",
        OPENAI_API_KEY: "test",
        AI_TIMEOUT_MS: "0",
      }),
    /AI_TIMEOUT_MS/,
  );
  assert.throws(
    () =>
      readAIConfig({
        AI_PROVIDER: "ollama",
        AI_MODEL: "local",
        OLLAMA_BASE_URL: "file:///tmp/test",
      }),
    /HTTP/,
  );
});

test("text extraction rejects scanned/empty PDFs before calling AI", async () => {
  assert.match(await extractPdfText(pdfFile()), /Academic thesis analysis/);
  let called = false;
  await assert.rejects(
    createAnalyzeDocuments(() => ({
      generate: async () => {
        called = true;
        return JSON.stringify(result);
      },
    }))([pdfFile("")], profile),
    /OCR/,
  );
  assert.equal(called, false);
});
