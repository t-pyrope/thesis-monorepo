// Offline example: actual traditional handler and OpenAI SDK, mocked services.
// No credentials, listening socket, external requests or paid inference needed.
import OpenAI from "openai";
import { Readable } from "node:stream";
import type { Context } from "koa";
import { createAnalyzeDocuments } from "@academic-analyzer/analysis-core/ai";
import { createAnalyzeHandler } from "../src/analyze.js";
import { DOCUMENTS } from "../src/documents.js";
import { requireAuth } from "../src/auth.js";
import { createSession } from "@academic-analyzer/backend-common/session";

process.env.SESSION_SECRET = "offline-example-secret-with-32-characters";
const client = new OpenAI({
  apiKey: "offline-example",
  fetch: async (url) => {
    if (String(url) === "data:,") return new Response("");
    return Response.json(
      String(url).endsWith("/files")
        ? { id: "file-example" }
        : {
            id: "resp-example",
            object: "response",
            output: [
              {
                type: "message",
                content: [
                  {
                    type: "output_text",
                    annotations: [],
                    text: JSON.stringify({
                      violations: [],
                      impossibleToDetermine: [],
                      summary: "Offline example",
                      questions: [],
                    }),
                  },
                ],
              },
            ],
          },
    );
  },
});
const form = new FormData();
form.set("rules", DOCUMENTS[0].profile_id);
form.set("assignment", "Example assignment");
form.append(
  "documents",
  new File(["%PDF-offline-example"], "example.pdf", {
    type: "application/pdf",
  }),
);
const request = new Request("http://localhost/analyze", {
  method: "POST",
  body: form,
});
const token = createSession();
const ctx = {
  req: Readable.from([Buffer.from(await request.arrayBuffer())]),
  ip: "127.0.0.1",
  is: () => true,
  get: () => request.headers.get("content-type"),
  cookies: { get: () => token },
  set() {},
} as unknown as Context;
await createAnalyzeHandler(
  {
    rateLimit: async () => true,
    analyzePdf: async () =>
      ({}) as Awaited<
        ReturnType<typeof import("../src/pdf/analyzePdf.js").analyzePdf>
      >,
    analyzeDocuments: createAnalyzeDocuments(() => client),
  },
  requireAuth,
)(ctx, async () => {});
if (ctx.status !== 200) throw new Error(`Example failed: ${ctx.status}`);
