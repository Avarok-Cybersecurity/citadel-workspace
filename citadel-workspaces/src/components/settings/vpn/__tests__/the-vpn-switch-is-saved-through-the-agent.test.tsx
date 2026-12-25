/**
 * Settings → VPN: read from the agent for the signed-in session, the switch saved through it
 * (reverted when it refuses), every state said in one pill and one sentence from the session's
 * VpnNotification, and the switch disabled with one reason where it cannot be used.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { VpnPanel } from '../VpnPanel';
import { KNOWN } from './fake-policy-api';
import { connectedView, FRANKFURT, offView, SESSION } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { fakeVpnAgent, lastSet, notify, signedIn, type Asked } from './fake-vpn-agent';

const panel = (managesNetwork: boolean = false): void => {
  render(<MemoryRouter><VpnPanel resolveCid={signedIn} workspace="Tidewater Labs" managesNetwork={managesNetwork} policyApi={KNOWN} hosted={false} graph={null} /></MemoryRouter>);
};
const vpnSwitch = (): HTMLElement => screen.getByRole('switch', { name: 'VPN' });

describe('Settings → VPN', () => {
  it('is off for an account that never chose, with the kill switch on and named in plain words', async () => {
    fakeVpnAgent({ holds: offView() });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    expect(vpnSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Block internet if the VPN drops' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Reach devices on my local network' })).toHaveAttribute('aria-checked', 'true');
    expect(document.body.textContent).not.toMatch(/anonymous|exit node|\bhop\b/i);
  });

  it('turning it on is saved for the signed-in session, and the answer\'s state is shown', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView(), onSet: () => connectedView() });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    fireEvent.click(vpnSwitch());
    await waitFor((): void => expect(screen.getByTestId('vpn-pill')).toHaveTextContent('Connected'));
    const set: [string, Record<string, unknown>] = asked.find(([v]) => v === 'SetVpnSettings')!;
    expect(set[1].cid).toBe(SESSION);
    expect(lastSet(asked)?.enabled).toBe(true);
    expect(screen.getByTestId('vpn-sentence')).toHaveTextContent('Through Frankfurt. 23 ms.');
    expect(screen.getByText("The server's: 9.9.9.9, 2620:fe::fe")).toBeInTheDocument();
  });

  it('a change the agent refuses is reverted and said as what to do', async () => {
    fakeVpnAgent({ holds: offView(), refuseSets: 'TermsNotAccepted' });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    fireEvent.click(vpnSwitch());
    await waitFor((): void => expect(screen.getByText('Accept the updated terms to use VPN.')).toBeInTheDocument());
    expect(vpnSwitch()).toHaveAttribute('aria-checked', 'false');
  });

  it("follows the session's notifications, and offers Turn VPN off and a pause when blocked", async () => {
    const asked: Asked = fakeVpnAgent({ holds: connectedView() });
    panel();
    await waitFor((): void => expect(screen.getByTestId('vpn-pill')).toHaveTextContent('Connected'));
    notify({ ...connectedView({ state: 'Blocked' }), cid: 5n });
    expect(screen.getByTestId('vpn-pill')).toHaveTextContent('Connected');
    notify(connectedView({ state: 'Blocked' }));
    expect(screen.getByTestId('vpn-pill')).toHaveTextContent('Blocked');
    expect(screen.getByRole('status')).toHaveTextContent('VPN: Blocked. Internet is blocked until the VPN reconnects.');
    expect(screen.getByRole('button', { name: 'Pause for 5 minutes' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn VPN off' }));
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(false));
  });

  it('an in-page agent disables the switch with one sentence and a way to get the app', async () => {
    fakeVpnAgent({ holds: offView({ support: 'NoDevice' }) });
    panel();
    await waitFor((): void => expect(screen.getByText('VPN needs the Citadel app on a computer.')).toBeInTheDocument());
    expect(vpnSwitch()).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Get the app (opens in a new tab)' })).toHaveAttribute('href', expect.stringContaining('/releases/latest'));
  });

  it('nothing offered: an admin is led to Network settings', async () => {
    fakeVpnAgent({ holds: offView({ offered: [] }) });
    panel(true);
    await waitFor((): void => expect(screen.getByText('Tidewater Labs does not offer a VPN server.')).toBeInTheDocument());
    expect(screen.getByText('Add one in Network settings.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Network' })).toHaveAttribute('href', '/settings/network');
  });

  it('an agent that answers NotBuilt says so where the rows would be, with no switch', async () => {
    fakeVpnAgent({ holds: offView(), refuseReads: 'NotBuilt' });
    panel();
    await waitFor((): void => expect(screen.getByText('This version of the Citadel app has no VPN.')).toBeInTheDocument());
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('the server is chosen from the advertised list, automatic by default, people in their own group', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView() });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    const select: HTMLSelectElement = screen.getByRole('combobox', { name: 'Handled by' });
    expect(select.value).toBe('auto');
    expect(within(select).getByRole('group', { name: 'Servers from Tidewater Labs' })).toBeInTheDocument();
    expect(within(select).getByRole('group', { name: 'People who share their connection with you' })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: `w:${FRANKFURT.cid}` } });
    await waitFor((): void => expect(lastSet(asked)?.server).toEqual({ WorkspaceServer: { cid: FRANKFURT.cid } }));
  });

  it('Performance is under Advanced, Balanced by default', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView() });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    expect(screen.queryByRole('radio', { name: 'Maximum throughput' })).toBeNull();
    fireEvent.click(screen.getByText('Advanced'));
    expect(screen.getByRole('radio', { name: 'Balanced' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: 'Maximum throughput' }));
    await waitFor((): void => expect(lastSet(asked)?.profile).toBe('MaxThroughput'));
    expect(screen.getByText('Maximum throughput uses more processor and battery.')).toBeInTheDocument();
  });
});
