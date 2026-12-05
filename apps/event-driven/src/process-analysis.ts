import {
  readTicket,
  downloadDocument,
  saveResult,
  resultPath,
} from "@academic-analyzer/backend-common/blob-analysis";
import { analyzeDocuments } from "./ai.js";
import { analyzePdf } from "./pdf/analyzePdf.js";
import { DOCUMENTS } from "./documents.js";
import type { CheckResult } from "./types.js";
import { getJson, putJson, type ObjectStore } from "./storage.js";
import { resultKey, type Manifest, type AnalysisRequested } from "./jobs.js";
import {
  measureAnalysisRequest,
  measureAnalysisStage,
} from "./instrumentation/analysis.js";

export function createProcessor(
  store: ObjectStore,
  deps = { analyzePdf, analyzeDocuments },
) {
  return async (job: { id?: string; data: AnalysisRequested }) => {
    if (!job.id) throw new Error("Missing job ID");
    const jobId = job.id;
    if (job.data.blob) {
      const { ticket, rules, assignment } = job.data.blob;
      // Owner is verified by the API before publishing; the signed ref preserves it for the worker.
      const payload = JSON.parse(
        Buffer.from(ticket.split(".")[0], "base64url").toString(),
      );
      const ref = readTicket(ticket, payload.owner);
      const profile = DOCUMENTS.find((item) => item.profile_id === rules);
      if (!profile) throw new Error("Invalid profile");
      await measureAnalysisRequest(async (measureDocument) => {
        await measureDocument(async () => {
          const file = await measureAnalysisStage("storage.document.read", () =>
            downloadDocument(ref),
          );
          const pdf = await measureAnalysisStage("pdf.analyze", () =>
            deps.analyzePdf(file, profile.documentRules, profile.pdfRules),
          );
          const ai = await measureAnalysisStage("ai.analyze", () =>
            deps.analyzeDocuments([file], profile, assignment),
          );
          await saveResult(ref, { [ref.name]: { pdf, ai } });
        });
        return { status: 200 };
      }, jobId);
      return { resultKey: resultPath(ref) };
    }
    await measureAnalysisRequest(async (measureDocument) => {
      const manifest = await getJson<Manifest>(store, job.data.manifestKey);
      const profile = DOCUMENTS.find(
        (item) => item.profile_id === manifest.rules,
      );
      if (!profile) throw new Error("Invalid profile");
      const results: Record<string, CheckResult> = Object.create(null);
      for (const ref of manifest.documents) {
        await measureDocument(async () => {
          const bytes = await measureAnalysisStage(
            "storage.document.read",
            () => store.get(ref.key),
          );
          const file = new File([Buffer.from(bytes)], ref.name, {
            type: ref.type,
          });
          const pdf = await measureAnalysisStage("pdf.analyze", () =>
            deps.analyzePdf(file, profile.documentRules, profile.pdfRules),
          );
          const ai = await measureAnalysisStage("ai.analyze", () =>
            deps.analyzeDocuments([file], profile, manifest.assignment),
          );
          results[ref.name] = { pdf, ai };
        });
      }
      await measureAnalysisStage("storage.result.write", () =>
        putJson(store, resultKey(jobId), results),
      );
      return { status: 200 };
    }, jobId);
    return { resultKey: resultKey(jobId) };
  };
}
