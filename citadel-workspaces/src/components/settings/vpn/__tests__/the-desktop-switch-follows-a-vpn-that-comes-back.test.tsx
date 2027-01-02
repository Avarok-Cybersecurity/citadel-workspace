/** The desktop's VPN switch while a tunnel comes back: after either agent was started again, over records, and on a network that blocks it. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { VpnStatus, VpnView } from 'citadel-internal-service-wasm-client';
import type { VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { connectedView, FRANKFURT, offView, SESSION } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { acts, fakeVpnAgent, lastSet, notify, type Asked } from './fake-vpn-agent';
import { VpnTraySwitch } from '../VpnTraySwitch';

// The workspace's server has not answered yet, which is all the switch may assume of it.
const SILENT: VpnPolicyApi = new Proxy({} as VpnPolicyApi, { get: () => (): Promise<never> => new Promise<never>((): void => {}) });
const WEEK = { Connections: { days: 7 } } as const;

async function tray(): Promise<HTMLElement> {
  render(<MemoryRouter><VpnTraySwitch account={SESSION} workspace="Tidewater Labs" managesNetwork={false} policyApi={SILENT} hosted={false} /></MemoryRouter>);
  return screen.findByRole('switch', { name: 'VPN' });
}
/** The tunnel is on, in `status`, and its server keeps records this account agreed to. */
const recorded = (status: Partial<VpnStatus>, kept: VpnView['records']['kept']): VpnView => ({
  ...connectedView(status), offered: [{ ...FRANKFURT, records: WEEK, states: { on: true, days: 7 } }], records: { choice: 'ServerSetting', kept, waiting: false },
});
const waits = (because: 'ServerAway' | 'RelayMayNotCarry', blocking: boolean): Partial<VpnStatus> => ({ state: { Reconnecting: { attempt: 1, next_try_ms: 1_000, because } }, blocking });

describe('the desktop switch while the VPN comes back', () => {
  it('stays on and says so after the agent was started again, until the same server carries again', async () => {
    const asked: Asked = fakeVpnAgent({ holds: recorded(waits('ServerAway', true), null) });
    expect(await tray()).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('desk-vpn')).toHaveAttribute('data-tone', 'warn');
    expect(screen.getByTestId('desk-vpn-word')).toHaveTextContent('Reconnecting');
    expect(screen.getByRole('status')).toHaveTextContent('Reconnecting to your workspace. The VPN comes back on its own.');
    notify(recorded({ state: 'Connected' }, WEEK));
    expect(screen.queryByTestId('desk-vpn-word')).toBeNull();
    expect(screen.getByTestId('desk-vpn')).toHaveAttribute('data-tone', 'good');
    expect(screen.queryByTestId('vpn-consent')).toBeNull();
    expect([lastSet(asked), acts(asked)]).toEqual([undefined, []]);
  });

  it('turns off with one press while the VPN is still coming back', async () => {
    const asked: Asked = fakeVpnAgent({ holds: recorded(waits('ServerAway', true), null), onSet: () => offView() });
    fireEvent.click(await tray());
    await waitFor((): void => expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false'));
    expect(lastSet(asked)?.enabled).toBe(false);
  });

  it('asks before it goes on with a server that came back keeping more', async () => {
    const more: VpnView = recorded({ state: { Stopped: 'KeepsMoreRecords' }, blocking: true }, null);
    const due: VpnView = { ...more, offered: more.offered.map((s) => ({ ...s, records_due: 7 })) };
    const asked: Asked = fakeVpnAgent({ holds: due });
    const press: HTMLElement = await tray();
    expect(screen.getByRole('status')).toHaveTextContent('Frankfurt now keeps a record of where you connect, for 7 days.');
    fireEvent.click(press);
    await waitFor((): void => expect(screen.getByRole('switch')).not.toBeDisabled());
    fireEvent.click(screen.getByRole('switch'));
    await screen.findByTestId('vpn-consent');
    expect(lastSet(asked)?.enabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Use Frankfurt' }));
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(true));
    expect(acts(asked)).toEqual([{ AgreeRecords: { cid: FRANKFURT.cid, days: 7 } }]);
  });

  it('says that this network blocks the VPN, and where the traffic goes', async () => {
    fakeVpnAgent({ holds: connectedView(waits('RelayMayNotCarry', false)) });
    await tray();
    expect(screen.getByRole('status')).toHaveTextContent('The relay that reaches Frankfurt right now cannot carry VPN.');
    notify(connectedView({ state: { Stopped: 'NoDatagramPath' }, blocking: false }));
    const says: string = 'This network blocks the kind of connection the VPN needs. Your traffic goes out without it.';
    expect(screen.getByRole('status')).toHaveTextContent(says);
    expect(screen.getByTestId('desk-vpn')).toHaveAttribute('title', expect.stringContaining(says));
    expect(screen.getByTestId('desk-vpn')).toHaveAttribute('data-tone', 'bad');
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });
});
