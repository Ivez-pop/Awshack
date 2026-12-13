import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, ErrorState, Field, LoadingState } from '@cep/ui';
import { createScannerApi, enrollDevice, ScannerApiError } from './lib/api';
import { startCamera } from './lib/camera';
import { generateDevicePublicKey } from './lib/device-key';
import { importKeys, ScanEngine } from './lib/engine';
import type { Disagreement, ScanView } from './lib/engine';
import { openScannerDb } from './lib/idb';
import { createRepeatFilter } from './lib/repeat-filter';
import { IdbLedger, IdbMeta, IdbScanQueue } from './lib/queue';

const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:3000';
interface Device { deviceId: string; deviceToken: string; gateId: string; eventId: string }
interface Keys { kid: string; publicKey: string }

const LABEL: Record<string, string> = {
  accepted: 'ADMIT', duplicate: 'ALREADY USED', expired: 'EXPIRED', wrong_event: 'WRONG EVENT', invalid_signature: 'INVALID TICKET',
  gate_full: 'GATE FULL', not_admitted: 'NOT INSIDE', unknown_ticket: 'UNKNOWN TICKET', revoked: 'REVOKED', wrong_gate: 'WRONG GATE',
};

function useScanner() {
  const [ready, setReady] = useState<null | { meta: IdbMeta; queue: IdbScanQueue; ledger: IdbLedger; device: Device | null; keys: Keys[]; revoked: string[]; allowed: string[]; refreshedAt: string | null }>(null);
  useEffect(() => {
    void (async () => {
      const db = await openScannerDb();
      const meta = new IdbMeta(db);
      setReady({ meta, queue: new IdbScanQueue(db), ledger: new IdbLedger(db), device: (await meta.get<Device>('device')) ?? null, keys: (await meta.get<Keys[]>('keys')) ?? [], revoked: (await meta.get<string[]>('revoked')) ?? [], allowed: (await meta.get<string[]>('allowedTypes')) ?? [], refreshedAt: (await meta.get<string>('refreshedAt')) ?? null });
    })();
  }, []);
  return ready;
}

function Enroll({ onDone }: { onDone: (d: Device) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(form: HTMLFormElement) {
    const v = Object.fromEntries(new FormData(form)) as { code: string; deviceName: string };
    setBusy(true); setError(null);
    try {
      onDone(await enrollDevice(apiBase, { code: v.code.trim(), deviceName: v.deviceName.trim(), devicePublicKey: await generateDevicePublicKey() }));
    } catch (e) { setError(e instanceof Error ? e.message : 'Enrolment failed'); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
      <h1>Enrol this device</h1>
      <Field label="Enrolment code" name="code" autoComplete="off" />
      <Field label="Device name" name="deviceName" />
      {error && <ErrorState title="Cannot enrol" message={error} />}
      <Button type="submit" disabled={busy}>{busy ? 'Enrolling…' : 'Enrol'}</Button>
    </form>
  );
}

function Gate({ device, ctx, onReset }: { device: Device; ctx: NonNullable<ReturnType<typeof useScanner>>; onReset: () => void }) {
  const [direction, setDirection] = useState<'entry' | 'exit'>('entry');
  const [last, setLast] = useState<(ScanView & { at: number }) | null>(null);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const [notes, setNotes] = useState<string[]>([]);
  const [camError, setCamError] = useState<string | null>(null);
  const [keys, setKeys] = useState<Keys[]>(ctx.keys);
  const [refreshedAt, setRefreshedAt] = useState<string | null>(ctx.refreshedAt);
  const revoked = useRef<ReadonlySet<string>>(new Set(ctx.revoked));
  const allowed = useRef<readonly string[]>(ctx.allowed);
  const video = useRef<HTMLVideoElement>(null);
  const repeat = useRef(createRepeatFilter());
  const dirRef = useRef(direction);
  dirRef.current = direction;

  // Keys live in a ref so a key refresh never rebuilds the engine (that changed sync/onCode and restarted the camera).
  const cryptoKeys = useRef<Record<string, CryptoKey>>({});
  useEffect(() => { void importKeys(keys).then((k) => { cryptoKeys.current = k; }); }, [keys]);
  const engine = useMemo(() => {
    const api = createScannerApi(apiBase, () => device.deviceToken);
    return { api, e: new ScanEngine({ api, queue: ctx.queue, ledger: ctx.ledger, eventId: device.eventId, keys: () => cryptoKeys.current, revoked: () => revoked.current, allowedTypes: () => allowed.current }) };
  }, [device, ctx]);

  const refresh = useCallback(async () => setPending(await ctx.queue.count()), [ctx.queue]);
  const sync = useCallback(async () => {
    try {
      const snap = await engine.api.fetchSnapshot(device.eventId).catch(() => null);
      if (snap) {
        await Promise.all([ctx.meta.set('keys', snap.keys), ctx.meta.set('revoked', snap.revokedTicketIds), ctx.meta.set('allowedTypes', snap.allowedTicketTypeIds ?? []), ctx.meta.set('refreshedAt', snap.generatedAt)]);
        revoked.current = new Set(snap.revokedTicketIds);
        allowed.current = snap.allowedTicketTypeIds ?? [];
        setKeys((prev) => (JSON.stringify(prev) === JSON.stringify(snap.keys) ? prev : snap.keys));
        setRefreshedAt(snap.generatedAt);
      }
      const r = await engine.e.sync();
      setOnline(!r.offline);
      if (r.disagreements.length) setNotes((n) => [...r.disagreements.map((d: Disagreement) => `Scan ${d.scanId.slice(0, 8)}: device said ${d.local}, server says ${d.server}`), ...n].slice(0, 20));
    } catch (e) { setNotes((n) => [e instanceof ScannerApiError && e.status === 401 ? 'Device was revoked or not recognised.' : String(e), ...n]); }
    await refresh();
  }, [engine, device.eventId, ctx.meta, refresh]);

  const onCode = useCallback(async (code: string) => {
    if (!repeat.current(code)) return; // the camera sees the same code many times a second; ignored reads touch neither the API nor the queue
    const now = Date.now();
    try {
      const r = await engine.e.scan(code, dirRef.current);
      setLast('error' in r ? null : { ...r, at: now });
      if ('error' in r) setNotes((n) => ['Not a ticket QR code.', ...n].slice(0, 20));
    } catch (e) { setNotes((n) => [String(e instanceof Error ? e.message : e), ...n].slice(0, 20)); }
    await refresh();
  }, [engine, refresh]);

  useEffect(() => { void refresh(); void sync(); }, [refresh, sync]);
  useEffect(() => {
    const up = () => { setOnline(true); void sync(); }, down = () => setOnline(false);
    addEventListener('online', up); addEventListener('offline', down);
    const t = setInterval(() => { if (navigator.onLine) void sync(); }, 30_000);
    return () => { removeEventListener('online', up); removeEventListener('offline', down); clearInterval(t); };
  }, [sync]);
  // Start the camera once per mounted screen. The latest onCode is read through a ref so re-renders never restart the stream.
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void startCamera(video.current!, (c) => void onCodeRef.current(c)).then((r) => { if ('error' in r) setCamError(r.error); else if (cancelled) r.stop(); else stop = r.stop; });
    return () => { cancelled = true; stop?.(); };
  }, []);

  return (
    <div>
      <h1>Gate scanner</h1>
      <p role="status">{online ? 'Online' : 'Offline: scans are saved on this device'} · {pending} waiting to sync · {keys.length ? 'keys loaded' : 'no verification keys yet (go online once)'} · {refreshedAt ? `revocation list from ${new Date(refreshedAt).toLocaleTimeString()}` : 'no revocation list yet'}</p>
      <div style={{ display: 'flex', gap: '.5rem' }}>
        <Button variant={direction === 'entry' ? 'primary' : 'ghost'} onClick={() => setDirection('entry')}>Entry</Button>
        <Button variant={direction === 'exit' ? 'primary' : 'ghost'} onClick={() => setDirection('exit')}>Exit</Button>
        <Button variant="ghost" onClick={() => void sync()}>Sync now</Button>
      </div>
      <video ref={video} muted style={{ width: '100%', maxHeight: 320, background: '#000', marginTop: '.5rem' }} />
      {camError && (
        <ErrorState title="Camera unavailable" message={camError === 'insecure_context' ? 'The camera needs HTTPS.' : camError === 'denied' ? 'Camera permission was denied.' : 'No camera found.'} />
      )}
      {last && (
        <div role="alert" style={{ padding: '1rem', margin: '.5rem 0', borderRadius: 8, color: '#fff', textAlign: 'center', fontSize: '1.5rem', background: last.result === 'accepted' ? '#137333' : '#b42318' }}>
          {LABEL[last.result] ?? last.result}
          <div style={{ fontSize: '.8rem' }}>{last.source === 'local' ? 'decided on this device (offline), server will re-check' : 'confirmed by server'}</div>
        </div>
      )}
      <ManualEntry onCode={(c) => void onCode(c)} />
      {notes.length > 0 && <Card title="Notices"><ul>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Card>}
      <p>Manual attendance by registration lookup is not available. Use “Paste ticket code” only for QR text that cannot be scanned.</p>
      <Button variant="ghost" onClick={onReset}>Remove this device</Button>
    </div>
  );
}

function ManualEntry({ onCode }: { onCode: (c: string) => void }) {
  const [v, setV] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onCode(v.trim()); setV(''); }}>
      <Field label="Paste ticket code" name="manual" value={v} onChange={(e) => setV(e.target.value)} autoComplete="off" />
      <Button type="submit" variant="ghost">Check</Button>
    </form>
  );
}

export function App() {
  const ctx = useScanner();
  const [device, setDevice] = useState<Device | null | undefined>(undefined);
  useEffect(() => { if (ctx) setDevice(ctx.device); }, [ctx]);
  if (!ctx || device === undefined) return <LoadingState />;
  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '1rem' }}>
      {device
        ? <Gate device={device} ctx={ctx} onReset={() => { void ctx.meta.clear('device').then(() => setDevice(null)); }} />
        : <Enroll onDone={(d) => { void ctx.meta.set('device', d).then(() => setDevice(d)); }} />}
    </main>
  );
}
