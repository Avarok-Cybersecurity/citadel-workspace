/**
 * A pairing that stopped, with its way out: start again, or, where the account's sign-in policy
 * or its one live session forbids it, the sentence that says what to change and an OK.
 */
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery, type Recovery } from '@/lib/recovery-route/recovery';
import { STOP_COPY } from '@/lib/device-pairing/pairing-copy';
import type { PairingStop } from '@/lib/device-pairing/flow-common';

export function PairingStopNotice({ stop, detail, again, dismiss }: {
  stop: PairingStop; detail: string; again: () => void; dismiss: () => void;
}): JSX.Element {
  const route: Recovery = stop === 'policy-needs-key' || stop === 'signed-in-elsewhere'
    ? recovery('devices.pairing.not-allowed', { dismiss })
    : recovery('devices.pairing.stopped', { retry: async (): Promise<void> => { again(); } });
  return (
    <div data-testid="pairing-stopped" data-stop={stop}>
      <RecoveryNotice recovery={route} message={stop === 'agent' ? `${STOP_COPY[stop]} ${detail}` : STOP_COPY[stop]} />
    </div>
  );
}
