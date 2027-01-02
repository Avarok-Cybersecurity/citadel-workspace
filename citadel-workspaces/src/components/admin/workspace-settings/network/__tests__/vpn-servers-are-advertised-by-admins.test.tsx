/**
 * The admins' VPN servers card (10 §10.9): each candidate with who runs it, what it records and
 * whether it is online; "Advertise to members" saves the whole policy, and nothing is shown as
 * advertised until the server answers; an empty list reads as true, not as an error. Stood in: the
 * toast, for its words, and the VpnPolicyApi port (its wire is the-vpn-policy-port-hears-only-its-sessions-answer.test.ts).
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { VpnAdvertisePolicy, VpnServerCandidate } from 'citadel-workspace-client-ts';
import { VpnPolicyRefusedError, VpnUnknownToServerError, type VpnPolicyAnswer, type VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { VpnServersCard } from '../VpnServersCard';

const toasts: Mock = vi.hoisted((): Mock => vi.fn());
vi.mock('@/components/recovery-route/recovery-toast', () => ({ recoveryToast: toasts }));

const FRANKFURT: VpnServerCandidate = { cid: 9001n, label: 'Frankfurt', operator: 'ops@tidewater', region: 'Germany', keeps: { by_default: 'Counts', days: 30, follows_workspace: false, cannot_write: null }, online: true };
const LISBON: VpnServerCandidate = { cid: 9002n, label: 'Lisbon', operator: 'ops@tidewater', region: null, keeps: { by_default: { Connections: { days: 7 } }, days: 7, follows_workspace: false, cannot_write: null }, online: false };
const NOT_KEPT: Pick<VpnPolicyAnswer, 'records_default' | 'own_server'> = { records_default: false, own_server: null };

function fakeServer(start: VpnPolicyAnswer): { api: VpnPolicyApi; saved: VpnAdvertisePolicy[]; kept: boolean[] } {
  let held: VpnPolicyAnswer = start;
  const saved: VpnAdvertisePolicy[] = [];
  const kept: boolean[] = [];
  return { saved, kept, api: {
    read: async (): Promise<VpnPolicyAnswer> => held,
    save: async (policy: VpnAdvertisePolicy): Promise<VpnPolicyAnswer> => { saved.push(policy); held = { ...held, policy }; return held; },
    keepRecords: async (records_default: boolean): Promise<VpnPolicyAnswer> => { kept.push(records_default); held = { ...held, records_default }; return held; },
  } };
}

const show = (api: VpnPolicyApi, hosted: boolean | null = false): void => { render(<MemoryRouter><VpnServersCard api={api} hosted={hosted} /></MemoryRouter>); };

describe('the VPN servers card', () => {
  it('lists each candidate and advertises one through a whole-policy save', async () => {
    const { api, saved } = fakeServer({ policy: { advertised: [FRANKFURT.cid], allow_citadel_relays: false }, candidates: [FRANKFURT, LISBON], hosted: false, own_turn: true, ...NOT_KEPT });
    show(api);
    expect(await screen.findByText('Run by ops@tidewater · Germany · By default, keeps only how much data each member uses each day')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Advertise Frankfurt to members' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('switch', { name: 'Advertise Lisbon to members' }));
    await waitFor((): void => expect(screen.getByRole('switch', { name: 'Advertise Lisbon to members' })).toHaveAttribute('aria-checked', 'true'));
    expect(saved).toEqual([{ advertised: [FRANKFURT.cid, LISBON.cid], allow_citadel_relays: false }]);
    fireEvent.click(screen.getByRole('button', { name: 'Move Lisbon up' }));
    await waitFor((): void => expect(saved.at(-1)?.advertised).toEqual([LISBON.cid, FRANKFURT.cid]));
  });

  it("the workspace's relays stay off unless an admin turns them on", async () => {
    const { api, saved } = fakeServer({ policy: { advertised: [], allow_citadel_relays: false }, candidates: [FRANKFURT], hosted: false, own_turn: true, ...NOT_KEPT });
    show(api);
    const relays: HTMLElement = await screen.findByRole('switch', { name: "Allow VPN through this workspace's relays when nothing else connects" });
    expect(relays).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(relays);
    await waitFor((): void => expect(saved).toEqual([{ advertised: [], allow_citadel_relays: true }]));
  });

  it("whether the workspace's servers keep records is a setting of its own, off until an admin turns it on", async () => {
    const { api, saved, kept } = fakeServer({ policy: { advertised: [], allow_citadel_relays: false }, candidates: [], hosted: true, own_turn: false, ...NOT_KEPT });
    show(api, true);
    const records: HTMLElement = await screen.findByRole('switch', { name: 'Keep connection records' });
    expect(records).not.toBeChecked();
    expect(records).toHaveAccessibleDescription("This is the default for the workspace's VPN servers. A server with its own setting keeps that. Each server states how many days it keeps records.");
    fireEvent.click(records);
    expect(records).not.toBeChecked();
    await waitFor((): void => expect(records).toBeChecked());
    fireEvent.click(records);
    await waitFor((): void => expect(records).not.toBeChecked());
    expect([kept, saved]).toEqual([[true, false], []]);
  });

  it('a refused change of it says why, and shows what the server holds', async () => {
    const { api } = fakeServer({ policy: { advertised: [], allow_citadel_relays: false }, candidates: [], hosted: false, own_turn: false, ...NOT_KEPT });
    show({ ...api, keepRecords: async (): Promise<VpnPolicyAnswer> => { throw new VpnPolicyRefusedError('Permission', 'Only admins can change this.'); } });
    fireEvent.click(await screen.findByRole('switch', { name: 'Keep connection records' }));
    await waitFor((): void => expect(toasts).toHaveBeenCalledWith(expect.anything(), { title: 'The change was not saved', description: 'Only admins can change this.' }));
    expect(screen.getByRole('switch', { name: 'Keep connection records' })).not.toBeChecked();
  });

  it('no candidates yet reads as a fact, and a hosted workspace says why its server cannot', async () => {
    const { api } = fakeServer({ policy: { advertised: [], allow_citadel_relays: false }, candidates: [], hosted: true, own_turn: true, ...NOT_KEPT });
    show(api);
    expect(await screen.findByText('No VPN servers have joined this workspace yet.')).toBeInTheDocument();
    expect(screen.getByTestId('vpn-advertise-hosted')).toHaveTextContent("This workspace's own server cannot carry VPN traffic.");
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it("a hosted workspace's switch is Citadel's relays, against the plan's allowance, and saves the same field", async () => {
    const { api, saved } = fakeServer({ policy: { advertised: [], allow_citadel_relays: true }, candidates: [FRANKFURT], hosted: true, own_turn: true, ...NOT_KEPT });
    show(api);
    const relays: HTMLElement = await screen.findByRole('switch', { name: "Allow VPN through Citadel's relays when nothing else connects" });
    expect(relays).toBeChecked();
    expect(relays).toBeEnabled();
    expect(relays).toHaveAccessibleDescription("Counts against your plan's relay allowance. Cloudflare's relay never carries VPN.");
    expect(screen.queryByText(/does not use Citadel's relays/)).toBeNull();
    fireEvent.click(relays);
    await waitFor((): void => expect(saved).toEqual([{ advertised: [], allow_citadel_relays: false }]));
  });

  it('self-hosted, the relay switch names its own relay and TURN servers, shows the saved value and saves the whole policy', async () => {
    const { api, saved } = fakeServer({ policy: { advertised: [FRANKFURT.cid], allow_citadel_relays: true }, candidates: [FRANKFURT], hosted: false, own_turn: true, ...NOT_KEPT });
    show(api);
    const relays: HTMLElement = await screen.findByRole('switch', { name: "Allow VPN through this workspace's relays when nothing else connects" });
    expect(relays).toBeChecked();
    expect(relays).toHaveAccessibleDescription('Uses the TURN servers you added.');
    fireEvent.click(relays);
    await waitFor((): void => expect(saved).toEqual([{ advertised: [FRANKFURT.cid], allow_citadel_relays: false }]));
  });

  it('a self-hosted workspace with no TURN server of its own has no relay switch, and says how to get one', async () => {
    const { api } = fakeServer({ policy: { advertised: [], allow_citadel_relays: true }, candidates: [FRANKFURT], hosted: false, own_turn: false, ...NOT_KEPT });
    show(api);
    expect(await screen.findByTestId('vpn-no-own-turn')).toHaveTextContent('Add a TURN server of your own to send VPN through a relay.');
    expect(screen.queryByRole('switch', { name: /relays/ })).toBeNull();
  });

  it("a hosted workspace's switch does not depend on TURN servers of its own", async () => {
    const { api } = fakeServer({ policy: { advertised: [], allow_citadel_relays: false }, candidates: [FRANKFURT], hosted: true, own_turn: false, ...NOT_KEPT });
    show(api);
    expect(await screen.findByRole('switch', { name: "Allow VPN through Citadel's relays when nothing else connects" })).toBeEnabled();
    expect(screen.queryByTestId('vpn-no-own-turn')).toBeNull();
  });

  it("a server built without VPN makes the card one sentence: no rows, no invitation, no error", async () => {
    const api: VpnPolicyApi = {
      read: async (): Promise<VpnPolicyAnswer> => { throw new VpnPolicyRefusedError('NotBuilt', 'built without vpn'); },
      save: async (): Promise<VpnPolicyAnswer> => { throw new Error('not reached'); },
      keepRecords: async (): Promise<VpnPolicyAnswer> => { throw new Error('not reached'); },
    };
    show(api);
    expect(await screen.findByTestId('vpn-advertise-no-vpn')).toHaveTextContent("VPN is not available on this workspace's server yet.");
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText(/Add a server you run|No VPN servers have joined|Roles/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('built without vpn')).toBeNull();
  });

  it("a server older than VPN names the update on a self-hosted workspace, and does not on a hosted one", async () => {
    const older: VpnPolicyApi = {
      read: async (): Promise<VpnPolicyAnswer> => { throw new VpnUnknownToServerError('unknown variant `WorkspaceVpn`'); },
      save: async (): Promise<VpnPolicyAnswer> => { throw new Error('not reached'); },
      keepRecords: async (): Promise<VpnPolicyAnswer> => { throw new Error('not reached'); },
    };
    show(older);
    expect((await screen.findByTestId('vpn-advertise-no-vpn')).textContent).toBe("This workspace's server doesn't allow VPN. Update the workspace server to use it.");
    cleanup();
    show(older, true);
    expect((await screen.findByTestId('vpn-advertise-no-vpn')).textContent).toBe("VPN isn't available on this workspace yet.");
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('any other refusal is still a readable failure with Try again', async () => {
    const api: VpnPolicyApi = {
      read: async (): Promise<VpnPolicyAnswer> => { throw new VpnPolicyRefusedError('Internal', 'the store failed'); },
      save: async (): Promise<VpnPolicyAnswer> => { throw new Error('not reached'); },
      keepRecords: async (): Promise<VpnPolicyAnswer> => { throw new Error('not reached'); },
    };
    show(api);
    expect(await screen.findByText(/the store failed/)).toBeInTheDocument();
    expect(screen.queryByTestId('vpn-advertise-no-vpn')).toBeNull();
  });
});
