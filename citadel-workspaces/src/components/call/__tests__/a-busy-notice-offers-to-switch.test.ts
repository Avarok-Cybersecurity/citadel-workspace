/**
 * A call that rings while another is live is declined as busy, and the person called is told.
 * The notice offered only "End my call", which left the caller to ring again; it now also offers
 * "Switch to this call": the live call ends and the caller is called back, as they called.
 *
 * Nothing is mocked: the notice is built by the real builder, the request travels the real
 * event bus, and the provider's hook runs under renderHook with recording leave/startCall.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { renderHook } from '@testing-library/react';
import { busyNotice, busyNoticeChoices, type BusyNotice, type BusyNoticeChoices } from '../busy-notice';
import { useSwitchToCaller } from '../use-switch-to-caller';
import { DIRECT_CALL } from '@/lib/call/call-state';
import type { DeclinedInvite } from '@/lib/call/call-manager-internals';

const CAROL: DeclinedInvite = { caller: { cid: 3n, username: 'carol' }, video: true, direct: true };

function choices(): BusyNoticeChoices & { endCurrent: Mock; switchTo: Mock } {
  return { endCurrent: vi.fn(), switchTo: vi.fn() };
}

describe('the busy notice', () => {
  it('offers "Switch to this call" next to "End my call" for a 1:1 caller', () => {
    const c: BusyNoticeChoices & { endCurrent: Mock; switchTo: Mock } = choices();
    const notice: BusyNotice = busyNotice(CAROL, c);
    expect(notice.title).toBe("Incoming call from carol: you're already in a call.");
    expect(notice.action.label).toBe('Switch to this call');
    expect(notice.cancel?.label).toBe('End my call');
    notice.action.onClick();
    expect(c.switchTo).toHaveBeenCalledWith(CAROL);
    expect(c.endCurrent).not.toHaveBeenCalled();
    notice.cancel?.onClick();
    expect(c.endCurrent).toHaveBeenCalledTimes(1);
  });

  it('offers only "End my call" for a room call, whose roster a call-back cannot rebuild', () => {
    const c: BusyNoticeChoices & { endCurrent: Mock; switchTo: Mock } = choices();
    const notice: BusyNotice = busyNotice({ ...CAROL, direct: false }, c);
    expect(notice.action.label).toBe('End my call');
    expect(notice.cancel).toBeNull();
  });
});

describe('switching to the declined call', () => {
  it('ends the live call first, then calls the caller back as they called', async () => {
    const order: string[] = [];
    const leave: Mock = vi.fn(async (): Promise<void> => { order.push('leave'); });
    const startCall: Mock = vi.fn(async (): Promise<void> => { order.push('start'); });
    const { unmount } = renderHook(() => useSwitchToCaller(leave, startCall));

    busyNotice(CAROL, busyNoticeChoices(vi.fn())).action.onClick();

    await vi.waitFor(() => expect(startCall).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['leave', 'start']);
    expect(startCall).toHaveBeenCalledWith([CAROL.caller], true, DIRECT_CALL);
    unmount();
  });

  it('is not acted on by a provider that has unmounted', () => {
    const leave: Mock = vi.fn(async (): Promise<void> => undefined);
    const startCall: Mock = vi.fn(async (): Promise<void> => undefined);
    const { unmount } = renderHook(() => useSwitchToCaller(leave, startCall));
    unmount();
    busyNoticeChoices(vi.fn()).switchTo(CAROL);
    expect(leave).not.toHaveBeenCalled();
  });
});
