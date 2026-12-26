import { useMemo, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import type { Joined } from '@/lib/device-pairing/pairing-agent';
import { connectionManager } from '@/lib/connection';
import type { SessionSecuritySettings } from '@/lib/security-utils';
import { activateSession } from '@/components/sign-in/activate-session';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { browserPairingPorts } from './browser-pairing-ports';
import { AddingHeldAccount } from './AddingHeldAccount';
import { askAgentAccounts } from '@/lib/accounts/agent-accounts';
import { SignInWithDevice } from './SignInWithDevice';
import { defaultDeviceLabel } from '@/components/sign-in/default-key-label';
import type { PairingPorts } from './pairing-ports';

/** The sign-in card's "Sign in with another device": pair, then finish as any sign-in does. */
export function LoginWithDevice({ securitySettings, onNext, onBack }: {
  securitySettings: SessionSecuritySettings; onNext: (connectionId: string) => void; onBack: () => void;
}): JSX.Element {
  const ports: PairingPorts = useMemo(browserPairingPorts, []);
  const [failed, setFailed] = useState<{ joined: Joined; message: string } | null>(null);
  const joined = async (j: Joined): Promise<void> => {
    setFailed(null);
    try {
      const { serverAddress } = await activateSession(j.cid, j.username, securitySettings, undefined);
      await connectionManager.noteDeviceKey(j.username, serverAddress);
      onNext(j.cid.toString());
    } catch (e: unknown) {
      setFailed({ joined: j, message: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <Card className="bg-background border-border shadow-2xl shadow-black/40 w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto">
      <CardContent className="pt-6 space-y-3">
        <AddingHeldAccount accounts={askAgentAccounts} onBack={onBack}>
          <SignInWithDevice ports={ports} securitySettings={securitySettings} initialLabel={defaultDeviceLabel(navigator.userAgent)} onJoined={(j: Joined) => { void joined(j); }} onBack={onBack} />
        </AddingHeldAccount>
        {failed !== null && (
          <RecoveryNotice recovery={recovery('devices.sign-in.failed', { retry: () => joined(failed.joined) })} message={failed.message} />
        )}
      </CardContent>
    </Card>
  );
}
