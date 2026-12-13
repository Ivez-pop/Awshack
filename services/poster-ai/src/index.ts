export { posterAiModule } from './routes';
export { validateCandidates, detectIssues, REQUIRED_FIELDS } from './validate-extraction';
export type { OcrEngine, FieldExtractor, ConfirmedEventUpdater, OcrResult, ExtractedFieldCandidate } from './ports';
export type { ExtractionRepository } from './repository';
