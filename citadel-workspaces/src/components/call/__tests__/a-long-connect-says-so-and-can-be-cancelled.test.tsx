/**
 * Learning why there is no path to a peer can take most of the 45 s connect deadline, so a call
 * that is still connecting after a while says so, and can be given up on with the header's End.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { CallState } from '@/lib/call/call-state';
import { CallContext, type CallContextValue } from '@/lib/call/call-context';
import { STILL_CONNECTING_AFTER_MS } from '@/lib/call/call-constants';
import { aCall, callContext } from '@/test-utils/call-fixtures';
import { CallHeaderStrip } from '../CallHeaderStrip';

afterEach((): void => { vi.useRealTimers(); });

describe('a call that takes long to connect', () => {
  it('says it is still connecting only after a while, and can be ended throughout', () => {
    vi.useFakeTimers();
    const call: CallState = aCall({ status: 'connecting' });
    const value: CallContextValue = callContext({ call });
    render(<CallContext.Provider value={value}><CallHeaderStrip call={call} title="Bob" path={null} /></CallContext.Provider>);

    expect(screen.getByText('Connecting…')).toBeTruthy();

    act((): void => { vi.advanceTimersByTime(STILL_CONNECTING_AFTER_MS - 1); });
    expect(screen.queryByText('Still connecting…')).toBeNull();

    act((): void => { vi.advanceTimersByTime(1); });
    expect(screen.getByText('Still connecting…')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    expect(value.leave).toHaveBeenCalledTimes(1);
  });
});
