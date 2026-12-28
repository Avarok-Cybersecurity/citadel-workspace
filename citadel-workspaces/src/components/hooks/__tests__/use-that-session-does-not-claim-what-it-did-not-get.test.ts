/**
 * "Use That Session" does not announce a session it did not get.
 *
 * With a session held by another connection the claim now answers
 * `held-by-another-connection`, and the toast still said "Session restored --
 * you are now using the session that was already open". Nothing had moved.
 *
 * With one no window has, it says to sign in, and nothing about another window.
 *
 * Mocked: the claim (a request to the agent).
 */
import { describe, it, expect, vi } from 'vitest';
import type { ClaimOutcome } from '@/lib/sessions/claim-session';

const h: { outcome: ClaimOutcome } = vi.hoisted((): { outcome: ClaimOutcome } => ({ outcome: { status: 'claimed' } }));

vi.mock('@/lib/sessions/claim-session', async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  claimSessionForThisTab: async (): Promise<ClaimOutcome> => h.outcome,
}));

import { makeSessionAlreadyConnectedHandler } from '../session-already-connected';

interface ToastCall { title?: string; action?: { onClick: () => void } }

describe('Use That Session', () => {
  it.each<[ClaimOutcome['status'], string]>([
    ['held-by-another-connection', 'Open in another browser window'],
    ['needs-sign-in', 'Sign in to continue'],
    ['claimed', 'Session restored'],
  ])('answers %s with "%s"', async (status: ClaimOutcome['status'], title: string) => {
    h.outcome = { status };
    const toasts: ToastCall[] = [];
    const handler: ReturnType<typeof makeSessionAlreadyConnectedHandler> = makeSessionAlreadyConnectedHandler({
      toast: (o: Record<string, unknown>): void => { toasts.push(o as ToastCall); },
      setState: vi.fn(),
    });
    await handler({ cid: '7', message: 'Session Already Connected' });
    toasts[0].action?.onClick();
    await vi.waitFor(() => expect(toasts.length).toBe(2));

    expect(toasts[1].title).toBe(title);
    if (status === 'needs-sign-in') expect(JSON.stringify(toasts[1])).not.toMatch(/another|window/i);
  });
});
