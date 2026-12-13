import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Card, EmptyState, ErrorState, Field, LoadingState } from '@cep/ui';
import { api } from '../api';
import { adminApi } from '../api/admin';
import { eventsApi } from '../api/events';
import { usersApi } from '../api/users';
import { useAsync } from '../api/use-async';
import { WidgetView } from './dashboard';

const admin = adminApi(api);
const events = eventsApi(api);
const users = usersApi(api);
const ROLES = ['student', 'organizer', 'volunteer', 'faculty', 'admin'] as const;
const message = (e: unknown) => (e instanceof Error ? e.message : 'Request failed');

/** Runs an admin action, then reloads the card; a rejection or reason is asked for with a prompt. */
function useAction(reload: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(f: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try { await f(); reload(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return { error, busy, run };
}
const ask = (q: string) => window.prompt(q)?.trim() || null;

export function AdminPage() {
  return (
    <div>
      <h1>Admin</h1>
      <Activity />
      <EventApprovals />
      <Verifications />
      <Moderation />
      <Reports />
      <Roles />
      <Suspensions />
      <AuditLog />
    </div>
  );
}

function Activity() {
  const load = useCallback((s: AbortSignal) => admin.activity(s), []);
  const { state, reload } = useAsync(load);
  return (
    <Card title="Last hour">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load activity" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && (() => { const { windowMinutes: _w, errorRate, ...rest } = state.data; return <WidgetView w={{ id: 'activity', title: '', kind: 'stat', data: { ...rest, errorRatePct: Math.round(errorRate * 1000) / 10 } }} />; })()}
    </Card>
  );
}

function EventApprovals() {
  const load = useCallback((s: AbortSignal) => admin.eventApprovals(s), []);
  const { state, reload } = useAsync(load);
  const { error, busy, run } = useAction(reload);
  return (
    <Card title="Events awaiting approval">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load approvals" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="Nothing to review" />}
      {state.status === 'success' && state.data.length > 0 && (
        <table><thead><tr><th>Event</th><th>Submitted</th><th></th></tr></thead><tbody>
          {state.data.map((p) => (
            <tr key={p.id}>
              <td><Link to={`/events/${p.id}`}>{p.subjectName}</Link></td><td>{new Date(p.submittedAt).toLocaleString()}</td>
              <td className="cep-row">
                <Button type="button" disabled={busy} onClick={() => void run(() => admin.decideEvent(p.id, { decision: 'approve' }))}>Approve</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => { const note = ask('Why is this event rejected? (shown to the organiser)'); if (note) void run(() => admin.decideEvent(p.id, { decision: 'reject', note })); }}>Reject</Button>
              </td>
            </tr>
          ))}
        </tbody></table>
      )}
      {error && <ErrorState title="Could not decide" message={error} />}
    </Card>
  );
}

function Verifications() {
  const load = useCallback((s: AbortSignal) => admin.verifications(s), []);
  const { state, reload } = useAsync(load);
  const { error, busy, run } = useAction(reload);
  return (
    <Card title="Organizer verification requests">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load requests" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No pending requests" />}
      {state.status === 'success' && state.data.length > 0 && (
        <table><thead><tr><th>Organizer</th><th>Submitted</th><th></th></tr></thead><tbody>
          {state.data.map((p) => (
            <tr key={p.id}>
              <td><Link to={`/organizers/${p.subjectId}`}>{p.subjectName}</Link></td><td>{new Date(p.submittedAt).toLocaleString()}</td>
              <td className="cep-row">
                <Button type="button" disabled={busy} onClick={() => void run(() => admin.decideVerification(p.id, { decision: 'approve' }))}>Verify</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => { const note = ask('Reason for rejecting'); if (note) void run(() => admin.decideVerification(p.id, { decision: 'reject', note })); }}>Reject</Button>
              </td>
            </tr>
          ))}
        </tbody></table>
      )}
      {error && <ErrorState title="Could not decide" message={error} />}
    </Card>
  );
}

/** Every event (admins manage all); published ones can be unpublished or cancelled with a reason. */
function Moderation() {
  const load = useCallback((s: AbortSignal) => events.listManaged(s), []);
  const { state, reload } = useAsync(load);
  const { error, busy, run } = useAction(reload);
  const moderate = (id: string, action: 'unpublish' | 'cancel') => {
    const reason = ask(`Reason to ${action} this event (recorded in the audit log)`);
    if (reason) void run(() => admin.moderateEvent(id, { action, reason }));
  };
  return (
    <Card title="All events">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load events" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No events yet" />}
      {state.status === 'success' && state.data.length > 0 && (
        <table><thead><tr><th>Event</th><th>Status</th><th></th></tr></thead><tbody>
          {state.data.map((e) => (
            <tr key={e.id}>
              <td><Link to={`/organizer/events/${e.id}`}>{e.title}</Link></td><td>{e.status.replace('_', ' ')}</td>
              <td className="cep-row">{e.status === 'published' && <>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => moderate(e.id, 'unpublish')}>Unpublish</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => moderate(e.id, 'cancel')}>Cancel</Button>
              </>}</td>
            </tr>
          ))}
        </tbody></table>
      )}
      {error && <ErrorState title="Could not moderate" message={error} />}
    </Card>
  );
}

function Reports() {
  const load = useCallback((s: AbortSignal) => admin.reports('open', s), []);
  const { state, reload } = useAsync(load);
  const { error, busy, run } = useAction(reload);
  return (
    <Card title="Open reports">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load reports" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No open reports" />}
      {state.status === 'success' && state.data.length > 0 && (
        <table><thead><tr><th>Target</th><th>Reason</th><th>Filed</th><th></th></tr></thead><tbody>
          {state.data.map((r) => (
            <tr key={r.id}>
              <td>{r.targetType === 'event' ? <Link to={`/events/${r.targetId}`}>event</Link> : r.targetType} <code>{r.targetId.slice(0, 8)}</code></td>
              <td>{r.reason}</td><td>{new Date(r.createdAt).toLocaleString()}</td>
              <td className="cep-row">
                <Button type="button" disabled={busy} onClick={() => void run(() => admin.resolveReport(r.id, { resolution: 'resolved' }))}>Resolve</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(() => admin.resolveReport(r.id, { resolution: 'dismissed' }))}>Dismiss</Button>
              </td>
            </tr>
          ))}
        </tbody></table>
      )}
      {error && <ErrorState title="Could not update the report" message={error} />}
    </Card>
  );
}

/** Roles are Cognito groups; the user sees a change after their next sign-in or token refresh. */
function Roles() {
  const { error, busy, run } = useAction(() => {});
  const [userId, setUserId] = useState('');
  const [roles, setRoles] = useState<string[] | null>(null);
  const lookup = () => run(async () => setRoles(await users.roles(userId.trim())));
  return (
    <Card title="Roles">
      <form noValidate onSubmit={(e) => { e.preventDefault(); void lookup(); }}>
        <Field label="User id" name="roleUser" value={userId} onChange={(e) => { setUserId(e.target.value); setRoles(null); }} autoComplete="off" />
        <Button type="submit" variant="ghost" disabled={busy || !userId.trim()}>Look up</Button>
      </form>
      {roles && (
        <ul>
          {ROLES.map((r) => (
            <li key={r} className="cep-row">
              <strong>{r}</strong> {roles.includes(r) ? '· has role' : ''}
              {roles.includes(r)
                ? <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(async () => setRoles((await users.revokeRole(userId.trim(), r)).roles))}>Remove</Button>
                : <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(async () => setRoles((await users.grantRole(userId.trim(), r)).roles))}>Grant</Button>}
            </li>
          ))}
        </ul>
      )}
      {error && <ErrorState title="Could not update roles" message={error} />}
    </Card>
  );
}

function Suspensions() {
  const { error, busy, run } = useAction(() => {});
  const [done, setDone] = useState<string | null>(null);
  return (
    <Card title="Account suspension">
      <form noValidate onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const userId = String(f.get('userId') ?? '').trim(), reason = String(f.get('reason') ?? '').trim(), until = String(f.get('until') ?? '');
        setDone(null);
        void run(async () => { await admin.suspend(userId, { reason, ...(until ? { until: new Date(until).toISOString() } : {}) }); setDone(`Suspended ${userId}.`); });
      }}>
        <Field label="User id" name="userId" autoComplete="off" />
        <Field label="Reason" name="reason" />
        <Field label="Until (blank = indefinitely)" name="until" type="datetime-local" />
        <div className="cep-row">
          <Button type="submit" disabled={busy}>Suspend</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={(e) => {
            const userId = String(new FormData(e.currentTarget.form!).get('userId') ?? '').trim();
            if (userId) void run(async () => { await admin.liftSuspension(userId); setDone(`Lifted the suspension of ${userId}.`); });
          }}>Lift suspension</Button>
        </div>
      </form>
      {done && <p role="status">{done}</p>}
      {error && <ErrorState title="Could not update the account" message={error} />}
    </Card>
  );
}

function AuditLog() {
  const load = useCallback((s: AbortSignal) => admin.auditLog(s), []);
  const { state, reload } = useAsync(load);
  return (
    <Card title="Audit log">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load the audit log" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No entries yet" />}
      {state.status === 'success' && state.data.length > 0 && (
        <table><thead><tr><th>When</th><th>Category</th><th>Action</th><th>Actor</th><th>Target</th></tr></thead><tbody>
          {state.data.map((a) => (
            <tr key={a.id}><td>{new Date(a.createdAt).toLocaleString()}</td><td>{a.category}</td><td>{a.action}</td>
              <td><code>{a.actorUserId?.slice(0, 8) ?? '-'}</code></td><td>{a.targetType ?? ''} <code>{a.targetId?.slice(0, 8) ?? ''}</code></td></tr>
          ))}
        </tbody></table>
      )}
      <Button type="button" variant="ghost" onClick={reload}>Refresh</Button>
    </Card>
  );
}
