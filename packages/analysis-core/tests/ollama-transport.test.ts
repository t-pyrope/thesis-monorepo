import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { createOllamaProvider } from "../src/ai/providers.js";
import { readAIConfig } from "../src/ai/config.js";

test("Ollama has no inference deadline and ignores AI_TIMEOUT_MS", async (t) => {
  let mode: "headers" | "body" = "headers";
  const server = createServer(async (req, res) => {
    for await (const _chunk of req) {
      /* consume the complete prompt */
    }
    res.setHeader("Content-Type", "application/json");
    const json = JSON.stringify({
      done: true,
      done_reason: "stop",
      message: { content: "{}" },
    });
    if (mode === "body") res.write(json.slice(0, 10));
    await new Promise((resolve) => setTimeout(resolve, 150));
    res.end(mode === "body" ? json.slice(10) : json);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  // Scale the independent transport defaults down to reproduce the 5-minute
  // production failure without waiting five minutes in the test.
  const original = getGlobalDispatcher();
  const agent = new Agent({ headersTimeout: 20, bodyTimeout: 20 });
  setGlobalDispatcher(agent);
  t.after(async () => {
    setGlobalDispatcher(original);
    await agent.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const config = readAIConfig({
    AI_PROVIDER: "ollama",
    AI_MODEL: "test",
    OLLAMA_BASE_URL: `http://127.0.0.1:${address.port}`,
    AI_TIMEOUT_MS: "1",
  });
  const request = { instructions: "test", input: "complete document" };
  const provider = createOllamaProvider(config);
  assert.equal(await provider.generate(request), "{}");
  mode = "body";
  assert.equal(await provider.generate(request), "{}");
});
