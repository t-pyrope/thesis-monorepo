import {
  ownerOf,
  readTicket,
  readResult,
  downloadDocument,
  saveResult,
  DocumentError,
} from "@academic-analyzer/backend-common/blob-analysis";
import { rateLimit } from "@/lib/rate-limit";
import { NextRequest, NextResponse } from "next/server";
import { isValidSession, SESSION_COOKIE } from "@/lib/session";
import { analyzeSchema } from "@/lib/validation";
import { analyzeDocuments } from "@/lib/ai";
import { analyzePdf } from "@/lib/pdf/analyzePdf";
import { CheckResult } from "@/types";
import { DOCUMENTS } from "@/app/components/constants";

import {
  logAnalysisError,
  measureAnalysisRequest,
  measureAnalysisStage,
  prepareAnalysisBody,
  currentRequestId,
  measuredFormData,
  captureAnalysisBoundary,
} from "@/lib/instrumentation/analysis";

function json(body: unknown, init?: ResponseInit) {
  const text = prepareAnalysisBody(body);
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  const id = currentRequestId();
  if (id) {
    headers.set("X-Analysis-Request-Id", id);
    headers.set("Server-Timing", `request;desc="${id}"`);
  }
  return new NextResponse(text, { ...init, headers });
}

export async function POST(
  req: NextRequest,
  boundary = captureAnalysisBoundary(),
) {
  return measureAnalysisRequest(
    async (measureDocument) => {
      try {
        if (!isValidSession(req.cookies.get(SESSION_COOKIE)?.value)) {
          return json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        const ip = req.headers.get("x-forwarded-for") ?? "unknown";

        if (
          !(await measureAnalysisStage("request.rate_limit", () =>
            rateLimit(`analyze:${ip}`, 10, 60),
          ))
        ) {
          return json({ error: "Too many requests" }, { status: 429 });
        }

        const formData = await measureAnalysisStage("request.form_data", () =>
          measuredFormData(req),
        );
        const ticket = formData.get("ticket");
        const ref =
          typeof ticket === "string"
            ? readTicket(
                ticket,
                ownerOf(req.cookies.get(SESSION_COOKIE)!.value),
              )
            : null;
        if (ref) {
          const cached = await readResult(ref);
          if (cached) return json(cached);
        }
        const inputDocuments = ref
          ? [await downloadDocument(ref)]
          : formData.getAll("documents");
        const input = {
          rules: formData.get("rules"),
          assignment: formData.get("assignment"),
          documents: inputDocuments,
        };

        const parsed = analyzeSchema.safeParse(input);

        if (!parsed.success) {
          return json({ error: "Bad request" }, { status: 400 });
        }

        const {
          data: { rules, documents, assignment },
        } = parsed;
        const results: { [key: string]: CheckResult } = {};

        const selectedDocument = DOCUMENTS.find(
          (document) => document.profile_id === rules,
        );

        if (!selectedDocument) {
          return json({ error: "Invalid input" }, { status: 403 });
        }
        for (const doc of documents) {
          await measureDocument(async () => {
            const analysisResult = await measureAnalysisStage(
              "pdf.analyze",
              () =>
                analyzePdf(
                  doc,
                  selectedDocument.documentRules,
                  selectedDocument.pdfRules,
                ),
            );
            const aiResults = await measureAnalysisStage("ai.analyze", () =>
              analyzeDocuments([doc], selectedDocument, assignment),
            );

            results[doc.name] = {
              pdf: analysisResult,
              // ai: null,
              ai: aiResults,
            };
          });
        }

        if (ref) await saveResult(ref, results);
        return json(results);
      } catch (error) {
        if (error instanceof DocumentError)
          return json({ error: error.message }, { status: error.status });
        logAnalysisError("analysis.request.error", error);
        return json({ error: "Internal Error" }, { status: 500 });
      }
    },
    req.headers.get("x-measurement-request-id") ?? undefined,
    {
      method: req.method,
      observedAtProxy: req.headers.has("x-measurement-request-id"),
    },
    boundary,
  );
}
