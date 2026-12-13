import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { Button, Card, EmptyState, ErrorState, LoadingState } from '@cep/ui';
import type { RegistrationSchema, TicketSchema } from '@contracts/modules/ticketing/schemas';
import type { z } from 'zod';
import { api } from '../api';
import { gateFlowApi } from '../api/gate-flow';
import { registrationApi } from '../api/registrations';
import { useAsync } from '../api/use-async';

const reg = registrationApi(api);
const flow = gateFlowApi(api);
const message = (e: unknown) => (e instanceof Error ? e.message : 'Request failed');

export function EventPage() {
  const { eventId = '' } = useParams();
  const load = useCallback((signal: AbortSignal) => reg.getEvent(eventId, signal), [eventId]);
  const { state } = useAsync(load);
  const [result, setResult] = useState<z.infer<typeof RegistrationSchema> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function register() {
    setPending(true); setError(null);
    try { setResult(await reg.register(eventId)); } catch (e) { setError(message(e)); } finally { setPending(false); }
  }
  if (state.status === 'loading') return <LoadingState />;
  if (state.status === 'error') return <ErrorState title="Could not load the event" message={state.error.message} />;
  const e = state.data;
  return (
    <div>
      <h1>{e.title}</h1>
      <p>{e.description}</p>
      {e.venueName && <p>Venue: {e.venueName}</p>}
      {e.registrationClosesAt && <p>Registration closes {new Date(e.registrationClosesAt).toLocaleString()}</p>}
      {!result && <Button type="button" disabled={pending} onClick={() => void register()}>{pending ? 'Registering…' : 'Register'}</Button>}
      {error && <ErrorState title="Could not register" message={error} />}
      {result?.status === 'confirmed' && <p role="status">You are registered. Your ticket was emailed and is under <Link to="/tickets">My tickets</Link>.</p>}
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
  return (
    <Card title={t.eventTitle ?? 'Ticket'}>
      <Qr token={t.qrToken} />
      <p>Home gate: <strong>{t.homeGate ? t.homeGate.name : 'not assigned yet'}</strong></p>
      <p>Valid until {new Date(t.expiresAt).toLocaleDateString()} · Ticket ID <code>{t.id}</code></p>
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
      {live.length === 0 && <EmptyState title="No registrations yet" hint="Open an event link from an organiser to register." />}
      {tickets.map((t) => <Ticket key={t.id} t={t} />)}
      {live.map((r) => (
        <p key={r.id}>
          Event <code>{r.eventId}</code> · {r.status === 'waitlisted' ? `waitlisted (position ${r.waitlistPosition ?? '?'})` : r.status}{' '}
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
