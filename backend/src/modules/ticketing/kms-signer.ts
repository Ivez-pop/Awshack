import { GetPublicKeyCommand, KMSClient, SignCommand } from '@aws-sdk/client-kms';
import { importEd25519PublicKey } from '../../shared';
import type { CryptoKey } from '../../shared';
import type { TicketSigner } from './service';

/** Ed25519 SPKI DER = 12-byte prefix + 32-byte raw key. */
const rawFromSpki = (der: Uint8Array): Uint8Array<ArrayBuffer> => {
  if (der.length !== 44) throw new Error(`unexpected public key length ${der.length}; is the KMS key Ed25519?`);
  return Uint8Array.from(der.subarray(12));
};

/** Signs with an asymmetric Ed25519 KMS key. The private key never leaves KMS. Not exercised against real KMS in tests. */
export class KmsTicketSigner implements TicketSigner {
  readonly kid: string;
  private raw?: Promise<Uint8Array<ArrayBuffer>>;
  private key?: Promise<CryptoKey>;
  constructor(private readonly kms: KMSClient, private readonly keyId: string) {
    this.kid = keyId.split('/').pop()!; // key id or ARN -> key uuid
  }
  sign = async (data: Uint8Array) => {
    const r = await this.kms.send(new SignCommand({ KeyId: this.keyId, Message: data, MessageType: 'RAW', SigningAlgorithm: 'ED25519_SHA_512' }));
    if (!r.Signature) throw new Error('KMS returned no signature');
    return r.Signature;
  };
  publicKeyRaw() {
    return (this.raw ??= this.kms.send(new GetPublicKeyCommand({ KeyId: this.keyId })).then((r) => rawFromSpki(r.PublicKey!)));
  }
  /** Verification keys by kid, as CryptoKeys. */
  async verificationKeys(): Promise<Record<string, CryptoKey>> {
    this.key ??= this.publicKeyRaw().then(importEd25519PublicKey);
    return { [this.kid]: await this.key };
  }
}
