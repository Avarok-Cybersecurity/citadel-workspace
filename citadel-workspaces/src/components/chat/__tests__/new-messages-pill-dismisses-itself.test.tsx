/**
 * The "N new messages" chip is temporary: it goes on its own after a few seconds, comes back
 * when more arrive, and goes at once when nothing is unseen.
 */
import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { AUTO_DISMISS_MS, NewMessagesPill } from '../NewMessagesPill';

afterEach(() => { vi.useRealTimers(); });

const state = (): string | null => screen.queryByTestId('new-messages-pill')?.getAttribute('data-state') ?? null;

describe('the new-messages chip', () => {
  it('says how many and where they are, as one 44px button', () => {
    render(<NewMessagesPill count={3} onView={(): void => {}} />);
    const chip: HTMLElement = screen.getByRole('button', { name: /3 new messages/ });
    expect(chip.textContent).toBe('3 new messages');
    expect(chip.className).toContain('min-h-[44px]');
    expect(chip.className).toContain('rounded-full');
  });

  it('dismisses itself after a few seconds', () => {
    vi.useFakeTimers();
    render(<NewMessagesPill count={3} onView={(): void => {}} />);
    act(() => { vi.advanceTimersByTime(AUTO_DISMISS_MS - 1); });
    expect(state()).toBe('open');
    act(() => { vi.advanceTimersByTime(1); });
    expect(state()).toBe('closed');
    act(() => { vi.advanceTimersByTime(500); });
    expect(state()).toBeNull();
  });

  it('comes back when more arrive after it went', () => {
    vi.useFakeTimers();
    const { rerender } = render(<NewMessagesPill count={3} onView={(): void => {}} />);
    act(() => { vi.advanceTimersByTime(AUTO_DISMISS_MS); });
    act(() => { vi.advanceTimersByTime(500); });
    expect(state()).toBeNull();
    rerender(<NewMessagesPill count={4} onView={(): void => {}} />);
    expect(state()).toBe('open');
    expect(screen.getByRole('button').textContent).toBe('4 new messages');
  });

  it('goes as soon as nothing is unseen', () => {
    vi.useFakeTimers();
    const { rerender } = render(<NewMessagesPill count={3} onView={(): void => {}} />);
    rerender(<NewMessagesPill count={0} onView={(): void => {}} />);
    expect(state()).toBe('closed');
  });

  it('jumps to the newest when pressed', () => {
    const onView: Mock<() => void> = vi.fn();
    render(<NewMessagesPill count={2} onView={onView} />);
    screen.getByRole('button').click();
    expect(onView).toHaveBeenCalledTimes(1);
  });
});
