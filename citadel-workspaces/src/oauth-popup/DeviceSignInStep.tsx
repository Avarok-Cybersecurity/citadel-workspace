/**
 * "Sign in with another device" in the pop-up: the main sign-in's own SignInWithDevice (code,
 * six digits, wait for approval), on this window's in-memory agent (consent-pairing.ts). Once
 * paired, Continue signs in afresh with the enrolled key: the human check applies to it as to a
 * typed sign-in, and the consent attempt is opened before it (consent-flow.ts).
 */
import { useEffect, useRef, useState } from 'react';
import { AdmissionCheck } from '@/components/admission/AdmissionCheck';
import { useAdmissionGate, type AdmissionGate } from '@/components/admission/useAdmissionGate';
import { SignInWithDevice } from '@/components/devices/SignInWithDevice';
import { PairingStopNotice } from '@/components/devices/PairingStopNotice';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { Button } from '@/components/ui/button';
import { ADMISSION_ACTION } from '@/lib/admission/copy';
import type { Joined } from '@/lib/device-pairing/pairing-agent';
import { recovery } from '@/lib/recovery-route/recovery';
import { getDefaultSecuritySettings, type SessionSecuritySettings } from '@/lib/security-utils';
import type { DeviceKeyCredentials } from './consent-backend';
import type { ConsentPairing } from './consent-pairing';
import type { SignInFailure } from './consent-state';

export interface DeviceSignInStepProps {
  readonly serverAddress: string;
  /** Null where this page has no drop box it may use: the person is told so and sent back. */
  readonly pairing: ConsentPairing | null;
  readonly busy: boolean;
  readonly error: SignInFailure | null;
  readonly onSubmit: (credentials: DeviceKeyCredentials) => void;
  /** Back to the password form. */
  readonly onBack: () => void;
}

/** As the pop-up's own Connect sends them (consent-agent-wire.ts). */
const SETTINGS: SessionSecuritySettings = getDefaultSecuritySettings();

function Paired({ joined, serverAddress, busy, error: lastError, onSubmit }: Omit<DeviceSignInStepProps, 'pairing' | 'onBack'> & { readonly joined: Joined }): JSX.Element {
  // Only this step's own attempts: the password form's failure (no such account) is what led here.
  const [tried, setTried] = useState<boolean>(false);
  const error: SignInFailure | null = tried ? lastError : null;
  const gate: AdmissionGate = useAdmissionGate(ADMISSION_ACTION.signIn, { serverAddress, reauth: false, accountNamed: true });
  const settle: React.MutableRefObject<AdmissionGate['settle']> = useRef<AdmissionGate['settle']>(gate.settle);
  settle.current = gate.settle;
  // settle's boolean says whether the error was an admission refusal; error.admission always is one
  // (typed AdmissionRefusal), so it is always true here and the check draws the refusal.
  useEffect((): void => { if (error?.admission) settle.current(error.admission); }, [error]);
  const send = (): void => {
    const admissionToken: string | null | 'missing' = gate.take();
    if (admissionToken === 'missing') return;
    setTried(true);
    onSubmit({ username: joined.username, joinedCid: joined.cid, admissionToken });
  };
  return (
    <div className="flex flex-col gap-[12px]" aria-busy={busy} data-testid="consent-device-paired">
      <div className="text-center">
        <h2 className="text-[17px] font-semibold">Your other device approved this window</h2>
        <p className="mt-[6px] text-[13px] leading-[1.5] text-muted-foreground">
          Continue as <strong className="font-medium text-foreground [overflow-wrap:anywhere]">{joined.username}</strong>. This window forgets the sign-in when it closes.
        </p>
      </div>
      <AdmissionCheck gate={gate} />
      {error !== null && error.admission === null && (
        <RecoveryNotice className="rounded-[10px] border border-destructive/40 bg-destructive/10 px-[12px] py-[8px] text-[13px]"
          recovery={recovery('devices.sign-in.failed', { retry: async (): Promise<void> => { send(); } })}
          message={<span className="text-destructive-emphasis">{error.message}</span>} />
      )}
      <Button type="button" className="h-[46px] rounded-[11px] text-[15px] font-semibold" disabled={busy || (gate.visible && !gate.ready)}
        onClick={send} data-testid="consent-device-continue">
        {busy ? 'Signing in…' : 'Continue'}
      </Button>
    </div>
  );
}

export function DeviceSignInStep({ pairing, onBack, ...rest }: DeviceSignInStepProps): JSX.Element {
  const [joined, setJoined] = useState<Joined | null>(null);
  if (pairing === null) {
    return <PairingStopNotice stop="no-drop-box" detail="this page names no drop box" again={onBack} dismiss={onBack} />;
  }
  if (joined !== null) return <Paired joined={joined} {...rest} />;
  return <SignInWithDevice ports={pairing.ports} securitySettings={SETTINGS} initialLabel={pairing.deviceLabel} onJoined={setJoined} onBack={onBack} />;
}
