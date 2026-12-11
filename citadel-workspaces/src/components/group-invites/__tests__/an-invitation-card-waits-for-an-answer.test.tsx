/**
 * The invitation card: who, what, who is in it, and the two answers. "Joining" until the server
 * says so, several behind one button, and no focus lost when a card goes. The answer is sent
 * through the real store over a stand-in socket (the one I/O edge), and answered as its event.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h: { sent: Array<Record<string, { request_id: string; response?: boolean }>> } = vi.hoisted(() => ({ sent: [] }));
vi.mock('@/lib/websocket-service', () => ({ websocketService: { sendMessage: async (r: never): Promise<void> => { h.sent.push(r); } } }));
vi.mock('@/lib/connection', () => ({
  connectionManager: { getConnectionInfo: (): unknown => ({ cid: 33n, username: 'bob' }), getTabSelectedSession: async (): Promise<null> => null },
}));

import { eventEmitter } from '@/lib/event-emitter';
import { addPendingInvite, getPendingInvites, settleInvite, type PendingInvite } from '@/lib/group-conversations/group-invites';
import { setInviteAnswer } from '@/lib/group-conversations/invite-answers';
import { GroupInviteCards, useInviteCards } from '../GroupInviteCards';

const invite = (n: number, over: Partial<PendingInvite> = {}): PendingInvite => ({ groupId: `11:${n}`, groupName: `Group ${n}`, inviterId: '11', inviterUsername: 'alice', ...over });
function Page(): JSX.Element {
  const cards: PendingInvite[] = useInviteCards();
  return <><GroupInviteCards invites={cards} /><main id="main-content" tabIndex={-1}><textarea aria-label="Message" /></main></>;
}
async function confirm(): Promise<void> {
  const asked = (): string | undefined => h.sent.flatMap((r) => ('GroupRespondRequest' in r ? [r.GroupRespondRequest.request_id] : [])).at(-1);
  await waitFor((): void => expect(asked()).toBeDefined());
  await act(async (): Promise<void> => { eventEmitter.emit('group:respond-succeeded', { requestId: asked() }); await Promise.resolve(); });
}

beforeEach((): void => { act((): void => { for (const i of [...getPendingInvites()]) settleInvite(i.groupId); }); h.sent.length = 0; });

describe('the card', () => {
  it('names the inviter, the group and who is in it', () => {
    render(<Page />);
    act((): void => { addPendingInvite(invite(1, { groupName: 'Design', members: [{ cid: 11n, username: 'alice' }, { cid: 12n, username: 'carol' }] })); });
    const card: HTMLElement = screen.getByRole('region', { name: 'alice invited you to "Design"' });
    expect(within(card).getByText('alice and carol are in it')).toBeTruthy();
  });

  it('says Joining, and stays, until the server confirms it', async () => {
    render(<Page />);
    act((): void => { addPendingInvite(invite(1)); });
    const join: HTMLElement = screen.getByTestId('invite-card-accept');
    join.focus();
    fireEvent.click(join);
    expect(join.textContent).toBe('Joining…');
    expect(document.activeElement, 'the focus stays on the button while it waits').toBe(join);
    fireEvent.click(join);
    await confirm();
    await waitFor((): void => expect(screen.queryByTestId('group-invite-card')).toBeNull());
    expect(h.sent.filter((r) => 'GroupRespondRequest' in r)).toHaveLength(1);
    await waitFor((): void => expect(document.activeElement, 'the focus goes to the page, not nowhere').toBe(document.getElementById('main-content')));
  });

  it('that was not confirmed says so and offers the same answer again, keeping the focus', async () => {
    render(<Page />);
    act((): void => { addPendingInvite(invite(1)); setInviteAnswer('11:1', { state: 'failed', answer: 'join', message: 'You have not joined.' }); });
    const failed: HTMLElement = within(screen.getByTestId('invite-card-failed')).getByRole('alert');
    expect(failed.textContent).toContain('You have not joined.');
    expect(screen.queryByTestId('invite-card-accept')).toBeNull();
    const again: HTMLElement = screen.getByRole('button', { name: 'Try again' });
    again.focus();
    fireEvent.click(again);
    const join: HTMLElement = screen.getByTestId('invite-card-accept');
    expect(join.textContent).toBe('Joining…');
    expect(document.activeElement).toBe(join);
    await confirm();
    await waitFor((): void => expect(screen.queryByTestId('group-invite-card')).toBeNull());
  });

  it('shows the newest in full and the rest behind a button', () => {
    render(<Page />);
    act((): void => { for (const n of [1, 2, 3]) addPendingInvite(invite(n)); });
    expect(screen.getAllByTestId('group-invite-card').map((c) => c.dataset.groupId)).toEqual(['11:3']);
    const more: HTMLElement = screen.getByRole('button', { name: '2 more invitations' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(screen.getAllByTestId('group-invite-card').map((c) => c.dataset.groupId)).toEqual(['11:3', '11:2', '11:1']);
  });

  it('arriving or being put away never takes the focus from someone typing', () => {
    render(<Page />);
    const field: HTMLElement = screen.getByRole('textbox', { name: 'Message' });
    field.focus();
    act((): void => { addPendingInvite(invite(1)); });
    expect(document.activeElement).toBe(field);
    fireEvent.click(screen.getByTestId('invite-card-dismiss'));
    expect(screen.queryByTestId('group-invite-card')).toBeNull();
    expect(getPendingInvites()).toHaveLength(1);
    expect(document.activeElement).toBe(field);
  });
});
