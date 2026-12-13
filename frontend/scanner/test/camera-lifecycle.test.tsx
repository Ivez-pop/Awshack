// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The camera needs real hardware, so only startCamera is replaced; the scan screen, engine, IndexedDB and HTTP calls are the real code.
const camera = vi.hoisted(() => ({ startCamera: vi.fn(), stop: vi.fn() }));
vi.mock('../src/lib/camera', () => ({ startCamera: camera.startCamera, decodeFrame: () => null }));

import { App } from '../src/App';
import { openScannerDb } from '../src/lib/idb';
import { IdbMeta } from '../src/lib/queue';

const EVENT = '4f7d2f0e-6a52-4a58-9a52-0a4e3a0f6a11';
let keyFetches = 0;

beforeEach(async () => {
  camera.startCamera.mockReset();
  camera.stop.mockReset();
  camera.startCamera.mockImplementation(async () => ({ stop: camera.stop }));
  keyFetches = 0;
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', ((await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair).publicKey));
  // A fresh array on every call, exactly like a real response: this is what used to rebuild the engine on every sync.
  vi.stubGlobal('fetch', async (url: URL | string) => {
    if (String(url).includes('offline-snapshot')) {
      keyFetches++;
      return new Response(JSON.stringify({ data: { eventId: EVENT, generatedAt: '2026-03-14T09:00:00.000Z', revokedTicketIds: [], allowedTicketTypeIds: [], keys: [{ kid: 'k1', algorithm: 'Ed25519', publicKey: btoa(String.fromCharCode(...raw)), notAfter: null }] } }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: { outcomes: [] } }), { status: 200 });
  });
  const meta = new IdbMeta(await openScannerDb());
  await meta.set('device', { deviceId: 'd1', deviceToken: 'dev_x', gateId: 'g1', eventId: EVENT });
  await meta.clear('keys');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('scan screen camera lifecycle', () => {
  it('starts the camera once across re-renders, state changes and syncs, and stops it only on unmount', async () => {
    const { rerender, unmount } = render(<App />);
    await screen.findByText('Gate scanner');
    await waitFor(() => expect(camera.startCamera).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(keyFetches).toBe(1)); // mount sync fetched keys and updated state

    fireEvent.click(screen.getByText('Exit'));
    fireEvent.click(screen.getByText('Entry'));
    fireEvent.click(screen.getByText('Sync now'));
    await waitFor(() => expect(keyFetches).toBe(2));
    rerender(<App />);
    await new Promise((r) => setTimeout(r, 100)); // let any runaway effect loop show itself

    expect(keyFetches).toBe(2); // the key refresh must not re-trigger sync
    expect(camera.startCamera).toHaveBeenCalledTimes(1);
    expect(camera.stop).not.toHaveBeenCalled();

    unmount();
    expect(camera.stop).toHaveBeenCalledTimes(1);
  });

  it('stops a stream that finishes starting after the screen was already closed', async () => {
    let finish!: (r: { stop: () => void }) => void;
    camera.startCamera.mockImplementation(() => new Promise((res) => { finish = res; }));
    const { unmount } = render(<App />);
    await screen.findByText('Gate scanner');
    await waitFor(() => expect(camera.startCamera).toHaveBeenCalledTimes(1));
    unmount();
    expect(camera.stop).not.toHaveBeenCalled();
    finish({ stop: camera.stop });
    await waitFor(() => expect(camera.stop).toHaveBeenCalledTimes(1));
  });
});
