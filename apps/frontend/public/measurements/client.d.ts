export type ClientMeasurement = Record<string, unknown> & {
  requestId: string | null;
  clientResponseMs: number | null;
  httpStatus: number | null;
  success: boolean;
  responseBodyBytes: number | null;
};
export function readMeasuredResponse(
  fetchResponse: () => Promise<Response>,
  metadata?: Record<string, unknown>,
  emit?: (record: ClientMeasurement) => void,
): Promise<{ response: Response; text: string; record: ClientMeasurement }>;
export function emitClientMeasurement(record: ClientMeasurement): void;
export function csv(records: Record<string, unknown>[]): string;
