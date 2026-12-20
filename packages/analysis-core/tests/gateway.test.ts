import assert from "node:assert/strict";
import test from "node:test";
import OpenAI from "openai";
import { readAIConfig } from "../src/ai/config.js";
import { createOpenAIProvider } from "../src/ai/providers.js";

test("Gateway sends EU-pinned Responses requests using gateway credentials", async () => {
  const config = readAIConfig({
    AI_GATEWAY_API_KEY: "test-gateway",
    OPENAI_BASE_URL: "https://example.com",
    OPENAI_API_KEY: "unused",
  });
  assert.equal(config.provider, "vercel");
  assert.equal(config.model, "openai/gpt-6-astra");
  assert.equal(config.baseUrl, "https://eu.ai-gateway.vercel.sh/v1");
  assert.throws(
    () => readAIConfig({ AI_PROVIDER: "vercel", OPENAI_API_KEY: "unused" }),
    /AI_GATEWAY_API_KEY/,
  );
  let calls = 0;
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    fetch: async (url, init) => {
      calls++;
      assert.equal(String(url), `${config.baseUrl}/responses`);
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        "Bearer test-gateway",
      );
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, config.model);
      assert.equal(body.store, false);
      assert.deepEqual(body.providerOptions.gateway.inferenceRegion, {
        scope: "zone",
        geoRegion: "eu",
      });
      assert.equal(body.text.format.strict, true);
      return Response.json({
        id: "resp_mock",
        object: "response",
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "{}", annotations: [] }],
          },
        ],
      });
    },
  });
  assert.equal(
    await createOpenAIProvider(client, config.model, true).generate({
      instructions: "test",
      input: "test",
    }),
    "{}",
  );
  assert.equal(calls, 1);
});
