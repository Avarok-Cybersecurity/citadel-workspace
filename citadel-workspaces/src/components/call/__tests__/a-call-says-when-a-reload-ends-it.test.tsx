/** A reload this page cannot do without waits a minute for a call, and the call says why it ends and in how many seconds. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LAST_RESORT_WAIT_MS, nothingLeftToLose } from '@/lib/pwa/last-resort-reload';
import { holdReload } from '@/lib/pwa/reload-safety';
import { CallEndsNotice } from '../CallEndsNotice';

let release: Array<() => void>;
beforeEach((): void => { vi.useFakeTimers(); release = [holdReload('call')]; });
afterEach((): void => { release.forEach((r: () => void): void => r()); cleanup(); vi.useRealTimers(); });
const pass = (ms: number): Promise<void> => act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); });

it('counts the minute down, then lets the reload happen', async () => {
  render(<CallEndsNotice />);
  expect(screen.queryByRole('status')).toBeNull();
  let answer: boolean | null = null;
  void nothingLeftToLose(window.sessionStorage).then((free: boolean): void => { answer = free; });
  await pass(20_000);
  expect(screen.getByRole('status')).toHaveTextContent('Citadel has to reload to update. This call ends in 40 seconds.');
  await pass(39_000);
  expect(screen.getByRole('status')).toHaveTextContent('ends in 1 second.');
  expect(answer).toBeNull();
  await pass(LAST_RESORT_WAIT_MS - 59_000);
  expect(answer).toBe(true);
  expect(screen.queryByRole('status')).toBeNull();
});

it('says nothing where the reload would not happen anyway', async () => {
  release.push(holdReload('upload'));
  render(<CallEndsNotice />);
  void nothingLeftToLose(window.sessionStorage);
  await pass(20_000);
  expect(screen.queryByRole('status')).toBeNull();
});
