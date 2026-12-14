/**
 * The chat header's one security chip: encryption and identity in one place. Colour carries one
 * meaning each: green is safe, neutral invites a check, red asks you to act. Before the agent has
 * answered (or where identity is not wired up) it says only what is always true: encrypted.
 */
import { IDENTITY_COPY, type IdentityMarkKind } from '@/lib/peer-identity/identity-copy';

export type SecurityTone = 'safe' | 'neutral' | 'alert';
export type SecurityIcon = 'lock' | 'warning';

export interface SecurityChipState {
  tone: SecurityTone;
  icon: SecurityIcon;
  /** The words on the chip. */
  label: string;
  /** The full sentence, its accessible name. */
  name: string;
}

const TONE: Readonly<Record<IdentityMarkKind, SecurityTone>> = { verified: 'safe', unverified: 'neutral', changed: 'alert' };

export function securityChipOf(kind: IdentityMarkKind | null): SecurityChipState {
  if (kind === null) return { tone: 'neutral', icon: 'lock', label: IDENTITY_COPY.encryptedOnly, name: IDENTITY_COPY.encryptedOnly };
  return { tone: TONE[kind], icon: kind === 'changed' ? 'warning' : 'lock', label: IDENTITY_COPY.chip[kind], name: IDENTITY_COPY.chipName[kind] };
}

/** What the screen reader hears while the peer types; the pill itself is decoration. */
export function typingAnnouncement(peerName: string, typing: boolean): string {
  return typing ? `${peerName} is typing` : '';
}
