import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { z } from 'zod';
import { Button, Card, EmptyState, ErrorState, Field, LoadingState } from '@cep/ui';
import { CreateEventBody, EventDetailSchema, ScheduleItemInput, TicketTypeInput } from '@contracts/modules/events/schemas';
import { CreateGateBody, GateSchema, HeadcountSchema, ManualAttendanceBody } from '@contracts/modules/gates/schemas';
import type { ParticipantImportReport } from '@contracts/modules/events/schemas';
import { api } from '../api';
import { gateFlowApi } from '../api/gate-flow';
import { eventsApi } from '../api/events';
import { registrationApi } from '../api/registrations';
import { analyticsApi } from '../api/analytics';
import { Announcements, EventRoom } from './room';
import { AssistantAdmin, PosterScan } from './ai';
import { downloadText } from '../download';
import { useAsync } from '../api/use-async';
import { useForm } from '../forms';

const flow = gateFlowApi(api);
const events = eventsApi(api);
const registrations = registrationApi(api);
const analytics = analyticsApi(api);
const message = (e: unknown) => (e instanceof Error ? e.message : 'Request failed');
/** Empty form inputs mean "not set", so the shared API schema sees undefined rather than "". */
const blank = (v: unknown) => (v === '' || v == null ? undefined : v);
const num = (v: unknown) => (v === '' || v == null ? undefined : Number(v));
const isoOrUndef = (v: unknown) => (v ? new Date(String(v)).toISOString() : undefined);
/** datetime-local wants local time without zone. */
const localInput = (iso: string | null | undefined) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');

export function EventCreatePage() {
  const navigate = useNavigate();
  const schema = z.preprocess((v) => {
    const o = v as Record<string, unknown>;
    return { ...o, venueName: blank(o.venueName), venueAddress: blank(o.venueAddress), capacity: num(o.capacity), registrationOpensAt: isoOrUndef(o.registrationOpensAt), registrationClosesAt: isoOrUndef(o.registrationClosesAt) };
  }, CreateEventBody);
  const { errors, submitError, pending, submit } = useForm(schema, async (body) => {
    const e = await flow.createEvent(body);
    navigate(`/organizer/events/${e.id}`);
  });
  return (
    <>
    <h1>Create event</h1>
    <PosterScan onConfirmed={(id) => navigate(`/organizer/events/${id}`)} />
    <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
      <h2>Or fill in the details</h2>
      <Field label="Title" name="title" error={errors.title} />
      <Field label="Category" name="category" error={errors.category} />
      <TextArea label="Description" name="description" error={errors.description} />
      <Field label="Venue" name="venueName" error={errors.venueName} />
      <Field label="Venue address" name="venueAddress" error={errors.venueAddress} />
      <Field label="Capacity" name="capacity" type="number" min={1} error={errors.capacity} />
      <Field label="Registration opens" name="registrationOpensAt" type="datetime-local" error={errors.registrationOpensAt} />
      <Field label="Registration closes" name="registrationClosesAt" type="datetime-local" error={errors.registrationClosesAt} />
      {submitError && <ErrorState title="Could not create event" message={submitError} />}
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Create event'}</Button>
    </form>
    </>
  );
}

export function EventWorkspacePage() {
  const { eventId = '' } = useParams();
  const load = useCallback((signal: AbortSignal) => events.get(eventId, signal), [eventId]);
  const { state, reload } = useAsync(load);
  if (state.status === 'loading') return <LoadingState />;
  if (state.status === 'error') return <ErrorState title="Could not load event" message={state.error.message} onRetry={reload} />;
  const event = state.data;
  return (
    <div>
      <p className="cep-eyebrow">{event.category} · {event.status.replace('_', ' ')}</p>
      <h1>{event.title}</h1>
      <Lifecycle event={event} onChange={reload} />
      <Details event={event} onChange={reload} />
      <Schedule event={event} onChange={reload} />
      <TicketTypes event={event} onChange={reload} />
      <Poster event={event} onChange={reload} />
      <PosterScan eventId={event.id} onConfirmed={reload} />
      <AssistantAdmin eventId={event.id} />
      <Announcements eventId={event.id} manager />
      {event.status === 'published' && <EventRoom eventId={event.id} manager />}
      <Registrations event={event} />
      <Reports eventId={event.id} />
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

type EventDetail = z.infer<typeof EventDetailSchema>;
type CardProps = { event: EventDetail; onChange: () => void };

function TextArea({ label, name, error, defaultValue }: { label: string; name: string; error?: string; defaultValue?: string }) {
  return (
    <div className="cep-field">
      <label htmlFor={`f-${name}`}>{label}</label>
      <textarea id={`f-${name}`} name={name} rows={4} defaultValue={defaultValue} aria-invalid={!!error} />
      {error && <p role="alert" className="cep-error-text">{error}</p>}
    </div>
  );
}

/** Status and the next step: draft -> submit for approval -> (admin approves) -> publish -> cancel. */
function Lifecycle({ event, onChange }: CardProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(f: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try { await f(); onChange(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const link = `${window.location.origin}/events/${event.id}`;
  const STEP: Record<string, string> = {
    draft: 'Draft. Fill in the details below, then submit the event for admin approval.',
    pending_approval: 'Waiting for an admin to approve the event.',
    approved: 'Approved. Publish it to open registration.',
    rejected: 'An admin rejected this event. Edit it and submit again.',
    published: 'Published. Share the link so people can register.',
    cancelled: 'Cancelled. Registrants can no longer use their tickets.',
    completed: 'Completed.',
  };
  return (
    <Card title="Status">
      <p>{STEP[event.status] ?? event.status}</p>
      {event.status === 'published' && <p><code>{link}</code></p>}
      <div className="cep-row">
        {(event.status === 'draft' || event.status === 'rejected') && <Button type="button" disabled={busy} onClick={() => void run(() => events.submit(event.id))}>Submit for approval</Button>}
        {event.status === 'approved' && <Button type="button" disabled={busy} onClick={() => void run(() => events.publish(event.id))}>Publish event</Button>}
        {event.status === 'published' && <Button type="button" variant="ghost" disabled={busy} onClick={() => {
          const reason = window.prompt('Cancel this event? Every ticket stops working.\n\nReason (shown to registrants, 3+ characters):');
          if (reason !== null) void run(() => events.cancel(event.id, { reason }));
        }}>Cancel event</Button>}
      </div>
      {error && <ErrorState title="Could not update the event" message={error} />}
    </Card>
  );
}

function Details({ event, onChange }: CardProps) {
  const [saved, setSaved] = useState(false);
  const schema = z.preprocess((v) => {
    const o = v as Record<string, unknown>;
    return { ...o, venueName: blank(o.venueName), venueAddress: blank(o.venueAddress), capacity: num(o.capacity),
      registrationOpensAt: isoOrUndef(o.registrationOpensAt), registrationClosesAt: isoOrUndef(o.registrationClosesAt), expectedVersion: event.version,
      facultyIds: String(o.facultyIds ?? '').split(/[\s,]+/).filter(Boolean) };
  }, z.object({ title: CreateEventBody.shape.title, description: z.string().trim().max(10_000), category: CreateEventBody.shape.category,
    venueName: z.string().trim().max(200).optional(), venueAddress: z.string().trim().max(500).optional(), capacity: z.number().int().min(1).optional(),
    registrationOpensAt: z.string().optional(), registrationClosesAt: z.string().optional(), expectedVersion: z.number().int(), facultyIds: z.array(z.string().min(1)).max(20) }));
  const { errors, submitError, pending, submit } = useForm(schema, async (body) => { await events.update(event.id, body); setSaved(true); onChange(); });
  const locked = event.status === 'cancelled' || event.status === 'completed';
  return (
    <Card title="Details">
      <form noValidate onSubmit={(e) => { e.preventDefault(); setSaved(false); void submit(e.currentTarget); }}>
        <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, width: '100%' }}>
          <Field label="Title" name="title" defaultValue={event.title} error={errors.title} />
          <Field label="Category" name="category" defaultValue={event.category} error={errors.category} />
          <TextArea label="Description" name="description" defaultValue={event.description} error={errors.description} />
          <Field label="Venue" name="venueName" defaultValue={event.venueName ?? ''} error={errors.venueName} />
          <Field label="Venue address" name="venueAddress" defaultValue={event.venueAddress ?? ''} error={errors.venueAddress} />
          <Field label="Capacity" name="capacity" type="number" min={1} defaultValue={event.capacity ?? ''} error={errors.capacity} />
          <Field label="Registration opens" name="registrationOpensAt" type="datetime-local" defaultValue={localInput(event.registrationOpensAt)} error={errors.registrationOpensAt} />
          <Field label="Registration closes" name="registrationClosesAt" type="datetime-local" defaultValue={localInput(event.registrationClosesAt)} error={errors.registrationClosesAt} />
          <Field label="Faculty with access to attendance reports (user ids, comma separated)" name="facultyIds" defaultValue={event.facultyIds?.join(', ') ?? ''} error={errors.facultyIds} />
          {submitError && <ErrorState title="Could not save" message={submitError} />}
          {saved && <p role="status">Saved.</p>}
          <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save details'}</Button>
        </fieldset>
      </form>
    </Card>
  );
}

/** One row per session; rows with no title are ignored. */
function Schedule({ event, onChange }: CardProps) {
  const [rows, setRows] = useState(() => event.schedule.map((s) => ({ ...s, startsAt: localInput(s.startsAt), endsAt: localInput(s.endsAt), venue: s.venue ?? '' })));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (i: number, k: string, v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  async function save() {
    setError(null); setSaved(false);
    const items = rows.filter((r) => r.title.trim()).map((r) => ({ title: r.title.trim(), startsAt: isoOrUndef(r.startsAt), endsAt: isoOrUndef(r.endsAt), ...(r.venue.trim() ? { venue: r.venue.trim() } : {}) }));
    const bad = items.findIndex((i) => !ScheduleItemInput.safeParse(i).success);
    if (bad >= 0) { setError(`Row ${bad + 1}: give a start and an end after it.`); return; }
    try { await events.putSchedule(event.id, { items: items as z.input<typeof ScheduleItemInput>[] }); setSaved(true); onChange(); } catch (e) { setError(message(e)); }
  }
  return (
    <Card title="Schedule">
      {rows.length === 0 && <EmptyState title="No sessions yet" hint="The event start and end come from the schedule." />}
      {rows.map((r, i) => (
        <div key={i} className="cep-row">
          <input aria-label={`Session ${i + 1} title`} placeholder="Session title" value={r.title} onChange={(e) => set(i, 'title', e.target.value)} />
          <input aria-label={`Session ${i + 1} start`} type="datetime-local" value={r.startsAt} onChange={(e) => set(i, 'startsAt', e.target.value)} />
          <input aria-label={`Session ${i + 1} end`} type="datetime-local" value={r.endsAt} onChange={(e) => set(i, 'endsAt', e.target.value)} />
          <input aria-label={`Session ${i + 1} venue`} placeholder="Room (optional)" value={r.venue} onChange={(e) => set(i, 'venue', e.target.value)} />
          <Button type="button" variant="ghost" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>Remove</Button>
        </div>
      ))}
      <div className="cep-row" style={{ marginTop: '1rem' }}>
        <Button type="button" variant="ghost" onClick={() => setRows((x) => [...x, { title: '', startsAt: '', endsAt: '', venue: '' }])}>Add session</Button>
        <Button type="button" onClick={() => void save()}>Save schedule</Button>
      </div>
      {error && <ErrorState title="Could not save the schedule" message={error} />}
      {saved && <p role="status">Schedule saved.</p>}
    </Card>
  );
}

function TicketTypes({ event, onChange }: CardProps) {
  const [rows, setRows] = useState(() => event.ticketTypes.map((t) => ({ id: t.id, name: t.name, capacity: String(t.capacity), years: t.eligibility?.yearsOfStudy?.join(', ') ?? '' })));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (i: number, k: string, v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  async function save() {
    setError(null); setSaved(false);
    const types = rows.filter((r) => r.name.trim()).map((r) => {
      const years = r.years.split(/[\s,]+/).filter(Boolean).map(Number);
      return { ...(r.id ? { id: r.id } : {}), name: r.name.trim(), capacity: Number(r.capacity), ...(years.length ? { eligibility: { yearsOfStudy: years } } : {}) };
    });
    const bad = types.findIndex((t) => !TicketTypeInput.safeParse(t).success);
    if (!types.length) { setError('Add at least one ticket type.'); return; }
    if (bad >= 0) { setError(`Row ${bad + 1}: give a name, a capacity of 0 or more, and years between 1 and 8.`); return; }
    try { await events.putTicketTypes(event.id, { ticketTypes: types }); setSaved(true); onChange(); } catch (e) { setError(message(e)); }
  }
  return (
    <Card title="Ticket types">
      <p>Capacities must add up to no more than the event capacity. Use the ids below to restrict gates to ticket types.</p>
      {rows.map((r, i) => (
        <div key={i} className="cep-row">
          <input aria-label={`Ticket type ${i + 1} name`} placeholder="Name (e.g. General)" value={r.name} onChange={(e) => set(i, 'name', e.target.value)} />
          <input aria-label={`Ticket type ${i + 1} capacity`} type="number" min={0} placeholder="Seats" value={r.capacity} onChange={(e) => set(i, 'capacity', e.target.value)} />
          <input aria-label={`Ticket type ${i + 1} eligible years`} placeholder="Years (e.g. 3, 4)" value={r.years} onChange={(e) => set(i, 'years', e.target.value)} />
          {r.id && <code>{r.id.slice(0, 8)}</code>}
          <Button type="button" variant="ghost" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>Remove</Button>
        </div>
      ))}
      <div className="cep-row" style={{ marginTop: '1rem' }}>
        <Button type="button" variant="ghost" onClick={() => setRows((x) => [...x, { id: '', name: '', capacity: '', years: '' }])}>Add ticket type</Button>
        <Button type="button" onClick={() => void save()}>Save ticket types</Button>
      </div>
      {error && <ErrorState title="Could not save ticket types" message={error} />}
      {saved && <p role="status">Ticket types saved.</p>}
    </Card>
  );
}

function Poster({ event, onChange }: CardProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) { setError('Use a JPEG, PNG or PDF file.'); return; }
    if (file.size > 10_000_000) { setError('The file is larger than 10 MB.'); return; }
    setBusy(true);
    try { await events.uploadAsset(event.id, 'poster', file); onChange(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return (
    <Card title="Poster">
      {event.posterUrl && <img className="cep-poster" src={event.posterUrl} alt={`${event.title} poster`} />}
      <input type="file" accept="image/jpeg,image/png,application/pdf" aria-label="Poster file" disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} />
      {busy && <LoadingState label="Uploading…" />}
      {error && <ErrorState title="Could not upload the poster" message={error} />}
    </Card>
  );
}

/** Self-registrations and the waitlist (CSV-imported participants are listed under Participants). */
function Registrations({ event }: { event: EventDetail }) {
  const load = useCallback((s: AbortSignal) => Promise.all([registrations.listForEvent(event.id, s), registrations.listWaitlist(event.id, s)]), [event.id]);
  const { state, reload } = useAsync(load);
  const typeName = (id: string) => event.ticketTypes.find((t) => t.id === id)?.name ?? 'General';
  return (
    <Card title="Registrations">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load registrations" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && (() => {
        const [all, waiting] = state.data;
        const confirmed = all.filter((r) => r.status === 'confirmed').length;
        return (
          <>
            <p><strong>{confirmed}</strong> confirmed{event.capacity ? ` of ${event.capacity}` : ''} · <strong>{waiting.length}</strong> waiting · {all.filter((r) => r.status === 'cancelled').length} cancelled</p>
            {event.ticketTypes.length > 0 && <p>{event.ticketTypes.map((t) => `${t.name}: ${all.filter((r) => r.status === 'confirmed' && r.ticketTypeId === t.id).length}/${t.capacity}`).join(' · ')}</p>}
            {waiting.length > 0 && <details><summary>Waitlist</summary><ol>{waiting.map((r) => <li key={r.id}>{typeName(r.ticketTypeId)} · joined {new Date(r.createdAt).toLocaleString()}</li>)}</ol></details>}
          </>
        );
      })()}
      <Button type="button" variant="ghost" onClick={reload}>Refresh</Button>
    </Card>
  );
}

/** Gate-wise entries, scan outcomes and offline sync, plus attendance CSV exports (all participants or no-shows only). */
function Reports({ eventId }: { eventId: string }) {
  const load = useCallback((s: AbortSignal) => analytics.gateReport(eventId, s), [eventId]);
  const { state, reload } = useAsync(load);
  const [error, setError] = useState<string | null>(null);
  async function download(status?: string) {
    setError(null);
    try { downloadText(`attendance-${status ?? 'all'}-${eventId}.csv`, await analytics.attendanceCsv(eventId, status)); } catch (e) { setError(message(e)); }
  }
  return (
    <Card title="Attendance reports">
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load the gate report" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && (
        <div className="cep-scroll"><table>
          <thead><tr><th>Gate</th><th>Entries</th><th>Exits</th><th>Rejected</th><th>Duplicates</th><th>Offline scans</th><th>Max sync lag</th></tr></thead>
          <tbody>{state.data.gates.map((g) => <tr key={g.gateId}><td>{g.name}</td><td>{g.entries}</td><td>{g.exits}</td><td>{g.rejectedScans}</td><td>{g.duplicateScans}</td><td>{g.offline.scans}</td><td>{g.offline.maxSyncLagSeconds === null ? '–' : `${g.offline.maxSyncLagSeconds}s`}</td></tr>)}</tbody>
        </table></div>
      )}
      <div className="cep-row" style={{ marginTop: '1rem' }}>
        <Button type="button" variant="ghost" onClick={() => void download()}>Attendance CSV</Button>
        <Button type="button" variant="ghost" onClick={() => void download('no_show')}>No-shows CSV</Button>
        <Button type="button" variant="ghost" onClick={reload}>Refresh</Button>
      </div>
      {error && <ErrorState title="Could not download" message={error} />}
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
      <summary>Ticket types, volunteers and scanners</summary>
      <form onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('types') ?? ''); void run(() => flow.setGateTicketTypes(gate.id, ids(v))); }}>
        <Field label="Allowed ticket type ids (blank = all)" name="types" defaultValue={gate.ticketTypeIds.join(', ')} />
        <Button type="submit" variant="ghost">Save allocation</Button>
      </form>
      {!!gate.devices?.length && <ul>{gate.devices.map((dv) => (
        <li key={dv.id}>Scanner {dv.name} · {dv.status}{dv.status === 'active' && <> <Button type="button" variant="ghost" onClick={() => { if (window.confirm(`Revoke ${dv.name}? It stops scanning at once and must be enrolled again.`)) void run(() => flow.revokeDevice(dv.id)); }}>Revoke</Button></>}</li>
      ))}</ul>}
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
