import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PAIRING_COPY } from '@/lib/device-pairing/pairing-copy';
import { PairingStopNotice } from './PairingStopNotice';
import type { JoinState } from '@/lib/device-pairing/join-flow';
import type { Joined } from '@/lib/device-pairing/pairing-agent';
import type { SessionSecuritySettings } from '@/lib/security-utils';
import { QrCodeCanvas } from './QrCodeCanvas';
import { ShortCodeCompare } from './ShortCodeCompare';
import { useJoinFlow, type JoinView } from './use-join-flow';
import type { PairingPorts } from './pairing-ports';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';

const Busy = ({ text }: { text: string }): JSX.Element => (
  <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />{text}</p>
);

function CodeAsText({ text }: { text: string }): JSX.Element {
  const [copied, setCopied] = useState<boolean>(false);
  return (
    <div className="flex gap-2">
      <Input {...WRITING_ASSISTANT_OPT_OUT} readOnly value={text} aria-label={PAIRING_COPY.joinCopyText} className="font-mono text-xs min-h-[44px]" data-testid="pairing-code-text" />
      <Button type="button" variant="outline" className="min-h-[44px] shrink-0"
        onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => setCopied(false)); }}>
        {copied ? PAIRING_COPY.joinCopied : PAIRING_COPY.joinCopy}
      </Button>
    </div>
  );
}

function Step({ state, view, onBack }: { state: JoinState; view: JoinView; onBack: () => void }): JSX.Element {
  switch (state.step) {
    case 'starting': return <Busy text={PAIRING_COPY.joinStarting} />;
    case 'showing':
      return (
        <div className="space-y-3">
          <p className="text-sm">{PAIRING_COPY.joinScan}</p>
          <QrCodeCanvas text={state.qrText} label={PAIRING_COPY.joinQrLabel} />
          <details className="text-sm">
            <summary className="cursor-pointer min-h-[44px] flex items-center">{PAIRING_COPY.joinCopyText}</summary>
            <CodeAsText text={state.qrText} />
          </details>
          <Busy text={PAIRING_COPY.joinWaitingScan} />
        </div>
      );
    case 'comparing': return <ShortCodeCompare shortCode={state.shortCode} detail={null} onAnswer={view.answer} busy={view.answering} />;
    case 'waiting': return <Busy text={PAIRING_COPY.joinWaitingGrant} />;
    case 'signing-in': return <Busy text={PAIRING_COPY.joinSigningIn} />;
    case 'joined': return <Busy text={PAIRING_COPY.joinSigningIn} />;
    case 'stopped':
      return <PairingStopNotice stop={state.stop} detail={state.detail} again={view.reset} dismiss={() => { view.reset(); onBack(); }} />;
  }
}

/** The sign-in screen's "Sign in with another device": this device asks one that is signed in. */
/** `initialLabel`: the name offered for this device, which the person may change. */
export function SignInWithDevice({ ports, securitySettings, initialLabel, onJoined, onBack }: {
  ports: PairingPorts; securitySettings: SessionSecuritySettings; initialLabel: string; onJoined: (joined: Joined) => void; onBack: () => void;
}): JSX.Element {
  const view: JoinView = useJoinFlow(ports, securitySettings, onJoined);
  const [label, setLabel] = useState<string>(initialLabel);
  return (
    <section className="space-y-4" aria-labelledby="sign-in-with-device-title" data-testid="sign-in-with-device" data-step={view.state?.step ?? 'naming'}>
      <h2 id="sign-in-with-device-title" className="text-lg font-semibold">{PAIRING_COPY.joinTitle}</h2>
      {view.state === null ? (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); view.start(label.trim()); }}>
          <Label htmlFor="pairing-device-label" className="text-sm font-medium">{PAIRING_COPY.joinLabel}</Label>
          <Input id="pairing-device-label" value={label} maxLength={64} className="min-h-[44px]" aria-describedby="pairing-device-label-hint"
            onChange={(e) => setLabel(e.target.value)} data-testid="pairing-device-label" />
          <p id="pairing-device-label-hint" className="text-xs text-muted-foreground">{PAIRING_COPY.joinLabelHint}</p>
          <Button type="submit" className="min-h-[44px] w-full" disabled={!label.trim()} data-testid="pairing-show-code">{PAIRING_COPY.joinStart}</Button>
        </form>
      ) : <Step state={view.state} view={view} onBack={onBack} />}
      <Button type="button" variant="link" className="min-h-[44px] w-full" onClick={() => { view.reset(); onBack(); }}>{PAIRING_COPY.joinBack}</Button>
    </section>
  );
}
