/**
 * On a touchscreen a message's ⋮ is not drawn until the message is used: a tap shows it, the next
 * hides it, an open menu shows it, and closing the menu hides it again. jsdom evaluates no media
 * query, so what is asserted is the coarse-pointer-only class on the ⋮'s wrapper; the real engine
 * asserts the rest (integration-tests touch-controls.spec.ts).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TextBubble } from '@/components/p2p/bubbles/TextBubble';
import type { P2PMessage } from '@/lib/p2p';
import { LONG_PRESS_MS } from '../use-long-press';
import { TOUCH_HIDDEN } from '../use-touch-reveal';

afterEach(() => { vi.useRealTimers(); });

// jsdom has no PointerEvent, so a dispatched pointerdown carried no pointerType and no isPrimary.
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

const message: P2PMessage = { id: 'm1', content: 'hello there', sender_cid: 2n, recipient_cid: 1n, timestamp: 1, index: 0, status: 'delivered', message_type: 'text' };
const text = (): HTMLElement => screen.getByText('hello there');
const row = (): HTMLElement => screen.getByTestId('message-row');
const dotsHidden = (): boolean => {
  const wrapper: HTMLElement | null = screen.getByRole('button', { name: 'Message actions', hidden: true }).parentElement;
  if (wrapper === null) throw new Error('the ⋮ has no wrapper');
  return wrapper.classList.contains(TOUCH_HIDDEN);
};
const menu = (): HTMLElement | null => screen.queryByRole('menu');
const escape = (): void => { fireEvent.keyDown(document.body, { key: 'Escape' }); };

describe('on a touchscreen the ⋮', () => {
  it('is hidden until the message is tapped, and a second tap hides it', () => {
    render(<TextBubble message={message} isOwn={false} quoted={null} onReply={(): void => {}} />);
    expect(dotsHidden()).toBe(true);
    fireEvent.click(text());
    expect(dotsHidden()).toBe(false);
    fireEvent.click(text());
    expect(dotsHidden()).toBe(true);
  });

  it('shows while the menu is open, and hides when it closes', () => {
    render(<TextBubble message={message} isOwn={false} quoted={null} onReply={(): void => {}} />);
    fireEvent.contextMenu(row(), { clientX: 40, clientY: 40 });
    expect(menu()).not.toBeNull();
    expect(dotsHidden()).toBe(false);
    escape();
    expect(menu()).toBeNull();
    expect(dotsHidden()).toBe(true);
  });

  it('is not revealed by a tap on something in the bubble that has its own action', () => {
    render(<TextBubble message={message} isOwn={false} quoted={null} onReply={(): void => {}}><button type="button">Open file</button></TextBubble>);
    fireEvent.click(screen.getByRole('button', { name: 'Open file' }));
    expect(dotsHidden()).toBe(true);
  });

  it('is revealed by a tap straight after a long press menu closes: the press is not taken for its echo', () => {
    vi.useFakeTimers();
    render(<TextBubble message={message} isOwn={false} quoted={null} onReply={(): void => {}} />);
    fireEvent.pointerDown(row(), { pointerType: 'touch', isPrimary: true, clientX: 10, clientY: 10 });
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS); });
    fireEvent.pointerUp(row(), { pointerType: 'touch', isPrimary: true, clientX: 10, clientY: 10 });
    expect(menu()).not.toBeNull();
    escape();
    expect(dotsHidden()).toBe(true);
    fireEvent.pointerDown(text(), { pointerType: 'touch', isPrimary: true, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(text(), { pointerType: 'touch', isPrimary: true, clientX: 10, clientY: 10 });
    fireEvent.click(text());
    expect(dotsHidden()).toBe(false);
  });
});
