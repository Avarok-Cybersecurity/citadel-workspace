/**
 * Dropping files anywhere on the conversation hands them to the composer, every one of them.
 *
 * Live (testers, 2026-10-04): dragging a file onto the chat did nothing, because drag-and-drop
 * only existed inside the Send File dialog. The chat became one drop target that SENT the first
 * file at once. Owner, 2026-12-03: a drop must not send; it stages the files in the composer, and
 * the Send button sends them (lib/chat/staged-files). This target only says which files came.
 *
 * No mocks of the components. jsdom has no layout, so WHERE the overlay sits is measured in a
 * real browser by scripts/check-chat-polish-geometry.mjs; this pins what it does and says.
 */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ChatDropTarget } from '../ChatDropTarget';
import { FileTransferModal } from '../FileTransferModal';

const FILE: File = new File(['hello'], 'plan.txt', { type: 'text/plain' });

/** What a browser puts on a drag that carries files, and on one that carries selected text. */
const SECOND: File = new File(['%PDF'], 'report.pdf', { type: 'application/pdf' });
const filesDrag: { dataTransfer: { types: string[]; files: File[] } } = { dataTransfer: { types: ['Files'], files: [FILE, SECOND] } };
const textDrag: { dataTransfer: { types: string[]; files: File[] } } = { dataTransfer: { types: ['text/plain'], files: [] } };

function target(onFiles: (files: readonly File[]) => void, unavailable: string | null = null): JSX.Element {
  return (
    <ChatDropTarget onFiles={onFiles} unavailable={unavailable} recipient="Ada" hint="They wait above the message box until you press Send." className="h-full" testId="chat">
      <p>conversation</p>
    </ChatDropTarget>
  );
}

describe('the chat as a drop target', () => {
  it('shows a drop overlay naming the peer while a file is dragged over it, and announces it', () => {
    render(target(vi.fn()));
    expect(screen.queryByTestId('chat-drop-overlay')).toBeNull();
    fireEvent.dragEnter(screen.getByTestId('chat'), filesDrag);
    expect(screen.getByTestId('chat-drop-overlay')).toHaveTextContent('Drop files to add them to your message to Ada');
    // The announcement is a region that exists before the drag, so it is read out when it fills.
    expect(screen.getByRole('status')).toHaveTextContent('Drop files to add them to your message to Ada');
  });

  it('hands every dropped file over, once, and clears the overlay', () => {
    const onFiles: (files: readonly File[]) => void = vi.fn();
    render(target(onFiles));
    fireEvent.dragEnter(screen.getByTestId('chat'), filesDrag);
    fireEvent.drop(screen.getByTestId('chat'), filesDrag);
    expect(onFiles).toHaveBeenCalledExactlyOnceWith([FILE, SECOND]);
    expect(screen.queryByTestId('chat-drop-overlay')).toBeNull();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('survives the pointer crossing child elements (enter, enter, leave keeps it up)', () => {
    render(target(vi.fn()));
    const chat: HTMLElement = screen.getByTestId('chat');
    fireEvent.dragEnter(chat, filesDrag);
    fireEvent.dragEnter(screen.getByText('conversation'), filesDrag);
    fireEvent.dragLeave(chat, filesDrag);
    expect(screen.getByTestId('chat-drop-overlay')).toBeInTheDocument();
    fireEvent.dragLeave(screen.getByText('conversation'), filesDrag);
    expect(screen.queryByTestId('chat-drop-overlay')).toBeNull();
  });

  it('ignores a drag that carries text, not files', () => {
    const onFiles: (files: readonly File[]) => void = vi.fn();
    render(target(onFiles));
    fireEvent.dragEnter(screen.getByTestId('chat'), textDrag);
    expect(screen.queryByTestId('chat-drop-overlay')).toBeNull();
    fireEvent.drop(screen.getByTestId('chat'), textDrag);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('where it cannot take a file says why on the overlay, takes nothing, and still claims the drop', () => {
    const onFiles: (files: readonly File[]) => void = vi.fn();
    render(target(onFiles, 'Drop files on the Messages tab to send them.'));
    const chat: HTMLElement = screen.getByTestId('chat');
    fireEvent.dragEnter(chat, filesDrag);
    expect(screen.getByTestId('chat-drop-overlay')).toHaveTextContent('Drop files on the Messages tab to send them.');
    expect(screen.getByRole('status')).toHaveTextContent('Messages tab');
    // fireEvent returns false when preventDefault was called, so the browser will not open the file.
    expect(fireEvent.drop(chat, filesDrag)).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
    expect(screen.queryByTestId('chat-drop-overlay')).toBeNull();
  });
});

describe('the chat behind an open Send File dialog', () => {
  it('does not take a second copy of a file dropped inside the dialog', () => {
    // React delivers a portal's events to its React ancestors: without the DOM-containment guard
    // the dialog's drop would also reach the chat, which would reopen the dialog with the file.
    const onFiles: (files: readonly File[]) => void = vi.fn();
    render(
      <ChatDropTarget onFiles={onFiles} unavailable={null} recipient="Ada" hint="They wait above the message box until you press Send." className="h-full" testId="chat">
        <FileTransferModal isOpen onClose={vi.fn()} onSendFile={vi.fn()} peerCid="42" />
      </ChatDropTarget>,
    );
    fireEvent.drop(screen.getByRole('dialog'), filesDrag);
    expect(onFiles).not.toHaveBeenCalled();
  });
});
