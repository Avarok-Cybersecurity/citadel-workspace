/** The desktop's VPN switch over the real requests and answers; only the agent's side of the socket is replaced. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { connectedView, FRANKFURT, offView, SESSION } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { fakeVpnAgent, lastSet, notify, type Asked } from './fake-vpn-agent';
import { VpnTraySwitch } from '../VpnTraySwitch';

// The workspace's server has not answered yet, which is all the switch may assume of it.
const SILENT: VpnPolicyApi = new Proxy({} as VpnPolicyApi, { get: () => (): Promise<never> => new Promise<never>((): void => {}) });
const Where = (): JSX.Element => <p data-testid="where">{useLocation().pathname}</p>;

function tray(): void {
  render(<MemoryRouter><VpnTraySwitch account={SESSION} workspace="Tidewater Labs" managesNetwork={false} policyApi={SILENT} hosted={false} /><Where /></MemoryRouter>);
}
const theSwitch = (): Promise<HTMLElement> => screen.findByRole('switch', { name: 'VPN' });
const acts = (asked: Asked): unknown[] => asked.filter(([v]) => v === 'VpnAct').map(([, body]) => body.action);

describe('the VPN switch on a desktop', () => {
  it('turns on with one press and no question, and off with another', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView(), onSet: (settings) => (settings.enabled ? connectedView() : offView()) });
    tray();
    fireEvent.click(await theSwitch());
    await waitFor((): void => expect(screen.getByTestId('desk-vpn')).toHaveAttribute('data-tone', 'good'));
    expect(lastSet(asked)).toEqual({ ...offView().settings, enabled: true });
    expect(acts(asked)).toEqual([]);
    expect(screen.queryByTestId('vpn-consent')).toBeNull();
    await waitFor((): void => expect(screen.getByRole('switch')).not.toBeDisabled());
    fireEvent.click(screen.getByRole('switch'));
    await waitFor((): void => expect(screen.getByTestId('desk-vpn')).toHaveAttribute('data-tone', 'neutral'));
    expect(lastSet(asked)?.enabled).toBe(false);
  });

  it('says what the VPN is, not what was asked: on and blocked reads Blocked', async () => {
    fakeVpnAgent({ holds: connectedView() });
    tray();
    expect(await theSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('desk-vpn-word')).toBeNull();
    notify(connectedView({ state: 'Blocked' }));
    expect(screen.getByTestId('desk-vpn-word')).toHaveTextContent('Blocked');
    expect(screen.getByTestId('desk-vpn')).toHaveAttribute('data-tone', 'bad');
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('VPN: Blocked. Internet is blocked until the VPN reconnects.');
  });

  it('asks before a first use, sends nothing when refused, and turns on once agreed', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView({ workspace_agreed: false, offered: [FRANKFURT] }) });
    tray();
    fireEvent.click(await theSwitch());
    await screen.findByTestId('vpn-consent');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(lastSet(asked)).toBeUndefined();
    fireEvent.click(await theSwitch());
    fireEvent.click(await screen.findByRole('button', { name: 'Turn VPN on' }));
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(true));
    expect(acts(asked)).toEqual(['AgreeWorkspace']);
  });

  it('opens Settings where the VPN cannot be turned on, and sends nothing', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView({ support: 'NeedsHelper' }) });
    tray();
    fireEvent.click(await theSwitch());
    expect(screen.getByTestId('where')).toHaveTextContent(/\/vpn$/);
    expect(lastSet(asked)).toBeUndefined();
  });
});
