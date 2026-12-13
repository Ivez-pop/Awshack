import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { AppError } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal } from '../../shared/types';
import type { EventItem, EventPatch, GateFlowStore } from '../../shared/aws/store';
import { presignS3Url, envCredentials } from '../../shared/aws/s3-presign';
import type { AwsCredentials } from '../../shared/aws/s3-presign';
import { safeNotify } from '../../shared/notify';
import type { NotifyHook } from '../../shared/notify';
import type { AssetUploadBody, CancelEventBody, ListEventsQuery, ScheduleBody, TicketTypesBody, UpdateEventBody } from './schemas';

type Body<T extends z.ZodType> = z.infer<T>;

/** Poster storage. Without it the upload route answers 422 and events show no poster. */
export interface EventAssets { bucket: string; region: string; creds?: () => AwsCredentials }

export interface EventsDeps {
  store: GateFlowStore;
  assets?: EventAssets;
  notify?: NotifyHook;
  now?: () => Date;
}

/** Edits registrants must hear about (event modification alerts); wording fixes to title or description are not sent. */
const ALERT_FIELDS: Record<string, string> = { venueName: 'venue', venueAddress: 'venue address', capacity: 'capacity', registrationClosesAt: 'registration deadline' };

export const EVENTS_OPERATION_IDS = [
  'events.list', 'events.listManaged', 'events.update', 'events.cancel', 'events.putSchedule', 'events.putTicketTypes', 'events.createAssetUploadUrl',
] as const;

const UPLOAD_TTL_SECONDS = 600;
const VIEW_TTL_SECONDS = 3600;
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

/** Presigned GET for a stored poster or banner; null when storage is not configured. */
export const assetUrlFor = (assets: EventAssets | undefined) => (key: string | null | undefined): string | null =>
  assets && key ? presignS3Url({ method: 'GET', bucket: assets.bucket, key, region: assets.region, creds: (assets.creds ?? envCredentials)(), expiresInSeconds: VIEW_TTL_SECONDS }) : null;

/** The API shape of an event (EventSchema). `assetUrl` turns stored poster keys into links. */
export const eventView = (e: EventItem, assetUrl: (key: string | null | undefined) => string | null = () => null) => ({
  id: e.eventId, organizerId: e.organizerId ?? e.ownerSub, title: e.title, description: e.description, category: e.category, status: e.status, venueName: e.venueName,
  startsAt: e.startsAt ?? null, endsAt: e.endsAt ?? null, capacity: e.capacity, registrationOpensAt: e.registrationOpensAt ?? null,
  registrationClosesAt: e.registrationClosesAt ?? null, posterUrl: assetUrl(e.posterKey), bannerUrl: assetUrl(e.bannerKey), version: e.version,
});

/** Public detail extras (schedule, ticket types, eligibility) are served by events.get through the same view plus these fields. */
export const eventDetails = (e: EventItem) => ({
  venueAddress: e.venueAddress ?? null, eligibility: e.eligibility ?? null, schedule: e.schedule ?? [],
  ticketTypes: (e.ticketTypes ?? []).map((t) => ({ id: t.id, name: t.name, capacity: t.capacity, priceMinor: t.priceMinor, eligibility: t.eligibility ?? null })),
});

const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
const registrationOpen = (e: EventItem, at: string) =>
  (!e.registrationOpensAt || e.registrationOpensAt <= at) && (!e.registrationClosesAt || e.registrationClosesAt > at);

function outcome(r: EventItem | 'missing' | 'stale' | 'final'): EventItem {
  if (r === 'missing') throw new AppError('NOT_FOUND', 'Event not found.');
  if (r === 'stale') throw new AppError('CONFLICT', 'The event was changed by someone else. Reload and try again.');
  if (r === 'final') throw new AppError('CONFLICT', 'A cancelled or completed event cannot be edited.');
  return r;
}

/** Event discovery, editing, schedule, ticket types, cancellation and poster uploads on the gate flow table. */
export function createEventsHandlers(d: EventsDeps): HandlerMap {
  const now = () => (d.now ?? (() => new Date()))().toISOString();
  const { store } = d;
  const assetUrl = assetUrlFor(d.assets);
  const view = (e: EventItem) => eventView(e, assetUrl);
  const page = <T>(all: T[], q: { limit: number; cursor?: string }) => {
    const start = Number(q.cursor ?? 0) || 0;
    const end = start + q.limit;
    return { items: all.slice(start, end), nextCursor: end < all.length ? String(end) : null };
  };

  const list: Handler = async ({ query }) => {
    const q = query as Body<typeof ListEventsQuery>;
    const at = now();
    const text = q.q?.toLowerCase();
    const from = q.from && new Date(q.from).toISOString(), to = q.to && new Date(q.to).toISOString();
    const hits = (await store.listEvents()).filter((e) => e.status === 'published'
      && (!text || `${e.title} ${e.description} ${e.venueName ?? ''}`.toLowerCase().includes(text))
      && (!q.category || e.category.toLowerCase() === q.category.toLowerCase())
      && (!q.organizerId || (e.organizerId ?? e.ownerSub) === q.organizerId)
      && (!from || (e.endsAt ?? e.startsAt ?? e.createdAt) >= from)
      && (!to || (e.startsAt ?? e.createdAt) <= to)
      && (q.registrationOpen === undefined || registrationOpen(e, at) === q.registrationOpen));
    const p = page(hits, q);
    return { items: p.items.map(view), nextCursor: p.nextCursor };
  };

  const listManaged: Handler = async ({ principal }) => {
    const u = user(principal);
    const mine = (await store.listEvents()).filter((e) => e.ownerSub === u.userId || u.roles.includes('admin'));
    return { items: mine.map(view), nextCursor: null };
  };

  const update: Handler = async ({ params, body }) => {
    const { expectedVersion, ...b } = body as Body<typeof UpdateEventBody>;
    const current = await store.getEvent(params.eventId!);
    if (!current) throw new AppError('NOT_FOUND', 'Event not found.');
    const opens = b.registrationOpensAt ?? current.registrationOpensAt, closes = b.registrationClosesAt ?? current.registrationClosesAt;
    if (opens && closes && Date.parse(closes) <= Date.parse(opens)) throw new AppError('VALIDATION_FAILED', 'registrationClosesAt must be after registrationOpensAt.');
    if (b.capacity !== undefined && b.capacity < (current.registered ?? 0)) throw new AppError('UNPROCESSABLE', `Capacity cannot go below the ${current.registered} confirmed registrations.`);
    const patch: EventPatch = { ...b };
    const updated = outcome(await store.updateEvent(params.eventId!, patch, expectedVersion));
    const changes = Object.keys(ALERT_FIELDS).filter((k) => k in b && (b as Record<string, unknown>)[k] !== (current as unknown as Record<string, unknown>)[k]).map((k) => ALERT_FIELDS[k]!);
    if (changes.length && updated.status === 'published') await safeNotify(d.notify, { kind: 'event_updated', event: updated, changes });
    return view(updated);
  };

  const cancel: Handler = async ({ params, body }) => {
    const r = await store.cancelEvent(params.eventId!, (body as Body<typeof CancelEventBody>).reason);
    if (r === 'missing') throw new AppError('NOT_FOUND', 'Event not found.');
    if (r === 'conflict') throw new AppError('CONFLICT', 'Only a published event can be cancelled.');
    await safeNotify(d.notify, { kind: 'event_cancelled', event: r, reason: r.cancelReason ?? '' });
    return view(r);
  };

  const putSchedule: Handler = async ({ params, body }) => {
    const schedule = [...(body as Body<typeof ScheduleBody>).items].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((s) => ({ ...s, startsAt: new Date(s.startsAt).toISOString(), endsAt: new Date(s.endsAt).toISOString() }));
    const startsAt = schedule[0]?.startsAt ?? null;
    const endsAt = schedule.reduce<string | null>((m, s) => (!m || s.endsAt > m ? s.endsAt : m), null);
    const before = await store.getEvent(params.eventId!);
    const updated = outcome(await store.updateEvent(params.eventId!, { schedule, startsAt, endsAt }));
    if (updated.status === 'published' && (before?.startsAt !== startsAt || before?.endsAt !== endsAt || JSON.stringify(before?.schedule ?? []) !== JSON.stringify(schedule))) {
      await safeNotify(d.notify, { kind: 'event_updated', event: updated, changes: ['schedule'] });
    }
    return { ok: true };
  };

  const putTicketTypes: Handler = async ({ params, body }) => {
    const types = (body as Body<typeof TicketTypesBody>).ticketTypes;
    const event = await store.getEvent(params.eventId!);
    if (!event) throw new AppError('NOT_FOUND', 'Event not found.');
    const total = types.reduce((n, t) => n + t.capacity, 0);
    if (event.capacity !== null && total > event.capacity) throw new AppError('UNPROCESSABLE', `Ticket type capacities (${total}) exceed the event capacity (${event.capacity}).`);
    if (new Set(types.map((t) => t.name.toLowerCase())).size !== types.length) throw new AppError('UNPROCESSABLE', 'Ticket type names must be unique.');
    const ticketTypes = types.map((t) => ({ id: t.id ?? randomUUID(), name: t.name, capacity: t.capacity, priceMinor: t.priceMinor, ...(t.eligibility ? { eligibility: t.eligibility } : {}) }));
    outcome(await store.updateEvent(params.eventId!, { ticketTypes }));
    return { ok: true };
  };

  const createAssetUploadUrl: Handler = async ({ params, body }) => {
    if (!d.assets) throw new AppError('UNPROCESSABLE', 'Poster uploads are not configured on this deployment (POSTER_BUCKET).');
    const b = body as Body<typeof AssetUploadBody>;
    const uploadId = randomUUID();
    const key = `uploads/events/${params.eventId}/${b.kind}-${uploadId}.${EXT[b.contentType]}`;
    const url = presignS3Url({
      method: 'PUT', bucket: d.assets.bucket, key, region: d.assets.region, creds: (d.assets.creds ?? envCredentials)(), expiresInSeconds: UPLOAD_TTL_SECONDS,
      headers: { 'content-type': b.contentType, 'content-length': String(b.sizeBytes) },
    });
    // shortcut: the key is attached before the browser uploads, so a failed upload leaves a broken image until the next upload. Upgrade with an S3 event confirming the object.
    outcome(await store.updateEvent(params.eventId!, b.kind === 'poster' ? { posterKey: key } : { bannerKey: key }));
    return { uploadId, url, method: 'PUT', headers: { 'content-type': b.contentType }, expiresAt: new Date(Date.parse(now()) + UPLOAD_TTL_SECONDS * 1000).toISOString() };
  };

  return {
    'events.list': list, 'events.listManaged': listManaged, 'events.update': update, 'events.cancel': cancel,
    'events.putSchedule': putSchedule, 'events.putTicketTypes': putTicketTypes, 'events.createAssetUploadUrl': createAssetUploadUrl,
  };
}
