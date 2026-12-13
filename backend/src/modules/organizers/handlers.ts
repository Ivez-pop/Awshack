import { randomUUID } from 'node:crypto';
import { AppError } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal } from '../../shared/types';
import type { FollowItem, OrganizerItem, OrganizerStore } from '../../shared/aws/organizer-store';
import type { DecisionBody } from '../administration/schemas';
import type { CreateEventBody } from '../events/schemas';
import type { LogoStorage } from './ports';
import { LOGO_MAX_BYTES } from './schemas';
import type * as v from './schemas';
import type { z } from 'zod';

type Body<T extends z.ZodType> = z.infer<T>;
export interface OrganizerDeps {
  store: OrganizerStore;
  /** Absent when no bucket is configured: logo routes then answer 501 and profiles show no logo. */
  logos?: LogoStorage;
  /** Live event status from the events store; only published/completed events appear on the public page. */
  eventStatus: (eventId: string) => Promise<string | null>;
  now?: () => Date;
}

export const ORGANIZER_OPERATION_IDS = [
  'organizers.create', 'organizers.list', 'organizers.get', 'organizers.listMine', 'organizers.listEvents', 'organizers.update',
  'organizers.createLogoUploadUrl', 'organizers.requestVerification', 'organizers.follow', 'organizers.unfollow',
  'organizers.updateFollowPreferences', 'organizers.listFollowers', 'organizers.followerStats', 'organizers.listMyFollowing',
  'administration.listOrganizerVerifications', 'administration.decideOrganizerVerification',
] as const;

const LOGO_UPLOAD_SECONDS = 600;
const LOGO_VIEW_SECONDS = 3600;
const PUBLIC_EVENT_STATUSES = ['published', 'completed'];
const DAY_MS = 86_400_000;

const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
/** shortcut: no profile service yet, so a follower is shown by the first 8 characters of their id; upgrade when user profiles exist. */
const displayNameFor = (sub: string) => `Student ${sub.slice(0, 8)}`;

export function createOrganizerHandlers(d: OrganizerDeps): HandlerMap {
  const { store, logos } = d;
  const now = d.now ?? (() => new Date());

  const view = async (o: OrganizerItem) => ({
    id: o.id, slug: o.slug, name: o.name, description: o.description, verificationStatus: o.verificationStatus, followerCount: o.followerCount,
    logoUrl: o.logoKey && logos ? await logos.presignDownload(o.logoKey, LOGO_VIEW_SECONDS) : null,
  });
  const load = async (id: string) => {
    const o = await store.getOrganizer(id);
    if (!o) throw new AppError('NOT_FOUND', 'Organizer not found.');
    return o;
  };
  /** The route already checks ownership; this keeps the rule in the handler too so a routing change cannot widen it. */
  const owned = async (p: Principal | null, id: string) => {
    const u = user(p);
    const o = await load(id);
    if (o.ownerSub !== u.userId) throw new AppError('FORBIDDEN', 'You do not have access to this resource.');
    return { u, o };
  };
  const followView = async (f: FollowItem) => ({ organizer: await view(await load(f.organizerId)), followedAt: f.followedAt, notifyEmail: f.notifyEmail, notifyInApp: f.notifyInApp });

  const create: Handler = async ({ principal, body }) => {
    const u = user(principal);
    const b = body as Body<typeof v.CreateOrganizerBody>;
    const o = await store.create({ ...b, ownerSub: u.userId });
    if (!o) throw new AppError('CONFLICT', 'That slug is already taken.');
    return view(o);
  };

  const list: Handler = async ({ query }) => {
    const q = query as Body<typeof v.ListOrganizersQuery>;
    const needle = q.q?.toLowerCase();
    const all = (await store.listAll())
      .filter((o) => (!q.verifiedOnly || o.verificationStatus === 'verified') && (!needle || o.name.toLowerCase().includes(needle) || o.slug.includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const start = q.cursor ? Number.parseInt(Buffer.from(q.cursor, 'base64url').toString(), 10) || 0 : 0;
    const page = all.slice(start, start + q.limit);
    return { items: await Promise.all(page.map(view)), nextCursor: start + q.limit < all.length ? Buffer.from(String(start + q.limit)).toString('base64url') : null };
  };

  const update: Handler = async ({ principal, params, body }) => {
    const { o } = await owned(principal, params.organizerId!);
    const { logoUploadId, ...fields } = body as Body<typeof v.UpdateOrganizerBody>;
    let logoKey: string | undefined;
    if (logoUploadId) {
      const up = await store.getLogoUpload(o.id, logoUploadId);
      if (!up || !logos) throw new AppError('UNPROCESSABLE', 'Unknown logo upload.');
      const obj = await logos.head(up.key);
      if (!obj) throw new AppError('UNPROCESSABLE', 'The logo has not been uploaded yet.');
      if (obj.sizeBytes !== up.sizeBytes || obj.sizeBytes > LOGO_MAX_BYTES || obj.contentType !== up.contentType) throw new AppError('UNPROCESSABLE', 'The uploaded file does not match the requested type and size.');
      logoKey = up.key;
    }
    return view((await store.update(o.id, { ...fields, ...(logoKey ? { logoKey } : {}) })) ?? o);
  };

  const logoUploadUrl: Handler = async ({ principal, params, body }) => {
    const { o } = await owned(principal, params.organizerId!);
    if (!logos) throw new AppError('NOT_IMPLEMENTED', 'Logo storage is not configured for this deployment.');
    const b = body as Body<typeof v.LogoUploadBody>;
    const uploadId = randomUUID();
    const key = `logos/${o.id}/${uploadId}.${b.contentType === 'image/png' ? 'png' : 'jpg'}`;
    const expires = new Date(now().getTime() + LOGO_UPLOAD_SECONDS * 1000);
    await store.putLogoUpload({ uploadId, organizerId: o.id, key, contentType: b.contentType, sizeBytes: b.sizeBytes }, Math.floor(expires.getTime() / 1000) + 3600);
    const signed = await logos.presignUpload(key, b.contentType, b.sizeBytes, LOGO_UPLOAD_SECONDS);
    return { uploadId, url: signed.url, method: 'PUT', headers: signed.headers, expiresAt: expires.toISOString() };
  };

  const requestVerification: Handler = async ({ principal, params, body }) => {
    const { u, o } = await owned(principal, params.organizerId!);
    const b = body as Body<typeof v.VerificationRequestBody>;
    if (await store.requestVerification(o, { requestedBy: u.userId, ...b }, now().toISOString()) === 'verified') throw new AppError('CONFLICT', 'This organizer is already verified.');
    return { ok: true };
  };

  const follow: Handler = async ({ principal, params }) => {
    const u = user(principal);
    const r = await store.follow(params.organizerId!, { userId: u.userId, displayName: displayNameFor(u.userId) }, now().toISOString());
    if (r === 'missing') throw new AppError('NOT_FOUND', 'Organizer not found.');
    return followView(r.follow);
  };
  const unfollow: Handler = async ({ principal, params }) => {
    const u = user(principal);
    await load(params.organizerId!);
    await store.unfollow(params.organizerId!, u.userId, now().toISOString());
    return { ok: true };
  };
  const updatePreferences: Handler = async ({ principal, params, body }) => {
    const u = user(principal);
    const f = await store.setPreferences(params.organizerId!, u.userId, body as Body<typeof v.FollowPreferencesBody>);
    if (!f) throw new AppError('NOT_FOUND', 'You are not following this organizer.');
    return followView(f);
  };

  const events: Handler = async ({ params }) => {
    await load(params.organizerId!);
    const shown: Body<typeof v.OrganizerEventSchema>[] = [];
    for (const e of await store.listIndexedEvents(params.organizerId!)) {
      if (PUBLIC_EVENT_STATUSES.includes((await d.eventStatus(e.eventId)) ?? '')) shown.push({ id: e.eventId, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, venueName: e.venueName });
    }
    const t = now().getTime();
    // An event with no date yet is still ahead of us; otherwise it is past once its end (or start) has gone by.
    const isPast = (e: Body<typeof v.OrganizerEventSchema>) => { const end = e.endsAt ?? e.startsAt; return !!end && Date.parse(end) < t; };
    const when = (e: Body<typeof v.OrganizerEventSchema>) => Date.parse(e.startsAt ?? '') || Infinity;
    return {
      upcoming: shown.filter((e) => !isPast(e)).sort((a, b) => when(a) - when(b)),
      past: shown.filter(isPast).sort((a, b) => when(b) - when(a)),
    };
  };

  return {
    'organizers.create': create,
    'organizers.list': list,
    'organizers.get': async ({ params }) => view(await load(params.organizerId!)),
    'organizers.listMine': async ({ principal }) => ({ items: await Promise.all((await store.listOwned(user(principal).userId)).map(view)), nextCursor: null }),
    'organizers.listEvents': events,
    'organizers.update': update,
    'organizers.createLogoUploadUrl': logoUploadUrl,
    'organizers.requestVerification': requestVerification,
    'organizers.follow': follow,
    'organizers.unfollow': unfollow,
    'organizers.updateFollowPreferences': updatePreferences,
    // Owner/admin only (route auth). Items carry the display name and date, never an email address: none is stored.
    'organizers.listFollowers': async ({ params }) => {
      await load(params.organizerId!);
      const rows = await store.listFollowers(params.organizerId!);
      return { items: rows.sort((a, b) => b.followedAt.localeCompare(a.followedAt)).map((f) => ({ userId: f.userId, displayName: f.displayName, followedAt: f.followedAt })), nextCursor: null };
    },
    'organizers.followerStats': async ({ params }) => {
      const o = await load(params.organizerId!);
      const { gained, lost } = await store.followerEvents(o.id, new Date(now().getTime() - 30 * DAY_MS).toISOString());
      return { total: o.followerCount, gainedLast30Days: gained, lostLast30Days: lost };
    },
    'organizers.listMyFollowing': async ({ principal }) => {
      const rows = (await store.listFollowing(user(principal).userId)).sort((a, b) => b.followedAt.localeCompare(a.followedAt));
      return { items: await Promise.all(rows.map(followView)), nextCursor: null };
    },
    'administration.listOrganizerVerifications': async () => ({
      items: (await store.listPendingVerifications()).sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
        .map((r) => ({ id: r.id, subjectId: r.organizerId, subjectName: r.organizerName, submittedAt: r.submittedAt })),
      nextCursor: null,
    }),
    /** The only place a verification badge is granted. Route auth is admin-only; the request is decided once, with who and when stored on it. */
    'administration.decideOrganizerVerification': async ({ principal, params, body }) => {
      const u = user(principal);
      if (!u.roles.includes('admin')) throw new AppError('FORBIDDEN', 'Admin role required.');
      const b = body as Body<typeof DecisionBody>;
      const r = await store.decideVerification(params.verificationId!, { approve: b.decision === 'approve', by: u.userId, note: b.note, at: now().toISOString() });
      if (r === 'unknown') throw new AppError('NOT_FOUND', 'Verification request not found.');
      if (r === 'already_decided') throw new AppError('CONFLICT', 'This request was already decided.');
      return { ok: true };
    },
  };
}

/**
 * Wraps `events.create` (gate-flow code, left untouched) so the new event shows on its organizer's public page: records startsAt/endsAt
 * and the organizer link beside the profile, and echoes them in the response. The organizer must be one the caller owns; with no
 * organizerId the caller's only profile is used, and an event by someone with no profile is simply not listed anywhere.
 */
export function linkEventsToOrganizer(createEvent: Handler, store: OrganizerStore): Handler {
  return async (ctx) => {
    const u = user(ctx.principal);
    const b = ctx.body as Body<typeof CreateEventBody>;
    const mine = await store.listOwned(u.userId);
    const target = b.organizerId ? mine.find((o) => o.id === b.organizerId) : mine.length === 1 ? mine[0] : undefined;
    if (b.organizerId && !target) throw new AppError('FORBIDDEN', 'You do not own that organizer.');
    const created = (await createEvent(ctx)) as Record<string, unknown> & { id: string; title: string; venueName: string | null };
    if (!target) return created;
    await store.indexEvent(target.id, { eventId: created.id, title: created.title, startsAt: b.startsAt ?? null, endsAt: b.endsAt ?? null, venueName: created.venueName });
    return { ...created, organizerId: target.id, startsAt: b.startsAt ?? null, endsAt: b.endsAt ?? null };
  };
}
