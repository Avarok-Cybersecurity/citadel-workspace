/**
 * The admins' VPN servers card (10 §10.9): each candidate with who runs it, what it records and
 * whether it is online; "Advertise to members" saves the whole policy, and nothing is shown as
 * advertised until the server answers; an empty list reads as true, not as an error. Stood in: the
 * VpnPolicyApi port (its wire is the-vpn-policy-port-hears-only-its-sessions-answer.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { VpnAdvertisePolicy, VpnServerCandidate } from 'citadel-workspace-client-ts';
import type { VpnPolicyAnswer, VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { VpnServersCard } from '../VpnServersCard';

const FRANKFURT: VpnServerCandidate = { cid: 9001n, label: 'Frankfurt', operator: 'ops@tidewater', region: 'Germany', records: 'Counts', online: true };
const LISBON: VpnServerCandidate = { cid: 9002n, label: 'Lisbon', operator: 'ops@tidewater', region: null, records: { Connections: { days: 7 } }, online: false };

function fakeServer(start: VpnPolicyAnswer): { api: VpnPolicyApi; saved: VpnAdvertisePolicy[] } {
  let held: VpnPolicyAnswer = start;
  const saved: VpnAdvertisePolicy[] = [];
  return { saved, api: {
    read: async (): Promise<VpnPolicyAnswer> => held,
    save: async (policy: VpnAdvertisePolicy): Promise<VpnPolicyAnswer> => { saved.push(policy); held = { ...held, policy }; return held; },
  } };
}

const show = (api: VpnPolicyApi): void => { render(<MemoryRouter><VpnServersCard api={api} /></MemoryRouter>); };

describe('the VPN servers card', () => {
  it('lists each candidate and advertises one through a whole-policy save', async () => {
    const { api, saved } = fakeServer({ policy: { advertised: [FRANKFURT.cid], allow_citadel_relays: false }, candidates: [FRANKFURT, LISBON], hosted: false });
    show(api);
    expect(await screen.findByText('Run by ops@tidewater · Germany · Keeps byte counts only')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Advertise Frankfurt to members' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('switch', { name: 'Advertise Lisbon to members' }));
    await waitFor((): void => expect(screen.getByRole('switch', { name: 'Advertise Lisbon to members' })).toHaveAttribute('aria-checked', 'true'));
    expect(saved).toEqual([{ advertised: [FRANKFURT.cid, LISBON.cid], allow_citadel_relays: false }]);
    fireEvent.click(screen.getByRole('button', { name: 'Move Lisbon up' }));
    await waitFor((): void => expect(saved.at(-1)?.advertised).toEqual([LISBON.cid, FRANKFURT.cid]));
  });

  it('Citadel relays stay off unless an admin turns them on', async () => {
    const { api, saved } = fakeServer({ policy: { advertised: [], allow_citadel_relays: false }, candidates: [FRANKFURT], hosted: false });
    show(api);
    const relays: HTMLElement = await screen.findByRole('switch', { name: 'Allow VPN through Citadel relays when nothing else connects' });
    expect(relays).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(relays);
    await waitFor((): void => expect(saved).toEqual([{ advertised: [], allow_citadel_relays: true }]));
  });

  it('no candidates yet reads as a fact, and a hosted workspace says why its server cannot', async () => {
    const { api } = fakeServer({ policy: { advertised: [], allow_citadel_relays: false }, candidates: [], hosted: true });
    show(api);
    expect(await screen.findByText('No VPN servers have joined this workspace yet.')).toBeInTheDocument();
    expect(screen.getByTestId('vpn-advertise-hosted')).toHaveTextContent("This workspace's own server cannot carry VPN traffic.");
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('on a hosted workspace the relay switch is unavailable, and a saved "on" is never shown as in effect', async () => {
    const { api, saved } = fakeServer({ policy: { advertised: [], allow_citadel_relays: true }, candidates: [FRANKFURT], hosted: true });
    show(api);
    const relays: HTMLElement = await screen.findByRole('switch', { name: 'Allow VPN through Citadel relays when nothing else connects' });
    expect(relays).toBeDisabled();
    expect(relays).not.toBeChecked();
    expect(relays).toHaveAccessibleDescription('Not available on hosted workspaces.');
    fireEvent.click(relays);
    expect(saved).toEqual([]);
  });

  it('elsewhere the relay switch shows the saved value and saves the whole policy', async () => {
    const { api, saved } = fakeServer({ policy: { advertised: [FRANKFURT.cid], allow_citadel_relays: true }, candidates: [FRANKFURT], hosted: false });
    show(api);
    const relays: HTMLElement = await screen.findByRole('switch', { name: 'Allow VPN through Citadel relays when nothing else connects' });
    expect(relays).toBeChecked();
    expect(relays).toHaveAccessibleDescription("Uses your plan's relay allowance.");
    fireEvent.click(relays);
    await waitFor((): void => expect(saved).toEqual([{ advertised: [FRANKFURT.cid], allow_citadel_relays: false }]));
  });
});
