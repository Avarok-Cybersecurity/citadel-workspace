/**
 * A change of the VPN's settings with the question it may need first (lib/vpn/consent.ts): agreeing asks
 * the agent to record it, and only then is the change sent. Not agreeing sends nothing.
 */
import { useState } from 'react';
import type { VpnAction, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { agreeAction, consentDue, type ConsentSubject } from '@/lib/vpn/consent';
import type { VpnHeld } from './use-vpn';

/** What the dialog asks, what agreeing sends, and the settings saved after it; null: nothing is. */
export interface Asking { subject: ConsentSubject; agree: VpnAction; next: VpnSettings | null }

export interface VpnChange {
  asking: Asking | null;
  ask: (asking: Asking) => void;
  dismiss: () => void;
  save: (now: VpnView, next: VpnSettings) => void;
  /** Sends the act, then saves `next`, with whatever that still needs asked. */
  answer: (action: VpnAction, next: VpnSettings | null) => void;
  agree: () => void;
  recordsOff: () => void;
}

export function useVpnChange(held: VpnHeld, workspace: string): VpnChange {
  const [asking, setAsking] = useState<Asking | null>(null);
  const save = (now: VpnView, next: VpnSettings): void => {
    const subject: ConsentSubject | null = consentDue(now, next, workspace);
    setAsking(subject === null ? null : { subject, agree: agreeAction(subject), next });
    if (subject === null) held.update(next);
  };
  const answer = (action: VpnAction, next: VpnSettings | null): void => held.act(action, (now: VpnView | null): void => {
    if (now === null || next === null) setAsking(null); else save(now, next);
  });
  return {
    asking, save, answer, ask: setAsking,
    dismiss: (): void => setAsking(null),
    agree: (): void => { if (asking !== null) answer(asking.agree, asking.next); },
    recordsOff: (): void => { if (asking !== null) answer({ ChooseRecords: { choice: 'Off', agree_to: null } }, asking.next); },
  };
}
