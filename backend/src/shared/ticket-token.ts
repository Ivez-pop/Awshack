// QR ticket tokens: "<base64url(payload JSON)>.<base64url(Ed25519 signature over the first segment)>".
// Asymmetric on purpose: scanners hold only public keys, so a stolen scanner cannot mint tickets.
// Uses WebCrypto only, so the same code runs on the API (Node) and in the scanner (browser).
// Revocation is NOT part of the token: it needs an online check or a synced revocation list.
import type { webcrypto } from 'node:crypto';

/** @types/node 22 declares no global CryptoKey; this type-only alias is erased at build time. */
export type CryptoKey = webcrypto.CryptoKey;

export interface TicketTokenPayload {
  v: 1;
  kid: string; // signing key id
  tid: string; // ticket id (UUID)
  eid: string; // event id
  tt: string; // ticket type id (offline wrong-gate checks)
  exp: number; // unix seconds
}

export type TicketTokenFailure = 'malformed' | 'unknown_key' | 'bad_signature' | 'expired' | 'wrong_event';
export type TicketTokenResult = { ok: true; payload: TicketTokenPayload } | { ok: false; reason: TicketTokenFailure };

/** Signs raw bytes. The production implementation calls AWS KMS Sign; the private key never leaves KMS. */
export type SignBytes = (data: Uint8Array<ArrayBuffer>) => Promise<Uint8Array>;

const enc = new TextEncoder();

const toB64u = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (s: string): Uint8Array<ArrayBuffer> => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('bad base64url');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

export async function signTicketToken(payload: TicketTokenPayload, sign: SignBytes): Promise<string> {
  const body = toB64u(enc.encode(JSON.stringify(payload)));
  const sig = await sign(enc.encode(body));
  return `${body}.${toB64u(sig)}`;
}

export const importEd25519PublicKey = (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', raw, 'Ed25519', true, ['verify']);

export interface VerifyOptions {
  /** Trusted public keys by kid. */
  keys: Readonly<Record<string, CryptoKey>>;
  nowSeconds: number;
  /** When set, tokens for other events are rejected. */
  expectedEventId?: string;
}

function parsePayload(segment: string): TicketTokenPayload | null {
  try {
    const p = JSON.parse(new TextDecoder().decode(fromB64u(segment))) as Partial<TicketTokenPayload>;
    const ok = p.v === 1 && [p.kid, p.tid, p.eid, p.tt].every((x) => typeof x === 'string' && x.length > 0)
      && typeof p.exp === 'number' && Number.isFinite(p.exp);
    return ok ? (p as TicketTokenPayload) : null;
  } catch {
    return null;
  }
}

export async function verifyTicketToken(token: string, opts: VerifyOptions): Promise<TicketTokenResult> {
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'malformed' };
  const [body, sigPart] = parts as [string, string];
  const payload = parsePayload(body);
  if (!payload) return { ok: false, reason: 'malformed' };
  const key = Object.hasOwn(opts.keys, payload.kid) ? opts.keys[payload.kid] : undefined;
  if (!key) return { ok: false, reason: 'unknown_key' };
  let sig: Uint8Array<ArrayBuffer>;
  try {
    sig = fromB64u(sigPart);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  const valid = await crypto.subtle.verify('Ed25519', key, sig, enc.encode(body));
  if (!valid) return { ok: false, reason: 'bad_signature' };
  if (payload.exp <= opts.nowSeconds) return { ok: false, reason: 'expired' };
  if (opts.expectedEventId && payload.eid !== opts.expectedEventId) return { ok: false, reason: 'wrong_event' };
  return { ok: true, payload };
}
