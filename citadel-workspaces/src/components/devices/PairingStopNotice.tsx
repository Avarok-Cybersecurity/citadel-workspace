/**
 * A pairing that stopped, with its way out: start again, or, where trying again would end the same
 * way (the account's sign-in policy, an account already here, a site with no drop box), the
 * sentence that says what to do instead and an OK.
 */
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery, type Recovery } from '@/lib/recovery-route/recovery';
import { STOP_COPY } from '@/lib/device-pairing/pairing-copy';
import type { PairingStop } from '@/lib/device-pairing/flow-common';

const NO_USE_TRYING_AGAIN: ReadonlySet<PairingStop> = new Set(['policy-needs-key', 'signed-in-elsewhere', 'account-already-here', 'no-drop-box']);

export function PairingStopNotice({ stop, detail, again, dismiss }: {
  stop: PairingStop; detail: string; again: () => void; dismiss: () => void;
}): JSX.Element {
  const route: Recovery = NO_USE_TRYING_AGAIN.has(stop)
    ? recovery('devices.pairing.not-allowed', { dismiss })
    : recovery('devices.pairing.stopped', { retry: async (): Promise<void> => { again(); } });
  return (
    <div data-testid="pairing-stopped" data-stop={stop}>
      <RecoveryNotice recovery={route} message={stop === 'agent' ? `${STOP_COPY[stop]} ${detail}` : STOP_COPY[stop]} />
    </div>
  );
}
