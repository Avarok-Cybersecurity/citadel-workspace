/**
 * A VPN-capable agent on a workspace whose server has no VPN: Settings → VPN says so before anyone
 * turns it on, a refused connect says the same instead of blaming a relay, an unanswered question
 * is never "no VPN servers", and an ordinary relay refusal keeps its own words.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { VpnPolicyAnswer, VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { connectedView, offView } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { VpnPanel } from '../VpnPanel';
import { fakeVpnAgent, lastSet, signedIn, type Asked } from './fake-vpn-agent';
import { answering, failing, KNOWN, OLDER } from './fake-policy-api';

const MEMBER: string = "This workspace's server doesn't allow VPN. An admin may need to update it.";
const panel = (policyApi: VpnPolicyApi, over: { managesNetwork?: boolean; hosted?: boolean } = {}): void => {
  render(<MemoryRouter><VpnPanel resolveCid={signedIn} workspace="Tidewater Labs" managesNetwork={over.managesNetwork ?? false} policyApi={policyApi} hosted={over.hosted ?? false} graph={null} /></MemoryRouter>);
};
const vpnSwitch = (): HTMLElement => screen.getByRole('switch', { name: 'VPN' });
const blockedText = async (): Promise<string | null> => (await screen.findByTestId('vpn-blocked')).textContent;

describe("a workspace's server without VPN", () => {
  it('is said to a member before connecting, with the switch off and disabled', async () => {
    fakeVpnAgent({ holds: offView({ offered: [] }) });
    panel(OLDER);
    await waitFor((): void => expect(screen.getByTestId('vpn-blocked').textContent).toBe(MEMBER));
    expect(vpnSwitch()).toBeDisabled();
  });

  it('names the update to someone who manages a self-hosted network, and asks nobody on a hosted one', async () => {
    fakeVpnAgent({ holds: offView({ offered: [] }) });
    panel(OLDER, { managesNetwork: true });
    await waitFor((): void => expect(screen.getByTestId('vpn-blocked').textContent).toBe("This workspace's server doesn't allow VPN. Update the workspace server to use it."));
  });

  it('on a hosted workspace says only that VPN is not available yet', async () => {
    fakeVpnAgent({ holds: offView({ offered: [] }) });
    panel(OLDER, { managesNetwork: true, hosted: true });
    await waitFor((): void => expect(screen.getByTestId('vpn-blocked').textContent).toBe("VPN isn't available on this workspace yet."));
  });

  it('a refused connect says the same, once, and it can still be turned off', async () => {
    const asked: Asked = fakeVpnAgent({ holds: connectedView({ state: { Stopped: 'RelayRuleClosed' }, blocking: false }) });
    panel(OLDER);
    await waitFor((): void => expect(screen.getByTestId('vpn-sentence').textContent).toBe(MEMBER));
    expect(screen.getAllByText(MEMBER)).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/740|relay reaches/);
    fireEvent.click(vpnSwitch());
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(false));
  });

  it('a relay refused by a server that has VPN keeps its own message', async () => {
    fakeVpnAgent({ holds: connectedView({ state: { Stopped: 'RelayRuleClosed' }, blocking: false }) });
    panel(KNOWN);
    await waitFor((): void => expect(screen.getByTestId('vpn-sentence').textContent).toBe('Only a relay reaches Frankfurt, and Tidewater Labs does not send VPN through relays.'));
  });
});

describe('a server that has not answered', () => {
  it('is being asked, not "no VPN servers"', async () => {
    fakeVpnAgent({ holds: offView({ offered: [] }) });
    panel(answering((): Promise<VpnPolicyAnswer> => new Promise<VpnPolicyAnswer>((): void => undefined)));
    expect(await blockedText()).toBe('Checking whether Tidewater Labs offers VPN…');
  });

  it('ends in a sentence with Try again, which asks again', async () => {
    let reads: number = 0;
    fakeVpnAgent({ holds: offView({ offered: [] }) });
    panel(failing((): Error => { reads += 1; return new Error('The workspace server did not answer within 5 s.'); }));
    expect(await screen.findByText('Tidewater Labs did not say whether it offers VPN.')).toBeInTheDocument();
    expect(screen.queryByText('Tidewater Labs does not offer a VPN server.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor((): void => expect(reads).toBe(2));
  });
});
