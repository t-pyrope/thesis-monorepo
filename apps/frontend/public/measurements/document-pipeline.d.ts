import type { CheckResult } from "@academic-analyzer/analysis-core/types";
export const UNKNOWN_ANALYSIS_MESSAGE: string;
export interface DocumentReference {
  analysisId: string;
  pathname: string;
  ticket: string;
  uploadUrl: string;
}
export interface DocumentRow {
  index: number;
  name: string;
  status:
    | "waiting"
    | "uploading"
    | "ready"
    | "analyzing"
    | "completed"
    | "error"
    | "unknown";
  reference?: DocumentReference;
  result?: CheckResult;
  error?: string;
  uploaded?: boolean;
}
export function runDocumentBatch(options: {
  files: File[];
  runId: string;
  rules: string;
  assignment: string;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
  onChange?: (index: number, row: DocumentRow) => void;
  emit?: (record: Record<string, unknown>) => void;
  references?: (DocumentReference | undefined)[];
  pollIntervalMs?: number;
  retry?: number;
  indices?: number[];
}): Promise<{
  rows: DocumentRow[];
  firstResultMs: number | null;
  batchMs: number;
  interrupted: boolean;
  completed: boolean;
  unknownAnalysisIndex: number | null;
  unknownAnalysisId: string | null;
}>;
