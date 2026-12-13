/**
 * `maxRetries` bounds the machine's patience, not the person's.
 *
 * "Retry Now" was disabled by `attempt >= maxRetries`. With the default budget
 * of 10 and a 2s doubling backoff capped at 300s, those attempts span roughly
 * 18 minutes -- so a laptop asleep past that woke into a modal whose Retry
 * button refused to retry, on a connection that was by then very likely fine.
 * Cancel was the only enabled control, and a reload the only real way out.
 *
 * Enabling the button is only half of it. `useRetry.retry` keeps incrementing
 * `attempt` and refuses once it passes `maxRetries`, so a button wired to it
 * works exactly once more and is then dead again -- which is why the test below
 * presses twice. Past the budget the press starts a fresh series instead.
 *
 * Since 2026-12-13 nothing says the budget is spent (retries are silent), so "spent" is read from
 * the attempt having happened and the button being back on "Try again".
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { render, screen, waitFor , type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectionRetryModal } from '../ConnectionRetryModal';
import { agentSeen } from '@/lib/connection-states/agent-seen';

/** A Mac whose agent has answered before: the "Can't reach Citadel Agent" state, with Try again. */
const MAC: Navigator = { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 } as unknown as Navigator;

vi.mock('@/lib/websocket-service', () => ({
  websocketService: { reset: vi.fn(), init: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('@/hooks/use-toast', () => ({
  useToast: (): { toast: Mock } => ({ toast: vi.fn() }),
}));

const onRetry: Mock = vi.fn();

function renderExhausted(): RenderResult {
  // maxRetries=1 so the very first failure spends the whole budget -- the same
  // state a real user reaches after ten, without waiting out the backoff.
  return render(
    <ConnectionRetryModal
      isOpen
      onClose={vi.fn()}
      onRetry={onRetry}
      maxRetries={1}
      navigatorRef={MAC}
    />,
  );
}

describe('manual retry after the automatic budget is spent', () => {
  beforeEach(() => {
    onRetry.mockReset();
    onRetry.mockRejectedValue(new Error('still down'));
    agentSeen.set('seen');
  });

  const spent = async (): Promise<void> => {
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('connection-primary')).toHaveAttribute('data-busy', 'false'));
  };

  it('leaves Retry Now enabled', async () => {
    renderExhausted();
    await spent();

    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('actually retries when pressed', async () => {
    renderExhausted();
    await spent();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(2));

    // Twice, deliberately. Continuing the spent series works once and then
    // refuses, so a single press cannot tell a real fix from a button that
    // merely looks enabled.
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(3));
  });

  it('closes on a retry that succeeds', async () => {
    const onClose: Mock = vi.fn();
    render(
      <ConnectionRetryModal isOpen onClose={onClose} onRetry={onRetry} maxRetries={1} navigatorRef={MAC} />,
    );
    await spent();

    onRetry.mockResolvedValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
