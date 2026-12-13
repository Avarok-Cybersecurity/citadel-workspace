/**
 * Learning why there is no path to a peer can take most of the 45 s connect deadline, so a call
 * that is still connecting after a while says so and can be given up on.
 */
import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ConnectingBanner } from '../CallStagePanels';
import { STILL_CONNECTING_AFTER_MS } from '@/lib/call/call-constants';

afterEach((): void => { vi.useRealTimers(); });

describe('a call that takes long to connect', () => {
  it('says it is still connecting, with a Cancel, only after a while', () => {
    vi.useFakeTimers();
    const onCancel: Mock = vi.fn();
    render(<ConnectingBanner onCancel={onCancel} />);

    expect(screen.getByText('Connecting…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();

    act((): void => { vi.advanceTimersByTime(STILL_CONNECTING_AFTER_MS - 1); });
    expect(screen.queryByText('Still connecting…')).toBeNull();

    act((): void => { vi.advanceTimersByTime(1); });
    expect(screen.getByText('Still connecting…')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
