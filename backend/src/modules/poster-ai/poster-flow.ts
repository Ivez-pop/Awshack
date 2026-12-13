import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { AppError } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal } from '../../shared/types';
import type { AiStore, ExtractionItem, FieldRow } from '../../shared/aws/ai-store';
import type { EventPatch, GateFlowStore } from '../../shared/aws/store';
import { envCredentials, presignS3Url } from '../../shared/aws/s3-presign';
import type { AwsCredentials } from '../../shared/aws/s3-presign';
import type { FieldExtractor, OcrEngine } from './ports';
import { detectIssues, validateCandidates } from './validate-extraction';
import type * as v from './schemas';

type Body<T extends z.ZodType> = z.infer<T>;

export interface PosterDeps {
  ai: AiStore;
  events: GateFlowStore;
  bucket?: { bucket: string; region: string; creds?: () => AwsCredentials };
  /** Both absent when no model is configured: extraction then answers 422 and the organiser fills the form by hand. */
  ocr?: OcrEngine;
  extractor?: FieldExtractor;
  /** IANA zone the poster's dates and times are written in. */
  timezone: string;
  /** Called after confirmed fields reach an event (the assistant rebuilds its knowledge from them). */
  onConfirmed?: (eventId: string) => Promise<void>;
  now?: () => Date;
}

export const POSTER_OPERATION_IDS = [
  'posterAi.createUploadUrl', 'posterAi.start', 'posterAi.get', 'posterAi.reviewFields', 'posterAi.confirm', 'posterAi.listPosterVersions', 'posterAi.comparePosterVersions',
] as const;

const UPLOAD_TTL_SECONDS = 600;
/** API Gateway cuts requests at 30 s; stop the model work before that and report a retryable failure. */
const EXTRACTION_BUDGET_MS = 25_000;
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
const view = (x: ExtractionItem) => ({
  id: x.id, eventId: x.eventId, status: x.status, createdAt: x.createdAt, issues: x.issues,
  fields: x.fields.map((f) => ({ field: f.field, value: f.value, confidence: f.confidence, sourceText: f.sourceText, reviewStatus: f.reviewStatus, ...(f.confirmedValue !== undefined ? { confirmedValue: f.confirmedValue } : {}) })),
});

/** Wall-clock date and time in `tz` to a UTC ISO string (DST-correct for the instant itself). */
export function localToUtc(date: string, time: string, tz: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim()), t = /^(\d{1,2}):(\d{2})/.exec(time.trim());
  if (!m || !t) return null;
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +t[1]!, +t[2]!);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(guess)).map((p) => [p.type, Number(p.value)]));
  const offset = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!) - guess;
  return new Date(guess - offset).toISOString();
}

/** Confirmed poster fields to an event patch. Only accepted or edited fields are passed in; nothing else reaches the event. */
export function toEventPatch(fields: Record<string, unknown>, tz: string): EventPatch & { extraDescription: string[] } {
  const s = (k: string) => (typeof fields[k] === 'string' ? (fields[k] as string).trim() : undefined);
  const patch: EventPatch & { extraDescription: string[] } = { extraDescription: [] };
  if (s('title')) patch.title = s('title')!.slice(0, 200);
  if (s('venue')) patch.venueName = s('venue')!.slice(0, 200);
  if (s('eligibility')) patch.eligibility = { notes: s('eligibility')!.slice(0, 500) };
  const date = s('date');
  if (date && s('start_time')) patch.startsAt = localToUtc(date, s('start_time')!, tz);
  if (date && s('end_time')) patch.endsAt = localToUtc(date, s('end_time')!, tz);
  const deadline = s('registration_deadline');
  if (deadline) patch.registrationClosesAt = deadline.includes('T') ? localToUtc(deadline.slice(0, 10), deadline.slice(11), tz) : localToUtc(deadline, '23:59', tz);
  if (date && Array.isArray(fields.schedule)) {
    patch.schedule = (fields.schedule as { title?: string; start_time?: string; end_time?: string }[])
      .map((x) => ({ title: String(x.title ?? '').slice(0, 200), startsAt: localToUtc(date, String(x.start_time ?? ''), tz), endsAt: localToUtc(date, String(x.end_time ?? ''), tz) }))
      .filter((x): x is { title: string; startsAt: string; endsAt: string } => !!x.title && !!x.startsAt && !!x.endsAt && x.endsAt > x.startsAt);
  }
  if (s('registration_url')) patch.extraDescription.push(`Register: ${s('registration_url')}`);
  if (s('contact')) patch.extraDescription.push(`Contact: ${s('contact')}`);
  return patch;
}

export function createPosterHandlers(d: PosterDeps): HandlerMap {
  const now = () => (d.now ?? (() => new Date()))();
  const { ai, events } = d;
  const presign = (method: 'GET' | 'PUT', key: string, ttl: number, headers?: Record<string, string>) =>
    presignS3Url({ method, bucket: d.bucket!.bucket, key, region: d.bucket!.region, creds: (d.bucket!.creds ?? envCredentials)(), expiresInSeconds: ttl, ...(headers ? { headers } : {}) });

  async function ownedEvent(p: Extract<Principal, { kind: 'user' }>, eventId: string) {
    const e = await events.getEvent(eventId);
    if (!e || !(e.ownerSub === p.userId || p.roles.includes('admin'))) throw new AppError('NOT_FOUND', 'Event not found.');
    return e;
  }
  async function owned(p: Principal | null, id: string) {
    const u = user(p);
    const x = await ai.getExtraction(id);
    if (!x || !(x.userId === u.userId || u.roles.includes('admin'))) throw new AppError('NOT_FOUND', 'Extraction not found.');
    return { u, x };
  }

  const createUploadUrl: Handler = async ({ principal, body }) => {
    const u = user(principal);
    if (!d.bucket) throw new AppError('UNPROCESSABLE', 'Poster uploads are not configured on this deployment (POSTER_BUCKET).');
    const b = body as Body<typeof v.PosterUploadBody>;
    if (b.eventId) await ownedEvent(u, b.eventId);
    const id = randomUUID();
    const key = `uploads/posters/${id}.${EXT[b.contentType]}`;
    const expires = Math.floor(now().getTime() / 1000) + UPLOAD_TTL_SECONDS;
    await ai.createUpload({ id, key, contentType: b.contentType, userId: u.userId, eventId: b.eventId ?? null, expiresAtEpoch: expires });
    return { uploadId: id, url: presign('PUT', key, UPLOAD_TTL_SECONDS, { 'content-type': b.contentType, 'content-length': String(b.sizeBytes) }), method: 'PUT', headers: { 'content-type': b.contentType }, expiresAt: new Date(expires * 1000).toISOString() };
  };

  const start: Handler = async ({ principal, body }) => {
    const u = user(principal);
    const b = body as Body<typeof v.StartExtractionBody>;
    const up = await ai.getUpload(b.uploadId);
    if (!up || up.userId !== u.userId) throw new AppError('NOT_FOUND', 'Upload not found.');
    const eventId = b.eventId ?? up.eventId;
    if (eventId) await ownedEvent(u, eventId);
    if (!d.ocr || !d.extractor || !d.bucket) throw new AppError('UNPROCESSABLE', 'AI poster extraction is not configured on this deployment (BEDROCK_EXTRACTION_MODEL_ID). Fill in the event form by hand.');
    const x: ExtractionItem = { id: randomUUID(), userId: u.userId, eventId, status: 'processing', uploadId: up.id, key: up.key, contentType: up.contentType, ocrText: '', fields: [], issues: [], createdAt: now().toISOString() };
    // shortcut: OCR and extraction run inside the request (budgeted). Move to an async worker (SQS) if posters routinely take longer.
    try {
      const work = (async () => {
        const ocr = await d.ocr!.extractText({ bucket: d.bucket!.bucket, key: up.key, contentType: up.contentType });
        const { kept } = validateCandidates(ocr.text, await d.extractor!.extract(ocr.text));
        return { ocr, kept };
      })();
      const { ocr, kept } = await Promise.race([work, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Extraction took too long. Try again or use a smaller image.')), EXTRACTION_BUDGET_MS))]);
      Object.assign(x, { status: 'needs_review', ocrText: ocr.text, issues: detectIssues(kept), fields: kept.map((c): FieldRow => ({ field: c.field, value: c.value, confidence: c.confidence, sourceText: c.sourceText, reviewStatus: 'pending' })) });
    } catch (e) {
      Object.assign(x, { status: 'failed', error: (e as Error).message });
      console.error(JSON.stringify({ msg: 'poster extraction failed', extractionId: x.id, errorName: (e as Error).name, errorMessage: (e as Error).message }));
    }
    await ai.saveExtraction(x);
    return view(x);
  };

  const reviewFields: Handler = async ({ principal, params, body }) => {
    const { x } = await owned(principal, params.extractionId!);
    if (x.status !== 'needs_review') throw new AppError('CONFLICT', `This extraction is ${x.status}.`);
    for (const r of (body as Body<typeof v.ReviewFieldsBody>).fields) {
      const rows = x.fields.filter((f) => f.field === r.field);
      if (!rows.length && r.action !== 'edit') throw new AppError('UNPROCESSABLE', `No ${r.field} was extracted; use "edit" to add it.`);
      if (!rows.length) x.fields.push({ field: r.field, value: null, confidence: 0, sourceText: '', reviewStatus: 'edited', confirmedValue: r.value });
      // one decision per field: with conflicting candidates the organiser picks (accept keeps the first, edit sets the value)
      rows.forEach((f, i) => {
        f.reviewStatus = r.action === 'reject' || i > 0 ? 'rejected' : r.action === 'edit' ? 'edited' : 'accepted';
        f.confirmedValue = f.reviewStatus === 'rejected' ? undefined : r.action === 'edit' ? r.value : f.value;
      });
    }
    x.issues = x.issues.filter((i) => !x.fields.some((f) => f.field === i.field && f.reviewStatus !== 'pending'));
    await ai.saveExtraction(x);
    return view(x);
  };

  const confirm: Handler = async ({ principal, params, body }) => {
    const { u, x } = await owned(principal, params.extractionId!);
    if (x.status !== 'needs_review') throw new AppError('CONFLICT', `This extraction is ${x.status}.`);
    if (x.fields.some((f) => f.reviewStatus === 'pending')) throw new AppError('UNPROCESSABLE', 'Review every extracted field (accept, edit or reject) before confirming.');
    const b = body as Body<typeof v.ConfirmExtractionBody>;
    const confirmed = Object.fromEntries(x.fields.filter((f) => f.reviewStatus === 'accepted' || f.reviewStatus === 'edited').map((f) => [f.field, f.confirmedValue]));
    const { extraDescription, ...patch } = toEventPatch(confirmed, d.timezone);
    let eventId = b.eventId ?? x.eventId;
    if (eventId) {
      const e = await ownedEvent(u, eventId);
      const r = await events.updateEvent(eventId, { ...patch, ...(extraDescription.length ? { description: [e.description, ...extraDescription].filter(Boolean).join('\n') } : {}) }, b.expectedEventVersion);
      if (r === 'stale') throw new AppError('CONFLICT', 'The event changed since you opened it. Reload and confirm again.');
      if (r === 'final') throw new AppError('CONFLICT', 'A cancelled or completed event cannot be updated.');
      if (r === 'missing') throw new AppError('NOT_FOUND', 'Event not found.');
    } else {
      if (!u.roles.includes('organizer') && !u.roles.includes('admin')) throw new AppError('FORBIDDEN', 'Only organisers can create events.');
      if (!patch.title) throw new AppError('UNPROCESSABLE', 'A title is needed to create an event: accept or edit the title field.');
      const e = await events.createEvent({ ownerSub: u.userId, title: patch.title, description: extraDescription.join('\n'), category: 'general', venueName: patch.venueName ?? null, capacity: null });
      eventId = e.eventId;
      const { title: _t, venueName: _v, ...rest } = patch;
      await events.updateEvent(eventId, rest);
    }
    await events.updateEvent(eventId, { posterKey: x.key });
    await ai.addPoster({ eventId, key: x.key, uploadedAt: x.createdAt, extractionId: x.id, fields: confirmed });
    Object.assign(x, { status: 'confirmed', eventId });
    await ai.saveExtraction(x);
    if (d.onConfirmed) await d.onConfirmed(eventId).catch((e: Error) => console.error(JSON.stringify({ msg: 'knowledge rebuild after poster confirm failed', eventId, errorMessage: e.message })));
    return view(x);
  };

  return {
    'posterAi.createUploadUrl': createUploadUrl,
    'posterAi.start': start,
    'posterAi.get': async ({ principal, params }) => view((await owned(principal, params.extractionId!)).x),
    'posterAi.reviewFields': reviewFields,
    'posterAi.confirm': confirm,
    'posterAi.listPosterVersions': async ({ params }) => {
      const list = d.bucket ? await ai.listPosters(params.eventId!) : []; // posters only exist where a bucket is configured
      return { items: list.map((p) => ({ version: p.version, posterUrl: presign('GET', p.key, 3600), uploadedAt: p.uploadedAt, extractionId: p.extractionId })), nextCursor: null };
    },
    'posterAi.comparePosterVersions': async ({ params, query }) => {
      const q = query as Body<typeof v.PosterVersionCompareQuery>;
      const list = await ai.listPosters(params.eventId!);
      const a = list.find((p) => p.version === q.fromVersion), b = list.find((p) => p.version === q.toVersion);
      if (!a || !b) throw new AppError('NOT_FOUND', 'Poster version not found.');
      const fields = [...new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])];
      return { changes: fields.filter((f) => JSON.stringify(a.fields[f]) !== JSON.stringify(b.fields[f])).map((f) => ({ field: f, before: a.fields[f] ?? null, after: b.fields[f] ?? null })) };
    },
  };
}
