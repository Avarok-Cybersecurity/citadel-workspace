/**
 * A space's chat adds no bar of its own above the messages. At 1280 by 800 five bars stood above
 * the first message (the app's, the space's, its tabs, "12 members, 8 online" and a tab row holding
 * the one tab "Messages"), and the list had 340 of 800px. The count is in the members list the
 * circles open, who is typing is a bubble under the newest message where the reply will appear, and a row of one tab is
 * not drawn. The formats sit behind their button at every width, as they did on a phone.
 *
 * MOCKS, and why: only the socket, as in a-node-channel-shows-who-read-reacted-and-is-typing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { clearAllDraftsForTests } from '@/lib/chat/draft-store';
import { groupMessagingManager } from '@/lib/group-messaging-manager';
import { channelSignals } from '@/lib/group-conversations/channel-signals';
import { channelServer, channelMessage } from '@/lib/chat/transport/__tests__/doubles/channel-server';
import type { ChatSelf } from '@/lib/chat/transport/chat-transport';
import type { WorkspaceMember } from '@/types/workspace-entities';

vi.mock('@/lib/workspace-service', async () => ({
  default: (await import('@/lib/chat/transport/__tests__/doubles/channel-server')).channelServer.service,
}));

const { NodeChat } = await import('../NodeChat');

const CHANNEL: string = 'c0ffee00-0000-4000-8000-000000000009';
const SELF: ChatSelf = { cid: 7n, username: 'ada', displayName: 'Ada Lovelace' };
const member = (username: string, displayName: string): WorkspaceMember => ({ id: username, username, displayName, isOnline: true }) as WorkspaceMember;
const ROSTER: WorkspaceMember[] = [member('ada', 'Ada Lovelace'), member('bob', 'Bob Byte')];

async function open(rules: string | null): Promise<void> {
  render(
    <ConfirmDialogProvider>
      <NodeChat nodeId="space-design" channelId={CHANNEL} channelName="Design" self={SELF} sendRestriction="allowed" rules={rules} members={ROSTER} managesSubscription={false} />
    </ConfirmDialogProvider>,
  );
  await screen.findByText('Morning all');
}

/** `b` comes after `a` in the page. */
const follows = (a: Element, b: Element): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

beforeEach((): void => {
  HTMLElement.prototype.scrollTo = function scrollTo(): void {};
  groupMessagingManager.clearAll();
  channelSignals.replaceCursors(CHANNEL, []);
  channelServer.reset(CHANNEL, 'ada', [channelMessage('m1', 'bob', 'Morning all', 1_700_000_000_000, {})]);
  channelServer.sessionCid = SELF.cid;
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach((): void => { cleanup(); clearAllDraftsForTests(); vi.restoreAllMocks(); });

describe('a space\'s chat', () => {
  it('draws no header and no row of one tab above the messages', async () => {
    await open(null);
    expect(screen.queryByTestId('node-chat-header')).toBeNull();
    expect(screen.queryByTestId('node-chat-roster')).toBeNull();
    expect(document.querySelectorAll('[data-testid^="chat-tab-"]')).toHaveLength(0);
  });

  it('still shows the space\'s rules, and nothing else, above the messages', async () => {
    await open('Keep it about the design.');
    expect(screen.getByTestId('channel-rules')).toHaveTextContent('Keep it about the design.');
    expect(screen.queryByTestId('node-chat-roster')).toBeNull();
  });

  it('says who is typing in a bubble after the messages, and nothing above the composer', async () => {
    await open(null);
    await act(async (): Promise<void> => { channelServer.typing('bob'); });
    await waitFor((): void => { expect(screen.getByTestId('chat-typing-bubble').dataset.typing).toBe('true'); });
    expect(screen.getByTestId('chat-typing-who')).toHaveTextContent('Bob Byte');
    expect(follows(screen.getByText('Morning all'), screen.getByTestId('chat-typing-bubble'))).toBe(true);
    // Inside the scrolling list, so the composer never moves for it.
    expect(screen.getByTestId('chat-typing-bubble').closest('[data-message-list]')).not.toBeNull();
    expect(screen.queryByTestId('node-chat-typing')).toBeNull();
  });

  it('has one "+" beside the message box for a file, the formats and what was opened here, and it shows the format that is on', async () => {
    await open(null);
    const composer: HTMLElement = screen.getByTestId('chat-composer');
    expect(Array.from(composer.querySelectorAll('button')).map((b: Element): string | null => b.getAttribute('aria-label'))).toEqual(['Add to the message', 'Send message']);
    expect(screen.queryByTestId('message-type-markdown')).toBeNull();
    await userEvent.click(screen.getByTestId('composer-add'));
    expect(screen.getByTestId('p2p-send-file')).toHaveTextContent('Send a file');
    expect(screen.getByTestId('message-type-text')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByTestId('message-type-markdown'));
    expect(screen.getByTestId('composer-add')).toHaveAccessibleName('Add to the message. Markdown is on');
  });

  it('names where the message goes in the box itself', async () => {
    await open(null);
    expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Message Design');
  });
});
