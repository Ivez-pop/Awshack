import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { Button, Card, EmptyState, ErrorState, LoadingState } from '@cep/ui';
import type { RegistrationSchema, TicketSchema } from '@contracts/modules/ticketing/schemas';
import type { z } from 'zod';
import { api } from '../api';
import { gateFlowApi } from '../api/gate-flow';
import { registrationApi } from '../api/registrations';
import { adminApi } from '../api/admin';
import { useAsync } from '../api/use-async';
import { useAuth } from '../auth/auth-context';
import { when } from './discover';
import { Announcements, EventRoom } from './room';
import { AssistantChat } from './ai';

const reg = registrationApi(api);
const flow = gateFlowApi(api);
const admin = adminApi(api);
const message = (e: unknown) => (e instanceof Error ? e.message : 'Request failed');

export function EventPage() {
  const { eventId = '' } = useParams();
  const { session } = useAuth();
  const load = useCallback((signal: AbortSignal) => reg.getEvent(eventId, signal), [eventId]);
  const { state } = useAsync(load);
  const [result, setResult] = useState<z.infer<typeof RegistrationSchema> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [reported, setReported] = useState(false);
  const [ticketTypeId, setTicketTypeId] = useState('');
  async function register() {
    setPending(true); setError(null);
    try { setResult(await reg.register(eventId, ticketTypeId ? { ticketTypeId } : {})); } catch (e) { setError(message(e)); } finally { setPending(false); }
  }
  async function report() {
    const reason = window.prompt('What is wrong with this event? An admin will review it.')?.trim();
    if (!reason) return;
    setError(null);
    try { await admin.fileReport({ targetType: 'event', targetId: eventId, reason }); setReported(true); } catch (e) { setError(message(e)); }
  }
  if (state.status === 'loading') return <LoadingState />;
  if (state.status === 'error') return <ErrorState title="Could not load the event" message={state.error.message} />;
  const e = state.data;
  const elig = e.eligibility;
  return (
    <div>
      {e.posterUrl && <img className="cep-poster" src={e.posterUrl} alt={`${e.title} poster`} />}
      <p className="cep-eyebrow">{e.category}</p>
      <h1>{e.title}</h1>
      <p><strong>{when(e)}</strong>{e.venueName && <> · {e.venueName}</>}{e.venueAddress && <>, {e.venueAddress}</>}</p>
      {e.status === 'cancelled' && <ErrorState title="This event was cancelled" message="Registrations are closed and tickets are no longer valid." />}
      <p style={{ whiteSpace: 'pre-line' }}>{e.description}</p>
      <Announcements eventId={eventId} />
      {session && (e.status === 'published' || e.status === 'completed') && <AssistantChat eventId={eventId} />}
      {e.schedule.length > 0 && (
        <Card title="Schedule">
          <ul>{e.schedule.map((s, i) => <li key={i}><strong>{s.title}</strong> · {when(s)}{s.venue ? ` · ${s.venue}` : ''}</li>)}</ul>
        </Card>
      )}
      {(e.ticketTypes.length > 0 || elig) && (
        <Card title="Tickets and eligibility">
          {e.ticketTypes.length > 0 && <ul>{e.ticketTypes.map((t) => <li key={t.id}>{t.name} · {t.capacity} seats{t.priceMinor ? ` · ${(t.priceMinor / 100).toFixed(2)}` : ' · free'}</li>)}</ul>}
          {elig?.departments?.length ? <p>Departments: {elig.departments.join(', ')}</p> : null}
          {elig?.yearsOfStudy?.length ? <p>Years of study: {elig.yearsOfStudy.join(', ')}</p> : null}
          {elig?.notes && <p>{elig.notes}</p>}
        </Card>
      )}
      {e.registrationClosesAt && <p>Registration closes {new Date(e.registrationClosesAt).toLocaleString()}</p>}
      {e.status === 'published' && !session && <p><Link className="cep-btn cep-btn-primary" to="/login" state={{ from: `/events/${eventId}` }}>Sign in to register</Link></p>}
      {e.status === 'published' && session && !result && e.ticketTypes.length > 1 && (
        <div className="cep-field">
          <label htmlFor="ticket-type">Ticket type</label>
          <select id="ticket-type" value={ticketTypeId} onChange={(ev) => setTicketTypeId(ev.target.value)}>
            <option value="" disabled>Choose a ticket type</option>
            {e.ticketTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      )}
      {e.status === 'published' && session && !result && <Button type="button" disabled={pending} onClick={() => void register()}>{pending ? 'Registering…' : 'Register'}</Button>}
      {error && <ErrorState title="Could not register" message={error} />}
      {result?.status === 'confirmed' && <p role="status">You are registered. Your ticket was emailed and is under <Link to="/tickets">My tickets</Link>.</p>}
      {session && !reported && <p><Button type="button" variant="ghost" onClick={() => void report()}>Report this event</Button></p>}
      {reported && <p role="status">Thanks. An admin will review your report.</p>}
      {session && e.status === 'published' && <EventRoom eventId={eventId} />}
      {result?.status === 'waitlisted' && <p role="status">The event is full. You are number {result.waitlistPosition} on the waitlist; your ticket is issued automatically if a seat opens. See <Link to="/tickets">My tickets</Link>.</p>}
    </div>
  );
}

function Qr({ token }: { token: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { void QRCode.toDataURL(token, { errorCorrectionLevel: 'M', margin: 2, width: 320 }).then(setSrc); }, [token]);
  return src ? <img src={src} alt="Ticket QR code" width={320} height={320} /> : <LoadingState label="Drawing QR code…" />;
}

function Ticket({ t }: { t: z.infer<typeof TicketSchema> }) {
  const [note, setNote] = useState<string | null>(null);
  async function resend() {
    setNote(null);
    try { await reg.resendTicket(t.id); setNote('Sent. Check your inbox.'); } catch (e) { setNote(message(e)); }
  }
  return (
    <Card title={t.eventTitle ?? 'Ticket'}>
      <Qr token={t.qrToken} />
      <p>Home gate: <strong>{t.homeGate ? t.homeGate.name : 'not assigned yet'}</strong></p>
      <p>Valid until {new Date(t.expiresAt).toLocaleDateString()} · Ticket ID <code>{t.id}</code></p>
      {t.status === 'valid' && <Button type="button" variant="ghost" onClick={() => void resend()}>Email me this ticket again</Button>}
      {note && <p role="status">{note}</p>}
    </Card>
  );
}

export function MyTicketsPage() {
  const load = useCallback((signal: AbortSignal) => Promise.all([reg.listRegistrations(signal), reg.listTickets(signal)]), []);
  const { state, reload } = useAsync(load);
  const [error, setError] = useState<string | null>(null);
  async function cancel(id: string) {
    if (!window.confirm('Cancel this registration? Your ticket will stop working.')) return;
    setError(null);
    try { await reg.cancel(id); reload(); } catch (e) { setError(message(e)); }
  }
  if (state.status === 'loading') return <LoadingState />;
  if (state.status === 'error') return <ErrorState title="Could not load your tickets" message={state.error.message} onRetry={reload} />;
  const [regs, tickets] = state.data;
  const live = regs.filter((r) => r.status !== 'cancelled');
  return (
    <div>
      <h1>My tickets</h1>
      {error && <ErrorState title="Could not cancel" message={error} />}
      {live.length === 0 && <EmptyState title="No registrations yet" hint="Browse upcoming events to find one to join." />}
      {tickets.map((t) => <Ticket key={t.id} t={t} />)}
      {live.map((r) => (
        <p key={r.id}>
          <Link to={`/events/${r.eventId}`}>Event</Link> · {r.status === 'waitlisted' ? `waitlisted (position ${r.waitlistPosition ?? '?'})` : r.status}{' '}
          <Button variant="ghost" type="button" onClick={() => void cancel(r.id)}>Cancel registration</Button>
        </p>
      ))}
    </div>
  );
}

export function MyCertificatesPage() {
  const load = useCallback((signal: AbortSignal) => flow.listMyCertificates(signal), []);
  const { state, reload } = useAsync(load);
  return (
    <div>
      <h1>My certificates</h1>
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Could not load certificates" message={state.error.message} onRetry={reload} />}
      {state.status === 'success' && state.data.length === 0 && <EmptyState title="No certificates yet" />}
      {state.status === 'success' && state.data.map((c) => (
        <Card key={c.id} title={c.eventTitle ?? 'Attendance certificate'}>
          <p>Issued {new Date(c.issuedAt).toLocaleDateString()}</p>
          <p>Verify at <Link to={`/certificates/${encodeURIComponent(c.verificationCode)}`}>{`/certificates/${c.verificationCode}`}</Link></p>
        </Card>
      ))}
    </div>
  );
}

/** Public: anyone with the code sees event, holder name and date. Never an email. */
export function VerifyCertificatePage() {
  const { code = '' } = useParams();
  const load = useCallback((signal: AbortSignal) => flow.verifyCertificate(code, signal), [code]);
  const { state } = useAsync(load);
  return (
    <div>
      <h1>Certificate check</h1>
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <ErrorState title="Not a valid certificate" message="No certificate matches this code." />}
      {state.status === 'success' && (
        <p role="status"><strong>Valid.</strong> {state.data.holderName} attended {state.data.eventTitle}. Issued {new Date(state.data.issuedAt).toLocaleDateString()}.</p>
      )}
    </div>
  );
}
