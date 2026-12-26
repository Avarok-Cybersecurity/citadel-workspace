/**
 * Every WorkspaceTurnRefusal the workspace server can send, said in plain words with its way out:
 * as a list that could not be read, and as a save the form sent. The table is keyed by the whole
 * union, so a new kind does not compile until it is expected here too.
 *
 * Doubled: only the port (src/test/turn-servers-fake.ts), the workspace server's boundary.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { WorkspaceTurnRefusal } from 'citadel-workspace-client-ts';
import { TurnServersCard } from '../TurnServersCard';
import { fakeTurnServers, type FakeTurnServers } from '@/test/turn-servers-fake';

afterEach(cleanup);

type Surface = 'turn-server.permission' | 'turn-server.refused' | 'turn-server.not-found' | 'turn-server.limit';
interface Expected { surface: Surface; says: string; control: 'ask-admin' | 'retry' }

const CANNOT: Expected = { surface: 'turn-server.permission', says: "You can't manage network settings", control: 'ask-admin' };
const EXPECTED: { readonly [K in WorkspaceTurnRefusal]: Expected } = {
  Permission: CANNOT,
  NotForYourRole: CANNOT,
  Invalid: { surface: 'turn-server.refused', says: 'Why Invalid.', control: 'retry' },
  NotFound: { surface: 'turn-server.not-found', says: 'That TURN server is no longer there', control: 'retry' },
  Limit: { surface: 'turn-server.limit', says: 'Why Limit. Delete a server you no longer use, then add this one.', control: 'retry' },
  NoKey: { surface: 'turn-server.refused', says: 'has no key to encrypt TURN credentials', control: 'retry' },
  Unreadable: { surface: 'turn-server.refused', says: "could not open this server's stored credentials", control: 'retry' },
  NoneConfigured: { surface: 'turn-server.refused', says: 'had no enabled TURN server to offer', control: 'retry' },
  Internal: { surface: 'turn-server.refused', says: 'failed while answering', control: 'retry' },
};
const KINDS: WorkspaceTurnRefusal[] = Object.keys(EXPECTED) as WorkspaceTurnRefusal[];

describe('a refused WorkspaceTurn request', () => {
  it.each(KINDS)('%s, as a list that could not be read, is said with its way out', async (refusal: WorkspaceTurnRefusal) => {
    const api: FakeTurnServers = fakeTurnServers([]);
    api.refuseNext.list = { refusal, reason: `why ${refusal}` };
    render(<TurnServersCard api={api} provided={[]} />);
    const { surface, says, control }: Expected = EXPECTED[refusal];
    const notice: HTMLElement = await screen.findByTestId(`recovery-${surface}`);
    expect(notice.textContent).toContain('TURN servers could not be loaded');
    expect(notice.textContent).toContain(says);
    expect(within(notice).getByTestId(`recovery-control-${control}`)).toBeTruthy();
    expect(screen.queryByTestId('network-turn-add')).toBeNull();
  });

  it.each(KINDS)('%s, as a refused save, is said under the form with its way out', async (refusal: WorkspaceTurnRefusal) => {
    const api: FakeTurnServers = fakeTurnServers([]);
    render(<TurnServersCard api={api} provided={[]} />);
    fireEvent.click(await screen.findByTestId('network-turn-add'));
    for (const [id, value] of [['turn-label', 'Office'], ['turn-region', 'Frankfurt'], ['turn-urls', 'turn:a.example.org'], ['turn-username', 'office'], ['turn-password', 'correct-horse']]) {
      fireEvent.change(document.getElementById(id) as HTMLElement, { target: { value } });
    }
    api.refuseNext.add = { refusal, reason: `why ${refusal}` };
    fireEvent.click(screen.getByTestId('turn-save'));
    const { surface, says }: Expected = EXPECTED[refusal];
    // In a form, trying again means typing the emptied password again.
    const shown: string = surface === 'turn-server.refused' ? 'turn-server.save-refused' : surface;
    const notice: HTMLElement = await within(screen.getByTestId('turn-server-form')).findByTestId(`recovery-${shown}`);
    expect(notice.textContent).toContain('This TURN server was not saved');
    expect(notice.textContent).toContain(says);
    if (shown === 'turn-server.save-refused') expect(notice.textContent).toContain('Type the password again, then save.');
  });
});
