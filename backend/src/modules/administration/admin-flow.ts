import { AppError } from '../../shared';
import type { Handler, HandlerMap } from '../../shared';
import type { Principal } from '../../shared/types';
import type { AdminStore, ReportItem } from '../../shared/aws/admin';
import type { GateFlowStore } from '../../shared/aws/store';
import type { UserDirectory } from '../../shared/aws/user-directory';
import { eventView } from '../events/events-flow';
import { safeNotify } from '../../shared/notify';
import type { NotifyHook } from '../../shared/notify';

export interface AdminDeps {
  admin: AdminStore;
  store: GateFlowStore;
  users: Pick<UserDirectory, 'lookup'>;
  notify?: NotifyHook;
  /** Sign-ins and error rate from CloudWatch; absent (local runs) = reported as 0. */
  activity?: { read(from: Date, to: Date): Promise<{ signIns: number; errorRate: number }> };
  /** Registrations and scans in a window, from the event data. */
  counts?: (fromIso: string) => Promise<{ registrations: number; scans: number }>;
  now?: () => Date;
}

/** Operations added by the administration flow. */
export const ADMIN_OPERATION_IDS = [
  'administration.listEventApprovals',
  'administration.decideEventApproval', 'administration.moderateEvent', 'administration.suspendUser', 'administration.liftSuspension',
  'administration.fileReport', 'administration.listReports', 'administration.resolveReport', 'administration.listAuditLogs',
  'events.submitForApproval', 'administration.activity',
] as const;
// Organizer verification (request, queue, decision) lives in the organizer module, which models organizer profiles.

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

  const submitForApproval: Handler = async ({ principal, params }) => {
    const u = user(principal);
    const r = await admin.submitEvent(params.eventId!, u.userId, now());
    if (r === 'missing') throw new AppError('NOT_FOUND', 'Event not found.');
    if (r === 'conflict') throw new AppError('CONFLICT', 'Only a draft can be submitted for approval.');
    return eventView((await store.getEvent(params.eventId!))!);
  };

  return {
    'events.submitForApproval': submitForApproval,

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
      const b = body as { action: 'unpublish' | 'cancel'; reason: string };
      outcome(await admin.moderateEvent(params.eventId!, { ...b, by: a.userId, at: now() }), 'Event', 'Only a published event can be moderated.');
      if (b.action === 'cancel') await safeNotify(d.notify, { kind: 'event_cancelled', event: (await store.getEvent(params.eventId!))!, reason: b.reason });
      return { ok: true };
    },
    'administration.activity': async ({ principal }) => {
      adminOnly(principal);
      const WINDOW = 60;
      const to = new Date(now()), from = new Date(to.getTime() - WINDOW * 60_000);
      const [m, c, reports] = await Promise.all([
        d.activity?.read(from, to).catch((e: Error) => { console.error(JSON.stringify({ msg: 'activity metrics unavailable', errorMessage: e.message })); return null; }) ?? null,
        d.counts?.(from.toISOString()) ?? { registrations: 0, scans: 0 },
        admin.listReports({ limit: 100, status: 'open' }),
      ]);
      return { windowMinutes: WINDOW, signIns: m?.signIns ?? 0, registrations: c.registrations, scans: c.scans, openReports: reports.items.length, errorRate: m?.errorRate ?? 0 };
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
