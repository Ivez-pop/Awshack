import type { KNOWLEDGE_SOURCE_KINDS } from '../../shared/types';

export type KnowledgeSourceKind = (typeof KNOWLEDGE_SOURCE_KINDS)[number];

/**
 * Every call carries an eventId and implementations must filter on it in the query itself
 * (WHERE event_id = $1 AND version_id = <active>). There is deliberately no cross-event search method.
 */
export interface KnowledgeStore {
  upsertDocuments(eventId: string, versionId: string, docs: { sourceKind: KnowledgeSourceKind; sourceId: string; title: string; content: string }[]): Promise<void>;
  search(eventId: string, embedding: number[], topK: number): Promise<{ documentId: string; sourceKind: KnowledgeSourceKind; title: string; content: string; score: number }[]>;
  activateVersion(eventId: string, versionId: string): Promise<void>;
}

/** Planned adapters: Amazon Bedrock (embeddings and generation). One shared base model; no per-event training. */
export interface Embedder { embed(texts: string[]): Promise<number[][]> }
export interface AnswerGenerator {
  generate(input: { question: string; history: { role: 'user' | 'assistant'; content: string }[]; passages: { id: string; content: string }[] }):
    Promise<{ answer: string; usedPassageIds: string[] } | { unknown: true }>;
}
