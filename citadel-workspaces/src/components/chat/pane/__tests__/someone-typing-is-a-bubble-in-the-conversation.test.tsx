/**
 * Someone typing is a bubble of dots where their message will appear, as Messages on an iPhone
 * draws it (owner, 2026-12-16: the header's dots were easy to miss). The real pane over a recording
 * transport: the typing notices come through the status port, as a peer's or a channel's do.
 *
 * MOCKS, and why: none beyond the transport double (the port boundary); the pane, its hooks, the
 * bubble and the announcer are production code.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { clearAllDraftsForTests } from '@/lib/chat/draft-store';
import { ChatPane } from '../ChatPane';
import { TYPING_BUBBLE_CLOSE_MS } from '../TypingBubble';
import { fakeTransport, fakeMessage, type FakeOptions, type Recorded } from '@/lib/chat/transport/__tests__/doubles/fake-transport';
import type { Typist } from '@/lib/chat/transport/chat-transport';

afterEach((): void => { cleanup(); clearAllDraftsForTests(); });

const PEER: FakeOptions = {
  kind: 'peer', self: { cid: 1n, username: 'me', displayName: 'You' }, counterpart: 'Bob',
  latest: { messages: [fakeMessage('m1', 'hello there', 1_700_000_000_000, false)], older: null },
  stated: { markdown: true, readReceipts: true, securityLevel: true, retention: true, optimistic: true, namesSenders: false, deliveryTicks: true },
  ports: { status: true, files: false, documents: false, settings: false, revise: false, reactions: false }, sendGate: 'allowed', recordsOnSend: true,
};
const GROUP: FakeOptions = { ...PEER, kind: 'node', stated: { ...PEER.stated, namesSenders: true, deliveryTicks: false } };

const bob: Typist = { username: 'bob', name: 'Bob' };
const ada: Typist = { username: 'ada', name: 'Ada' };
const cy: Typist = { username: 'cy', name: 'Cy' };

async function renderPane(options: FakeOptions): Promise<Recorded> {
  const { transport, recorded } = fakeTransport(options);
  render(
    <ConfirmDialogProvider>
      <ChatPane apps={null} transport={transport} pause={null} header={(): JSX.Element => <div />} titleBarNote={null} />
    </ConfirmDialogProvider>,
  );
  await screen.findByText('hello there');
  return recorded;
}

const typing = (recorded: Recorded, who: readonly Typist[]): void => { act((): void => recorded.status({ kind: 'typing', typing: who })); };
const bubble = (): HTMLElement => screen.getByTestId('chat-typing-bubble');
const follows = (a: Element, b: Element): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe('someone typing in a direct chat', () => {
  it('opens a bubble of three dots under the newest message, inside the list, and closes it when they stop', async () => {
    const recorded: Recorded = await renderPane(PEER);
    expect(bubble().dataset.typing).toBe('false');
    typing(recorded, [bob]);
    expect(bubble().dataset.typing).toBe('true');
    expect(bubble().querySelectorAll('.typing-dot')).toHaveLength(3);
    expect(follows(screen.getByText('hello there'), bubble())).toBe(true);
    // In the scrolling list, before the composer: it never moves the composer.
    expect(bubble().closest('[data-message-list]')).not.toBeNull();
    expect(follows(bubble(), screen.getByTestId('p2p-message-input'))).toBe(true);
    // Outside the transcript's log, and hidden: the dots are not a message to read out.
    expect(screen.getByRole('log', { name: 'Conversation' }).contains(bubble())).toBe(false);
    expect(bubble()).toHaveAttribute('aria-hidden', 'true');
    typing(recorded, []);
    expect(bubble().dataset.typing).toBe('false');
  });

  it('draws it as an incoming message: left, without a name, in the incoming colours', async () => {
    const recorded: Recorded = await renderPane(PEER);
    typing(recorded, [bob]);
    expect(screen.queryByTestId('chat-typing-who')).toBeNull();
    const box: Element | null = bubble().querySelector('.typing-bubble-box');
    expect(box?.className).toContain('bg-surface');
    expect(box?.className).toContain('rounded-tl-[6px]');
    expect(bubble().querySelector('.flex-row-reverse')).toBeNull();
  });

  it('tells a screen reader once when they start, not on every typing notice', async () => {
    const recorded: Recorded = await renderPane(PEER);
    const region: HTMLElement = screen.getByTestId('chat-typing-announcement');
    expect(region).toHaveAttribute('aria-live', 'polite');
    const changes: MutationRecord[] = [];
    const watcher: MutationObserver = new MutationObserver((records: MutationRecord[]): void => { changes.push(...records); });
    watcher.observe(region, { childList: true, characterData: true, subtree: true });
    typing(recorded, [bob]);
    await act(async (): Promise<void> => { await Promise.resolve(); });
    expect(region).toHaveTextContent('Bob is typing…');
    const afterStart: number = changes.length;
    expect(afterStart).toBeGreaterThan(0);
    typing(recorded, [bob, ada]);
    await act(async (): Promise<void> => { await Promise.resolve(); });
    expect(region).toHaveTextContent('Ada is typing…');
    const afterSecond: number = changes.length;
    expect(afterSecond).toBeGreaterThan(afterStart);
    // Each notice is a fresh list of the same people: nothing new to say.
    for (let i: number = 0; i < 5; i += 1) typing(recorded, [{ ...bob }, { ...ada }]);
    await act(async (): Promise<void> => { await Promise.resolve(); });
    expect(changes.length).toBe(afterSecond);
    expect(region).toHaveTextContent('Ada is typing…');
    typing(recorded, []);
    expect(region).toHaveTextContent('');
    typing(recorded, [bob]);
    expect(region).toHaveTextContent('Bob is typing…');
    watcher.disconnect();
  });
});

describe('someone typing in a group', () => {
  it('names the typist beside their face', async () => {
    const recorded: Recorded = await renderPane(GROUP);
    typing(recorded, [ada]);
    expect(screen.getByTestId('chat-typing-who')).toHaveTextContent('Ada');
    expect(bubble().querySelector('[data-testid="member-avatar-ada"]')).not.toBeNull();
  });

  it('stacks the faces of several and says how many others', async () => {
    const recorded: Recorded = await renderPane(GROUP);
    typing(recorded, [ada, bob, cy]);
    expect(screen.getByTestId('chat-typing-who')).toHaveTextContent('Ada and 2 others');
    expect(bubble().querySelector('[data-testid="member-avatar-ada"]')).not.toBeNull();
    expect(screen.getByTestId('chat-typing-announcement')).toHaveTextContent('3 people are typing…');
  });

  it('keeps showing who it was while it closes', async () => {
    const recorded: Recorded = await renderPane(GROUP);
    typing(recorded, [ada]);
    typing(recorded, []);
    expect(bubble().dataset.typing).toBe('false');
    expect(screen.getByTestId('chat-typing-who')).toHaveTextContent('Ada');
  });

  it('empties the closed row once it has closed, so nothing sits clipped out of sight', async () => {
    const recorded: Recorded = await renderPane(GROUP);
    expect(bubble().querySelector('.typing-bubble')).toBeNull();
    typing(recorded, [ada]);
    typing(recorded, []);
    expect(bubble().querySelector('.typing-bubble')).not.toBeNull();
    await waitFor((): void => { expect(bubble().querySelector('.typing-bubble')).toBeNull(); }, { timeout: TYPING_BUBBLE_CLOSE_MS * 4 });
    typing(recorded, [ada]);
    expect(screen.getByTestId('chat-typing-who')).toHaveTextContent('Ada');
  });
});

describe('a conversation nobody can type into from the other end (the scratchpad)', () => {
  it('draws no typing bubble and no typing announcer', async () => {
    await renderPane({ ...PEER, stated: { ...PEER.stated, deliveryTicks: false }, ports: { ...PEER.ports, status: false } });
    expect(screen.queryByTestId('chat-typing-bubble')).toBeNull();
    expect(screen.queryByTestId('chat-typing-announcement')).toBeNull();
  });
});
