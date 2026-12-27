/**
 * On a desktop a toast must not land on the chat's Send button.
 *
 * Bottom-right was chosen as empty margin, but in a conversation the composer and its Send button
 * are bottom-right. Staging, live audit 2026-12-25, 1024px with a touchscreen: "Connected! Now
 * viewing auditowner's workspace" lay over Send, and a tap on Send landed on the toast. The
 * composer publishes its height (--composer-room) while it is on screen, and index.css lifts the
 * toaster by it. Where the toast then lies is measured in a browser, by check:chat-ux's
 * aToastNeverCoversTheComposer: jsdom cannot tell which of the two layers places it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, type RenderResult } from '@testing-library/react';
import { MessageInput } from '@/components/chat/pane/MessageInput';

afterEach(cleanup);

function Composer(): JSX.Element {
  return (
    <MessageInput
      features={{ markdown: true, documents: true, files: true }} testId="composer" inputMessage="" messageType="text" recent={null} recipient="Ada"
      showMarkdownPreview={false} paused={false} isSending={false} awaitingAcceptFrom={null}
      onInputChange={vi.fn()} onInputFocus={vi.fn()} onInputBlur={vi.fn()} onSubmit={vi.fn()}
      onFileClick={vi.fn()} stagedFiles={[]} onUnstageFile={vi.fn()} linkCard={null} onRemoveLinkCard={vi.fn()} fileDestination={null} destinationEndToEnd={false}
      onFormat={vi.fn()} onTogglePreview={vi.fn()} onMessageTypeChange={vi.fn()} />
  );
}

describe('a toast and the composer', () => {
  it('the composer publishes its room while it is on screen, and takes it back when it goes', () => {
    const view: RenderResult = render(<Composer />);
    expect(document.documentElement.style.getPropertyValue('--composer-room')).toMatch(/px$/);
    view.unmount();
    expect(document.documentElement.style.getPropertyValue('--composer-room')).toBe('');
  });
});
