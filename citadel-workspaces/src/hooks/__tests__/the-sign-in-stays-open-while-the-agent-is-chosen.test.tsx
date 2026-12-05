import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useState } from 'react';
import { useAgentGatedStep } from '../use-agent-gate';
import { AgentTransportFailedError, transportReadiness } from '@/lib/mobile-onboarding/transport-readiness';
import { eventEmitter } from '@/lib/event-emitter';

/**
 * The sign-in door, on this tab's real transport readiness. It opened and then closed under the
 * user whenever the health poll caught the tab with no transport for a moment -- the in-page agent
 * starting, a leader change -- although the press it held was waiting safely in the request queue.
 * Only a failed transport may close it or refuse it.
 */
type Step = 'none' | 'login';

function useDoor(): { step: Step; open: () => void } {
  const [step, setStep] = useState<Step>('none');
  const open: () => void = useAgentGatedStep(setStep, 'login', 'none');
  return { step, open };
}

const fail = (): void => transportReadiness.failed(new AgentTransportFailedError('did-not-open', 'refused'));

describe('the sign-in door and the agent being chosen', () => {
  // The page's one readiness: start each case choosing again after a ready transport.
  beforeEach(() => { act(() => { transportReadiness.ready('worker'); transportReadiness.selecting(); }); });

  it('opens while the agent is being chosen', () => {
    const { result } = renderHook(useDoor);
    act(() => result.current.open());
    expect(result.current.step).toBe('login');
  });

  it('stays open through a leader change or a lost socket being replaced', () => {
    act(() => transportReadiness.ready('worker'));
    const { result } = renderHook(useDoor);
    act(() => result.current.open());
    act(() => transportReadiness.selecting());
    act(() => transportReadiness.following());
    act(() => transportReadiness.selecting());
    expect(result.current.step).toBe('login');
  });

  it('closes once the transport has failed', () => {
    const { result } = renderHook(useDoor);
    act(() => result.current.open());
    act(fail);
    expect(result.current.step).toBe('none');
  });

  it('stays shut while a failed transport is retried, and opens once one is ready', () => {
    act(fail);
    act(() => transportReadiness.selecting()); // the retry after the failure
    const { result } = renderHook(useDoor);
    act(() => result.current.open());
    expect(result.current.step).toBe('none');
    act(() => transportReadiness.ready('loopback'));
    act(() => result.current.open());
    expect(result.current.step).toBe('login');
  });

  it('refuses to open after a failure, and asks for the dialog that explains it', () => {
    act(fail);
    const asked: Mock = vi.fn();
    eventEmitter.on('connection:retry-requested', asked);
    const { result } = renderHook(useDoor);
    act(() => result.current.open());
    eventEmitter.off('connection:retry-requested', asked);
    expect(result.current.step).toBe('none');
    expect(asked).toHaveBeenCalledTimes(1);
  });
});
