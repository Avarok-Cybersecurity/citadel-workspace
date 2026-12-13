/**
 * What a pairing QR code says: `citadel-pair:1:<base64url(code)>@<origin>`, where the code is a
 * version byte and a SHA3-256 digest (the SDK's `PairingCode`): 1 for a device's offer, 2 for a
 * sign-in window's, whose digest also commits to the app it signs in for. Either is the drop box key.
 * The offer itself is too large for a QR code, so it waits in the drop box under that digest.
 *
 * The origin is the site whose drop box holds the offer, and one site serves every workspace on it:
 * it does not say which workspace the new device will join. That is decided by the account of the
 * person who approves, whose sealed grant names its server. The approving page reads only its own
 * site's drop box: a code naming another origin is refused here, before anything is fetched.
 */
import { fromBase64Url } from '@/lib/passkey/bytes';

const PREFIX: string = 'citadel-pair:1:';
const CODE_VERSIONS: ReadonlySet<number> = new Set<number>([1, 2]);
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
  if (code === null || code.length !== 1 + DIGEST_LENGTH || !CODE_VERSIONS.has(code[0])) throw new PairingCodeRefusal('not-a-pairing-code');
  if (origin !== ownOrigin) throw new PairingCodeRefusal('other-workspace');
  return { qrText, digestHex: hex(code.subarray(1)), origin };
}
