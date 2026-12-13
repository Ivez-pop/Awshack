import { AppError } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal } from '../../shared/types';
import type { AdminStore, ReportItem, VerificationItem } from '../../shared/aws/admin';
import type { GateFlowStore } from '../../shared/aws/store';
import type { UserDirectory } from '../../shared/aws/user-directory';

export interface AdminDeps {
  admin: AdminStore;
  store: GateFlowStore;
  users: Pick<UserDirectory, 'lookup'>;
  now?: () => Date;
}

/** Operations added by the administration flow. `administration.activity` is not implemented (no cross-event counters exist), so it stays 501. */
export const ADMIN_OPERATION_IDS = [
  'administration.listOrganizerVerifications', 'administration.decideOrganizerVerification', 'administration.listEventApprovals',
  'administration.decideEventApproval', 'administration.moderateEvent', 'administration.suspendUser', 'administration.liftSuspension',
  'administration.fileReport', 'administration.listReports', 'administration.resolveReport', 'administration.listAuditLogs',
  'events.submitForApproval', 'organizers.requestVerification',
] as const;

const user = (p: Principal | null) => { if (p?.kind !== 'user') throw new AppError('FORBIDDEN', 'User credentials required.'); return p; };
/** The route table already requires the admin role; this re-checks it on the verified principal so a mis-declared route cannot expose an admin action. */
const adminOnly = (p: Principal | null) => { const u = user(p); if (!u.roles.includes('admin')) throw new AppError('FORBIDDEN', 'Your role does not permit this action.'); return u; };
const outcome = (r: 'ok' | 'missing' | 'conflict', what: string, wrongState: string) => {
  if (r === 'missing') throw new AppError('NOT_FOUND', `${what} not found.`);
  if (r === 'conflict') throw new AppError('CONFLICT', wrongState);
};
const reportView = (r: ReportItem) => ({ id: r.id, reporterId: r.reporterId, targetType: r.targetType, targetId: r.targetId, reason: r.reason, status: r.status, createdAt: r.createdAt });

export function createAdminHandlers(d: AdminDeps): HandlerMap {
  const now = () => (d.now ?? (() => new Date()))().toISOString();
  const { admin, store } = d;
  const verificationView = (v: VerificationItem) => ({ id: v.id, subjectId: v.userId, subjectName: v.name, submittedAt: v.submittedAt });

  const requestVerification: Handler = async ({ principal, params, body }) => {
    const u = user(principal);
    if (params.organizerId !== u.userId) throw new AppError('FORBIDDEN', 'You do not have access to this resource.'); // organizer id == the owner's Cognito sub in this deployment
    const note = (body as { note?: string }).note;
    const name = (await d.users.lookup(u.userId)).name;
    const r = await admin.requestVerification({ id: crypto.randomUUID(), userId: u.userId, name, submittedAt: now(), ...(note ? { note } : {}) });
    if (!r) throw new AppError('CONFLICT', 'A verification request is already pending or approved.');
    return { ok: true };
  };

  const submitForApproval: Handler = async ({ principal, params }) => {
    const u = user(principal);
    const r = await admin.submitEvent(params.eventId!, u.userId, now());
    if (r === 'missing') throw new AppError('NOT_FOUND', 'Event not found.');
    if (r === 'conflict') throw new AppError('CONFLICT', 'Only a draft can be submitted for approval.');
    const e = (await store.getEvent(params.eventId!))!;
    return {
      id: e.eventId, organizerId: e.ownerSub, title: e.title, description: e.description, category: e.category, status: e.status, venueName: e.venueName,
      startsAt: null, endsAt: null, capacity: e.capacity, registrationOpensAt: e.registrationOpensAt ?? null, registrationClosesAt: e.registrationClosesAt ?? null,
      posterUrl: null, bannerUrl: null, version: e.version,
    };
  };

  return {
    'events.submitForApproval': submitForApproval,
    'organizers.requestVerification': requestVerification,

    'administration.listOrganizerVerifications': async ({ principal, query }) => {
      adminOnly(principal);
      const p = await admin.listPendingVerifications(query as { limit: number; cursor?: string });
      return { items: p.items.map(verificationView), nextCursor: p.nextCursor };
    },
    'administration.decideOrganizerVerification': async ({ principal, params, body }) => {
      const a = adminOnly(principal);
      const b = body as { decision: 'approve' | 'reject'; note?: string };
      const r = await admin.decideVerification(params.verificationId!, { ...b, by: a.userId, at: now() });
      if (r === 'missing') throw new AppError('NOT_FOUND', 'Verification request not found.');
      if (r === 'decided') throw new AppError('CONFLICT', 'This request has already been decided.');
      return { ok: true };
    },
    'administration.listEventApprovals': async ({ principal, query }) => {
      adminOnly(principal);
      const p = await admin.listPendingApprovals(query as { limit: number; cursor?: string });
      return { items: p.items.map((a) => ({ id: a.eventId, subjectId: a.eventId, subjectName: a.title, submittedAt: a.submittedAt })), nextCursor: p.nextCursor };
    },
    'administration.decideEventApproval': async ({ principal, params, body }) => {
      const a = adminOnly(principal);
      outcome(await admin.decideEvent(params.eventId!, { ...(body as { decision: 'approve' | 'reject'; note?: string }), by: a.userId, at: now() }), 'Event', 'Event is not awaiting approval.');
      return { ok: true };
    },
    'administration.moderateEvent': async ({ principal, params, body }) => {
      const a = adminOnly(principal);
      outcome(await admin.moderateEvent(params.eventId!, { ...(body as { action: 'unpublish' | 'cancel'; reason: string }), by: a.userId, at: now() }), 'Event', 'Only a published event can be moderated.');
      return { ok: true };
    },
    'administration.suspendUser': async ({ principal, params, body }) => {
      const a = adminOnly(principal);
      if (params.userId === a.userId) throw new AppError('UNPROCESSABLE', 'You cannot suspend your own account.');
      const b = body as { reason: string; until?: string };
      const until = b.until ? new Date(b.until).toISOString() : null; // stored as UTC so the string comparison in isSuspended is exact
      if (until && until <= now()) throw new AppError('VALIDATION_FAILED', '"until" must be in the future.');
      await admin.suspend({ userId: params.userId!, reason: b.reason, until, by: a.userId, at: now() });
      return { ok: true };
    },
    'administration.liftSuspension': async ({ principal, params }) => {
      const a = adminOnly(principal);
      if (!(await admin.liftSuspension(params.userId!, a.userId, now()))) throw new AppError('NOT_FOUND', 'User is not suspended.');
      return { ok: true };
    },

    // shortcut: the target is not checked for existence (only events could be, cheaply). Upgrade when users and organizers are stored locally.
    'administration.fileReport': async ({ principal, body }) => {
      const u = user(principal);
      const b = body as Pick<ReportItem, 'targetType' | 'targetId' | 'reason'>;
      if (b.targetType === 'event' && !(await store.getEvent(b.targetId))) throw new AppError('NOT_FOUND', 'Event not found.');
      return reportView(await admin.createReport({ ...b, reporterId: u.userId, at: now() }));
    },
    'administration.listReports': async ({ principal, query }) => {
      adminOnly(principal);
      const p = await admin.listReports(query as { limit: number; cursor?: string; status?: ReportItem['status'] });
      return { items: p.items.map(reportView), nextCursor: p.nextCursor };
    },
    'administration.resolveReport': async ({ principal, params, body }) => {
      const a = adminOnly(principal);
      const r = await admin.resolveReport(params.reportId!, { ...(body as { resolution: 'resolved' | 'dismissed'; note?: string }), by: a.userId, at: now() });
      if (r === 'missing') throw new AppError('NOT_FOUND', 'Report not found.');
      if (r === 'conflict') throw new AppError('CONFLICT', 'This report is already closed.');
      return reportView(r);
    },
    'administration.listAuditLogs': async ({ principal, query }) => {
      adminOnly(principal);
      const q = query as Parameters<AdminStore['listAudit']>[0];
      const utc = (t?: string) => (t ? new Date(t).toISOString() : undefined);
      const p = await admin.listAudit({ ...q, from: utc(q.from), to: utc(q.to) });
      return { items: p.items.map((i) => ({ id: i.id, category: i.category, action: i.action, actorUserId: i.actorUserId, targetType: i.targetType, targetId: i.targetId, createdAt: i.createdAt })), nextCursor: p.nextCursor };
    },
  };
}
