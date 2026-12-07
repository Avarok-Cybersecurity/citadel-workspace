import { useCallback, useEffect, useState } from 'react';
import type { AccountDevice, AccountDevices, DeviceStanding, Revoked } from '@/lib/device-pairing/account-devices';
import { PAIRING_COPY } from '@/lib/device-pairing/pairing-copy';
import { useAgentAction, type AgentAction } from '@/hooks/use-agent-action';
import type { PairingPorts } from './pairing-ports';

export interface AccountDevicesView {
  standing: DeviceStanding | null;
  devices: AccountDevice[];
  busy: boolean;
  message: string | null;
  reload: () => Promise<void>;
  revoke: (device: AccountDevice) => Promise<void>;
}

/** What this device is to the account, and the devices its identity approved, from the agent. */
export function useAccountDevices(ports: PairingPorts, cid: bigint): AccountDevicesView {
  const [standing, setStanding] = useState<DeviceStanding | null>(null);
  const [devices, setDevices] = useState<AccountDevice[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const removing: AgentAction = useAgentAction();
  const [message, setMessage] = useState<string | null>(null);
  const reload: () => Promise<void> = useCallback(async (): Promise<void> => {
    const agent: AccountDevices = ports.accountDevices(cid);
    setLoading(true);
    try {
      const [s, l] = await Promise.all([agent.standing(), agent.list()]);
      setStanding(s);
      setDevices(l.devices);
      setMessage(null);
    } catch (e: unknown) {
      setMessage(`${PAIRING_COPY.listFailed} ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  }, [ports, cid]);
  useEffect(() => { void reload(); }, [reload]);
  const revoke = async (device: AccountDevice): Promise<void> => {
    await removing.run(async (): Promise<void> => {
      try {
        const r: Revoked = await ports.accountDevices(cid).revoke(device.device_id_hex);
        setMessage(r.published ? PAIRING_COPY.revoked : PAIRING_COPY.revokedNotPublished(r.notPublished ?? ''));
      } catch (e: unknown) {
        setMessage(e instanceof Error ? e.message : String(e));
        return;
      }
      await reload();
    });
  };
  const busy: boolean = loading || removing.pending;
  return { standing, devices, busy, message, reload, revoke };
}
