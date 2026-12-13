import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { z } from 'zod';
import { Button, Card, EmptyState, ErrorState, Field, LoadingState } from '@cep/ui';
import { CreateEventBody, EventSchema, ParticipantImportReport, ParticipantSchema } from '@contracts/modules/events/schemas';
import { CreateGateBody, EnrollmentCodeSchema, GateSchema, HeadcountSchema } from '@contracts/modules/gates/schemas';
import { api } from '../api';
import { useAsync } from '../api/use-async';
import { useForm } from '../forms';
import { rememberEvent } from '../recent-events';

const items = <T extends z.ZodType>(s: T) => z.object({ items: z.array(s) });

export function EventCreatePage() {
  const navigate = useNavigate();
  const { errors, submitError, pending, submit } = useForm(CreateEventBody, async (body) => {
    const e = await api.request('POST', '/v1/events', { body, schema: EventSchema });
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
      <Headcount eventId={eventId} />
      <Gates eventId={eventId} />
      <Participants eventId={eventId} />
    </div>
  );
}

function Headcount({ eventId }: { eventId: string }) {
  const [state, setState] = useState<{ data?: z.infer<typeof HeadcountSchema>; error?: string }>({});
  useEffect(() => {
    const ctrl = new AbortController();
    const poll = () => api.request('GET', `/v1/events/${eventId}/headcount`, { schema: HeadcountSchema, signal: ctrl.signal })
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
  const load = useCallback((signal: AbortSignal) => api.request('GET', `/v1/events/${eventId}/gates`, { schema: items(GateSchema), signal }), [eventId]);
  const { state, reload } = useAsync(load);
  const [codes, setCodes] = useState<Record<string, { code: string; expiresAt: string }>>({});
  const [codeError, setCodeError] = useState<string | null>(null);
  const { errors, submitError, pending, submit } = useForm(
    z.object({ name: CreateGateBody.shape.name, capacity: z.preprocess((v) => (v === '' || v == null ? undefined : Number(v)), CreateGateBody.shape.capacity) }),
    async (body) => { await api.request('POST', `/v1/events/${eventId}/gates`, { body, schema: GateSchema }); reload(); },
  );
  async function enrol(gateId: string) {
    setCodeError(null);
    try { const c = await api.request('POST', `/v1/gates/${gateId}/device-enrollment-codes`, { schema: EnrollmentCodeSchema }); setCodes((m) => ({ ...m, [gateId]: c })); }
    catch (e) { setCodeError(e instanceof Error ? e.message : 'Request failed'); }
  }
  return (
    <Card title="Gates">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load gates" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.items.length === 0 && <EmptyState title="No gates yet" />}
      {state.status === 'success' && state.data.items.map((g) => (
        <p key={g.id}>
          <strong>{g.name}</strong> · {g.status}{g.capacity ? ` · capacity ${g.capacity}` : ''}{' '}
          <Button variant="ghost" type="button" onClick={() => void enrol(g.id)}>Device enrolment code</Button>
          {codes[g.id] && <> <code style={{ fontSize: '1.25rem' }}>{codes[g.id]!.code}</code> (valid until {new Date(codes[g.id]!.expiresAt).toLocaleTimeString()}, single use)</>}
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

type Report = z.infer<typeof ParticipantImportReport>;

function Participants({ eventId }: { eventId: string }) {
  const load = useCallback((signal: AbortSignal) => api.request('GET', `/v1/events/${eventId}/participants`, { schema: items(ParticipantSchema), signal }), [eventId]);
  const { state, reload } = useAsync(load);
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [report, setReport] = useState<{ dryRun: boolean; r: Report } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(dryRun: boolean) {
    if (!csv) return;
    setBusy(true); setError(null);
    try {
      const r = await api.request('POST', `/v1/events/${eventId}/participants/import`, { body: { csv, dryRun }, schema: ParticipantImportReport });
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
      {error && <ErrorState title="Import failed" message={error} />}
      {report && (
        <div role="status">
          <p><strong>{report.dryRun ? 'Check result' : 'Imported'}:</strong> {report.r.accepted} accepted, {report.r.rejected} rejected
            {report.r.ticketsIssued !== undefined && <> · {report.r.ticketsIssued} tickets issued · {report.r.emailsSent} emails sent · {report.r.emailsFailed} failed</>}</p>
          {report.r.errors.length > 0 && <ul>{report.r.errors.map((x, i) => <li key={i}>row {x.row}: {x.message}</li>)}</ul>}
        </div>
      )}
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load participants" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.items.length === 0 && <EmptyState title="No participants yet" />}
      {state.status === 'success' && state.data.items.length > 0 && (
        <table><thead><tr><th>Name</th><th>Email</th><th>Status</th></tr></thead>
          <tbody>{state.data.items.map((p) => <tr key={p.userId}><td>{p.displayName}</td><td>{p.email}</td><td>{p.status}</td></tr>)}</tbody></table>
      )}
      <Button type="button" variant="ghost" onClick={reload}>Refresh</Button>
    </Card>
  );
}
