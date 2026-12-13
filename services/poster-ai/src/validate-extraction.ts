import type { ExtractedFieldCandidate } from './ports';

export type Issue = { kind: 'missing' | 'conflict'; field: string; detail: string };

/** Fields an event cannot be created without; their absence is always reported to the organizer. */
export const REQUIRED_FIELDS = ['title', 'date', 'start_time', 'venue'] as const;

/**
 * Trust boundary for model output: a candidate is only kept if its source text really occurs in the
 * OCR text and its confidence is a valid probability. Hallucinated fields are dropped, not "fixed".
 */
export function validateCandidates(ocrText: string, candidates: ExtractedFieldCandidate[]) {
  const normalized = ocrText.replace(/\s+/g, ' ').toLowerCase();
  const kept: ExtractedFieldCandidate[] = [];
  const dropped: { field: string; reason: 'source_not_in_ocr' | 'bad_confidence' }[] = [];
  for (const c of candidates) {
    if (!(c.confidence >= 0 && c.confidence <= 1)) dropped.push({ field: c.field, reason: 'bad_confidence' });
    else if (!c.sourceText.trim() || !normalized.includes(c.sourceText.replace(/\s+/g, ' ').toLowerCase())) dropped.push({ field: c.field, reason: 'source_not_in_ocr' });
    else kept.push(c);
  }
  return { kept, dropped };
}

/** Missing = required field absent; conflict = the same field extracted twice with different values. */
export function detectIssues(kept: ExtractedFieldCandidate[]): Issue[] {
  const issues: Issue[] = [];
  const byField = new Map<string, ExtractedFieldCandidate[]>();
  for (const c of kept) byField.set(c.field, [...(byField.get(c.field) ?? []), c]);
  for (const f of REQUIRED_FIELDS) if (!byField.has(f)) issues.push({ kind: 'missing', field: f, detail: `No ${f} found on the poster.` });
  for (const [field, list] of byField) {
    const distinct = new Set(list.map((c) => JSON.stringify(c.value)));
    if (distinct.size > 1) issues.push({ kind: 'conflict', field, detail: `${distinct.size} different values found: ${[...distinct].join(' vs ')}` });
  }
  return issues;
}
