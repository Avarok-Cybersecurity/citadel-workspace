import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { renderHook, act } from '@testing-library/react';

/**
 * The intent dialog must not open on top of the dialog explaining why nothing
 * works yet.
 *
 * On the hosted UI this is the FIRST-RUN state rather than an edge case. The
 * page is served from work.avarok.net; the agent runs on the visitor's own
 * machine; until they install it, `wss://local.avarok.net:12345` refuses.
 * Verified against production: clicking "Create Account" put the intent dialog
 * on screen underneath `ConnectionRetryModal`, while `OfflineBanner` said the
 * same thing across the top. Three notices for one condition, two of them
 * modal, each with its own focus trap.
 *
 * `ConnectionRetryModal` is the one that must win — it alone carries the agent
 * download links and the command to run it.
 *
 * The two directions are pinned separately on purpose. "Does not open while
 * unreachable" alone would pass for a hook that never opens at all, which is
 * the failure this whole feature is; "opens when healthy" alone would pass for
 * the stacking behaviour that shipped.
 *
 * Reachable is this tab's transport readiness, driven here for real (no mock): only a FAILED
 * transport closes or refuses the dialog. While one is being chosen -- the in-page agent starting,
 * a leader change -- it opens and stays open; what is pressed in it waits for the agent.
 */
// Production, so `isOnboardingEnabled()` is true — the dialog is a prod-only
// feature and a dev-defaulted gate would make every assertion here vacuous.
vi.mock('@/lib/debug-config', () => ({
  isOnboardingEnabled: (): boolean => true,
  debugLog: (): void => {},
}));

vi.mock('@/lib/workspace-init-prompt', () => ({
  suppressInitPrompt: (): boolean => true,
}));

import { useOnboardingIntent } from '../useOnboardingIntent';
import { AgentTransportFailedError, transportReadiness } from '@/lib/mobile-onboarding/transport-readiness';

const fail = (): void => transportReadiness.failed(new AgentTransportFailedError('did-not-open', 'refused'));

describe('the intent dialog and the unreachable agent', () => {
  beforeEach(() => {
    act(() => transportReadiness.ready('worker'));
  });

  it('opens when the agent is reachable', () => {
    const beginWizard: Mock = vi.fn();
    const { result } = renderHook(() => useOnboardingIntent(beginWizard, vi.fn()));

    act(() => result.current.request());

    expect(result.current.open).toBe(true);
    // The wizard waits for an answer; it is not started alongside the question.
    expect(beginWizard).not.toHaveBeenCalled();
  });

  it('does not open while the agent is unreachable', () => {
    act(fail);
    const beginWizard: Mock = vi.fn();
    const { result } = renderHook(() => useOnboardingIntent(beginWizard, vi.fn()));

    act(() => result.current.request());

    expect(result.current.open).toBe(false);
    // And does NOT fall through to the wizard, which would open on a connection
    // that cannot complete, on top of the dialog explaining why.
    expect(beginWizard).not.toHaveBeenCalled();
  });

  it('closes an open dialog when the agent goes away', () => {
    const beginWizard: Mock = vi.fn();
    const { result, rerender } = renderHook(() => useOnboardingIntent(beginWizard, vi.fn()));

    act(() => result.current.request());
    expect(result.current.open).toBe(true);

    act(fail);
    rerender();

    expect(result.current.open).toBe(false);
  });

  it('opens, and stays open, while a transport is being chosen', () => {
    act(() => transportReadiness.selecting());
    const beginWizard: Mock = vi.fn();
    const { result } = renderHook(() => useOnboardingIntent(beginWizard, vi.fn()));

    act(() => result.current.request());
    expect(result.current.open).toBe(true);
    act(() => transportReadiness.ready('worker'));
    act(() => transportReadiness.selecting());
    expect(result.current.open).toBe(true);
  });

  it('still runs the wizard after an answer', () => {
    const beginWizard: Mock = vi.fn();
    const { result } = renderHook(() => useOnboardingIntent(beginWizard, vi.fn()));

    act(() => result.current.request());
    act(() => result.current.resolve('member'));

    expect(result.current.open).toBe(false);
    expect(beginWizard).toHaveBeenCalledTimes(1);
  });
});
