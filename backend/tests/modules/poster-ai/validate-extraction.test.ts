import { describe, expect, it } from 'vitest';
import { detectIssues, validateCandidates } from '../../../src/modules/poster-ai/validate-extraction';

const ocr = 'TECHFEST 2026\nDate: 14 March\nVenue: Main Auditorium\nOpen to 2nd and 3rd year students';

describe('validateCandidates (model output is untrusted)', () => {
  it('keeps candidates whose source text appears in the OCR text, ignoring whitespace and case', () => {
    const { kept } = validateCandidates(ocr, [{ field: 'venue', value: 'Main Auditorium', confidence: 0.9, sourceText: 'venue:  main auditorium' }]);
    expect(kept).toHaveLength(1);
  });
  it('drops hallucinated values whose source text is not on the poster', () => {
    const { kept, dropped } = validateCandidates(ocr, [{ field: 'venue', value: 'Library', confidence: 0.99, sourceText: 'Venue: Library' }]);
    expect(kept).toHaveLength(0);
    expect(dropped).toEqual([{ field: 'venue', reason: 'source_not_in_ocr' }]);
  });
  it('drops out-of-range confidences', () => {
    const { dropped } = validateCandidates(ocr, [{ field: 'title', value: 'TECHFEST 2026', confidence: 1.7, sourceText: 'TECHFEST 2026' }]);
    expect(dropped[0]?.reason).toBe('bad_confidence');
  });
});

describe('detectIssues', () => {
  const c = (field: string, value: unknown) => ({ field, value, confidence: 0.9, sourceText: 'x' });
  it('reports every missing required field', () => {
    const issues = detectIssues([c('title', 'TECHFEST')]);
    expect(issues.filter((i) => i.kind === 'missing').map((i) => i.field).sort()).toEqual(['date', 'start_time', 'venue']);
  });
  it('reports conflicting values for the same field', () => {
    const issues = detectIssues([c('title', 'A'), c('date', '2026-03-14'), c('date', '2026-03-15'), c('start_time', '10:00'), c('venue', 'Hall')]);
    expect(issues).toEqual([expect.objectContaining({ kind: 'conflict', field: 'date' })]);
  });
});
