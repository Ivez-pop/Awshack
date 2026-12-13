import { defineModule } from '@cep/shared';
import { SignedUploadUrl } from '@cep/validation';
import { posterAi as v } from '@cep/validation';

const org = { roles: ['organizer', 'admin'] } as const;
const ownExtraction = { resource: 'poster_extraction', param: 'extractionId' } as const;
const ownEvent = { resource: 'event', param: 'eventId' } as const;

export const posterAiModule = defineModule({
  number: 4,
  id: 'posterAi',
  name: 'AI Poster Scanner & Automatic Event Creation',
  routes: [
    { name: 'createUploadUrl', method: 'POST', path: '/v1/poster-extractions/upload-url', summary: 'Signed URL for a JPEG/PNG/PDF poster upload', auth: org, body: v.PosterUploadBody, response: { schema: SignedUploadUrl } },
    { name: 'start', method: 'POST', path: '/v1/poster-extractions', summary: 'Start OCR + AI extraction for an uploaded poster (async)', auth: org, body: v.StartExtractionBody, response: { status: 202, schema: v.ExtractionSchema } },
    { name: 'get', method: 'GET', path: '/v1/poster-extractions/{extractionId}', summary: 'Extraction status, fields with confidence and source text, missing/conflicting info', auth: org, ownership: ownExtraction, response: { schema: v.ExtractionSchema } },
    { name: 'reviewFields', method: 'PATCH', path: '/v1/poster-extractions/{extractionId}/fields', summary: 'Accept, edit or reject extracted fields', auth: org, ownership: ownExtraction, body: v.ReviewFieldsBody, response: { status: 200, schema: v.ExtractionSchema } },
    { name: 'confirm', method: 'POST', path: '/v1/poster-extractions/{extractionId}/confirm', summary: 'Confirm reviewed fields; only now do they update the event and knowledge base', auth: org, ownership: ownExtraction, body: v.ConfirmExtractionBody, response: { status: 200, schema: v.ExtractionSchema } },
    { name: 'listPosterVersions', method: 'GET', path: '/v1/events/{eventId}/posters', summary: 'Poster versions of an event', auth: org, ownership: ownEvent, response: { schema: v.PosterVersionSchema, list: true } },
    { name: 'comparePosterVersions', method: 'GET', path: '/v1/events/{eventId}/posters/compare', summary: 'Field-level diff between two poster versions', auth: org, ownership: ownEvent, query: v.PosterVersionCompareQuery, response: { schema: v.PosterVersionDiff } },
  ],
});
