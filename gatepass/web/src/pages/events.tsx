import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { z } from 'zod';
import { Button, Card, EmptyState, ErrorState, Field, LoadingState } from '@cep/ui';
import { CreateEventBody } from '@contracts/modules/events/schemas';
import { CreateGateBody, GateSchema, HeadcountSchema, ManualAttendanceBody } from '@contracts/modules/gates/schemas';
import type { ParticipantImportReport } from '@contracts/modules/events/schemas';
import { api } from '../api';
import { gateFlowApi } from '../api/gate-flow';
import { registrationApi } from '../api/registrations';
import { downloadText } from '../download';
import { useAsync } from '../api/use-async';
import { useForm } from '../forms';
import { rememberEvent } from '../recent-events';

const flow = gateFlowApi(api);
const registrations = registrationApi(api);

export function EventCreatePage() {
  const navigate = useNavigate();
  const { errors, submitError, pending, submit } = useForm(CreateEventBody, async (body) => {
    const e = await flow.createEvent(body);
    rememberEvent({ id: e.id, title: e.title });
    navigate(`/organizer/events/${e.id}`);
  });
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
      <h1>Create event</h1>
      <Field label="Title" name="title" error={errors.title} />
      <Field label="Category" name="category" error={errors.category} />
      <Field label="Venue" name="venueName" error={errors.venueName} />
      {submitError && <ErrorState title="Could not create event" message={submitError} />}
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Create event'}</Button>
    </form>
  );
}

export function EventWorkspacePage() {
  const { eventId = '' } = useParams();
  return (
    <div>
      <h1>Event</h1>
      <p><code>{eventId}</code></p>
      <Publish eventId={eventId} />
      <Headcount eventId={eventId} />
      <Gates eventId={eventId} />
      <Certificates eventId={eventId} />
      <ManualAttendance eventId={eventId} />
      <Conflicts eventId={eventId} />
      <AuditLog eventId={eventId} />
      <Participants eventId={eventId} />
    </div>
  );
}

function Publish({ eventId }: { eventId: string }) {
  const load = useCallback((signal: AbortSignal) => registrations.getEvent(eventId, signal), [eventId]);
  const { state, reload } = useAsync(load);
  const [error, setError] = useState<string | null>(null);
  async function publish() {
    setError(null);
    try { await registrations.publishEvent(eventId); reload(); } catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
  }
  return (
    <Card title="Registration">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load event" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && (state.data.status === 'published'
        ? <p>Published. Share <code>{`${window.location.origin}/events/${eventId}`}</code> so people can register.</p>
        : <><p>Status: {state.data.status}. Attendees can register only once the event is published.</p><Button type="button" onClick={() => void publish()}>Publish event</Button></>)}
      {error && <ErrorState title="Could not publish" message={error} />}
    </Card>
  );
}

function Headcount({ eventId }: { eventId: string }) {
  const [state, setState] = useState<{ data?: z.infer<typeof HeadcountSchema>; error?: string }>({});
  useEffect(() => {
    const ctrl = new AbortController();
    const poll = () => flow.headcount(eventId, ctrl.signal)
      .then((data) => setState({ data }), (e: unknown) => { if (!ctrl.signal.aborted) setState((s) => ({ ...s, error: e instanceof Error ? e.message : 'Request failed' })); });
    void poll();
    const t = setInterval(() => void poll(), 3000);
    return () => { ctrl.abort(); clearInterval(t); };
  }, [eventId]);
  const d = state.data;
  return (
    <Card title="Live headcount">
      {!d && !state.error && <LoadingState />}
      {state.error && <ErrorState title="Headcount unavailable" message={state.error} />}
      {d && (
        <>
          <p style={{ fontSize: '2rem', margin: 0 }}><strong>{d.inside}</strong> inside</p>
          <p>{d.totalEntries} entries · {d.totalExits} exits · updated {new Date(d.asOf).toLocaleTimeString()} (refreshes every 3 s)</p>
        </>
      )}
    </Card>
  );
}

function Gates({ eventId }: { eventId: string }) {
  const load = useCallback((signal: AbortSignal) => flow.listGates(eventId, signal), [eventId]);
  const { state, reload } = useAsync(load);
  const [codes, setCodes] = useState<Record<string, { code: string; expiresAt: string }>>({});
  const [codeError, setCodeError] = useState<string | null>(null);
  const { errors, submitError, pending, submit } = useForm(
    z.object({ name: CreateGateBody.shape.name, capacity: z.preprocess((v) => (v === '' || v == null ? undefined : Number(v)), CreateGateBody.shape.capacity) }),
    async (body) => { await flow.createGate(eventId, body); reload(); },
  );
  async function enrol(gateId: string) {
    setCodeError(null);
    try { const c = await flow.createEnrollmentCode(gateId); setCodes((m) => ({ ...m, [gateId]: c })); }
    catch (e) { setCodeError(e instanceof Error ? e.message : 'Request failed'); }
  }
  return (
    <Card title="Gates">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load gates" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No gates yet" />}
      {state.status === 'success' && state.data.map((g) => (
        <p key={g.id}>
          <strong>{g.name}</strong> · {g.status}{g.capacity ? ` · capacity ${g.capacity}` : ''}{' '}
          <Button variant="ghost" type="button" onClick={() => void enrol(g.id)}>Device enrolment code</Button>
          {codes[g.id] && <> <code style={{ fontSize: '1.25rem' }}>{codes[g.id]!.code}</code> (valid until {new Date(codes[g.id]!.expiresAt).toLocaleTimeString()}, single use)</>}
          <GateAccess gate={g} onChange={reload} />
        </p>
      ))}
      {codeError && <ErrorState title="Could not create code" message={codeError} />}
      <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
        <Field label="New gate name" name="name" error={errors.name} />
        <Field label="Capacity (optional)" name="capacity" type="number" error={errors.capacity} />
        {submitError && <ErrorState title="Could not create gate" message={submitError} />}
        <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Create gate'}</Button>
      </form>
    </Card>
  );
}

type GateView = z.infer<typeof GateSchema>;

/** Ticket-type allocation (blank = every type) and volunteer assignment for one gate. Volunteers are identified by their user id. */
function GateAccess({ gate, onChange }: { gate: GateView; onChange: () => void }) {
  const [error, setError] = useState<string | null>(null);
  async function run(f: () => Promise<unknown>) {
    setError(null);
    try { await f(); onChange(); } catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
  }
  const ids = (v: string) => v.split(/[\s,]+/).filter(Boolean);
  return (
    <details>
      <summary>Ticket types and volunteers</summary>
      <form onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('types') ?? ''); void run(() => flow.setGateTicketTypes(gate.id, ids(v))); }}>
        <Field label="Allowed ticket type ids (blank = all)" name="types" defaultValue={gate.ticketTypeIds.join(', ')} />
        <Button type="submit" variant="ghost">Save allocation</Button>
      </form>
      <ul>
        {gate.volunteerIds.map((u) => <li key={u}><code>{u}</code> <Button type="button" variant="ghost" onClick={() => void run(() => flow.unassignVolunteer(gate.id, u))}>Remove</Button></li>)}
      </ul>
      <form onSubmit={(e) => { const f = e.currentTarget; e.preventDefault(); const v = String(new FormData(f).get('volunteer') ?? '').trim(); if (v) void run(async () => { await flow.assignVolunteer(gate.id, v); f.reset(); }); }}>
        <Field label="Assign volunteer (user id)" name="volunteer" autoComplete="off" />
        <Button type="submit" variant="ghost">Assign</Button>
      </form>
      {error && <ErrorState title="Could not update gate" message={error} />}
    </details>
  );
}

function Certificates({ eventId }: { eventId: string }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function issue(form: HTMLFormElement) {
    const minutes = Number(new FormData(form).get('minutes') || 0);
    try { await flow.issueCertificates(eventId, minutes); setMsg({ ok: true, text: 'Certificates issued to attendees who registered themselves. They appear under “My certificates”.' }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Request failed' }); }
  }
  return (
    <Card title="Attendance certificates">
      <form onSubmit={(e) => { e.preventDefault(); void issue(e.currentTarget); }}>
        <Field label="Minimum minutes on site" name="minutes" type="number" defaultValue="0" />
        <Button type="submit">Issue certificates</Button>
      </form>
      {msg && (msg.ok ? <p role="status">{msg.text}</p> : <ErrorState title="Could not issue certificates" message={msg.text} />)}
    </Card>
  );
}

type Report = z.infer<typeof ParticipantImportReport>;

function Participants({ eventId }: { eventId: string }) {
  const load = useCallback((signal: AbortSignal) => flow.listParticipants(eventId, signal), [eventId]);
  const { state, reload } = useAsync(load);
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [report, setReport] = useState<{ dryRun: boolean; r: Report } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function revoke(ticketId: string, email: string) {
    const reason = window.prompt(`Revoke the ticket for ${email}? Scanners reject it at once when online and after their next refresh when offline.\n\nReason (3+ characters):`);
    if (reason === null) return;
    setBusy(true); setError(null);
    try { await flow.revokeTicket(ticketId, { reason }); reload(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); } finally { setBusy(false); }
  }

  async function downloadCsv() {
    setBusy(true); setError(null);
    try { downloadText(`attendance-${eventId}.csv`, await flow.attendanceCsv(eventId)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Download failed'); } finally { setBusy(false); }
  }

  async function run(dryRun: boolean) {
    if (!csv) return;
    setBusy(true); setError(null);
    try {
      const r = await flow.importParticipants(eventId, csv, dryRun);
      setReport({ dryRun, r });
      if (!dryRun) { setCsv(null); setFileName(''); reload(); }
    } catch (e) { setError(e instanceof Error ? e.message : 'Import failed'); } finally { setBusy(false); }
  }
  return (
    <Card title="Participants">
      <p>CSV with header <code>email,name</code> (max 200 rows). Importing issues a ticket and emails the QR code to each person.</p>
      <input type="file" accept=".csv,text/csv" aria-label="Participants CSV" onChange={async (e) => {
        const f = e.target.files?.[0];
        setReport(null); setError(null);
        setCsv(f ? await f.text() : null); setFileName(f?.name ?? '');
      }} />
      {csv && <p>{fileName} loaded. <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(true)}>Check (no emails sent)</Button> <Button type="button" disabled={busy} onClick={() => void run(false)}>Import and send tickets</Button></p>}
      {error && <ErrorState title="Request failed" message={error} />}
      {report && (
        <div role="status">
          <p><strong>{report.dryRun ? 'Check result' : 'Imported'}:</strong> {report.r.accepted} accepted, {report.r.rejected} rejected
            {report.r.ticketsIssued !== undefined && <> · {report.r.ticketsIssued} tickets issued · {report.r.emailsSent} emails sent · {report.r.emailsFailed} failed</>}</p>
          {report.r.errors.length > 0 && <ul>{report.r.errors.map((x, i) => <li key={i}>row {x.row}: {x.message}</li>)}</ul>}
        </div>
      )}
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load participants" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No participants yet" />}
      {state.status === 'success' && state.data.length > 0 && (
        <table><thead><tr><th>Name</th><th>Email</th><th>Status</th><th></th></tr></thead>
          <tbody>{state.data.map((p) => <tr key={p.userId}><td>{p.displayName}</td><td>{p.email}</td><td>{p.status}</td><td>{p.status !== 'revoked' && <Button type="button" variant="ghost" disabled={busy} onClick={() => void revoke(p.userId, p.email)}>Revoke</Button>}</td></tr>)}</tbody></table>
      )}
      <Button type="button" variant="ghost" onClick={reload}>Refresh</Button>{' '}
      <Button type="button" variant="ghost" disabled={busy} onClick={() => void downloadCsv()}>Download attendance CSV</Button>
    </Card>
  );
}

const OUTCOME: Record<string, string> = {
  accepted: 'Recorded', duplicate: 'Already used: no change', not_admitted: 'Not inside: no change', gate_full: 'Gate is full: not admitted',
  expired: 'Ticket expired: not admitted', revoked: 'Ticket revoked: not admitted',
};

/** For when a QR cannot be scanned. The server applies the same one-entry-per-ticket rule as the scanner and stores the reason with the action. */
function ManualAttendance({ eventId }: { eventId: string }) {
  const loadGates = useCallback((signal: AbortSignal) => flow.listGates(eventId, signal), [eventId]);
  const loadPeople = useCallback((signal: AbortSignal) => flow.listParticipants(eventId, signal), [eventId]);
  const gates = useAsync(loadGates).state;
  const people = useAsync(loadPeople).state;
  const [outcome, setOutcome] = useState<string | null>(null);
  const { errors, submitError, pending, submit } = useForm(ManualAttendanceBody.extend({ gateId: z.uuid({ error: 'Choose a gate' }), registrationId: z.uuid({ error: 'Choose a participant' }) }), async ({ gateId, ...body }) => {
    const r = await flow.manualAttendance(gateId, body);
    setOutcome(OUTCOME[r.result] ?? r.result);
  });
  return (
    <Card title="Manual entry">
      <p>Use only when a QR code cannot be scanned. The reason is stored with who recorded it.</p>
      <form noValidate onSubmit={(e) => { e.preventDefault(); setOutcome(null); void submit(e.currentTarget); }}>
        <div className="cep-field">
          <label htmlFor="m-gate">Gate</label>
          <select id="m-gate" name="gateId" defaultValue="">
            <option value="" disabled>Choose a gate</option>
            {gates.status === 'success' && gates.data.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          {errors.gateId && <p role="alert" className="cep-error-text">{errors.gateId}</p>}
        </div>
        <div className="cep-field">
          <label htmlFor="m-person">Participant</label>
          <select id="m-person" name="registrationId" defaultValue="">
            <option value="" disabled>Choose a participant</option>
            {people.status === 'success' && people.data.map((p) => <option key={p.userId} value={p.userId}>{p.displayName} · {p.email}</option>)}
          </select>
          {errors.registrationId && <p role="alert" className="cep-error-text">{errors.registrationId}</p>}
        </div>
        <div className="cep-field">
          <label htmlFor="m-dir">Direction</label>
          <select id="m-dir" name="direction" defaultValue="entry"><option value="entry">Entry</option><option value="exit">Exit</option></select>
        </div>
        <Field label="Reason (required)" name="reason" error={errors.reason} />
        {submitError && <ErrorState title="Could not record" message={submitError} />}
        {outcome && <p role="status"><strong>{outcome}</strong></p>}
        <Button type="submit" disabled={pending}>{pending ? 'Recording…' : 'Record'}</Button>
      </form>
    </Card>
  );
}

const KIND: Record<string, string> = {
  offline_double_entry: 'Same ticket admitted twice (a phone was offline)', headcount_mismatch: 'Admitted offline but the gate was full',
  revoked_ticket: 'Admitted offline, ticket was revoked', expired_ticket: 'Admitted offline, ticket was expired', duplicate_entry: 'Duplicate entry', wrong_gate: 'Wrong gate',
};

/** Disagreements between a phone and the server. Resolving or dismissing records who decided and why; it never changes the headcount. */
function Conflicts({ eventId }: { eventId: string }) {
  const load = useCallback((signal: AbortSignal) => flow.listConflicts(eventId, signal), [eventId]);
  const { state, reload } = useAsync(load);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  async function decide(id: string, resolution: 'resolved' | 'dismissed') {
    setError(null);
    try { await flow.resolveConflict(id, { resolution, ...(note.trim() ? { note: note.trim() } : {}) }); setNote(''); reload(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
  }
  return (
    <Card title="Scan conflicts">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load conflicts" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No conflicts" hint="A conflict appears when an offline phone admitted someone the server would not." />}
      {state.status === 'success' && state.data.length > 0 && (
        <>
          <Field label="Note for the next decision (optional)" name="note" value={note} onChange={(e) => setNote(e.target.value)} />
          <ul>
            {state.data.map((c) => (
              <li key={c.id}>
                <strong>{KIND[c.kind] ?? c.kind}</strong> · {c.status}{c.resolvedAt ? ` ${new Date(c.resolvedAt).toLocaleString()}` : ''}{c.note ? ` · “${c.note}”` : ''}
                <br /><small>detected {new Date(c.detectedAt).toLocaleString()} · ticket {c.ticketId ?? 'unknown'}</small>{' '}
                {c.status === 'open' && <>
                  <Button type="button" variant="ghost" onClick={() => void decide(c.id, 'resolved')}>Resolve</Button>{' '}
                  <Button type="button" variant="ghost" onClick={() => void decide(c.id, 'dismissed')}>Dismiss</Button>
                </>}
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <ErrorState title="Could not update" message={error} />}
      <Button type="button" variant="ghost" onClick={reload}>Refresh</Button>
    </Card>
  );
}

/** Every scan attempt, newest first (the API returns oldest first). Shows the reason and who recorded manual entries. */
function AuditLog({ eventId }: { eventId: string }) {
  const load = useCallback((signal: AbortSignal) => flow.scanAuditLog(eventId, signal), [eventId]);
  const { state, reload } = useAsync(load);
  return (
    <Card title="Scan audit log">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load the audit log" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No scans yet" />}
      {state.status === 'success' && state.data.length > 0 && (
        <table>
          <thead><tr><th>Received</th><th>Result</th><th>Direction</th><th>Method</th><th>Ticket</th><th>Details</th></tr></thead>
          <tbody>
            {[...state.data].reverse().slice(0, 200).map((r) => (
              <tr key={r.scanId}>
                <td>{new Date(r.receivedAt).toLocaleString()}</td><td>{r.result}</td><td>{r.direction}</td><td>{r.method}</td>
                <td><code>{r.ticketId ? r.ticketId.slice(0, 8) : '-'}</code></td>
                <td>{r.reason ? `${r.reason} (by ${r.actorId?.slice(0, 8) ?? '?'})` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {state.status === 'success' && state.data.length > 200 && <p>Showing the latest 200 of {state.data.length}.</p>}
      <Button type="button" variant="ghost" onClick={reload}>Refresh</Button>
    </Card>
  );
}
