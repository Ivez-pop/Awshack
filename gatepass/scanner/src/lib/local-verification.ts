import { verifyTicketToken } from '@contracts/shared/ticket-token';
import type { TicketTokenPayload } from '@contracts/shared/ticket-token';
import type { SCAN_RESULTS } from '@contracts/shared/types';

type ScanResult = (typeof SCAN_RESULTS)[number];

export type LocalDecision =
  | { result: 'accepted'; payload: TicketTokenPayload }
  | { result: Exclude<ScanResult, 'accepted'> };

/**
 * Offline check of a QR token: signature, expiry and event, plus (in the engine) the gate's ticket-type allocation and the synced revocation list.
 * NOT covered here (documented in docs/security/SECURITY.md "Offline limits"): revocation after the last
 * sync, duplicate scans at other gates, and allocation changes since the last sync. The server re-checks everything on sync.
 */
export async function verifyLocally(token: string, ctx: { keys: Record<string, CryptoKey>; eventId: string; nowSeconds: number }): Promise<LocalDecision> {
  const r = await verifyTicketToken(token, { keys: ctx.keys, nowSeconds: ctx.nowSeconds, expectedEventId: ctx.eventId });
  if (r.ok) return { result: 'accepted', payload: r.payload };
  if (r.reason === 'expired') return { result: 'expired' };
  if (r.reason === 'wrong_event') return { result: 'wrong_event' };
  return { result: 'invalid_signature' }; // malformed, unknown key id and bad signature are indistinguishable to the operator
}
