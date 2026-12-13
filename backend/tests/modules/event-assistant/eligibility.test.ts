import { describe, expect, it } from 'vitest';
import { isIngestible } from '../../../src/modules/event-assistant/eligibility';

describe('knowledge ingestion gate', () => {
  it('rejects raw poster extractions in every state', () => {
    expect(isIngestible({ sourceKind: 'poster_extraction', sourceId: 'x', confirmed: true, approved: true })).toBe(false);
  });
  it('accepts event details only once confirmed', () => {
    expect(isIngestible({ sourceKind: 'event_details', sourceId: 'x', confirmed: false, approved: true })).toBe(false);
    expect(isIngestible({ sourceKind: 'event_details', sourceId: 'x', confirmed: true, approved: false })).toBe(true);
  });
  it('accepts announcements and FAQs only when approved', () => {
    for (const sourceKind of ['announcement', 'faq']) {
      expect(isIngestible({ sourceKind, sourceId: 'x', confirmed: true, approved: false })).toBe(false);
      expect(isIngestible({ sourceKind, sourceId: 'x', confirmed: false, approved: true })).toBe(true);
    }
  });
  it('rejects unknown source kinds', () => {
    expect(isIngestible({ sourceKind: 'anything-else', sourceId: 'x', confirmed: true, approved: true })).toBe(false);
  });
});
