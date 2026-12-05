import { defineProfile } from "@academic-analyzer/analysis-core/profile";
import pefBp from "@academic-analyzer/analysis-core/docs/01-czu-pef-bakalarka.json" with { type: "json" };
export const DOCUMENTS = [defineProfile(pefBp)];
