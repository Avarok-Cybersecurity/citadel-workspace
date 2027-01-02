/**
 * Connection records in Settings → VPN (20 §20.1): the account's choice is the agent's act; a server
 * that would keep records is asked about by name before it is used, with turning records off and
 * another server beside it; while connected the page says what is recorded and what is not confirmed.
 * Real: the panel, its hook and requests; stood in: the socket (fake-vpn-agent.ts).
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { VpnOfferedServer, VpnView } from 'citadel-internal-service-wasm-client';
import { VpnPanel } from '../VpnPanel';
import { KNOWN } from './fake-policy-api';
import { connectedView, FRANKFURT, LISBON, MIRA, offView } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { acts, fakeVpnAgent, lastSet, notify, signedIn, type Asked } from './fake-vpn-agent';

const KEEPS: VpnOfferedServer = { ...FRANKFURT, records: { Connections: { days: 30 } }, states: { on: true, days: 30 }, records_due: 30 };
const chosen = (view: VpnView): VpnView => ({ ...view, settings: { ...view.settings, server: { WorkspaceServer: { cid: FRANKFURT.cid } } } });

const show = (holds: VpnView): Asked => {
  const asked: Asked = fakeVpnAgent({ holds });
  render(<MemoryRouter><VpnPanel resolveCid={signedIn} workspace="Tidewater Labs" managesNetwork={false} policyApi={KNOWN} hosted={false} graph={null} /></MemoryRouter>);
  return asked;
};
const records = (): Promise<HTMLElement> => screen.findByLabelText('Connection records');
const choose = async (value: string): Promise<void> => { fireEvent.change(await records(), { target: { value } }); };
const turnOn = async (): Promise<void> => {
  await waitFor((): void => expect(screen.getByRole('switch', { name: 'VPN' })).not.toBeDisabled());
  fireEvent.click(screen.getByRole('switch', { name: 'VPN' }));
};
const click = (name: string): void => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name })); };

describe("the account's own choice", () => {
  it('is sent to the agent at once where nothing is to be agreed to', async () => {
    const asked: Asked = show(offView());
    await choose('Off');
    await waitFor((): void => expect(acts(asked)).toEqual([{ ChooseRecords: { choice: 'Off', agree_to: null } }]));
    await waitFor(async (): Promise<void> => expect(await records()).toHaveValue('Off'));
    expect(await records()).toHaveAccessibleDescription(/Never what you sent\. Each server has its own setting, and yours comes first\./);
  });

  it('turned on while connected, the server in use is asked about first, and the days go with it', async () => {
    const asked: Asked = show(connectedView());
    await choose('On');
    expect(await screen.findByRole('alertdialog', { name: 'Frankfurt keeps a record of where you connect.' })).toHaveTextContent('for 30 days. Citadel does not hold it.');
    expect(acts(asked)).toEqual([]);
    click('Use Frankfurt');
    await waitFor((): void => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(acts(asked)).toEqual([{ ChooseRecords: { choice: 'On', agree_to: { cid: FRANKFURT.cid, days: 30 } } }]);
    expect(lastSet(asked)).toBeUndefined();
  });
});

describe('a server that would keep records, chosen and turned on', () => {
  it('is used once agreed to, and not before', async () => {
    const asked: Asked = show(chosen(offView({ offered: [KEEPS, LISBON] })));
    await turnOn();
    await screen.findByRole('alertdialog', { name: 'Frankfurt keeps a record of where you connect.' });
    expect(lastSet(asked)).toBeUndefined();
    click('Use Frankfurt');
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(true));
    expect(acts(asked)).toEqual([{ AgreeRecords: { cid: FRANKFURT.cid, days: 30 } }]);
  });

  it('goes on with records turned off for every server', async () => {
    const asked: Asked = show(chosen(offView({ offered: [KEEPS, LISBON] })));
    await turnOn();
    await screen.findByRole('alertdialog');
    click('Turn records off for me');
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(true));
    expect(acts(asked)).toEqual([{ ChooseRecords: { choice: 'Off', agree_to: null } }]);
    expect(screen.getByTestId('vpn-servers-kept')).toHaveTextContent('Keeps only how much data you use each day. Records are off for you.');
  });

  it('"Choose another" sends nothing and goes to the servers', async () => {
    const asked: Asked = show(chosen(offView({ offered: [KEEPS, LISBON] })));
    await turnOn();
    await screen.findByRole('alertdialog');
    click('Choose another');
    await waitFor((): void => expect(screen.getByLabelText('Handled by')).toHaveFocus());
    expect([acts(asked), lastSet(asked)]).toEqual([[], undefined]);
  });

  it("comes after the workspace's own question", async () => {
    const asked: Asked = show(chosen(offView({ workspace_agreed: false, offered: [KEEPS] })));
    await turnOn();
    await screen.findByRole('alertdialog', { name: "Use Tidewater Labs's VPN servers?" });
    click('Turn VPN on');
    await screen.findByRole('alertdialog', { name: 'Frankfurt keeps a record of where you connect.' });
    click('Use Frankfurt');
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(true));
    expect(acts(asked)).toEqual(['AgreeWorkspace', { AgreeRecords: { cid: FRANKFURT.cid, days: 30 } }]);
  });

  it("is one question with a person's own, which says what they keep", async () => {
    const mira: VpnOfferedServer = { ...MIRA, agreed: false, records: { Connections: { days: 14 } }, states: { on: true, days: 14 }, records_due: 14 };
    const view: VpnView = offView({ offered: [mira] });
    const asked: Asked = show({ ...view, settings: { ...view.settings, server: { Person: { cid: MIRA.cid } } } });
    await turnOn();
    expect(await screen.findByRole('alertdialog', { name: "Use Mira Okafor's connection?" })).toHaveTextContent('The record stays with whoever runs Mira Okafor, for 14 days.');
    click('Turn VPN on');
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(true));
    expect(acts(asked)).toEqual([{ AgreePerson: { cid: MIRA.cid, identity: 'ab12', records: { Connections: { days: 14 } } } }]);
  });
});

describe('while connected', () => {
  it('says what is recorded, and that a change waits for the server', async () => {
    show({ ...connectedView(), records: { choice: 'On', kept: { Connections: { days: 30 } }, waiting: false } });
    expect(await screen.findByText('Recording where you connect · kept 30 days')).toBeInTheDocument();
    expect(screen.getByTestId('vpn-records-waiting')).toBeEmptyDOMElement();
    notify({ ...connectedView(), records: { choice: 'Off', kept: { Connections: { days: 30 } }, waiting: true } });
    expect(screen.getByTestId('vpn-records-waiting')).toHaveTextContent('Waiting for Frankfurt to confirm. Nothing is sent until it does.');
    notify({ ...connectedView(), records: { choice: 'On', kept: 'Counts', waiting: true } });
    expect(screen.getByTestId('vpn-records-waiting').textContent).toBe('Waiting for Frankfurt to confirm.');
    expect(screen.queryByTestId('vpn-recording')).toBeNull();
  });

  it('a server that keeps them for longer is kept by one click, which agrees and turns the VPN on again', async () => {
    const view: VpnView = chosen(connectedView({ state: { Stopped: 'KeepsMoreRecords' }, blocking: true }));
    const asked: Asked = show({ ...view, offered: [KEEPS, LISBON] });
    fireEvent.click(await screen.findByRole('button', { name: 'Keep using it' }));
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(true));
    expect(acts(asked)).toEqual([{ AgreeRecords: { cid: FRANKFURT.cid, days: 30 } }]);
  });
});
