/**
 * Until the device's accounts are known the first screen offers nothing to tap, and it waits at
 * most ACCOUNTS_WAIT_CAP_MS from reaching an agent (AGENT_WAIT_CEILING_MS from mount without one) before drawing a new device's greeting. See first-screen-settle.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, screen } from '@testing-library/react';
import { ACCOUNTS_WAIT_CAP_MS, AGENT_WAIT_CEILING_MS, useAccountsSettled } from '../first-screen-settle';
import { accountsOf, drawFirstScreen, handlers, MARA } from './first-screen-fixture';

afterEach((): void => {
  cleanup();
  vi.useRealTimers();
});

describe('the first screen before its accounts are known', () => {
  it('shows a placeholder with no account, sign-in or create button', () => {
    drawFirstScreen(accountsOf([MARA], false), handlers());
    expect(screen.getByTestId('first-screen-pending')).toBeInTheDocument();
    expect(screen.getByTestId('first-screen').getAttribute('data-layout')).toBe('pending');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('create-account-button')).toBeNull();
    expect(screen.queryByTestId('sign-in-button')).toBeNull();
  });

  it('draws its buttons once they are (control)', () => {
    drawFirstScreen(accountsOf([], true), handlers());
    expect(screen.queryByTestId('first-screen-pending')).toBeNull();
    expect(screen.getByTestId('create-account-button')).toBeInTheDocument();
    expect(screen.getByTestId('sign-in-button')).toBeInTheDocument();
  });
});

describe('the wait for the accounts', () => {
  it('ends at the cap when a reached agent does not answer', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useAccountsSettled(false, true, ACCOUNTS_WAIT_CAP_MS, AGENT_WAIT_CEILING_MS));
    act((): void => { vi.advanceTimersByTime(ACCOUNTS_WAIT_CAP_MS - 1); });
    expect(result.current).toBe(false);
    act((): void => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(true);
  });

  it('does not start the cap before an agent is reached, and ends at the ceiling without one', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useAccountsSettled(false, false, ACCOUNTS_WAIT_CAP_MS, AGENT_WAIT_CEILING_MS));
    act((): void => { vi.advanceTimersByTime(AGENT_WAIT_CEILING_MS - 1); });
    expect(result.current).toBe(false);
    act((): void => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(true);
  });

  it('starts the cap when the agent is reached', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ reached }: { reached: boolean }) => useAccountsSettled(false, reached, ACCOUNTS_WAIT_CAP_MS, AGENT_WAIT_CEILING_MS), { initialProps: { reached: false } });
    act((): void => { vi.advanceTimersByTime(3_000); });
    rerender({ reached: true });
    act((): void => { vi.advanceTimersByTime(ACCOUNTS_WAIT_CAP_MS - 1); });
    expect(result.current).toBe(false);
    act((): void => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(true);
  });

  it('ends the moment the accounts are known', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ known }: { known: boolean }) => useAccountsSettled(known, true, ACCOUNTS_WAIT_CAP_MS, AGENT_WAIT_CEILING_MS), { initialProps: { known: false } });
    rerender({ known: true });
    expect(result.current).toBe(true);
  });

  it('does not go back to the placeholder when the saved list is read again', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ known }: { known: boolean }) => useAccountsSettled(known, true, ACCOUNTS_WAIT_CAP_MS, AGENT_WAIT_CEILING_MS), { initialProps: { known: true } });
    rerender({ known: false });
    expect(result.current).toBe(true);
  });
});
