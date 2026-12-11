/**
 * The attach control says, beside itself, where a file goes and who can read it: in a node
 * channel, the workspace server and the channel's members, since its files are encrypted to the
 * server rather than end to end. The line is the button's description, so a screen reader hears
 * it with the button. A conversation without files has neither.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MessageInput } from '../MessageInput';
import { NODE_FILES_DESTINATION } from '@/lib/chat/transport/node-files';

function composer(files: boolean, destination: { text: string; endToEnd: boolean } = { text: NODE_FILES_DESTINATION, endToEnd: false }): void {
  render(
    <MessageInput
      features={{ markdown: true, documents: true, files }} testId="composer" inputMessage="" messageType="text" recent={null} recipient="Ada Lovelace"
      showMarkdownPreview={false} paused={false} isSending={false} awaitingAcceptFrom={null}
      onInputChange={vi.fn()} onInputFocus={vi.fn()} onInputBlur={vi.fn()} onSubmit={vi.fn()} onFileClick={vi.fn()} stagedFiles={[]} onUnstageFile={vi.fn()} linkCard={null} onRemoveLinkCard={vi.fn()}
      fileDestination={destination.text} destinationEndToEnd={destination.endToEnd} onFormat={vi.fn()} onTogglePreview={vi.fn()} onMessageTypeChange={vi.fn()}
    />,
  );
}

describe('the attach control in a node channel', () => {
  it('says the file is kept on the workspace server for the channel', () => {
    composer(true);
    const line: HTMLElement = screen.getByTestId('attach-destination');
    expect(line).toHaveTextContent("Kept on the workspace server. Members of this space can read it.");
    fireEvent.keyDown(screen.getByTestId('composer-add'), { key: 'Enter' });
    expect(screen.getByRole('menuitem', { name: 'Send a file' })).toHaveAttribute('aria-describedby', line.id);
  });

  it('is drawn at every width, with a mark for where it is kept: a lock only for a chat nobody else can read', () => {
    composer(true);
    const kept: HTMLElement = screen.getByTestId('attach-destination');
    expect(kept.className).not.toMatch(/sr-only/);
    expect(kept.querySelector('svg')).toHaveAttribute('data-kept', 'server');
  });

  it('says who can read a direct chat, under the message box, on a phone too', () => {
    composer(true, { text: 'End-to-end encrypted. Only you and Teo Vance can read it.', endToEnd: true });
    const line: HTMLElement = screen.getByTestId('attach-destination');
    expect(line).toHaveTextContent('End-to-end encrypted. Only you and Teo Vance can read it.');
    expect(line.className).not.toMatch(/sr-only/);
    expect(line.querySelector('svg')).toHaveAttribute('data-kept', 'end-to-end');
  });

  it('is absent with the attach control where the conversation has no files', () => {
    composer(false);
    expect(screen.queryByTestId('attach-destination')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send file' })).toBeNull();
  });
});
