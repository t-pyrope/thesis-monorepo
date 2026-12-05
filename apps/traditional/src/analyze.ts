import {
  ownerOf,
  readTicket,
  readResult,
  downloadDocument,
  saveResult,
  DocumentError,
} from "@academic-analyzer/backend-common/blob-analysis";
import type { Middleware } from "koa";
import {
  readFormData,
  InvalidFormData,
} from "@academic-analyzer/backend-common/form-data";
import { analyzeDocuments } from "./ai.js";
import { analyzePdf } from "./pdf/analyzePdf.js";
import { DOCUMENTS } from "./documents.js";
import { analyzeSchema } from "./validation.js";
import { rateLimit } from "./rate-limit.js";
import type { CheckResult } from "./types.js";
import {
  logAnalysisError,
  measureAnalysisRequest,
  measureAnalysisStage,
  prepareAnalysisBody,
  currentRequestId,
} from "./instrumentation/analysis.js";
import { SESSION_COOKIE } from "./session.js";
import { requireAuth } from "./auth.js";

// Dependencies are injectable so route tests never call external services.
export function createAnalyzeHandler(
  deps = { rateLimit, analyzePdf, analyzeDocuments },
  authorize: Middleware = async (_ctx, next) => {
    await next();
  },
): Middleware {
  return async (ctx) => {
    const response = await measureAnalysisRequest(async (measureDocument) => {
      // Keep authentication before rate limiting/body parsing, but inside the
      // same request boundary as serverless (including rejected sessions).
      const handle = async () => {
        try {
          if (
            !(await measureAnalysisStage("request.rate_limit", () =>
              deps.rateLimit(`analyze:${ctx.ip ?? "unknown"}`, 10, 60),
            ))
          ) {
            return { status: 429, body: { error: "Too many requests" } };
          }
          const formData = await measureAnalysisStage("request.form_data", () =>
            readFormData(ctx),
          );

          const ticket = formData.get("ticket");
          const ref =
            typeof ticket === "string"
              ? readTicket(
                  ticket,
                  ownerOf(ctx.cookies.get(SESSION_COOKIE, { signed: false })!),
                )
              : null;
          if (ref) {
            const cached = await readResult(ref);
            if (cached) return { status: 200, body: cached };
          }
          const inputDocuments = ref
            ? [await downloadDocument(ref)]
            : formData.getAll("documents");
          const parsed = analyzeSchema.safeParse({
            rules: formData.get("rules"),
            assignment: formData.get("assignment") ?? "",
            documents: inputDocuments,
          });

          if (
            !parsed.success ||
            !parsed.data.documents.length ||
            new Set(parsed.data.documents.map((doc) => doc.name)).size !==
              parsed.data.documents.length
          ) {
            return { status: 400, body: { error: "Bad request" } };
          }

          const { rules, assignment, documents } = parsed.data;
          const selectedDocument = DOCUMENTS.find(
            (document) => document.profile_id === rules,
          );

          if (!selectedDocument)
            return { status: 403, body: { error: "Invalid input" } };

          const results: Record<string, CheckResult> = Object.create(null);

          for (const doc of documents) {
            await measureDocument(async () => {
              const pdf = await measureAnalysisStage("pdf.analyze", () =>
                deps.analyzePdf(
                  doc,
                  selectedDocument.documentRules,
                  selectedDocument.pdfRules,
                ),
              );
              const ai = await measureAnalysisStage("ai.analyze", () =>
                deps.analyzeDocuments([doc], selectedDocument, assignment),
              );
              results[doc.name] = { pdf, ai };
            });
          }

          if (ref) await saveResult(ref, results);
          return { status: 200, body: results };
        } catch (error) {
          if (error instanceof DocumentError)
            return { status: error.status, body: { error: error.message } };
          if (error instanceof InvalidFormData)
            return { status: 400, body: { error: "Bad request" } };

          logAnalysisError("analysis.request.error", error);

          return { status: 500, body: { error: "Internal Error" } };
        }
      };

      let result: Awaited<ReturnType<typeof handle>> | undefined;

      await authorize(ctx, async () => {
        result = await handle();
      });

      const ready = result ?? { status: ctx.status, body: ctx.body };
      const isJson = typeof ready.body === "object" && ready.body !== null;
      const body = prepareAnalysisBody(ready.body, isJson);

      if (isJson) ctx.type = "application/json";
      ctx.set?.("X-Analysis-Request-Id", currentRequestId()!);

      return { ...ready, body };
    }, ctx.state?.measurementRequestId);
    ctx.status = response.status;
    ctx.body = response.body;
  };
}

export const analyze = createAnalyzeHandler(undefined, requireAuth);
