/**
 * What a pairing QR code says: `citadel-pair:1:<base64url(code)>@<origin>`, where the code is a
 * version byte (1) and the SHA3-256 digest of the new device's offer (the SDK's `PairingCode`).
 * The offer itself is too large for a QR code, so it waits in the drop box under that digest.
 *
 * The approving page reads only its own workspace's drop box: a code naming another origin is
 * refused here, before anything is fetched.
 */
import { fromBase64Url } from '@/lib/passkey/bytes';

const PREFIX: string = 'citadel-pair:1:';
const CODE_VERSION: number = 1;
const DIGEST_LENGTH: number = 32;

export interface PairingCode {
  /** The text as scanned: handed to the agent unchanged. */
  qrText: string;
  /** 64 lowercase hex characters: the drop box key. */
  digestHex: string;
  origin: string;
}

export type PairingCodeProblem = 'not-a-pairing-code' | 'other-workspace';

export class PairingCodeRefusal extends Error {
  readonly problem: PairingCodeProblem;
  constructor(problem: PairingCodeProblem) {
    super(problem);
    this.name = 'PairingCodeRefusal';
    this.problem = problem;
  }
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b: number): string => b.toString(16).padStart(2, '0')).join('');

/** The code `text` carries, when it is a pairing code for `ownOrigin`'s drop box. */
export function readPairingCode(text: string, ownOrigin: string): PairingCode {
  const qrText: string = text.trim();
  if (!qrText.startsWith(PREFIX)) throw new PairingCodeRefusal('not-a-pairing-code');
  const rest: string = qrText.slice(PREFIX.length);
  const at: number = rest.indexOf('@');
  if (at <= 0) throw new PairingCodeRefusal('not-a-pairing-code');
  const code: Uint8Array | null = fromBase64Url(rest.slice(0, at));
  const origin: string = rest.slice(at + 1);
  if (code === null || code.length !== 1 + DIGEST_LENGTH || code[0] !== CODE_VERSION) throw new PairingCodeRefusal('not-a-pairing-code');
  if (origin !== ownOrigin) throw new PairingCodeRefusal('other-workspace');
  return { qrText, digestHex: hex(code.subarray(1)), origin };
}
