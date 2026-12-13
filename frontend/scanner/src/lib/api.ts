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
}

export function createScannerApi(baseUrl: string, getToken: () => string | null, doFetch: typeof fetch = fetch): ScannerApi {
  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await doFetch(new URL(path, baseUrl), {
        method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${getToken() ?? ''}` },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ScannerApiError(0, 'offline');
    }
    const json = (await res.json().catch(() => null)) as { data?: unknown; error?: { code?: string; message?: string } } | null;
    if (!res.ok) throw new ScannerApiError(res.status, json?.error?.message ?? `HTTP ${res.status}`, json?.error?.code);
    return json?.data;
  }
  return {
    submitScan: async (s) => gates.ScanOutcome.parse(await call('POST', '/v1/scans', s)),
    syncScans: async (scans) => gates.SyncScansResult.parse(await call('POST', '/v1/scans/sync', { scans })).outcomes,
    fetchKeys: async (eventId) => ticketing.VerificationKeysSchema.parse(await call('GET', `/v1/events/${eventId}/ticket-verification-keys`)).keys,
  };
}

export async function enrollDevice(baseUrl: string, body: z.infer<typeof gates.EnrollDeviceBody>, doFetch: typeof fetch = fetch) {
  const res = await doFetch(new URL('/v1/scanner-devices/enroll', baseUrl), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(gates.EnrollDeviceBody.parse(body)) });
  const json = (await res.json().catch(() => null)) as { data?: unknown; error?: { message?: string } } | null;
  if (!res.ok) throw new ScannerApiError(res.status, json?.error?.message ?? `HTTP ${res.status}`);
  return gates.DeviceCredentialSchema.parse(json?.data);
}
