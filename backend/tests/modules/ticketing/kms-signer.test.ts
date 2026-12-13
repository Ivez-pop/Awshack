import { describe, expect, it } from 'vitest';
import type { KMSClient } from '@aws-sdk/client-kms';
import { KmsTicketSigner } from '../../../src/modules/ticketing/kms-signer';

// A fake KMS client: checks that we send the requests KMS expects. It cannot prove behaviour of real KMS.
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
function fake(sent: unknown[]) {
  return { send: async (cmd: { constructor: { name: string }; input: unknown }) => {
    sent.push({ name: cmd.constructor.name, input: cmd.input });
    return cmd.constructor.name === 'SignCommand' ? { Signature: new Uint8Array(64).fill(7) } : { PublicKey: Buffer.concat([SPKI_PREFIX, Buffer.alloc(32, 9)]) };
  } } as unknown as KMSClient;
}

describe('KmsTicketSigner (request shape only)', () => {
  it('signs raw bytes with ED25519_SHA_512 and derives kid from an ARN', async () => {
    const sent: any[] = [];
    const s = new KmsTicketSigner(fake(sent), 'arn:aws:kms:us-east-1:111122223333:key/abcd-1234');
    expect(s.kid).toBe('abcd-1234');
    expect((await s.sign(new Uint8Array([1, 2]))).length).toBe(64);
    expect(sent[0].input).toMatchObject({ MessageType: 'RAW', SigningAlgorithm: 'ED25519_SHA_512' });
  });
  it('extracts the 32-byte raw key from SPKI and caches the lookup', async () => {
    const sent: any[] = [];
    const s = new KmsTicketSigner(fake(sent), 'abcd-1234');
    expect(Buffer.from(await s.publicKeyRaw())).toEqual(Buffer.alloc(32, 9));
    await s.publicKeyRaw();
    expect(sent.filter((x) => x.name === 'GetPublicKeyCommand')).toHaveLength(1);
  });
  it('refuses a key that is not Ed25519', async () => {
    const bad = { send: async () => ({ PublicKey: new Uint8Array(91) }) } as unknown as KMSClient;
    await expect(new KmsTicketSigner(bad, 'k').publicKeyRaw()).rejects.toThrow(/Ed25519/);
  });
});
