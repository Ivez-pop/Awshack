// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Only the camera is replaced (it needs hardware); the scan screen, engine, queue, IndexedDB and HTTP client are the real code.
const camera = vi.hoisted(() => ({ startCamera: vi.fn(), emit: (_: string) => {} }));
vi.mock('../src/lib/camera', () => ({ startCamera: camera.startCamera, decodeFrame: () => null }));

import { App } from '../src/App';
import { openScannerDb } from '../src/lib/idb';
import { IdbMeta } from '../src/lib/queue';

const QR_A = 'qr-a.'.padEnd(40, 'a');
const QR_B = 'qr-b.'.padEnd(40, 'b');
const T0 = new Date('2026-03-14T09:00:00Z').getTime();

let posts: { qrToken: string; method: string }[];
let online: boolean;
const seenBefore = new Set<string>();

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); // only the clock: waitFor, IndexedDB and promises keep running
  vi.setSystemTime(T0);
  posts = []; online = true; seenBefore.clear();
  camera.startCamera.mockReset();
  camera.startCamera.mockImplementation(async (_v: unknown, onCode: (c: string) => void) => { camera.emit = onCode; return { stop: () => {} }; });
  vi.stubGlobal('fetch', async (url: URL | string, init?: RequestInit) => {
    if (!online) throw new TypeError('network down');
    if (String(url).includes('/v1/scans')) {
      const body = JSON.parse(String(init?.body)) as { scanId: string; qrToken: string; method: string };
      posts.push(body);
      const result = seenBefore.has(body.qrToken) ? 'duplicate' : 'accepted'; // what the real server does for a second entry
      seenBefore.add(body.qrToken);
      return new Response(JSON.stringify({ data: { scanId: body.scanId, result } }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: { keys: [] } }), { status: 200 });
  });
  const db = await openScannerDb();
  await new IdbMeta(db).set('device', { deviceId: 'd1', deviceToken: 'dev_x', gateId: 'g1', eventId: '4f7d2f0e-6a52-4a58-9a52-0a4e3a0f6a11' });
  // a clean queue between tests
  await new Promise<void>((res) => { const tx = db.transaction('scans', 'readwrite'); tx.objectStore('scans').clear(); tx.oncomplete = () => res(); });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Reads `code` every 125 ms (the camera's rate) for `ms` of fake time. */
const hold = async (code: string, ms: number) => {
  for (let elapsed = 0; elapsed <= ms; elapsed += 125) {
    await act(async () => { camera.emit(code); });
    vi.setSystemTime(Date.now() + 125);
  }
};
const away = (ms: number) => vi.setSystemTime(Date.now() + ms);
const ready = async () => { render(<App />); await screen.findByText('Gate scanner'); await waitFor(() => expect(camera.startCamera).toHaveBeenCalled()); };

describe('repeated reads of one QR', () => {
  it('shows ADMIT and keeps it while the code stays in view for 10 s: one API call, no "already used"', async () => {
    await ready();
    await hold(QR_A, 10_000);
    await screen.findByText('ADMIT');
    expect(posts).toHaveLength(1);
    expect(screen.queryByText('ALREADY USED')).toBeNull();
  });

  it('processes a different QR immediately', async () => {
    await ready();
    await hold(QR_A, 500);
    await act(async () => { camera.emit(QR_B); });
    await waitFor(() => expect(posts.map((p) => p.qrToken)).toEqual([QR_A, QR_B]));
  });

  it('a deliberate re-presentation after 3 s out of view is processed and shows ALREADY USED', async () => {
    await ready();
    await hold(QR_A, 1000);
    await screen.findByText('ADMIT');
    away(3000);
    await hold(QR_A, 250);
    await screen.findByText('ALREADY USED');
    expect(posts).toHaveLength(2);
  });

  it('a gap shorter than 3 s is still the same presentation', async () => {
    await ready();
    await hold(QR_A, 500);
    away(2500);
    await hold(QR_A, 250);
    await screen.findByText('ADMIT');
    expect(posts).toHaveLength(1);
  });

  it('offline: ignored reads add no offline record and make no request', async () => {
    online = false;
    await ready();
    await hold(QR_A, 5000);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/1 waiting to sync/));
    expect(posts).toHaveLength(0);
    const db = await openScannerDb();
    const count = await new Promise<number>((res) => { const r = db.transaction('scans').objectStore('scans').count(); r.onsuccess = () => res(r.result); });
    expect(count).toBe(1);
  });
});
