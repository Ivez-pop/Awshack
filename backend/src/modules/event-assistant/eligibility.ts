import type { KnowledgeSourceKind } from './ports';

export interface IngestCandidate {
  sourceKind: KnowledgeSourceKind | 'poster_extraction' | string;
  sourceId: string;
  /** For events: true only for fields the organizer confirmed (poster fields are unconfirmed until then). */
  confirmed: boolean;
  /** For announcements/FAQs: published/approved state. */
  approved: boolean;
}

/**
 * Gatekeeper for the authoritative knowledge base. Unconfirmed OCR/AI output must never pass,
 * regardless of how a caller builds the candidate.
 */
export function isIngestible(c: IngestCandidate): boolean {
  switch (c.sourceKind) {
    case 'event_details': return c.confirmed;
    case 'announcement':
    case 'faq': return c.approved;
    default: return false; // includes 'poster_extraction' and anything unknown
  }
}
