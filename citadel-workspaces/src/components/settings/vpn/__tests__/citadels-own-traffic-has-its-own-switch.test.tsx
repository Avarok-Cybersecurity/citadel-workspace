/**
 * Settings → VPN: Citadel's own traffic has a switch of its own, off until chosen and saved through
 * the agent; while people can see this computer's address, that is said beside the VPN's switch;
 * where the system cannot do it, the switch is disabled with one sentence.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { VpnAddressSeen, VpnView } from 'citadel-internal-service-wasm-client';
import { MemoryRouter } from 'react-router-dom';
import { VpnPanel } from '../VpnPanel';
import { KNOWN } from './fake-policy-api';
import { offView, UNCHOSEN } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { fakeVpnAgent, lastSet, signedIn, type Asked } from './fake-vpn-agent';

const LABEL: string = "Send Citadel's own traffic through the VPN too";
const SEEN: string = "People you're connected to directly can see your real address.";

const seen = (address_seen: VpnAddressSeen | null, over: Partial<VpnView> = {}): VpnView => offView({ own_traffic: { can_include: true, address_seen }, ...over });
const shown = async (view: VpnView, onSet?: () => VpnView): Promise<Asked> => {
  const asked: Asked = fakeVpnAgent({ holds: view, onSet });
  render(<MemoryRouter><VpnPanel resolveCid={signedIn} workspace="Tidewater Labs" managesNetwork={false} policyApi={KNOWN} hosted={false} graph={null} /></MemoryRouter>);
  await waitFor((): void => expect(screen.getByRole('switch', { name: 'VPN' })).not.toBeDisabled());
  return asked;
};

describe("Settings → VPN, Citadel's own traffic", () => {
  it('is off until chosen, says what it does and does not do, and the notice describes the VPN switch', async () => {
    await shown(offView());
    const own: HTMLElement = screen.getByRole('switch', { name: LABEL });
    expect(own).toHaveAttribute('aria-checked', 'false');
    expect(own).toHaveAccessibleDescription("People you're connected to see the VPN server's address, not yours. Calls may be slower. Your workspace's server still sees your real address, and anyone who already has it keeps it.");
    expect(screen.getByRole('switch', { name: 'VPN' })).toHaveAccessibleDescription(SEEN);
  });

  it('is saved through the agent, and the notice goes once the agent says the address is not seen', async () => {
    const asked: Asked = await shown(offView(), (): VpnView => seen(null, { settings: { ...UNCHOSEN, include_citadel: true } }));
    fireEvent.click(screen.getByRole('switch', { name: LABEL }));
    await waitFor((): void => expect(screen.getByRole('switch', { name: LABEL })).toHaveAttribute('aria-checked', 'true'));
    expect(lastSet(asked)?.include_citadel).toBe(true);
    await waitFor((): void => expect(screen.queryByTestId('vpn-address-seen')).toBeNull());
    expect(screen.getByRole('switch', { name: 'VPN' })).not.toHaveAttribute('aria-describedby');
  });

  it.each<[VpnAddressSeen, string]>([
    ['OnlySomeNetworks', 'because the VPN carries only the networks you chose.'],
    ['NotYetAnswered', "until your workspace's server confirms it keeps it private."],
    ['OlderWorkspace', "because your workspace's server is too old to keep it private."],
  ])('with the switch on, %s keeps the notice and says why', async (why: VpnAddressSeen, words: string) => {
    await shown(seen(why, { settings: { ...UNCHOSEN, include_citadel: true } }));
    expect(screen.getByTestId('vpn-address-seen')).toHaveTextContent(`People you're connected to directly can see your real address`);
    expect(screen.getByTestId('vpn-address-seen')).toHaveTextContent(words);
  });

  it('is disabled with one sentence where the system cannot do it, and nothing is said of the address', async () => {
    await shown(offView({ own_traffic: { can_include: false, address_seen: null }, settings: { ...UNCHOSEN, include_citadel: true } }));
    const own: HTMLElement = screen.getByRole('switch', { name: LABEL });
    expect(own).toBeDisabled();
    expect(own).toHaveAttribute('aria-checked', 'false');
    expect(own).toHaveAccessibleDescription("Citadel can't do this on this computer's system, so apps can't connect to other Citadel servers while the VPN is on.");
    expect(screen.queryByTestId('vpn-address-seen')).toBeNull();
  });

  it('an agent that says nothing of it is shown neither', async () => {
    await shown(offView({ own_traffic: null }));
    expect(screen.queryByRole('switch', { name: LABEL })).toBeNull();
    expect(screen.queryByTestId('vpn-address-seen')).toBeNull();
  });
});
