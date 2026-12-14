/**
 * The first screen's card, state by state (owner-approved design, 2026-12-14), on a clock the test
 * turns: the silhouette, still, under a second; one quiet line to the agent grace; then "Can’t reach
 * Citadel Agent" with Try again, and the connection dialog asked for once. The sign-in form is the
 * card on a device with no accounts, "Welcome back" on one with some, and the form takes the cards'
 * place when asked for. What the card says reaches the other voices through firstScreenVoice.
 *
 * Real: FirstScreen, its card, the wait and the voice. The form is the fixture's stand-in (Login is
 * tested drawn in the page in components/__tests__/the-sign-in-is-in-the-page.test.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { firstScreenVoice } from '@/lib/first-screen/card-voice';
import { AGENT_PILL_DELAY_MS } from '@/lib/reconnect/agent-restart';
import { AGENT_GRACE_MS } from '@/lib/reconnect/agent-grace';
import { CARD_WAIT_LINE } from '../SignInSilhouette';
import type { FirstScreenAccounts } from '../use-first-screen-accounts';
import { accountsOf, drawFirstScreen, handlers, MARA, type ScreenHandlers } from './first-screen-fixture';

let emit: MockInstance<typeof eventEmitter.emit>;
const requests = (): number => emit.mock.calls.filter(([event]) => event === 'connection:retry-requested').length;
const card = (): HTMLElement => screen.getByTestId('first-screen-card');
const line = (): string | null => screen.queryByTestId('first-screen-wait-line')?.textContent ?? null;
const pass = (ms: number): void => act((): void => { vi.advanceTimersByTime(ms); });

beforeEach((): void => {
  vi.useFakeTimers();
  emit = vi.spyOn(eventEmitter, 'emit');
});
afterEach((): void => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a: under a second', () => {
  it('is the form\'s silhouette, still, with nothing to tap and nothing said', () => {
    drawFirstScreen(accountsOf([], false), handlers());
    pass(AGENT_PILL_DELAY_MS - 1);
    expect(card().getAttribute('data-card')).toBe('still');
    expect(within(card()).getByText('Sign in')).toBeInTheDocument();
    expect(card().querySelector('[data-sign-in-mask="still"]')).not.toBeNull();
    expect(card().querySelector('[data-sign-in-mask="connecting"]')).toBeNull();
    // Drawn, not held invisible: the placeholder it replaces was the greeting's footprint with `invisible`.
    expect(card().querySelector('.invisible, [style*="visibility"]')).toBeNull();
    expect(within(card()).queryAllByRole('button')).toEqual([]);
    expect(line()).toBeNull();
    expect(firstScreenVoice.get()).toBe('waiting');
  });
});

describe('b: from a second to the agent grace', () => {
  it('says one quiet line, a computer\'s and a phone\'s own, and shimmers', () => {
    drawFirstScreen(accountsOf([], false), handlers());
    pass(AGENT_PILL_DELAY_MS);
    expect(line()).toBe(CARD_WAIT_LINE.computer);
    expect(card().querySelector('[data-sign-in-mask="connecting"]')).not.toBeNull();
    pass(AGENT_GRACE_MS - AGENT_PILL_DELAY_MS - 1);
    expect(line()).toBe(CARD_WAIT_LINE.computer);
    expect(requests()).toBe(0);
    expect(firstScreenVoice.get()).toBe('waiting');
    cleanup();
    drawFirstScreen(accountsOf([], false), handlers(), { computer: false, formOpen: false });
    pass(AGENT_PILL_DELAY_MS);
    expect(line()).toBe('Starting Citadel…');
  });
});

describe('e: at the agent grace with no agent', () => {
  it('says it cannot reach the agent, asks for the dialog once, and Try again asks again', () => {
    drawFirstScreen(accountsOf([], false), handlers());
    pass(AGENT_GRACE_MS);
    expect(card().getAttribute('data-card')).toBe('unreachable');
    expect(line()).toBe('Can’t reach Citadel AgentTry again');
    expect(firstScreenVoice.get()).toBe('down');
    expect(requests()).toBe(1);
    expect(card().querySelector('[data-sign-in-mask="connecting"]')).toBeNull();
    fireEvent.click(screen.getByTestId('first-screen-try-again'));
    expect(requests()).toBe(2);
  });

  it('fills in with the form when the agent comes back, and gives the word back', () => {
    const redraw: (next: FirstScreenAccounts) => void = drawFirstScreen(accountsOf([], false), handlers());
    pass(AGENT_GRACE_MS);
    redraw(accountsOf([], true));
    expect(within(card()).getByTestId('stub-sign-in')).toBeInTheDocument();
    expect(firstScreenVoice.get()).toBe('none');
  });
});

describe('c: signed out, on a device with no accounts', () => {
  it('the sign-in form is the card, in the page: no dialog', () => {
    drawFirstScreen(accountsOf([], true), handlers());
    expect(within(card()).getByTestId('stub-sign-in')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('sign-in-button')).toBeNull();
    expect(within(card()).getByTestId('create-account-button')).toHaveTextContent('Create an account');
    expect(firstScreenVoice.get()).toBe('none');
  });
});

describe('d: returning, on a device with accounts', () => {
  it('says "Welcome back" in the same card, and "Use another account" asks for the form', () => {
    const on: ScreenHandlers = handlers();
    drawFirstScreen(accountsOf([MARA], true), on);
    expect(within(card()).getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(within(card()).queryByTestId('stub-sign-in')).toBeNull();
    pass(1_000);
    fireEvent.click(screen.getByTestId('sign-in-button'), { detail: 1 });
    expect(on.onSignIn).toHaveBeenCalledTimes(1);
  });

  it('draws the form in the cards\' place once it is asked for', () => {
    drawFirstScreen(accountsOf([MARA], true), handlers(), { computer: true, formOpen: true });
    expect(within(card()).getByTestId('stub-sign-in')).toBeInTheDocument();
    expect(within(card()).queryByRole('heading', { name: 'Welcome back' })).toBeNull();
  });
});

describe('the first screen gone', () => {
  it('gives the word back to the pill and the dialog', () => {
    drawFirstScreen(accountsOf([], false), handlers());
    expect(firstScreenVoice.get()).toBe('waiting');
    cleanup();
    expect(firstScreenVoice.get()).toBe('none');
  });
});
