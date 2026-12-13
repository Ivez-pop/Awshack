/**
 * Device keypair for signing sync batches; returns the base64 SPKI public key the API stores at enrolment.
 * shortcut: the private half is generated non-extractable and then dropped (batch signing is not used yet). Persist it in IndexedDB when it is.
 */
export async function generateDevicePublicKey(): Promise<string> {
  const kp = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki', kp.publicKey))));
}
