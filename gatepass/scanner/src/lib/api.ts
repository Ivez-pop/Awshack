import type { z } from 'zod';
import * as gates from '@contracts/modules/gates/schemas';
import * as ticketing from '@contracts/modules/ticketing/schemas';

type ScanSubmission = z.infer<typeof gates.ScanSubmission>;
type ScanOutcome = z.infer<typeof gates.ScanOutcome>;

export class ScannerApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
  /** Network failure or server fault: the device may continue offline. 4xx (revoked device, bad request) must not be hidden. */
  get retryable() { return this.status === 0 || this.status >= 500; }
}

export interface ScannerApi {
  submitScan(s: ScanSubmission): Promise<ScanOutcome>;
  syncScans(scans: ScanSubmission[]): Promise<ScanOutcome[]>;
  fetchKeys(eventId: string): Promise<{ kid: string; publicKey: string }[]>;
  /** Everything a phone needs to judge tickets with no network: signing keys and the revoked ticket ids. Refreshed on every sync. */
  fetchSnapshot(eventId: string): Promise<OfflineSnapshot>;
}
export interface OfflineSnapshot { keys: { kid: string; publicKey: string }[]; revokedTicketIds: string[]; allowedTicketTypeIds?: string[]; generatedAt: string }

/** A request that outlives its timeout counts as offline, so a hung connection falls back to the local decision instead of freezing the door. */
export const DEFAULT_TIMEOUTS = { scanMs: 4000, syncMs: 20_000, readMs: 10_000 };

export function createScannerApi(baseUrl: string, getToken: () => string | null, doFetch: typeof fetch = fetch, timeouts = DEFAULT_TIMEOUTS): ScannerApi {
  async function call(method: string, path: string, body?: unknown, timeoutMs = timeouts.readMs): Promise<unknown> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Response;
    let json: { data?: unknown; error?: { code?: string; message?: string } } | null;
    try {
      res = await doFetch(new URL(path, baseUrl), {
        method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${getToken() ?? ''}` },
        body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal,
      });
      json = (await res.json().catch(() => null)) as typeof json;
    } catch {
      throw new ScannerApiError(0, 'offline');
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new ScannerApiError(res.status, json?.error?.message ?? `HTTP ${res.status}`, json?.error?.code);
    return json?.data;
  }
  return {
    submitScan: async (s) => gates.ScanOutcome.parse(await call('POST', '/v1/scans', s, timeouts.scanMs)),
    syncScans: async (scans) => gates.SyncScansResult.parse(await call('POST', '/v1/scans/sync', { scans }, timeouts.syncMs)).outcomes,
    fetchSnapshot: async (eventId) => {
      const s = ticketing.OfflineSnapshotSchema.parse(await call('GET', `/v1/events/${eventId}/offline-snapshot`));
      return { keys: s.keys.map((k) => ({ kid: k.kid, publicKey: k.publicKey })), revokedTicketIds: s.revokedTicketIds, allowedTicketTypeIds: s.allowedTicketTypeIds, generatedAt: s.generatedAt };
    },
    fetchKeys: async (eventId) => ticketing.VerificationKeysSchema.parse(await call('GET', `/v1/events/${eventId}/ticket-verification-keys`)).keys,
  };
}

export async function enrollDevice(baseUrl: string, body: z.infer<typeof gates.EnrollDeviceBody>, doFetch: typeof fetch = fetch) {
  const res = await doFetch(new URL('/v1/scanner-devices/enroll', baseUrl), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(gates.EnrollDeviceBody.parse(body)) });
  const json = (await res.json().catch(() => null)) as { data?: unknown; error?: { message?: string } } | null;
  if (!res.ok) throw new ScannerApiError(res.status, json?.error?.message ?? `HTTP ${res.status}`);
  return gates.DeviceCredentialSchema.parse(json?.data);
}
