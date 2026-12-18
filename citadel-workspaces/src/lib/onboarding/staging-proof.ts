import { sha3_256 } from '@noble/hashes/sha3';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

/**
 * The staging password proof: on the staging deployment only, the human check at /create passes
 * for someone who knows the staging password, so post-deploy browser tests can create workspaces.
 *
 * The password never leaves this page. What is sent is `SHA3-256(password || salt)`, the token;
 * the staging Worker holds only `SHA3-256(token)` and compares the two (deploy/tenant-worker
 * control/staging-proof.mjs). The salt comes from the page (`citadel-staging-proof-salt`, which
 * only a staging Worker with the proof configured fills), so production offers no proof at all,
 * and its Worker would ignore one.
 *
 * Pure: no I/O, no storage. The caller holds the password in component state only.
 */

const SALT_HEX: RegExp = /^[0-9a-f]{64}$/;

/** Lowercase hex of SHA3-256(utf8(password) || salt), for a 32-byte salt given as 64 hex characters. */
export function stagingProofToken(password: string, saltHex: string): string {
  if (password === '') throw new Error('the staging password is empty');
  if (!SALT_HEX.test(saltHex)) throw new Error('the staging proof salt is not 64 lowercase hex characters');
  return bytesToHex(sha3_256(concatBytes(utf8ToBytes(password), hexToBytes(saltHex))));
}
