/** A certificate hash as the loopback WebTransport contract writes it: 64 lowercase hex. */
const CERT_HASH_HEX: RegExp = /^[0-9a-f]{64}$/;

export function isCertHashHex(text: string): boolean {
  return CERT_HASH_HEX.test(text);
}
