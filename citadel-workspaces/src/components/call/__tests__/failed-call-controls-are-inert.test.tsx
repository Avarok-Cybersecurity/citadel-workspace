/**
 * A call that could not start still shows its stage, so the user can read why
 * and leave. It also showed a live microphone button and a live screen-share
 * button over it.
 *
 * Pressing screen share there opened the browser's screen picker and captured a
 * monitor for a call that did not exist; pressing the mic announced a mute to a
 * peer that was never reached. Only the camera asked whether the call was live
 * — which is what let the other two drift.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CallContext } from '@/lib/call/call-context';
import { CallHeaderStrip } from '../CallHeaderStrip';
import type { CallParticipant, CallState, CallStatus } from '@/lib/call/call-state';
import type { CallMediaKinds } from '@/types/p2p-commands';
import { callContext } from '@/test-utils/call-fixtures';

// jsdom has neither getDisplayMedia nor MediaStreamTrackProcessor, so the share
// button would be disabled for a reason that has nothing to do with the call —
// and the assertion below would hold with the fix removed.
vi.mock('@/lib/call/screen-capability', () => ({ canShareScreen: (): boolean => true }));

const AUDIO_ONLY: CallMediaKinds = { audio: true, video: false, screen: false };
const SHARING: CallMediaKinds = { audio: true, video: false, screen: true };

function participant(): CallParticipant {
  return { cid: 2n, username: 'Bob', status: 'active', media: AUDIO_ONLY, speaking: false };
}

function callState(status: CallStatus, selfMedia: CallMediaKinds = AUDIO_ONLY): CallState {
  return {
    callId: 'c1',
    status,
    selfSpeaking: false,
    home: { kind: 'direct' },
    outgoing: true,
    caller: null,
    selfMedia,
    participants: new Map([[2n, participant()]]),
    reason: status === 'failed' ? 'no UDP channel for peer 372145 within 5s' : null,
  };
}

/** The controls live in the call's header since collapsed mode. */
function renderStrip(call: CallState, spies: { toggleMic?: Mock; toggleScreenShare?: Mock }): void {
  render(
    <CallContext.Provider value={callContext({ call, ...spies })}>
      <CallHeaderStrip call={call} title="Bob" path={null} />
    </CallContext.Provider>,
  );
}

describe('controls on a call that never connected', () => {
  beforeEach((): void => { vi.clearAllMocks(); });

  it('refuses the microphone, and says why', async () => {
    const toggleMic: Mock = vi.fn();
    renderStrip(callState('failed'), { toggleMic });

    const mic: HTMLElement = screen.getByRole('button', { name: 'Microphone' });
    expect(mic).toHaveAttribute('aria-disabled', 'true');
    expect(mic).toHaveAttribute('title', 'The call never connected');
    await userEvent.click(mic);
    expect(toggleMic).not.toHaveBeenCalled();
  });

  it('refuses to capture a screen for a call that does not exist', async () => {
    const toggleScreenShare: Mock = vi.fn();
    renderStrip(callState('failed'), { toggleScreenShare });

    const share: HTMLElement = screen.getByRole('button', { name: 'Screen share' });
    expect(share).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(share);
    expect(toggleScreenShare).not.toHaveBeenCalled();
  });

  it('still lets a share of its own be stopped', async () => {
    // The one exception: a screen already captured must always have a control
    // that gives it back, whatever happened to the call underneath it.
    const toggleScreenShare: Mock = vi.fn();
    renderStrip(callState('failed', SHARING), { toggleScreenShare });

    await userEvent.click(screen.getByRole('button', { name: 'Screen share' }));
    expect(toggleScreenShare).toHaveBeenCalled();
  });

  it('leaves every control live on a call that is connecting', async () => {
    const toggleMic: Mock = vi.fn();
    renderStrip(callState('connecting'), { toggleMic });

    await userEvent.click(screen.getByRole('button', { name: 'Microphone' }));
    expect(toggleMic).toHaveBeenCalled();
  });
});
