import type { posterAi } from '@cep/validation';
import type { z } from 'zod';

type Extraction = z.infer<typeof posterAi.ExtractionSchema>;

export interface ExtractionRepository {
  create(input: { uploadId: string; eventId: string | null; createdBy: string }): Promise<Extraction>;
  findById(id: string): Promise<Extraction | null>;
  saveOcrResult(id: string, text: string): Promise<void>;
  saveFields(id: string, fields: Extraction['fields'], issues: Extraction['issues']): Promise<void>;
  setReview(id: string, field: string, status: 'accepted' | 'edited' | 'rejected', confirmedValue?: unknown): Promise<void>;
  markConfirmed(id: string): Promise<void>;
  listPosterVersions(eventId: string): Promise<{ version: number; extractionId: string | null }[]>;
}
