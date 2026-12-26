/**
 * Activating a card of the map (a click, Enter, Space) opens that node's details: its figures and
 * only the settings it really has, each sent through the request the rest of the app uses. Escape
 * closes them and gives the focus back to the card.
 *
 * Doubled: the agent and the TURN port, as in the-map-shows-this-sessions-live-figures; and the
 * agent's socket for the volunteer settings (settings/__tests__/fake-volunteer-agent.ts).
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fakeAgent, lastSet, type Asked } from '@/components/settings/__tests__/fake-volunteer-agent';
import { networkPathStore } from '@/lib/network-path/session-network';
import { MAP_CID } from '@/test/network-map-fake';
import { SAMPLE_CIDS } from '@/test/network-topology-sample';
import { card, showMap, stubResizeObserver, type ShownMap } from './map-test-kit';

beforeAll(stubResizeObserver);
afterEach(() => { cleanup(); networkPathStore.forget(MAP_CID); });

async function open(name: string): Promise<HTMLElement> {
  fireEvent.click(card(name));
  return screen.findByTestId('node-dialog');
}

describe('a card of the map', () => {
  it('opens by Enter and by Space, says so, and gets the focus back on Escape', async () => {
    await showMap();
    const sam: HTMLElement = card('Sam');
    expect(sam.getAttribute('aria-label')).toContain('Press Enter to open its details and settings');
    for (const key of ['{Enter}', ' ']) {
      sam.focus();
      await userEvent.keyboard(key);
      expect(await screen.findByRole('dialog', { name: 'Sam' })).toBeTruthy();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(sam).toHaveFocus());
    }
  });

  it('for a peer: its paths, a pin sent to the agent, and its chat', async () => {
    const shown: ShownMap = await showMap();
    const dialog: HTMLElement = await open('Sam');
    // One peer's details: no picker of others.
    expect(within(dialog).queryByTestId('np-peer')).toBeNull();
    fireEvent.click(within(dialog).getAllByRole('button', { name: /Use this path/ })[0]);
    await waitFor(() => expect(shown.agent.sent).toEqual([{ kind: 'pin', peerCid: SAMPLE_CIDS.sam, cls: 'messaging', category: expect.any(String) }]));
    fireEvent.click(within(dialog).getByTestId('node-open-chat'));
    expect(shown.chats).toEqual([{ cid: SAMPLE_CIDS.sam, username: 'Sam' }]);
    await waitFor(() => expect(screen.queryByTestId('node-dialog')).toBeNull());
  });

  it('for this device: Volunteer Mode, its limits and the consent, saved through the agent', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    await showMap();
    const dialog: HTMLElement = await open('This Mac');
    fireEvent.click(await within(dialog).findByRole('switch', { name: 'Volunteer Mode' }));
    await waitFor(() => expect(lastSet(asked)?.mode.enabled).toBe(true));
    expect(asked.every(([, body]) => body.cid === MAP_CID)).toBe(true);
    expect(within(dialog).getByRole('button', { name: 'Save limits' })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('radio', { name: /Never/ }));
    await waitFor(() => expect(lastSet(asked)?.relay_use).toBe('never'));
  });

  it('for the workspace\'s own TURN server: its controls, moving with its row on the page', async () => {
    const { api } = await showMap();
    const dialog: HTMLElement = await open('Office TURN');
    expect(dialog.textContent).toContain("This workspace's TURN server");
    fireEvent.click(await within(dialog).findByRole('switch', { name: 'Enable Office TURN' }));
    await waitFor(() => expect(api.updated).toHaveLength(1));
    expect(within(dialog).getByTestId('network-turn-status').textContent).toBe('Disabled');
    expect(within(screen.getByTestId('network-turn-servers')).getByTestId('network-turn-status').textContent).toBe('Disabled');
  });

  it('for a Citadel or third-party relay: facts and what it carries for this session, nothing to change', async () => {
    await showMap();
    const dialog: HTMLElement = await open('Avarok relay 1');
    expect(dialog.textContent).toContain('Citadel relay');
    expect(within(dialog).getByTestId('node-facts').textContent).toContain('turn1.example.net');
    expect(within(dialog).getByTestId('node-carries').textContent).toMatch(/Alex.*Media.*Sam.*Media/);
    expect(within(dialog).queryByRole('switch')).toBeNull();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('node-dialog')).toBeNull());
    expect((await open('Cloudflare TURN')).textContent).toContain('Third-party relay');
  });

  it('for a volunteer: whom it carries, and whether volunteers may; for the server: its paths', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    await showMap();
    const volunteer: HTMLElement = await open('Jordan');
    expect(within(volunteer).getByTestId('node-carries').textContent).toContain('Priya');
    fireEvent.click(await within(volunteer).findByRole('radio', { name: /Never/ }));
    await waitFor(() => expect(lastSet(asked)?.relay_use).toBe('never'));
    expect(within(volunteer).queryByRole('switch')).toBeNull();
    fireEvent.keyDown(volunteer, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('node-dialog')).toBeNull());
    expect(within(await open('Workspace server')).getByTestId('np-server-paths')).toBeTruthy();
  });

  it('opens from a relay\'s row in its own card, which the list does not repeat', async () => {
    await showMap();
    expect(screen.getAllByTestId('map-connection').map((r) => r.getAttribute('data-kind'))).toEqual(['workspace_server', 'peer', 'peer', 'peer']);
    fireEvent.click(await within(screen.getByTestId('network-turn-servers')).findByRole('button', { name: 'Office TURN' }));
    expect(within(await screen.findByRole('dialog', { name: 'Office TURN' })).getByTestId('node-turn-server')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('node-dialog')).toBeNull());
    const provided: HTMLElement = screen.getByTestId('network-citadel-relays');
    fireEvent.click(within(provided).getByRole('button', { name: 'Avarok relay 1' }));
    expect(await screen.findByRole('dialog', { name: 'Avarok relay 1' })).toBeTruthy();
    // One the agent does not draw has nothing to open.
    expect(within(provided).queryByRole('button', { name: 'Avarok relay 2' })).toBeNull();
    expect(provided.textContent).toContain('Avarok relay 2');
  });

  it('opens from the list too', async () => {
    await showMap();
    fireEvent.click(screen.getAllByTestId('map-connection')[1]);
    expect(await screen.findByRole('dialog', { name: 'Alex' })).toBeTruthy();
  });
});
