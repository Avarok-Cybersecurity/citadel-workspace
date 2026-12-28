import { useState } from 'react';
import { MonitorSmartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { AccountDevice, DeviceStanding } from '@/lib/device-pairing/account-devices';
import { PAIRING_COPY } from '@/lib/device-pairing/pairing-copy';
import { AddDeviceDialog } from './AddDeviceDialog';
import { LastDeviceWarning } from './LastDeviceWarning';
import { useAccountDevices, type AccountDevicesView } from './use-account-devices';
import type { PairingPorts } from './pairing-ports';

function standingLine(s: DeviceStanding): string {
  switch (s.role) {
    case 'Primary': return PAIRING_COPY.primaryHere;
    case 'Certified': return PAIRING_COPY.certifiedHere;
    case 'SignInWindow': return PAIRING_COPY.signInWindowHere;
    case 'Revoked': return PAIRING_COPY.revokedHere;
  }
}

/** Settings -> Security -> Your devices: this device's part, the others, adding and removing. */
export function DevicesSection({ ports, cid, username }: { ports: PairingPorts; cid: bigint; username: string }): JSX.Element {
  const d: AccountDevicesView = useAccountDevices(ports, cid);
  const [adding, setAdding] = useState<'add' | 'handover' | null>(null);
  const [removing, setRemoving] = useState<AccountDevice | null>(null);
  const primary: boolean = d.standing?.role === 'Primary';
  const live: AccountDevice[] = d.devices.filter((x: AccountDevice) => !x.revoked);
  return (
    <div className="space-y-3" data-testid="account-devices">
      <div className="flex items-center gap-2 text-sm font-medium text-foreground/80">
        <MonitorSmartphone className="h-4 w-4 text-primary-accent" aria-hidden="true" />{PAIRING_COPY.devicesTitle}
      </div>
      <p className="text-xs text-muted-foreground">{PAIRING_COPY.devicesIntro}</p>
      {d.standing && <p className="text-sm" data-testid="device-standing">{standingLine(d.standing)}</p>}
      {d.standing?.isLastDevice && <LastDeviceWarning title={PAIRING_COPY.lastDeviceTitle} body={PAIRING_COPY.lastDevice} />}
      {primary && (
        <ul className="space-y-2" aria-label={PAIRING_COPY.devicesTitle}>
          {live.length === 0 && <li className="text-xs text-muted-foreground">{PAIRING_COPY.noOtherDevices}</li>}
          {live.map((x: AccountDevice) => (
            <li key={x.device_id_hex} className="flex items-center justify-between gap-3 p-3 rounded-lg bg-background/50" data-testid="account-device">
              <div className="min-w-0">
                <p className="text-sm font-medium break-words">{x.label}</p>
                <p className="text-xs text-muted-foreground font-mono break-all">{x.fingerprint}</p>
              </div>
              <Button type="button" size="sm" variant="outline" className="min-h-[44px] min-w-[44px] shrink-0" disabled={d.busy}
                onClick={() => setRemoving(x)} aria-label={`${PAIRING_COPY.revoke} ${x.label}`} data-testid="revoke-device">
                {PAIRING_COPY.revoke}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {primary && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-[44px]" disabled={d.busy} onClick={() => setAdding('add')} data-testid="add-device">{PAIRING_COPY.addTitle}</Button>
          <Button type="button" variant="outline" className="min-h-[44px]" disabled={d.busy} onClick={() => setAdding('handover')} data-testid="handover-device">
            {PAIRING_COPY.handoverButton}
          </Button>
        </div>
      )}
      <p role="status" className="text-xs text-muted-foreground" data-testid="account-devices-status">{d.message ?? ''}</p>
      {adding !== null && (
        <AddDeviceDialog key={adding} ports={ports} cid={cid} username={username} handover={adding === 'handover'} open
          onOpenChange={(open: boolean) => { if (!open) { setAdding(null); void d.reload(); } }} />
      )}
      <AlertDialog open={removing !== null} onOpenChange={(open: boolean) => { if (!open) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{removing ? PAIRING_COPY.revokeTitle(removing.label) : ''}</AlertDialogTitle>
            <AlertDialogDescription>{PAIRING_COPY.revokeBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px]">{PAIRING_COPY.cancel}</AlertDialogCancel>
            <AlertDialogAction className="min-h-[44px]" data-testid="confirm-revoke-device"
              onClick={() => { if (removing) void d.revoke(removing); setRemoving(null); }}>
              {PAIRING_COPY.revoke}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
