import type { PDFObjects } from "pdfjs-dist/types/src/display/pdf_objects.js";

export type FormValues = {
  rules: string;
  documents: File[];
  assignment: string;
};

export interface PdfCheckResult {
  valid?: boolean;
  message: string;
  details?: unknown;
}

/** Faculty profiles configure shared engines; they do not supply executable code. */
export interface PdfRuleDefinition {
  id: string;
  description: string;
  severity: string;
  engine: string;
  parameters: Record<string, unknown>;
  scope?: {
    pages?: { from?: number; to?: number };
    region?: { left: number; top: number; right: number; bottom: number };
    fontSizePt?: { value: number; tolerance?: number };
    excludeObjectText?: boolean;
    section?: { startHeadings: string[]; endHeadings?: string[] };
  };
  source?: { document: string; locator?: string };
  legacyKey?: keyof DocumentRules;
}

export interface PdfRuleResult extends PdfCheckResult {
  ruleId: string;
  engine: string;
  description: string;
  severity: string;
  status: "passed" | "violated" | "indeterminate";
  source?: PdfRuleDefinition["source"];
  legacyKey?: keyof DocumentRules;
}

export type AnalysisResult = {
  violations: {
    ruleId: string;
    description: string;
    location: string;
    explanation: string;
  }[];

  impossibleToDetermine: {
    ruleId: string;
    reason: string;
  }[];

  summary: string;

  questions: string[];
};

export interface DocumentRules {
  pageSize: string;
  marginLeftMm: number;
  fontFamily: string;
  fontSize: number;
  lineSpacing: number;
  maxFileSizeInMb: number;
  chapterStartsNewPage?: boolean;
  mainTextMinPages?: number;
  abstractMaxLines?: number;
  tableCaptionFontSizeReduction?: { min: number; max: number };
  pageNumberingStart?: number;
}

export interface CheckResult {
  pdf: {
    [K in keyof DocumentRules]?: PdfCheckResult;
  } & { checks?: PdfRuleResult[] };
  ai?: AnalysisResult;
}

export interface DocumentRule {
  id: string;
  definition: string;
  severity: string;
  description: string;
  executor?: "ai";
  source?: { document: string; locator?: string };
}

export interface SelectedDocument {
  schema_version: string;
  year: number;
  profile_id: string;

  institution: {
    university: string;
    faculty: string;
    work_type: string;
    faculty_code: string;
  };

  documentRules?: DocumentRules;

  rules: DocumentRule[];
  pdfRules?: PdfRuleDefinition[];
  unsupportedRules?: { id: string; description: string; reason: string }[];
}

export interface PageData {
  page: number;
  width: number;
  height: number;
  commonObjs: Pick<PDFObjects, "get">;
  textItems: {
    text: string;
    x: number;
    y: number;
    width: number;
    height: number;
    fontName: string;
    fontSize: number;
  }[];
}
