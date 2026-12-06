/**
 * A message's menu opens by right-click, by a long press on touch, by the keyboard's menu key
 * or Shift+F10 on the focused message, and by the "Message actions" button -- one menu, the same
 * actions, and only the ones that work.
 */
import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TextBubble } from '@/components/p2p/bubbles/TextBubble';
import type { P2PMessage } from '@/lib/p2p';
import type { ReactionBinding } from '@/components/chat/shared/reactions/reaction-binding';
import { LONG_PRESS_MS } from '../use-long-press';

afterEach(() => { vi.useRealTimers(); });

// jsdom has no PointerEvent, so a dispatched pointerdown carried no pointerType and no isPrimary.
// The browser's own shape, not a stand-in for anything of ours.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventShape extends MouseEvent {
    readonly pointerType: string;
    readonly isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? '';
      this.isPrimary = init.isPrimary ?? false;
    }
  }
  vi.stubGlobal('PointerEvent', PointerEventShape);
}

/** The action rows, not the reaction bar's emojis or its "+". */
const isAction = (e: HTMLElement): boolean => !e.hasAttribute('data-emoji') && e.getAttribute('data-testid') !== 'reaction-more';

const message: P2PMessage = { id: 'm1', content: 'hello there', sender_cid: 2n, recipient_cid: 1n, timestamp: 1, index: 0, status: 'delivered', message_type: 'text' };
const reactions: ReactionBinding = { chips: [], nameFor: (): string => 'Ada', onReact: (): void => {}, frequent: ['👍', '❤️', '😂', '🎉'] };
const bubble = (extra: Partial<Parameters<typeof TextBubble>[0]> = {}): JSX.Element => (
  <TextBubble message={message} isOwn={false} quoted={null} senderName="Ada" onReply={(): void => {}} reactions={reactions} {...extra} />
);
const row = (): HTMLElement => screen.getByTestId('message-row');
const menu = (): HTMLElement | null => screen.queryByRole('menu');
const touch = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number, y: number): void => {
  fireEvent[type](row(), { pointerType: 'touch', isPrimary: true, clientX: x, clientY: y });
};

describe('the bubble menu opens', () => {
  it('on right-click', () => {
    render(bubble());
    fireEvent.contextMenu(row(), { clientX: 40, clientY: 40 });
    expect(menu()).not.toBeNull();
  });

  it(`on a touch held still for ${LONG_PRESS_MS} ms, with a buzz`, () => {
    vi.useFakeTimers();
    const vibrate: Mock<(pattern: VibratePattern) => boolean> = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });
    render(bubble());
    touch('pointerDown', 10, 10);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS - 1); });
    expect(menu()).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(menu()).not.toBeNull();
    expect(vibrate).toHaveBeenCalled();
  });

  it('not on a touch that moves (a scroll) or lifts early (a tap)', () => {
    vi.useFakeTimers();
    render(bubble());
    touch('pointerDown', 10, 10);
    touch('pointerMove', 10, 40);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS * 2); });
    touch('pointerDown', 10, 10);
    touch('pointerUp', 10, 10);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS * 2); });
    expect(menu()).toBeNull();
  });

  it.each([['Shift+F10', { key: 'F10', shiftKey: true }], ['the Menu key', { key: 'ContextMenu', shiftKey: false }]])('on %s with the message focused', (_name, key) => {
    render(bubble());
    row().focus();
    fireEvent.keyDown(row(), key);
    expect(menu()).not.toBeNull();
  });

  it('from the Message actions button', async () => {
    render(bubble());
    await userEvent.click(screen.getByRole('button', { name: 'Message actions' }));
    expect(menu()).not.toBeNull();
  });
});

describe('the bubble menu offers', () => {
  it('reactions above the actions, and only actions that work', async () => {
    render(bubble());
    fireEvent.contextMenu(row(), { clientX: 40, clientY: 40 });
    const open: HTMLElement = screen.getByRole('menu');
    expect(within(open).getByTestId('reaction-bar')).toBeTruthy();
    const actions: string[] = within(open).getAllByRole('menuitem').filter(isAction).map((e) => e.textContent ?? '');
    // Someone else's message: no Edit, no Delete; no link or forward, which the app does not have.
    expect(actions).toEqual(['Reply', 'Copy text', 'Select text', 'Info']);
  });

  it('Edit and Delete on the reader\'s own message where they work', () => {
    render(bubble({ isOwn: true, onEdit: (): void => {}, onDelete: (): void => {} }));
    fireEvent.contextMenu(row(), { clientX: 40, clientY: 40 });
    const actions: string[] = within(screen.getByRole('menu')).getAllByRole('menuitem').filter(isAction).map((e) => e.textContent ?? '');
    expect(actions).toEqual(['Reply', 'Copy text', 'Select text', 'Edit', 'Info', 'Delete']);
  });

  it('no Copy for a bubble that is not text', () => {
    render(<TextBubble message={message} isOwn={false} quoted={null} onReply={(): void => {}}><span>file card</span></TextBubble>);
    fireEvent.contextMenu(row(), { clientX: 40, clientY: 40 });
    expect(within(screen.getByRole('menu')).queryByText('Copy text')).toBeNull();
  });

  it('Copy puts the message text on the clipboard', async () => {
    const writeText: Mock<(text: string) => Promise<void>> = vi.fn(async (): Promise<void> => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(bubble());
    fireEvent.contextMenu(row(), { clientX: 40, clientY: 40 });
    await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Copy text' }));
    expect(writeText).toHaveBeenCalledWith('hello there');
  });

  it('Info shows when it was sent, inside the menu', async () => {
    render(bubble());
    fireEvent.contextMenu(row(), { clientX: 40, clientY: 40 });
    await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Info' }));
    const info: HTMLElement = screen.getByTestId('bubble-info');
    expect(info.textContent).toContain('Sent');
    expect(info.textContent).not.toContain('Status'); // delivery is the sender's to know
  });
});
