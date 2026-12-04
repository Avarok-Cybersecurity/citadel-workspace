import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PAIRING_COPY } from '@/lib/device-pairing/pairing-copy';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { PairingStopNotice } from './PairingStopNotice';
import type { ApproveState } from '@/lib/device-pairing/approve-flow';
import { LastDeviceWarning } from './LastDeviceWarning';
import { QrScanner } from './QrScanner';
import { ShortCodeCompare } from './ShortCodeCompare';
import { useApproveFlow, type ApproveView } from './use-approve-flow';
import type { PairingPorts } from './pairing-ports';

type Handover = 'not-asked' | 'confirming' | 'done' | { failed: string };

const Busy = ({ text }: { text: string }): JSX.Element => (
  <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />{text}</p>
);

function Step({ ports, view, handover, onHandover, handed, onAgain, onClose }: {
  ports: PairingPorts; view: ApproveView; handover: boolean; onHandover: () => void; handed: Handover; onAgain: () => void; onClose: () => void;
}): JSX.Element {
  const s: ApproveState = view.state;
  switch (s.step) {
    case 'scanning': return <QrScanner ports={ports} onCode={view.scan} />;
    case 'fetching': return <Busy text={PAIRING_COPY.reading} />;
    case 'comparing': return <ShortCodeCompare shortCode={s.shortCode} detail={PAIRING_COPY.asking(s.deviceLabel)} onAnswer={view.answer} busy={false} />;
    case 'sealing': return <Busy text={PAIRING_COPY.sealing} />;
    case 'sent':
      if (!handover) return <p role="status" className="text-sm" data-testid="pairing-approved">{PAIRING_COPY.approved}</p>;
      if (handed === 'done') return <p role="status" className="text-sm" data-testid="pairing-handed-over">{PAIRING_COPY.handedOver}</p>;
      return (
        <div className="space-y-3" data-testid="pairing-approved">
          <p className="text-sm">{PAIRING_COPY.handoverWait}</p>
          {typeof handed === 'object' && (
            <RecoveryNotice recovery={recovery('devices.handover.failed', { retry: async (): Promise<void> => { onHandover(); } })} message={handed.failed} />
          )}
          <Button type="button" className="min-h-[44px] w-full" disabled={handed === 'confirming'} onClick={onHandover} data-testid="pairing-handover-done">
            {PAIRING_COPY.handoverConfirm}
          </Button>
        </div>
      );
    case 'stopped':
      return <PairingStopNotice stop={s.stop} detail={s.detail} again={onAgain} dismiss={onClose} />;
  }
}

/**
 * Settings -> Security -> Add a device, on the device that holds the identity. With `handover`,
 * the new device becomes the primary, and this one a certified device once it says so.
 */
export function AddDeviceDialog({ ports, cid, handover, open, onOpenChange }: {
  ports: PairingPorts; cid: bigint; handover: boolean; open: boolean; onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const view: ApproveView = useApproveFlow(ports, cid, handover);
  const [handed, setHanded] = useState<Handover>('not-asked');
  const s: ApproveState = view.state;
  const close = (next: boolean): void => {
    if (!next && s.step !== 'sent' && s.step !== 'stopped') view.cancel();
    if (!next) { view.restart(); setHanded('not-asked'); }
    onOpenChange(next);
  };
  const finishHandover = (): void => {
    if (s.step !== 'sent') return;
    setHanded('confirming');
    view.agent.handoverComplete(s.pairingId)
      .then(() => setHanded('done'))
      .catch((e: unknown) => setHanded({ failed: e instanceof Error ? e.message : String(e) }));
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-md" data-testid="add-device-dialog">
        <DialogHeader>
          <DialogTitle>{handover ? PAIRING_COPY.handoverTitle : PAIRING_COPY.addTitle}</DialogTitle>
          <DialogDescription>{PAIRING_COPY.addIntro}</DialogDescription>
        </DialogHeader>
        {handover && handed !== 'done' && <LastDeviceWarning title={null} body={PAIRING_COPY.handoverWarning} />}
        <Step ports={ports} view={view} handover={handover} onHandover={finishHandover} handed={handed}
          onAgain={() => { view.restart(); setHanded('not-asked'); }} onClose={() => close(false)} />
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" className="min-h-[44px]" onClick={() => close(false)}>
            {s.step === 'sent' || s.step === 'stopped' ? PAIRING_COPY.close : PAIRING_COPY.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
