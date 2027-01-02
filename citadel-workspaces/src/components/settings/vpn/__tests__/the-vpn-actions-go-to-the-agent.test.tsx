/**
 * The row's actions and the consents are the agent's VpnAct, for the signed-in session: a pause is
 * five minutes, Allow… asks the agent to prepare its helper, turning VPN on first asks consent
 * (recorded by the agent, then the change is sent; not agreeing sends nothing), a server the
 * workspace added later is allowed before it can be picked, and the IPv6 row says what the tunnel
 * carries. Real: the panel, its hook and requests; stood in: the socket (fake-vpn-agent.ts).
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { VpnFailureReason, VpnView } from 'citadel-internal-service-wasm-client';
import { MemoryRouter } from 'react-router-dom';
import { VpnPanel } from '../VpnPanel';
import { KNOWN } from './fake-policy-api';
import { connectedView, FRANKFURT, LISBON, MIRA, offView, SESSION } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { acts, fakeVpnAgent, lastSet, notify, signedIn, type Asked } from './fake-vpn-agent';

const panel = (): void => {
  render(<MemoryRouter><VpnPanel resolveCid={signedIn} workspace="Tidewater Labs" managesNetwork={false} policyApi={KNOWN} hosted={false} graph={null} /></MemoryRouter>);
};
const vpnSwitch = (): HTMLElement => screen.getByRole('switch', { name: 'VPN' });

describe('Settings → VPN: actions through the agent', () => {
  it('Pause for 5 minutes and Resume now are agent actions for this session', async () => {
    const asked: Asked = fakeVpnAgent({ holds: connectedView({ state: 'Blocked' }) });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Pause for 5 minutes' }));
    await waitFor((): void => expect(acts(asked)).toEqual([{ Pause: { seconds: 300 } }]));
    expect(asked.find(([v]) => v === 'VpnAct')?.[1].cid).toBe(SESSION);
    notify(connectedView({ state: { Paused: { until_ms: BigInt(Date.now() + 299_000) } } }));
    fireEvent.click(screen.getByRole('button', { name: 'Resume now' }));
    await waitFor((): void => expect(acts(asked).at(-1)).toBe('Resume'));
  });

  it('an overlap is continued only on the click, and a helper not yet allowed offers Allow…', async () => {
    const asked: Asked = fakeVpnAgent({ holds: connectedView({ state: 'AddressOverlap' }) });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    await waitFor((): void => expect(acts(asked)).toEqual(['ContinueDespiteOverlap']));
    notify({ ...offView(), support: 'NeedsHelper' });
    expect(vpnSwitch()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Allow…' }));
    await waitFor((): void => expect(acts(asked).at(-1)).toBe('PrepareHelper'));
  });

  it.each<[VpnFailureReason, string]>([
    ['HelperNotAllowed', "An administrator of this computer didn't allow it. Nothing was changed."],
    ['HelperPromptClosed', 'The password prompt was closed. Nothing was changed.'],
    ['HelperCannotAsk', "This computer could not show a prompt for an administrator's password. Nothing was changed."],
  ])('a permission nobody gave is said beside Allow…, which stays: %s', async (reason: VpnFailureReason, sentence: string) => {
    fakeVpnAgent({ holds: offView({ support: 'NeedsHelper' }), refuseActs: reason });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Allow…' }));
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(vpnSwitch()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Allow…' })).toBeEnabled();
  });

  it('a window that did not ask follows the permission given through another', async () => {
    fakeVpnAgent({ holds: offView({ support: 'NeedsHelper' }) });
    panel();
    await screen.findByRole('button', { name: 'Allow…' });
    notify(offView());
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    expect(screen.queryByRole('button', { name: 'Allow…' })).toBeNull();
  });

  it('a copy the package did not install offers the app instead', async () => {
    fakeVpnAgent({ holds: offView({ support: 'NeedsPackage' }) });
    panel();
    expect(await screen.findByText('On Linux, VPN needs the installed Citadel package (.deb).')).toBeInTheDocument();
    expect(vpnSwitch()).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Allow…' })).toBeNull();
    expect(screen.getByText('Get the app')).toBeInTheDocument();
  });

  it('a Linux too old for VPN is named when it is turned on', async () => {
    fakeVpnAgent({ holds: offView(), refuseSets: { LinuxTooOld: { major: 4, minor: 18 } } });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    fireEvent.click(vpnSwitch());
    expect(await screen.findByText('VPN needs Linux 5.7 or newer. This computer runs Linux 4.18.')).toBeInTheDocument();
    expect(vpnSwitch()).not.toBeChecked();
  });

  it('the kill switch says what it blocks for and that nothing but the VPN or the person ends it', async () => {
    fakeVpnAgent({ holds: offView() });
    panel();
    const said: string = "If the VPN drops, Citadel stops or the workspace can't be reached, this computer's internet stays blocked until the VPN is back or you turn it off.";
    expect((await screen.findByTestId('vpn-kill-switch')).textContent).toBe(`Block internet if the VPN drops${said}`);
  });

  it('with only some networks through the VPN the kill switch says that only they are blocked', async () => {
    const chosen: VpnView = offView();
    fakeVpnAgent({ holds: { ...chosen, settings: { ...chosen.settings, send_through: { OnlyNetworks: [{ addr: '10.0.0.0', prefix: 8 }] } } } });
    panel();
    const said: string = "If the VPN drops, Citadel stops or the workspace can't be reached, traffic for the networks you chose stays blocked until the VPN is back or you turn it off.";
    expect((await screen.findByTestId('vpn-kill-switch')).textContent).toBe(`Block these networks if the VPN drops${said}`);
  });

  it('stuck firewall rules say the internet is still blocked, and Try again asks the agent', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView({ support: { HelperRecoveryFailed: { at: 'Rules' } } }) });
    panel();
    expect(await screen.findByText(/could not remove its firewall rules, so the internet is still blocked/)).toBeInTheDocument();
    expect(screen.getByText('If it stays, restart your computer.')).toBeInTheDocument();
    expect(vpnSwitch()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor((): void => expect(acts(asked)).toEqual(['PrepareHelper']));
  });

  it("turning VPN on first asks consent to the workspace's servers; Not now sends nothing", async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView({ workspace_agreed: false }) });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    fireEvent.click(vpnSwitch());
    const dialog: HTMLElement = await screen.findByRole('alertdialog', { name: "Use Tidewater Labs's VPN servers?" });
    expect(dialog).toHaveTextContent('They can see which sites you connect to');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));
    await waitFor((): void => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(acts(asked)).toEqual([]);
    expect(lastSet(asked)).toBeUndefined();
    expect(vpnSwitch()).toHaveAttribute('aria-checked', 'false');
  });

  it('agreeing is recorded by the agent first, and only then is VPN turned on', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView({ workspace_agreed: false }) });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    fireEvent.click(vpnSwitch());
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Turn VPN on' }));
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(true));
    const order: string[] = asked.map(([v]) => v).filter((v: string): boolean => v !== 'GetVpnSettings');
    expect(order).toEqual(['VpnAct', 'SetVpnSettings']);
    expect(acts(asked)).toEqual(['AgreeWorkspace']);
  });

  it("choosing a person not yet agreed to asks for that person's connection, by name", async () => {
    const asked: Asked = fakeVpnAgent({ holds: connectedView() });
    notify(connectedView());
    panel();
    await waitFor((): void => expect(vpnSwitch()).toHaveAttribute('aria-checked', 'true'));
    notify({ ...connectedView(), offered: [FRANKFURT, LISBON, { ...MIRA, agreed: false }] });
    fireEvent.change(screen.getByLabelText('Handled by'), { target: { value: `p:${MIRA.cid}` } });
    const dialog: HTMLElement = await screen.findByRole('alertdialog', { name: "Use Mira Okafor's connection?" });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn VPN on' }));
    await waitFor((): void => expect(lastSet(asked)?.server).toEqual({ Person: { cid: MIRA.cid } }));
    expect(acts(asked)).toEqual([{ AgreePerson: { cid: MIRA.cid, identity: 'ab12', records: 'Counts' } }]);
  });

  it('a server the workspace added later cannot be picked until allowed', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView({ offered: [FRANKFURT, { ...LISBON, new_since_agreed: true }, MIRA] }) });
    panel();
    const notice: HTMLElement = await screen.findByTestId('vpn-new-server');
    expect(notice).toHaveTextContent('Your workspace added a VPN server');
    expect(screen.getByRole('option', { name: /^Lisbon/ })).toBeDisabled();
    fireEvent.click(within(notice).getByRole('button', { name: 'Allow Lisbon' }));
    await waitFor((): void => expect(screen.queryByTestId('vpn-new-server')).toBeNull());
    expect(acts(asked)).toEqual([{ AcknowledgeNewServer: { cid: LISBON.cid } }]);
    expect(screen.getByRole('option', { name: /^Lisbon/ })).not.toBeDisabled();
  });

  it('the IPv6 row says what the tunnel carries, and nothing while none is up', async () => {
    fakeVpnAgent({ holds: offView() });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    expect(screen.queryByTestId('vpn-ipv6')).toBeNull();
    notify({ ...connectedView(), families: 'Ipv4WithIpv6Blocked' });
    expect(screen.getByTestId('vpn-ipv6')).toHaveTextContent("Frankfurt has no IPv6, so this computer's IPv6 is blocked while connected.");
    notify(connectedView());
    expect(screen.getByTestId('vpn-ipv6')).toHaveTextContent('Carried through the VPN, like IPv4.');
  });

  it('each consent given can be taken back by its own control, through the agent', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView() });
    panel();
    const given: HTMLElement = await screen.findByTestId('vpn-consents');
    fireEvent.click(within(given).getByRole('button', { name: "Stop using Mira Okafor's server" }));
    await waitFor((): void => expect(within(screen.getByTestId('vpn-consents')).queryByRole('button', { name: /Mira Okafor/ })).toBeNull());
    fireEvent.click(within(screen.getByTestId('vpn-consents')).getByRole('button', { name: "Stop using Tidewater Labs's VPN servers" }));
    await waitFor((): void => expect(screen.queryByTestId('vpn-consents')).toBeNull());
    expect(acts(asked)).toEqual([{ WithdrawPerson: { cid: MIRA.cid } }, 'WithdrawWorkspace']);
  });

  it('nothing to take back is shown before any consent is given', async () => {
    fakeVpnAgent({ holds: offView({ workspace_agreed: false, offered: [FRANKFURT, { ...MIRA, agreed: false }] }) });
    panel();
    await waitFor((): void => expect(vpnSwitch()).not.toBeDisabled());
    expect(screen.queryByTestId('vpn-consents')).toBeNull();
  });
});
