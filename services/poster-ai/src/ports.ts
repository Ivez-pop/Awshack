// Three separate boundaries, as required: OCR, AI extraction, and event management.
// This module orchestrates them; none of the adapters knows about the others.

export interface OcrResult {
  text: string;
  lines: { text: string; confidence: number; page: number }[];
}
/** Planned adapter: Amazon Textract. */
export interface OcrEngine {
  extractText(input: { bucket: string; key: string; contentType: string }): Promise<OcrResult>;
}

export interface ExtractedFieldCandidate {
  field: string;
  value: unknown;
  confidence: number; // 0..1, model-reported and then calibrated; never trusted without review
  sourceText: string; // must be a substring of the OCR text, verified by the orchestrator
}
/** Planned adapter: Amazon Bedrock. Receives OCR text only, never event data. */
export interface FieldExtractor {
  extract(ocrText: string): Promise<ExtractedFieldCandidate[]>;
}

/** The only way confirmed fields reach the event. Implemented by the events module. */
export interface ConfirmedEventUpdater {
  applyConfirmedFields(eventId: string | null, expectedVersion: number | undefined, fields: Record<string, unknown>): Promise<{ eventId: string }>;
}
