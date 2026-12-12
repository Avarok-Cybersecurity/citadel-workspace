/**
 * On a phone the long-press menu opens over the bubble, under the finger that is still down. Radix
 * selects an item on a pointerup it never saw go down, so lifting that finger reacted with 😂 and
 * closed the menu (touch-controls.spec.ts in CI, 2026-12). Its release selects nothing; the next
 * deliberate tap does.
 */
import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TextBubble } from '@/components/p2p/bubbles/TextBubble';
import type { P2PMessage } from '@/lib/p2p';
import type { ReactionBinding } from '@/components/chat/shared/reactions/reaction-binding';
import { LONG_PRESS_MS } from '../use-long-press';
import { RELEASE_ECHO_MS } from '../release-guard';
import { installPointerEventShape } from './doubles/pointer-event-shape';

afterEach(() => { vi.useRealTimers(); });
installPointerEventShape();

const message: P2PMessage = { id: 'm1', content: 'hello there', sender_cid: 2n, recipient_cid: 1n, timestamp: 1, index: 0, status: 'delivered', message_type: 'text' };
const FINGER: number = 7;
const touch: PointerEventInit = { pointerType: 'touch', isPrimary: true, pointerId: FINGER, clientX: 10, clientY: 10 };

function longPressOpens(onReact: Mock<(emoji: string) => void>): void {
  vi.useFakeTimers();
  const reactions: ReactionBinding = { chips: [], nameFor: (): string => 'Ada', onReact, frequent: ['👍', '❤️', '😂', '🎉'] };
  render(<TextBubble message={message} isOwn={false} quoted={null} senderName="Ada" onReply={(): void => {}} reactions={reactions} />);
  fireEvent.pointerDown(screen.getByTestId('message-row'), touch);
  act(() => { vi.advanceTimersByTime(LONG_PRESS_MS); });
  expect(screen.queryByRole('menu')).not.toBeNull();
}

const emoji = (): HTMLElement => screen.getByRole('menuitem', { name: 'React with 😂' });

describe('the finger that long-pressed', () => {
  it('lifted over a reaction, picks nothing and leaves the menu open', () => {
    const onReact: Mock<(emoji: string) => void> = vi.fn();
    longPressOpens(onReact);
    fireEvent.pointerUp(emoji(), touch);
    fireEvent.click(emoji());
    expect(onReact).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeNull();
  });

  it('then a deliberate tap on the reaction picks it', () => {
    const onReact: Mock<(emoji: string) => void> = vi.fn();
    longPressOpens(onReact);
    fireEvent.pointerUp(emoji(), touch);
    fireEvent.pointerDown(emoji(), { ...touch, pointerId: FINGER + 1 });
    fireEvent.pointerUp(emoji(), { ...touch, pointerId: FINGER + 1 });
    fireEvent.click(emoji());
    expect(onReact).toHaveBeenCalledWith('😂');
  });

  it('does not stop a later click that is someone choosing (keyboard, screen reader)', () => {
    const onReact: Mock<(emoji: string) => void> = vi.fn();
    longPressOpens(onReact);
    fireEvent.pointerUp(emoji(), touch);
    act(() => { vi.advanceTimersByTime(RELEASE_ECHO_MS); });
    fireEvent.click(emoji());
    expect(onReact).toHaveBeenCalledWith('😂');
  });
});

describe('the mouse button that right-clicked where the menu had to move to fit', () => {
  const MOUSE: number = 1;
  const NARROW_PX: number = 390;
  const middle: PointerEventInit = { pointerType: 'mouse', isPrimary: true, pointerId: MOUSE, button: 2, clientX: 180, clientY: 100 };

  it('picks nothing when it is let go over the menu', () => {
    const width: number = window.innerWidth;
    window.innerWidth = NARROW_PX;
    const onReact: Mock<(emoji: string) => void> = vi.fn();
    const reactions: ReactionBinding = { chips: [], nameFor: (): string => 'Ada', onReact, frequent: ['👍', '❤️', '😂', '🎉'] };
    render(<TextBubble message={message} isOwn={false} quoted={null} senderName="Ada" onReply={(): void => {}} reactions={reactions} />);
    const row: HTMLElement = screen.getByTestId('message-row');
    fireEvent.pointerDown(row, middle);
    fireEvent.contextMenu(row, { button: 2, buttons: 2, clientX: 180, clientY: 100 });
    fireEvent.pointerUp(emoji(), middle);
    expect(onReact).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeNull();
    window.innerWidth = width;
  });
});
