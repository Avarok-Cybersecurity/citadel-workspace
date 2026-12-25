import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { KEPT_COPY, PAIRING_COPY, STOP_COPY } from '@/lib/device-pairing/pairing-copy';
import type { PairingStop } from '@/lib/device-pairing/flow-common';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { PairingStopNotice } from './PairingStopNotice';
import type { ApproveState } from '@/lib/device-pairing/approve-flow';
import { ConfirmItsYou } from '@/components/sign-in/ConfirmItsYou';
import { LastDeviceWarning } from './LastDeviceWarning';
import { QrScanner } from './QrScanner';
import { ShortCodeCompare } from './ShortCodeCompare';
import { useApproveFlow, type ApproveView } from './use-approve-flow';
import type { PairingPorts } from './pairing-ports';

const Busy = ({ text }: { text: string }): JSX.Element => (
  <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />{text}</p>
);

/** A handover that ended with the root still here, and why, in words a person can act on. */
function KeptNotice({ stop, again }: { stop: PairingStop; again: () => void }): JSX.Element {
  const words: string = stop === 'proof-refused' ? STOP_COPY['proof-refused'] : stop === 'expired' ? KEPT_COPY.expired : KEPT_COPY.other;
  return (
    <div className="space-y-2" data-testid="pairing-handover-kept" data-stop={stop}>
      <p className="text-sm font-medium">{PAIRING_COPY.handoverKeptTitle}</p>
      <RecoveryNotice recovery={recovery('devices.handover.failed', { retry: async (): Promise<void> => { again(); } })} message={words} />
    </div>
  );
}

function Step({ ports, username, view, onAgain, onClose }: {
  ports: PairingPorts; username: string; view: ApproveView; onAgain: () => void; onClose: () => void;
}): JSX.Element {
  const s: ApproveState = view.state;
  switch (s.step) {
    case 'scanning': return <QrScanner ports={ports} onCode={view.scan} />;
    case 'fetching': return <Busy text={PAIRING_COPY.reading} />;
    case 'comparing': return <ShortCodeCompare shortCode={s.shortCode} detail={s.signInWindow === null ? PAIRING_COPY.asking(s.deviceLabel) : PAIRING_COPY.signsInWindow(s.signInWindow)} onAnswer={view.answer} busy={view.answering} />;
    case 'sign-in-needed':
      return (
        <ConfirmItsYou username={username} why={s.compared?.signInWindow ? PAIRING_COPY.signInWhyWindow : PAIRING_COPY.signInWhy} submitLabel={PAIRING_COPY.signInConfirm} confirm={view.signIn}
          others={(busy: boolean) => s.compared !== null && (
            <Button type="button" variant="outline" className="min-h-[44px]" disabled={busy} onClick={view.backToDigits} data-testid="pairing-back-to-digits">{PAIRING_COPY.signInBack}</Button>
          )} />
      );
    case 'sealing': return <Busy text={PAIRING_COPY.sealing} />;
    case 'sent': return <p role="status" className="text-sm" data-testid="pairing-approved">{PAIRING_COPY.approved}</p>;
    case 'awaiting-proof':
      return (
        <div className="space-y-2" data-testid="pairing-awaiting-proof">
          <Busy text={PAIRING_COPY.handoverWait} />
          <p className="text-sm text-muted-foreground">{PAIRING_COPY.handoverWaitNote}</p>
        </div>
      );
    case 'handed-over': return <p role="status" className="text-sm" data-testid="pairing-handed-over">{PAIRING_COPY.handedOver}</p>;
    case 'kept': return <KeptNotice stop={s.stop} again={onAgain} />;
    case 'stopped':
      return <PairingStopNotice stop={s.stop} detail={s.detail} again={onAgain} dismiss={onClose} />;
  }
}

const SETTLED: ReadonlySet<ApproveState['step']> = new Set(['sent', 'handed-over', 'kept', 'stopped']);

/**
 * Settings -> Security -> Add a device, on the device that holds the identity. With `handover`,
 * the new device becomes the primary, and this one a certified device once the new one proves it.
 */
export function AddDeviceDialog({ ports, cid, username, handover, open, onOpenChange }: {
  ports: PairingPorts; cid: bigint; username: string; handover: boolean; open: boolean; onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const view: ApproveView = useApproveFlow(ports, cid, handover);
  const s: ApproveState = view.state;
  // A sign-in window is never handed the identity (the agent refuses), so nothing of a handover shows for one.
  const handingOver: boolean = handover && !(s.step === 'comparing' && s.signInWindow !== null);
  const close = (next: boolean): void => {
    if (!next && !SETTLED.has(s.step)) view.cancel();
    if (!next) view.restart();
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-md" data-testid="add-device-dialog">
        <DialogHeader>
          <DialogTitle>{handingOver ? PAIRING_COPY.handoverTitle : PAIRING_COPY.addTitle}</DialogTitle>
          <DialogDescription>{PAIRING_COPY.addIntro}</DialogDescription>
        </DialogHeader>
        {handingOver && s.step !== 'handed-over' && <LastDeviceWarning title={null} body={PAIRING_COPY.handoverWarning} />}
        <Step ports={ports} username={username} view={view} onAgain={view.restart} onClose={() => close(false)} />
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" className="min-h-[44px]" onClick={() => close(false)}>
            {SETTLED.has(s.step) ? PAIRING_COPY.close : PAIRING_COPY.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
